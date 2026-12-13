// @ts-check
import { parseChannel } from './twitchFollows.js'

/**
 * Twitch's TV app, the client whose sign-in works with a code entered on
 * another device. Its tokens work with Twitch's GraphQL API, chat, and Helix.
 */
export const TWITCH_TV_CLIENT_ID = 'ue6666qo983tsx6so1t0vnawi233wa'

/** Chat, and reading and changing the followed channels */
const SCOPES = 'chat:read chat:edit user:read:follows user:edit:follows'

const ID_URL = 'https://id.twitch.tv/oauth2'
const HELIX_URL = 'https://api.twitch.tv/helix'
const GQL_URL = 'https://gql.twitch.tv/gql'
/** Where Twitch's website reports what its viewers watch */
const SPADE_URL = 'https://spade.twitch.tv/track'
const TWITCH_ACTIVATION_URL = 'https://www.twitch.tv/activate'
const REQUEST_TIMEOUT_MS = 15_000

const TOKEN_PATTERN = /^[a-z\d]{20,64}$/i
/** Pages of followed channels, so a broken cursor cannot load forever */
const MAX_FOLLOW_PAGES = 200

/**
 * @typedef {(url: string, options: RequestInit) => Promise<Response>} Fetcher
 * @typedef {{ id: string, login: string, name: string, avatar?: string }} TwitchAccountUser
 * @typedef {{ userCode: string, signInUrl: string, verificationUrl: string, deviceCode: string, interval: number, expiresAt: number }} TwitchSignInCode
 * @typedef {{ channelId: string, login: string, broadcastId: string, game: { id: string, name: string } | null, claimId: string | null }} TwitchWatchedBroadcast
 * @typedef {'custom' | 'SEND_HIGHLIGHTED_MESSAGE' | 'SINGLE_MESSAGE_BYPASS_SUB_MODE' | 'RANDOM_SUB_EMOTE_UNLOCK' | 'CHOSEN_SUB_EMOTE_UNLOCK' | 'CHOSEN_MODIFIED_SUB_EMOTE_UNLOCK'} TwitchRewardType
 * @typedef {object} TwitchReward
 * @property {TwitchRewardType} type `custom` for the rewards a channel creates, otherwise one of Twitch's own
 * @property {string} id
 * @property {string} title empty for Twitch's own rewards, which the app names
 * @property {string} prompt
 * @property {number} cost
 * @property {boolean} needsText
 * @property {boolean} needsEmote the viewer picks one of the channel's unlockable emotes, or a modification of one
 * @property {string | null} image
 * @property {string | null} color
 * @property {boolean} paused
 * @property {boolean} soldOut no more redemptions this stream
 * @property {number | null} cooldownUntil in ms since the epoch
 * @property {boolean} subOnly needs a subscription that the account lacks
 * @typedef {object} TwitchChannelRewards
 * @property {string} channelId
 * @property {number} balance
 * @property {string} pointsName empty when the channel keeps Twitch's name
 * @property {string | null} pointsImage
 * @property {TwitchReward[]} rewards cheapest first
 * @property {TwitchUnlockableEmote[]} emotes the subscriber emotes that viewers can unlock with channel points
 * @typedef {{ id: string, name: string }} TwitchEmoteChoice
 * @typedef {TwitchEmoteChoice & { modifications: (TwitchEmoteChoice & { modifier: string })[] }} TwitchUnlockableEmote
 * `modifier` is Twitch's, such as `MOD_BW` for black and white.
 */

/** The sign-in ended, for example because the user disconnected the app on Twitch. */
export class TwitchUnauthorizedError extends Error {
  constructor() {
    super('The Twitch sign-in is no longer valid')
    this.name = 'TwitchUnauthorizedError'
  }
}

/** The user denied the sign-in, or let its code expire. */
export class TwitchSignInError extends Error {
  /** @param {'denied' | 'expired'} reason */
  constructor(reason) {
    super(reason === 'denied' ? 'The Twitch sign-in was denied' : 'The Twitch sign-in code expired')
    this.name = 'TwitchSignInError'
    this.reason = reason
  }
}

/**
 * Whether a value looks like a Twitch access token, which main process
 * handlers check before sending it to Twitch.
 * @param {unknown} token
 * @returns {token is string}
 */
export function isTwitchAccessToken(token) {
  return typeof token === 'string' && TOKEN_PATTERN.test(token)
}

/**
 * @param {unknown} id
 * @returns {id is string}
 */
function isNumericId(id) {
  return typeof id === 'string' && /^\d{1,20}$/.test(id)
}

/**
 * @param {AbortSignal} [signal]
 */
function withTimeout(signal) {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

/**
 * @param {Fetcher} fetcher
 * @param {string} path
 * @param {Record<string, string>} form
 * @param {AbortSignal} [signal]
 */
async function postForm(fetcher, path, form, signal) {
  return await fetcher(`${ID_URL}/${path}`, {
    method: 'POST',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form).toString(),
    signal: withTimeout(signal)
  })
}

/**
 * Starts a sign-in. The user enters the code on Twitch's activation page.
 * @param {Fetcher} fetcher
 * @returns {Promise<TwitchSignInCode>}
 */
export async function requestTwitchSignInCode(fetcher) {
  const response = await postForm(fetcher, 'device', { client_id: TWITCH_TV_CLIENT_ID, scopes: SCOPES })
  const data = await response.json().catch(() => null)
  if (!response.ok || typeof data?.device_code !== 'string' || typeof data.user_code !== 'string') {
    throw new Error(`Twitch returned HTTP ${response.status}`)
  }
  return {
    userCode: data.user_code,
    signInUrl: `${TWITCH_ACTIVATION_URL}?device-code=${encodeURIComponent(data.user_code)}`,
    // Shorter to type on another device
    verificationUrl: 'twitch.tv/activate',
    deviceCode: data.device_code,
    interval: Number.isFinite(data.interval) && data.interval > 0 ? data.interval : 5,
    expiresAt: Date.now() + (Number.isFinite(data.expires_in) && data.expires_in > 0 ? data.expires_in : 1800) * 1000
  }
}

/**
 * Asks once whether the user approved the sign-in.
 * @param {Fetcher} fetcher
 * @param {string} deviceCode
 * @param {AbortSignal} [signal]
 * @returns {Promise<{ accessToken: string } | 'pending' | 'slow_down'>} pending also
 * while Twitch cannot be reached, as the connection can drop while the user approves
 * @throws {TwitchSignInError} when the user denied it or the code expired
 */
export async function pollTwitchSignIn(fetcher, deviceCode, signal) {
  let response
  try {
    response = await postForm(fetcher, 'token', {
      client_id: TWITCH_TV_CLIENT_ID,
      device_code: deviceCode,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code'
    }, signal)
  } catch (error) {
    if (signal?.aborted) throw error
    return 'pending'
  }
  if (response.status >= 500) return 'pending'
  if (response.status === 429) return 'slow_down'
  const data = await response.json().catch(() => null)
  if (response.ok && isTwitchAccessToken(data?.access_token)) return { accessToken: data.access_token }
  const message = typeof data?.message === 'string' ? data.message : ''
  if (message === 'authorization_pending') return 'pending'
  if (message === 'slow_down') return 'slow_down'
  if (message === 'access_denied') throw new TwitchSignInError('denied')
  // Twitch answers "invalid device code" once the code expired
  if (response.status === 400) throw new TwitchSignInError('expired')
  throw new Error(`Twitch returned HTTP ${response.status}`)
}

/**
 * @param {Fetcher} fetcher
 * @param {string} accessToken
 * @param {string} path
 * @param {AbortSignal} [signal]
 */
async function getHelix(fetcher, accessToken, path, signal) {
  const response = await fetcher(`${HELIX_URL}/${path}`, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    headers: { 'Client-Id': TWITCH_TV_CLIENT_ID, Authorization: `Bearer ${accessToken}` },
    signal: withTimeout(signal)
  })
  if (response.status === 401) throw new TwitchUnauthorizedError()
  if (!response.ok) throw new Error(`Twitch returned HTTP ${response.status}`)
  return await response.json()
}

/**
 * Checks that Twitch still accepts a token. Twitch asks apps to do this when
 * they start, and every hour.
 * @param {Fetcher} fetcher
 * @param {string} accessToken
 * @param {AbortSignal} [signal]
 * @throws {TwitchUnauthorizedError} once the sign-in ended
 */
export async function validateTwitchToken(fetcher, accessToken, signal) {
  const response = await fetcher(`${ID_URL}/validate`, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    headers: { Authorization: `OAuth ${accessToken}` },
    signal: withTimeout(signal)
  })
  if (response.status === 401) throw new TwitchUnauthorizedError()
  if (!response.ok) throw new Error(`Twitch returned HTTP ${response.status}`)
}

/**
 * The user a token belongs to.
 * @param {Fetcher} fetcher
 * @param {string} accessToken
 * @param {AbortSignal} [signal]
 * @returns {Promise<TwitchAccountUser>}
 * @throws {TwitchUnauthorizedError} once the sign-in ended
 */
export async function fetchTwitchAccountUser(fetcher, accessToken, signal) {
  const user = (await getHelix(fetcher, accessToken, 'users', signal))?.data?.[0]
  const channel = parseChannel({
    id: user?.id,
    login: user?.login,
    displayName: user?.display_name,
    profileImageURL: user?.profile_image_url
  })
  if (!channel) throw new Error('Twitch returned no user')
  return channel
}

/**
 * The channels the account follows. Twitch doesn't return their avatars here,
 * the feed's next refresh loads them.
 * @param {Fetcher} fetcher
 * @param {string} accessToken
 * @param {string} userId
 * @param {AbortSignal} [signal]
 * @returns {Promise<{ id: string, login: string, name: string }[]>}
 */
export async function fetchTwitchFollowedChannels(fetcher, accessToken, userId, signal) {
  /** @type {Map<string, { id: string, login: string, name: string }>} */
  const channels = new Map()
  let cursor = ''
  for (let page = 0; page < MAX_FOLLOW_PAGES; page++) {
    const query = new URLSearchParams({ user_id: userId, first: '100', ...(cursor ? { after: cursor } : {}) })
    const data = await getHelix(fetcher, accessToken, `channels/followed?${query}`, signal)
    if (!Array.isArray(data?.data)) throw new Error('Twitch returned no followed channels')
    for (const follow of data.data) {
      const channel = parseChannel({ id: follow?.broadcaster_id, login: follow?.broadcaster_login, displayName: follow?.broadcaster_name })
      if (channel) channels.set(channel.id, { id: channel.id, login: channel.login, name: channel.name })
    }
    const next = data.pagination?.cursor
    if (typeof next !== 'string' || next === '') return [...channels.values()]
    // An incomplete list would unfollow the channels it leaves out.
    if (next === cursor) throw new Error('Twitch repeated a page of followed channels')
    cursor = next
  }
  throw new Error('Twitch returned too many pages of followed channels')
}

/**
 * Sends a query to the API of Twitch's apps, as the account or signed out.
 * @param {Fetcher} fetcher
 * @param {string | null} accessToken null to ask as a signed-out viewer
 * @param {string} query
 * @param {Record<string, unknown>} variables
 * @param {AbortSignal} [signal]
 * @returns {Promise<any>} the response, which can hold errors besides data
 * @throws {TwitchUnauthorizedError} once the sign-in ended
 */
export async function postGql(fetcher, accessToken, query, variables, signal) {
  const response = await fetcher(GQL_URL, {
    method: 'POST',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    headers: {
      'Client-ID': TWITCH_TV_CLIENT_ID,
      ...(accessToken === null ? {} : { Authorization: `OAuth ${accessToken}` }),
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ query, variables }),
    signal: withTimeout(signal)
  })
  if (response.status === 401) throw new TwitchUnauthorizedError()
  if (!response.ok) throw new Error(`Twitch returned HTTP ${response.status}`)
  return await response.json()
}

/**
 * Follows or unfollows a channel. Helix can only read follows, so this uses
 * the API of Twitch's apps.
 * @param {Fetcher} fetcher
 * @param {string} accessToken
 * @param {string} channelId
 * @param {boolean} follow
 */
export async function setTwitchFollow(fetcher, accessToken, channelId, follow) {
  const query = follow
    ? 'mutation($id: ID!) { followUser(input: { targetID: $id, disableNotifications: false }) { error { code } follow { followedAt } } }'
    : 'mutation($id: ID!) { unfollowUser(input: { targetID: $id }) { follow { followedAt } } }'
  const body = await postGql(fetcher, accessToken, query, { id: channelId })
  const result = follow ? body?.data?.followUser : body?.data?.unfollowUser
  const code = result?.error?.code
  // Without an error, a follow that Twitch did not make has no follow either.
  if (body?.errors?.length || !result || code || (follow && !result.follow)) {
    throw new Error(code ? `Twitch refused it: ${code}` : 'Twitch did not confirm it')
  }
}

/**
 * The broadcast a channel is live with, and the channel points bonus that
 * waits for the account there.
 * @param {Fetcher} fetcher
 * @param {string} accessToken
 * @param {string} login
 * @param {AbortSignal} [signal]
 * @returns {Promise<TwitchWatchedBroadcast | null>} null when the channel is not live
 */
export async function fetchTwitchWatchedBroadcast(fetcher, accessToken, login, signal) {
  const body = await postGql(
    fetcher,
    accessToken,
    'query($login: String!) { user(login: $login) { id login stream { id game { id name } } channel { self { communityPoints { availableClaim { id } } } } } }',
    { login },
    signal
  )
  const user = body?.data?.user
  const channel = parseChannel(user)
  const broadcastId = user?.stream?.id
  if (!channel || typeof broadcastId !== 'string' || !/^[\w-]{1,40}$/.test(broadcastId)) return null
  const game = user.stream.game
  const claimId = user.channel?.self?.communityPoints?.availableClaim?.id
  return {
    channelId: channel.id,
    login: channel.login,
    broadcastId,
    game: isNumericId(game?.id) && typeof game.name === 'string' ? { id: game.id, name: game.name } : null,
    claimId: typeof claimId === 'string' && claimId !== '' ? claimId : null
  }
}

/**
 * Tells Twitch that the account watched a minute of a broadcast, as Twitch's
 * website does, which earns channel points and watch streaks.
 * @param {Fetcher} fetcher
 * @param {string} userId the account's
 * @param {TwitchWatchedBroadcast} broadcast
 * @param {AbortSignal} [signal]
 */
export async function sendTwitchMinuteWatched(fetcher, userId, broadcast, signal) {
  const event = {
    event: 'minute-watched',
    properties: {
      channel_id: broadcast.channelId,
      channel: broadcast.login,
      broadcast_id: broadcast.broadcastId,
      user_id: userId,
      player: 'site',
      live: true,
      ...(broadcast.game ? { game: broadcast.game.name, game_id: broadcast.game.id } : {})
    }
  }
  // Base64 of the UTF-8 JSON, as Twitch's website sends it
  const json = new TextEncoder().encode(JSON.stringify([event]))
  const response = await fetcher(SPADE_URL, {
    method: 'POST',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ data: btoa(String.fromCharCode(...json)) }).toString(),
    signal: withTimeout(signal)
  })
  if (!response.ok) throw new Error(`Twitch returned HTTP ${response.status}`)
}

/**
 * Claims the channel points bonus that Twitch offers while watching.
 * @param {Fetcher} fetcher
 * @param {string} accessToken
 * @param {string} channelId
 * @param {string} claimId
 * @param {AbortSignal} [signal]
 */
export async function claimTwitchChannelPoints(fetcher, accessToken, channelId, claimId, signal) {
  const body = await postGql(
    fetcher,
    accessToken,
    'mutation($channelID: ID!, $claimID: ID!) { claimCommunityPoints(input: { channelID: $channelID, claimID: $claimID }) { claim { id } error { code } } }',
    { channelID: channelId, claimID: claimId },
    signal
  )
  const result = body?.data?.claimCommunityPoints
  const code = result?.error?.code
  if (body?.errors?.length || !result?.claim || code) {
    throw new Error(code ? `Twitch refused it: ${code}` : 'Twitch did not confirm it')
  }
}

/** Twitch's own rewards that cost channel points, by the mutation that redeems them */
const AUTOMATIC_REWARD_MUTATIONS = {
  SEND_HIGHLIGHTED_MESSAGE: 'sendHighlightedChatMessage',
  SINGLE_MESSAGE_BYPASS_SUB_MODE: 'sendChatMessageThroughSubscriberMode',
  RANDOM_SUB_EMOTE_UNLOCK: 'unlockRandomSubscriberEmote',
  CHOSEN_SUB_EMOTE_UNLOCK: 'unlockChosenSubscriberEmote',
  CHOSEN_MODIFIED_SUB_EMOTE_UNLOCK: 'unlockChosenModifiedSubscriberEmote'
}
const TEXT_AUTOMATIC_REWARDS = new Set(['SEND_HIGHLIGHTED_MESSAGE', 'SINGLE_MESSAGE_BYPASS_SUB_MODE'])
const EMOTE_AUTOMATIC_REWARDS = new Set(['CHOSEN_SUB_EMOTE_UNLOCK', 'CHOSEN_MODIFIED_SUB_EMOTE_UNLOCK'])
const IMAGE_FIELDS = 'url url2x'

/** Twitch refused a redemption, for example because of a cooldown. */
export class TwitchRewardError extends Error {
  /** @param {string} code Twitch's, such as `NOT_ENOUGH_POINTS` */
  constructor(code) {
    super(`Twitch refused the redemption: ${code}`)
    this.name = 'TwitchRewardError'
    this.code = code
  }
}

/**
 * @param {any} image
 * @returns {string | null}
 */
function rewardImage(image) {
  const url = image?.url2x ?? image?.url
  return typeof url === 'string' && url.startsWith('https://') ? url : null
}

/**
 * @param {unknown} value
 * @returns {number | null}
 */
function positiveInteger(value) {
  return Number.isSafeInteger(value) && /** @type {number} */ (value) > 0 ? /** @type {number} */ (value) : null
}

/**
 * @param {unknown} color
 * @returns {string | null}
 */
function rewardColor(color) {
  return typeof color === 'string' && /^#[\da-f]{6}$/i.test(color) ? color : null
}

/**
 * @param {any} emote
 * @returns {TwitchEmoteChoice | null}
 */
function parseEmoteChoice(emote) {
  const id = emote?.id
  const name = emote?.token
  if (typeof id !== 'string' || !/^[\w-]{1,80}$/.test(id) || typeof name !== 'string' || !/^[^\s\\]{1,100}$/.test(name)) return null
  return { id, name }
}

/**
 * @param {unknown} variants the channel's `emoteVariants`
 * @returns {TwitchUnlockableEmote[]}
 */
function parseUnlockableEmotes(variants) {
  /** @type {TwitchUnlockableEmote[]} */
  const emotes = []
  for (const variant of Array.isArray(variants) ? variants : []) {
    const emote = parseEmoteChoice(variant?.emote)
    if (variant?.isUnlockable !== true || !emote || emotes.some(existing => existing.id === emote.id)) continue
    const modifications = []
    for (const modification of Array.isArray(variant.modifications) ? variant.modifications : []) {
      const modified = parseEmoteChoice(modification?.emote)
      const modifier = modification?.modifier?.id
      if (modified && typeof modifier === 'string' && /^\w{1,40}$/.test(modifier)) modifications.push({ ...modified, modifier })
    }
    emotes.push({ ...emote, modifications })
  }
  return emotes
}

/**
 * The account's channel points on a channel, and the rewards it can spend them on.
 * @param {Fetcher} fetcher
 * @param {string} accessToken
 * @param {string} login
 * @param {AbortSignal} [signal]
 * @returns {Promise<TwitchChannelRewards | null>} null when the channel has no channel points
 */
export async function fetchTwitchChannelRewards(fetcher, accessToken, login, signal) {
  const body = await postGql(
    fetcher,
    accessToken,
    `query($login: String!) { user(login: $login) { id self { subscriptionBenefit { id } } channel {
      self { communityPoints { balance } }
      communityPointsSettings { isEnabled name image { ${IMAGE_FIELDS} }
        emoteVariants { isUnlockable emote { id token } modifications { emote { id token } modifier { id } } }
        automaticRewards { id type cost isEnabled isHiddenForSubs backgroundColor image { ${IMAGE_FIELDS} } defaultImage { ${IMAGE_FIELDS} } }
        customRewards { id title prompt cost isEnabled isPaused isInStock isSubOnly isUserInputRequired pricingType cooldownExpiresAt backgroundColor image { ${IMAGE_FIELDS} } defaultImage { ${IMAGE_FIELDS} } } } } } }`,
    { login },
    signal
  )
  const user = body?.data?.user
  const settings = user?.channel?.communityPointsSettings
  if (!isNumericId(user?.id) || settings?.isEnabled !== true) return null
  const subscribed = !!user.self?.subscriptionBenefit
  const emotes = parseUnlockableEmotes(settings.emoteVariants)

  /** @type {TwitchReward[]} */
  const rewards = []
  for (const reward of Array.isArray(settings.customRewards) ? settings.customRewards : []) {
    const cost = positiveInteger(reward?.cost)
    if (reward?.isEnabled !== true || reward.pricingType !== 'POINTS' || cost === null ||
      typeof reward.id !== 'string' || typeof reward.title !== 'string') continue
    const cooldownUntil = Date.parse(reward.cooldownExpiresAt)
    rewards.push({
      type: 'custom',
      id: reward.id,
      title: reward.title,
      prompt: typeof reward.prompt === 'string' ? reward.prompt : '',
      cost,
      needsText: reward.isUserInputRequired === true,
      needsEmote: false,
      image: rewardImage(reward.image) ?? rewardImage(reward.defaultImage),
      color: rewardColor(reward.backgroundColor),
      paused: reward.isPaused === true,
      soldOut: reward.isInStock === false,
      cooldownUntil: Number.isFinite(cooldownUntil) ? cooldownUntil : null,
      subOnly: reward.isSubOnly === true && !subscribed
    })
  }
  for (const reward of Array.isArray(settings.automaticRewards) ? settings.automaticRewards : []) {
    const cost = positiveInteger(reward?.cost)
    // Others, such as gigantified emotes, cost Bits.
    if (reward?.isEnabled !== true || cost === null || !Object.hasOwn(AUTOMATIC_REWARD_MUTATIONS, reward.type) ||
      (subscribed && reward.isHiddenForSubs === true)) continue
    // Without emotes to choose from, there is nothing to redeem.
    if (reward.type === 'CHOSEN_SUB_EMOTE_UNLOCK' && emotes.length === 0) continue
    if (reward.type === 'CHOSEN_MODIFIED_SUB_EMOTE_UNLOCK' && !emotes.some(emote => emote.modifications.length > 0)) continue
    rewards.push({
      type: reward.type,
      id: reward.type,
      title: '',
      prompt: '',
      cost,
      needsText: TEXT_AUTOMATIC_REWARDS.has(reward.type),
      needsEmote: EMOTE_AUTOMATIC_REWARDS.has(reward.type),
      image: rewardImage(reward.image) ?? rewardImage(reward.defaultImage),
      color: rewardColor(reward.backgroundColor),
      paused: false,
      soldOut: false,
      cooldownUntil: null,
      subOnly: false
    })
  }
  rewards.sort((a, b) => a.cost - b.cost)

  const balance = user.channel.self?.communityPoints?.balance
  return {
    channelId: user.id,
    balance: Number.isSafeInteger(balance) && balance > 0 ? balance : 0,
    pointsName: typeof settings.name === 'string' ? settings.name.trim() : '',
    pointsImage: rewardImage(settings.image),
    rewards,
    emotes
  }
}

/**
 * Spends channel points on a reward.
 * @param {Fetcher} fetcher
 * @param {string} accessToken
 * @param {string} channelId
 * @param {TwitchReward} reward as last loaded, which Twitch checks against the current one
 * @param {{ text?: string, emoteId?: string }} [choice] what the viewer wrote, and the emote
 *   they chose, for rewards that need them
 * @returns {Promise<{ emote: string | null }>} the random emote it unlocked
 * @throws {TwitchRewardError} when Twitch refused it
 */
export async function redeemTwitchReward(fetcher, accessToken, channelId, reward, { text = '', emoteId = '' } = {}) {
  // Twitch's website sends these without hyphens. They keep a retry from spending twice.
  const transactionID = crypto.randomUUID().replaceAll('-', '')
  const textInput = reward.needsText ? text.trim() : ''
  if (reward.needsText && textInput === '') throw new Error('The reward needs a message')
  if (reward.needsEmote && emoteId === '') throw new Error('The reward needs an emote')
  let field
  let query
  let input
  if (reward.type === 'custom') {
    field = 'redeemCommunityPointsCustomReward'
    query = `mutation($input: RedeemCommunityPointsCustomRewardInput!) { ${field}(input: $input) { error { code } redemption { id } } }`
    input = {
      channelID: channelId,
      rewardID: reward.id,
      cost: reward.cost,
      title: reward.title,
      prompt: reward.prompt || null,
      textInput: textInput || null,
      transactionID
    }
  } else {
    field = AUTOMATIC_REWARD_MUTATIONS[reward.type]
    const inputType = `${field[0].toUpperCase()}${field.slice(1)}Input`
    const emote = reward.type === 'RANDOM_SUB_EMOTE_UNLOCK' ? 'emote { token }' : ''
    query = `mutation($input: ${inputType}!) { ${field}(input: $input) { error { code } ${emote} } }`
    input = {
      channelID: channelId,
      cost: reward.cost,
      transactionID,
      ...(reward.needsText ? { message: textInput } : {}),
      ...(reward.needsEmote ? { emoteID: emoteId } : {})
    }
  }
  const body = await postGql(fetcher, accessToken, query, { input })
  const result = body?.data?.[field]
  const code = result?.error?.code
  if (typeof code === 'string' && code !== '') throw new TwitchRewardError(code)
  if (body?.errors?.length || !result || (reward.type === 'custom' && !result.redemption)) {
    throw new Error('Twitch did not confirm the redemption')
  }
  const emote = result.emote?.token
  return { emote: typeof emote === 'string' && emote !== '' ? emote : null }
}

/**
 * Ends a sign-in at Twitch.
 * @param {Fetcher} fetcher
 * @param {string} accessToken
 * @returns {Promise<boolean>} whether Twitch confirmed it
 */
export async function revokeTwitchToken(fetcher, accessToken) {
  const response = await postForm(fetcher, 'revoke', { client_id: TWITCH_TV_CLIENT_ID, token: accessToken })
  return response.ok
}
