import assert from 'node:assert/strict'
import test from 'node:test'
import { parseTwitchIrcMessage, parseTwitchReplayPage, parseTwitchRoomId } from '../../src/renderer/views/ExternalMedia/twitchChat.js'
import {
  findTwitchEmotesByName,
  loadEmoteMap,
  parseBttvChannelEmotes,
  parseFfzEmotes,
  parseSevenTvEmotes,
  splitTwitchMessage
} from '../../src/renderer/views/ExternalMedia/twitchEmotes.js'
import { fetchTwitchChannelEmotes } from '../../src/twitchChannelEmotes.js'

const emote = (name, extra = {}) => ({ name, src: `https://cdn.example/${name}`, srcset: '', ...extra })

test('reads Twitch emote positions in code points, from live chat and replays', () => {
  const live = parseTwitchIrcMessage('@emotes=25:3-7/emotesv2_abc:9-12,14-17;id=1 :viewer!viewer@viewer.tmi.twitch.tv PRIVMSG #example :😀! Kappa Wave Wave')
  assert.deepEqual(live.emotes, [{ id: '25', start: 3, end: 7 }, { id: 'emotesv2_abc', start: 9, end: 12 }, { id: 'emotesv2_abc', start: 14, end: 17 }])
  const parts = splitTwitchMessage(live.text, live.emotes, new Map(), true)
  assert.deepEqual(parts.map(part => part.type === 'text' ? part.text : `[${part.emote.name}]`), ['😀! ', '[Kappa]', ' ', '[Wave]', ' ', '[Wave]'])
  assert.equal(parts[1].emote.src, 'https://static-cdn.jtvnw.net/emoticons/v2/25/default/dark/1.0')

  const replay = parseTwitchReplayPage({
    data: {
      video: {
        creator: { id: '123' },
        comments: {
          pageInfo: { hasNextPage: false },
          edges: [{ node: { id: 'm1', contentOffsetSeconds: 1, message: { fragments: [{ text: '😀 ' }, { text: 'Kappa', emote: { emoteID: '25' } }] } } }]
        }
      }
    }
  })
  assert.equal(replay.channelId, '123')
  assert.deepEqual(replay.messages[0].emotes, [{ id: '25', start: 2, end: 6 }])
})

test('finds the channel ID in messages and when chat joins it', () => {
  assert.equal(parseTwitchRoomId('@emote-only=0;followers-only=-1;r9k=0;room-id=12345;slow=0;subs-only=0 :tmi.twitch.tv ROOMSTATE #example'), '12345')
  assert.equal(parseTwitchRoomId('@slow=10;room-id=12345 :tmi.twitch.tv ROOMSTATE #example'), '12345')
  assert.equal(parseTwitchRoomId('@id=1;room-id=12345 :viewer!viewer@viewer.tmi.twitch.tv PRIVMSG #example :hello'), '12345')
  assert.equal(parseTwitchRoomId('@id=1 :viewer!viewer@viewer.tmi.twitch.tv PRIVMSG #example :room-id=1 ROOMSTATE #example'), null)
})

test('leaves emotes as text unless they are whole words, and stacks zero-width emotes', () => {
  const emotes = new Map([['catJAM', emote('catJAM')], ['RainTime', emote('RainTime', { zeroWidth: true })]])
  assert.equal(splitTwitchMessage('no emotes catJAMs here', [], emotes, true), null)
  assert.equal(splitTwitchMessage('Kappa', [{ id: '25', start: 0, end: 4 }], new Map(), true).length, 1)
  // A Twitch emote whose position lies outside the message stays text.
  assert.equal(splitTwitchMessage('hi', [{ id: '25', start: 0, end: 4 }], new Map(), true), null)

  const parts = splitTwitchMessage('RainTime catJAM RainTime and catJAM', [], emotes, false)
  assert.deepEqual(parts.map(part => part.type === 'text' ? part.text : [part.emote.name, ...part.overlays.map(overlay => overlay.name)]), [
    // Without an emote before it, a zero-width emote shows on its own.
    ['RainTime'], ' ', ['catJAM', 'RainTime'], ' and ', ['catJAM']
  ])
})

test('finds the emotes in messages the account sends', () => {
  const ids = new Map([['Kappa', '25'], ['😀x', '9']])
  assert.deepEqual(findTwitchEmotesByName('😀x Kappa notKappa  Kappa', ids), [
    { id: '9', start: 0, end: 1 }, { id: '25', start: 3, end: 7 }, { id: '25', start: 19, end: 23 }
  ])
})

test('parses the emotes of BetterTTV, FrankerFaceZ, and 7TV', () => {
  assert.deepEqual(parseBttvChannelEmotes({
    channelEmotes: [{ id: '54fa8f1401e468494b85b537', code: 'tf' }, { id: '../evil', code: 'Bad' }],
    sharedEmotes: [{ id: '5e76d338d6581c3724c0f0b2', code: 'cvHazmat' }]
  }).map(({ name, src, zeroWidth }) => ({ name, src, zeroWidth })), [
    { name: 'tf', src: 'https://cdn.betterttv.net/emote/54fa8f1401e468494b85b537/1x.webp', zeroWidth: false },
    { name: 'cvHazmat', src: 'https://cdn.betterttv.net/emote/5e76d338d6581c3724c0f0b2/1x.webp', zeroWidth: true }
  ])

  const ffz = parseFfzEmotes({
    default_sets: [3],
    sets: {
      3: { emoticons: [{ id: 9, name: 'Still', urls: { 1: 'x', 2: 'x' } }, { id: 10, name: 'Moving', urls: { 1: 'x' }, animated: { 1: 'x', 4: 'x' } }, { id: 11, name: 'ffzHyper', modifier: true, urls: { 1: 'x' } }] },
      // Sets FrankerFaceZ shows only to some users
      4: { emoticons: [{ id: 12, name: 'Special', urls: { 1: 'x' } }] }
    }
  })
  assert.deepEqual(ffz.map(({ name, src, srcset }) => ({ name, src, srcset })), [
    { name: 'Still', src: 'https://cdn.frankerfacez.com/emote/9/1', srcset: 'https://cdn.frankerfacez.com/emote/9/2 2x' },
    { name: 'Moving', src: 'https://cdn.frankerfacez.com/emote/10/animated/1', srcset: 'https://cdn.frankerfacez.com/emote/10/animated/4 4x' }
  ])
  assert.deepEqual(parseFfzEmotes({ room: { set: 5 }, sets: { 5: { emoticons: [{ id: 13, name: 'Room', urls: { 1: 'x' } }] } } }).map(({ name }) => name), ['Room'])

  assert.deepEqual(parseSevenTvEmotes({
    emotes: [{ id: '01FCY771D800007PQ2DF3GDTN6', name: 'RainTime', flags: 1 }, { id: '01FNEXWQJG000FZADBM40VPG4E', name: 'Alias', flags: 0 }, { id: 'x/y', name: 'Bad' }]
  }).map(({ name, src, zeroWidth }) => ({ name, src, zeroWidth })), [
    { name: 'RainTime', src: 'https://cdn.7tv.app/emote/01FCY771D800007PQ2DF3GDTN6/1x.webp', zeroWidth: true },
    { name: 'Alias', src: 'https://cdn.7tv.app/emote/01FNEXWQJG000FZADBM40VPG4E/1x.webp', zeroWidth: false }
  ])
})

test('loads only the services in use, lets channel emotes win, and survives failures', async () => {
  const requested = []
  const fetcher = async url => {
    requested.push(url)
    if (url === 'https://api.betterttv.net/3/cached/emotes/global') return Response.json([{ id: '000000000000000000000001', code: 'Shared' }])
    if (url === 'https://7tv.io/v3/emote-sets/global') return Response.json({ emotes: [{ id: 'A1', name: 'Shared' }] })
    if (url === 'https://api.betterttv.net/3/cached/users/twitch/42') return Response.json({ message: 'user not found' }, { status: 404 })
    if (url === 'https://7tv.io/v3/users/twitch/42') return Response.json({ emote_set: { emotes: [{ id: 'B2', name: 'Global' }] } })
    return new Response('', { status: 500 })
  }
  const emotes = await loadEmoteMap(fetcher, ['7tv', 'bttv'], '42')
  assert.deepEqual(requested.toSorted(), [
    'https://7tv.io/v3/emote-sets/global',
    'https://7tv.io/v3/users/twitch/42',
    'https://api.betterttv.net/3/cached/emotes/global',
    'https://api.betterttv.net/3/cached/users/twitch/42'
  ])
  assert.equal(emotes.get('Shared').src, 'https://cdn.7tv.app/emote/A1/1x.webp')
  assert.deepEqual([...emotes.keys()].toSorted(), ['Global', 'Shared'])

  // The global emotes come from the cache.
  requested.length = 0
  const ffzFailing = await loadEmoteMap(fetcher, ['ffz', 'bttv'], null)
  assert.deepEqual(requested, ['https://api.frankerfacez.com/v1/set/global'])
  assert.deepEqual([...ffzFailing.keys()], ['Shared'])
})

test('lists a channel\'s subscriber and follower emotes, and which ones the account can send', async () => {
  const emote = (id, token, extra = {}) => ({ id, token, assetType: 'STATIC', type: 'SUBSCRIPTIONS', ...extra })
  const requests = []
  const fetcher = async (url, options) => {
    requests.push({ url, authorization: options.headers.Authorization, body: JSON.parse(options.body) })
    return Response.json({
      data: {
        user: {
          subscriptionProducts: [
            { tier: '2000', emotes: [emote('t2', 'chanTwo')] },
            { tier: '1000', emotes: [emote('t1', 'chanOne', { assetType: 'ANIMATED' }), emote('bad id', 'Bad')] }
          ],
          channel: {
            localEmoteSets: [{ emotes: [emote('f1', 'chanFollow', { type: 'FOLLOWER' })] }],
            self: {
              availableEmoteSets: [
                { id: 's1', owner: { id: '42', login: 'example', displayName: 'Example' }, emotes: [emote('t1', 'chanOne'), emote('b1', 'chanBits', { type: 'BITS_BADGE_TIERS' })] },
                { id: 's2', owner: { id: '42', login: 'example', displayName: 'Example' }, emotes: [emote('f1', 'chanFollow', { type: 'FOLLOWER' })] },
                // Twitch's smileys have patterns, which chat can't send as written.
                { id: '0', owner: null, emotes: [emote('25', 'Kappa', { type: 'GLOBALS' }), emote('1', '\\:-?\\)', { type: 'SMILIES' })] }
              ]
            }
          }
        }
      }
    })
  }
  const emotes = await fetchTwitchChannelEmotes(fetcher, '42', 'token')
  assert.equal(requests[0].url, 'https://gql.twitch.tv/gql')
  assert.equal(requests[0].authorization, 'OAuth token')
  assert.deepEqual(requests[0].body.variables, { id: '42' })
  assert.deepEqual(emotes.channel, [
    { id: 't1', name: 'chanOne', animated: true, type: 'subscription', tier: 1, usable: true },
    { id: 't2', name: 'chanTwo', animated: false, type: 'subscription', tier: 2, usable: false },
    { id: 'f1', name: 'chanFollow', animated: false, type: 'follower', tier: null, usable: true }
  ])
  assert.deepEqual(emotes.available.map(group => [group.ownerId, group.ownerName, group.emotes.map(item => item.name)]), [
    ['42', 'Example', ['chanOne', 'chanBits', 'chanFollow']],
    [null, '', ['Kappa']]
  ])

  // Signed out, Twitch can't say which emotes the account can send.
  const signedOut = await fetchTwitchChannelEmotes(async (_url, options) => {
    assert.equal(options.headers.Authorization, undefined)
    return Response.json({ data: { user: { subscriptionProducts: [{ tier: '1000', emotes: [emote('t1', 'chanOne')] }], channel: { localEmoteSets: [], self: null } } } })
  }, '42', null)
  assert.deepEqual(signedOut, { channel: [{ id: 't1', name: 'chanOne', animated: false, type: 'subscription', tier: 1, usable: false }], available: null })
})
