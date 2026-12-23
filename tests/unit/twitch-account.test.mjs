import assert from 'node:assert/strict'
import test from 'node:test'

import { DeviceSignInError } from '../../src/deviceSignIn.js'
import {
  claimTwitchChannelPoints,
  fetchTwitchChannelRewards,
  fetchTwitchFollowedChannels,
  fetchTwitchWatchedBroadcast,
  pollTwitchSignIn,
  redeemTwitchReward,
  sendTwitchMinuteWatched,
  setTwitchFollow,
  TwitchRewardError
} from '../../src/twitchAccount.js'
import { TwitchUnauthorizedError } from '../../src/twitchGql.js'

const TOKEN = 'abcdefghijklmnopqrstuvwxyz0123'

test('a sign-in waits for approval, slows down when asked, and ends when denied or expired', async () => {
  const answers = [
    [400, { status: 400, message: 'authorization_pending' }],
    [400, { status: 400, message: 'slow_down' }],
    [200, { access_token: TOKEN, refresh_token: 'refresh', scope: ['chat:read'], token_type: 'bearer' }],
    [400, { status: 400, message: 'access_denied' }],
    [400, { status: 400, message: 'invalid device code' }],
    // Keeps waiting while Twitch cannot answer, but not when it refuses the app
    'offline',
    [503, {}],
    [429, {}],
    [403, { status: 403, message: 'invalid client' }]
  ]
  const fetcher = async (url, options) => {
    assert.equal(url, 'https://id.twitch.tv/oauth2/token')
    assert.equal(new URLSearchParams(options.body).get('device_code'), 'device')
    const answer = answers.shift()
    if (answer === 'offline') throw new TypeError('Failed to fetch')
    const [status, body] = answer
    return Response.json(body, { status })
  }

  assert.equal(await pollTwitchSignIn(fetcher, 'device'), 'pending')
  assert.equal(await pollTwitchSignIn(fetcher, 'device'), 'slow_down')
  assert.deepEqual(await pollTwitchSignIn(fetcher, 'device'), { accessToken: TOKEN })
  await assert.rejects(pollTwitchSignIn(fetcher, 'device'), error => error instanceof DeviceSignInError && error.reason === 'denied')
  await assert.rejects(pollTwitchSignIn(fetcher, 'device'), error => error instanceof DeviceSignInError && error.reason === 'expired')
  assert.equal(await pollTwitchSignIn(fetcher, 'device'), 'pending')
  assert.equal(await pollTwitchSignIn(fetcher, 'device'), 'pending')
  assert.equal(await pollTwitchSignIn(fetcher, 'device'), 'slow_down')
  await assert.rejects(pollTwitchSignIn(fetcher, 'device'), /HTTP 403/)
})

test('reads every page of followed channels, and reports an ended sign-in', async () => {
  const pages = {
    '': { data: [{ broadcaster_id: '1', broadcaster_login: 'first', broadcaster_name: 'First' }], pagination: { cursor: 'next' } },
    next: {
      data: [
        { broadcaster_id: '2', broadcaster_login: 'Second', broadcaster_name: '' },
        // Invalid entries are skipped instead of failing the sync
        { broadcaster_id: 'not-an-id', broadcaster_login: 'third', broadcaster_name: 'Third' }
      ],
      pagination: {}
    }
  }
  const fetcher = async (url, options) => {
    const parsed = new URL(url)
    assert.equal(parsed.pathname, '/helix/channels/followed')
    assert.equal(parsed.searchParams.get('user_id'), '42')
    assert.equal(options.headers.Authorization, `Bearer ${TOKEN}`)
    return Response.json(pages[parsed.searchParams.get('after') ?? ''])
  }

  assert.deepEqual(await fetchTwitchFollowedChannels(fetcher, TOKEN, '42'), [
    { id: '1', login: 'first', name: 'First' },
    { id: '2', login: 'second', name: 'Second' }
  ])
  await assert.rejects(
    fetchTwitchFollowedChannels(async () => new Response('', { status: 401 }), TOKEN, '42'),
    TwitchUnauthorizedError
  )
  // A list that stops early would unfollow the channels it leaves out
  const repeating = async () => Response.json({ data: [{ broadcaster_id: '1', broadcaster_login: 'first', broadcaster_name: 'First' }], pagination: { cursor: 'same' } })
  await assert.rejects(fetchTwitchFollowedChannels(repeating, TOKEN, '42'), /repeated/)
})

test('a follow fails when Twitch refuses it', async () => {
  const bodies = []
  const answer = body => async (_url, options) => {
    bodies.push(JSON.parse(options.body))
    return Response.json(body)
  }

  await setTwitchFollow(answer({ data: { followUser: { error: null, follow: { followedAt: '2026-01-01T00:00:00Z' } } } }), TOKEN, '7', true)
  await setTwitchFollow(answer({ data: { unfollowUser: { follow: { followedAt: '2026-01-01T00:00:00Z' } } } }), TOKEN, '7', false)
  assert.deepEqual(bodies.map(body => body.variables), [{ id: '7' }, { id: '7' }])
  await assert.rejects(setTwitchFollow(answer({ data: { followUser: { error: { code: 'TOO_MANY_FOLLOWS' }, follow: null } } }), TOKEN, '7', true), /TOO_MANY_FOLLOWS/)
  await assert.rejects(setTwitchFollow(answer({ errors: [{ message: 'service error' }], data: { followUser: null } }), TOKEN, '7', true))
  // Synced as followed only once Twitch made the follow
  await assert.rejects(setTwitchFollow(answer({ data: { followUser: { error: null, follow: null } } }), TOKEN, '7', true), /did not confirm/)
})

test('a watched minute reports the live broadcast, and the bonus Twitch offers there is claimed', async () => {
  const requests = []
  const answer = body => async (url, options) => {
    requests.push({ url, options })
    return body instanceof Response ? body : Response.json(body)
  }
  const user = {
    id: '7',
    login: 'ExampleStreamer',
    stream: { id: '123', game: { id: '32399', name: 'Example Gäme' } },
    channel: { self: { communityPoints: { availableClaim: { id: 'claim-1' } } } }
  }

  const broadcast = await fetchTwitchWatchedBroadcast(answer({ data: { user } }), TOKEN, 'examplestreamer')
  assert.deepEqual(broadcast, { channelId: '7', login: 'examplestreamer', broadcastId: '123', game: { id: '32399', name: 'Example Gäme' }, claimId: 'claim-1' })
  assert.deepEqual(JSON.parse(requests[0].options.body).variables, { login: 'examplestreamer' })
  assert.equal(requests[0].options.headers.Authorization, `OAuth ${TOKEN}`)
  // Offline, or without a game or bonus
  assert.equal(await fetchTwitchWatchedBroadcast(answer({ data: { user: { ...user, stream: null } } }), TOKEN, 'examplestreamer'), null)
  assert.deepEqual(
    await fetchTwitchWatchedBroadcast(answer({ data: { user: { ...user, stream: { id: '123', game: null }, channel: { self: null } } } }), TOKEN, 'examplestreamer'),
    { ...broadcast, game: null, claimId: null }
  )
  await assert.rejects(fetchTwitchWatchedBroadcast(answer(new Response('', { status: 401 })), TOKEN, 'examplestreamer'), TwitchUnauthorizedError)

  requests.length = 0
  await sendTwitchMinuteWatched(answer(new Response(null, { status: 204 })), '42', broadcast)
  assert.equal(requests[0].url, 'https://spade.twitch.tv/track')
  // Without the token, which Twitch's website does not send either
  assert.equal(requests[0].options.headers.Authorization, undefined)
  const data = new URLSearchParams(requests[0].options.body).get('data')
  assert.deepEqual(JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(data), char => char.charCodeAt(0)))), [{
    event: 'minute-watched',
    properties: { channel_id: '7', channel: 'examplestreamer', broadcast_id: '123', user_id: '42', player: 'site', live: true, game: 'Example Gäme', game_id: '32399' }
  }])

  requests.length = 0
  await claimTwitchChannelPoints(answer({ data: { claimCommunityPoints: { claim: { id: 'claim-1' }, error: null } } }), TOKEN, '7', 'claim-1')
  assert.deepEqual(JSON.parse(requests[0].options.body).variables, { channelID: '7', claimID: 'claim-1' })
  await assert.rejects(
    claimTwitchChannelPoints(answer({ data: { claimCommunityPoints: { claim: null, error: { code: 'NOT_FOUND' } } } }), TOKEN, '7', 'claim-1'),
    /NOT_FOUND/
  )
})

test('lists the rewards channel points can buy, and redeems them as Twitch expects', async () => {
  const requests = []
  const answer = body => async (_url, options) => {
    requests.push(JSON.parse(options.body))
    return Response.json(body)
  }
  const image = { url: 'https://static-cdn.jtvnw.net/reward-1.png', url2x: 'https://static-cdn.jtvnw.net/reward-2.png' }
  const custom = {
    id: 'reward-1',
    title: 'Hydrate',
    prompt: 'Drink some water',
    cost: 500,
    isEnabled: true,
    isPaused: false,
    isInStock: true,
    isSubOnly: true,
    isUserInputRequired: false,
    pricingType: 'POINTS',
    cooldownExpiresAt: null,
    backgroundColor: '#00E5CB',
    image: null,
    defaultImage: image
  }
  const channel = (subscribed, overrides = {}) => ({
    data: {
      user: {
        id: '7',
        self: { subscriptionBenefit: subscribed ? { id: 'sub' } : null },
        channel: {
          self: { communityPoints: { balance: 1200 } },
          communityPointsSettings: {
            isEnabled: true,
            name: ' Coins ',
            image,
            emoteVariants: [
              {
                isUnlockable: true,
                emote: { id: '101', token: 'exampleWave' },
                modifications: [
                  { emote: { id: '101_BW', token: 'exampleWave_BW' }, modifier: { id: 'MOD_BW' } },
                  { emote: { id: '101_HF', token: 'example Wave' }, modifier: { id: 'MOD_HF' } }
                ]
              },
              { isUnlockable: false, emote: { id: '102', token: 'exampleLocked' }, modifications: [] },
              { isUnlockable: true, emote: { id: 'emotesv2_abc', token: 'exampleHug' }, modifications: null }
            ],
            customRewards: [
              custom,
              { ...custom, id: 'reward-2', title: 'Song request', cost: 100, isSubOnly: false, isUserInputRequired: true, isPaused: true, cooldownExpiresAt: '2026-01-01T00:00:00Z', backgroundColor: 'red' },
              // Not for channel points, or switched off
              { ...custom, id: 'bits', pricingType: 'BITS' },
              { ...custom, id: 'off', isEnabled: false }
            ],
            automaticRewards: [
              { id: '7:SEND_HIGHLIGHTED_MESSAGE', type: 'SEND_HIGHLIGHTED_MESSAGE', cost: 200, isEnabled: true, isHiddenForSubs: false, image: null, defaultImage: image },
              { id: '7:RANDOM_SUB_EMOTE_UNLOCK', type: 'RANDOM_SUB_EMOTE_UNLOCK', cost: 300, isEnabled: true, isHiddenForSubs: true, image: null, defaultImage: null },
              { id: '7:CHOSEN_SUB_EMOTE_UNLOCK', type: 'CHOSEN_SUB_EMOTE_UNLOCK', cost: 80, isEnabled: true },
              { id: '7:CHOSEN_MODIFIED_SUB_EMOTE_UNLOCK', type: 'CHOSEN_MODIFIED_SUB_EMOTE_UNLOCK', cost: 900, isEnabled: true },
              // A Bits power-up
              { id: '7:CELEBRATION', type: 'CELEBRATION', cost: null, isEnabled: true }
            ],
            ...overrides
          }
        }
      }
    }
  })

  const rewards = await fetchTwitchChannelRewards(answer(channel(false)), TOKEN, 'examplestreamer')
  assert.deepEqual(requests[0].variables, { login: 'examplestreamer' })
  assert.equal(rewards.channelId, '7')
  assert.equal(rewards.balance, 1200)
  assert.equal(rewards.pointsName, 'Coins')
  assert.deepEqual(rewards.rewards.map(reward => [reward.type, reward.id, reward.cost]), [
    ['CHOSEN_SUB_EMOTE_UNLOCK', 'CHOSEN_SUB_EMOTE_UNLOCK', 80],
    ['custom', 'reward-2', 100],
    ['SEND_HIGHLIGHTED_MESSAGE', 'SEND_HIGHLIGHTED_MESSAGE', 200],
    ['RANDOM_SUB_EMOTE_UNLOCK', 'RANDOM_SUB_EMOTE_UNLOCK', 300],
    ['custom', 'reward-1', 500],
    ['CHOSEN_MODIFIED_SUB_EMOTE_UNLOCK', 'CHOSEN_MODIFIED_SUB_EMOTE_UNLOCK', 900]
  ])
  // Only the emotes Twitch lets viewers unlock, and the modifications with names chat can send
  assert.deepEqual(rewards.emotes, [
    { id: '101', name: 'exampleWave', modifications: [{ id: '101_BW', name: 'exampleWave_BW', modifier: 'MOD_BW' }] },
    { id: 'emotesv2_abc', name: 'exampleHug', modifications: [] }
  ])
  const [chosenEmote, songRequest, highlight, randomEmote, hydrate, modifiedEmote] = rewards.rewards
  assert.equal(chosenEmote.needsEmote, true)
  assert.equal(modifiedEmote.needsEmote, true)
  assert.deepEqual(songRequest, {
    type: 'custom',
    id: 'reward-2',
    title: 'Song request',
    prompt: 'Drink some water',
    cost: 100,
    needsText: true,
    needsEmote: false,
    image: image.url2x,
    color: null,
    paused: true,
    soldOut: false,
    cooldownUntil: Date.parse('2026-01-01T00:00:00Z'),
    subOnly: false
  })
  assert.equal(highlight.needsText, true)
  assert.equal(randomEmote.needsText, false)
  assert.equal(hydrate.subOnly, true)
  // Subscribers may redeem sub-only rewards, and don't get offered what Twitch hides from them
  const subscribed = await fetchTwitchChannelRewards(answer(channel(true)), TOKEN, 'examplestreamer')
  assert.deepEqual(subscribed.rewards.map(reward => [reward.id, reward.subOnly]), [
    ['CHOSEN_SUB_EMOTE_UNLOCK', false], ['reward-2', false], ['SEND_HIGHLIGHTED_MESSAGE', false], ['reward-1', false], ['CHOSEN_MODIFIED_SUB_EMOTE_UNLOCK', false]
  ])
  assert.equal(await fetchTwitchChannelRewards(answer(channel(false, { isEnabled: false })), TOKEN, 'examplestreamer'), null)
  // Without unlockable emotes, or modifications of them, the emote rewards offer nothing to choose
  const withoutModifications = await fetchTwitchChannelRewards(answer(channel(false, { emoteVariants: [{ isUnlockable: true, emote: { id: '101', token: 'exampleWave' }, modifications: [] }] })), TOKEN, 'examplestreamer')
  assert.equal(withoutModifications.rewards.some(reward => reward.type === 'CHOSEN_MODIFIED_SUB_EMOTE_UNLOCK'), false)
  assert.equal(withoutModifications.rewards.some(reward => reward.type === 'CHOSEN_SUB_EMOTE_UNLOCK'), true)
  const withoutEmotes = await fetchTwitchChannelRewards(answer(channel(false, { emoteVariants: null })), TOKEN, 'examplestreamer')
  assert.equal(withoutEmotes.rewards.some(reward => reward.needsEmote), false)

  requests.length = 0
  await redeemTwitchReward(answer({ data: { redeemCommunityPointsCustomReward: { error: null, redemption: { id: 'r' } } } }), TOKEN, '7', songRequest, { text: ' Play something ' })
  await redeemTwitchReward(answer({ data: { sendHighlightedChatMessage: { error: null } } }), TOKEN, '7', highlight, { text: 'Hello' })
  assert.deepEqual(
    await redeemTwitchReward(answer({ data: { unlockRandomSubscriberEmote: { error: null, emote: { token: 'exampleHype' } } } }), TOKEN, '7', randomEmote),
    { emote: 'exampleHype' }
  )
  await redeemTwitchReward(answer({ data: { unlockChosenModifiedSubscriberEmote: { error: null } } }), TOKEN, '7', modifiedEmote, { emoteId: '101_BW' })
  const [customInput, highlightInput, emoteInput, modifiedInput] = requests.map(request => request.variables.input)
  assert.match(customInput.transactionID, /^[\da-f]{32}$/)
  assert.deepEqual({ ...customInput, transactionID: '' }, {
    channelID: '7', rewardID: 'reward-2', cost: 100, title: 'Song request', prompt: 'Drink some water', textInput: 'Play something', transactionID: ''
  })
  assert.deepEqual({ ...highlightInput, transactionID: '' }, { channelID: '7', cost: 200, message: 'Hello', transactionID: '' })
  assert.deepEqual({ ...emoteInput, transactionID: '' }, { channelID: '7', cost: 300, transactionID: '' })
  assert.match(requests[1].query, /SendHighlightedChatMessageInput!/)
  assert.deepEqual({ ...modifiedInput, transactionID: '' }, { channelID: '7', cost: 900, emoteID: '101_BW', transactionID: '' })
  assert.match(requests[3].query, /UnlockChosenModifiedSubscriberEmoteInput!/)

  await assert.rejects(
    redeemTwitchReward(answer({ data: { redeemCommunityPointsCustomReward: { error: { code: 'NOT_ENOUGH_POINTS' }, redemption: null } } }), TOKEN, '7', hydrate),
    error => error instanceof TwitchRewardError && error.code === 'NOT_ENOUGH_POINTS'
  )
  await assert.rejects(redeemTwitchReward(answer({ data: { redeemCommunityPointsCustomReward: { error: null, redemption: null } } }), TOKEN, '7', hydrate), /did not confirm/)
  // Nothing is sent for a reward that needs a message or an emote without one
  requests.length = 0
  await assert.rejects(redeemTwitchReward(answer({}), TOKEN, '7', highlight, { text: '  ' }))
  await assert.rejects(redeemTwitchReward(answer({}), TOKEN, '7', chosenEmote))
  assert.equal(requests.length, 0)
})
