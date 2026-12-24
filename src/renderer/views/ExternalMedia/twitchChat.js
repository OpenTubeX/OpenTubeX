import { getTwitchReplayEmotes, parseTwitchEmotesTag } from './twitchEmotes.js'
import { getTwitchReplayBadges, parseTwitchBadgesTag } from './twitchBadges.js'
import { postGql } from '../../../twitchAccount.js'
import { parseChannel } from '../../../twitchFollows.js'

/**
 * Twitch's answers to the signed-in user's messages: USERSTATE confirms one
 * with its ID, and NOTICE explains one it refused, or a failed sign-in.
 * @param {string} line
 * @returns {{ command: 'USERSTATE' | 'NOTICE', tags: Record<string, string>, channel: string, text: string } | null}
 */
export function parseTwitchIrcCommand(line) {
  const match = /^(?:@([^ ]+) )?:[^ ]+ (USERSTATE|NOTICE) (\S+)(?: :(.*))?$/.exec(line)
  if (!match) return null
  return {
    command: /** @type {'USERSTATE' | 'NOTICE'} */ (match[2]),
    tags: parseTags(match[1]),
    channel: match[3],
    text: match[4] ?? ''
  }
}

/**
 * @typedef {'followersOnly' | 'followersOnlyFollowed' | 'subscribersOnly' | 'emoteOnly' | 'slowMode' | 'uniqueOnly'
 *   | 'duplicate' | 'rateLimited' | 'timedOut' | 'banned' | 'channelSuspended' | 'verifiedEmail' | 'verifiedPhone'
 *   | 'held' | 'rejected' | 'notInGoodStanding' | 'noPermission' | 'badCharacters' | 'unknownCommand'} TwitchChatNoticeType
 */

/** @type {Record<string, TwitchChatNoticeType>} */
const CHAT_NOTICE_TYPES = {
  msg_followersonly: 'followersOnly',
  msg_followersonly_zero: 'followersOnly',
  msg_followersonly_followed: 'followersOnlyFollowed',
  msg_subsonly: 'subscribersOnly',
  msg_emoteonly: 'emoteOnly',
  msg_slowmode: 'slowMode',
  msg_r9k: 'uniqueOnly',
  msg_duplicate: 'duplicate',
  msg_ratelimit: 'rateLimited',
  msg_timedout: 'timedOut',
  msg_banned: 'banned',
  msg_channel_suspended: 'channelSuspended',
  msg_verified_email: 'verifiedEmail',
  msg_requires_verified_phone_number: 'verifiedPhone',
  msg_rejected: 'held',
  msg_rejected_mandatory: 'rejected',
  msg_channel_blocked: 'notInGoodStanding',
  msg_suspended: 'noPermission',
  no_permission: 'noPermission',
  msg_bad_characters: 'badCharacters',
  unrecognized_cmd: 'unknownCommand'
}
/** The notices of a changed chat mode, which the chat's modes show already */
const MODE_CHANGE_NOTICES = new Set([
  'emote_only_on', 'emote_only_off', 'followers_on', 'followers_on_zero', 'followers_off',
  'slow_on', 'slow_off', 'subs_on', 'subs_off', 'r9k_on', 'r9k_off'
])
/** The notices that are only clear with the wait Twitch names in their English text */
const TIMED_NOTICES = new Set(['slowMode', 'timedOut'])
/** The units of how long followers-only chats need viewers to follow, in seconds; Twitch's months have 30 days */
const FOLLOW_UNITS = { second: 1, minute: 60, hour: 3600, day: 86400, week: 604800, month: 2592000 }

/**
 * How long the chat needs viewers to follow, from Twitch's English text such
 * as "This room is in 1 week, 2 days followers-only mode."
 * @param {string} text
 */
function followersOnlySeconds(text) {
  const required = /\bin (.+?) followers-only mode\b/.exec(text)?.[1] ?? ''
  let seconds = 0
  for (const [, count, unit] of required.matchAll(/\b(\d{1,9}) (second|minute|hour|day|week|month)s?\b/g)) {
    seconds += Number(count) * FOLLOW_UNITS[/** @type {keyof typeof FOLLOW_UNITS} */ (unit)]
  }
  return seconds > 0 ? seconds : undefined
}

/**
 * What a NOTICE of Twitch's chat says, for the chat to say it in the app's
 * language. Twitch words them in English only.
 * @param {string} id the notice's `msg-id`
 * @param {string} text Twitch's English text
 * @returns {{ type: TwitchChatNoticeType, seconds?: number } | { type: 'modeChange' } | { type: 'other' }}
 *   `seconds` is how long the user has to wait, or to follow. `other` notices show Twitch's text.
 */
export function parseTwitchChatNotice(id, text) {
  if (MODE_CHANGE_NOTICES.has(id)) return { type: 'modeChange' }
  const type = Object.hasOwn(CHAT_NOTICE_TYPES, id) ? CHAT_NOTICE_TYPES[id] : null
  if (type === null) return { type: 'other' }
  if (type === 'followersOnlyFollowed') {
    // The notice's own duration, since the chat's modes can change after it
    const seconds = followersOnlySeconds(text)
    return seconds === undefined ? { type: 'other' } : { type, seconds }
  }
  if (!TIMED_NOTICES.has(type)) return { type }
  const seconds = /\b(\d{1,9}) (?:more )?seconds?\b/.exec(text)?.[1]
  return seconds === undefined ? { type: 'other' } : { type, seconds: Number(seconds) }
}

/**
 * Who is in the chat, which Twitch tells channels with fewer than 1,000
 * chatters: the names when joining it (353), then who joins and leaves.
 * @param {string} line
 * @returns {{ left: boolean, logins: string[] } | null}
 */
export function parseTwitchMembership(line) {
  const names = /^:[^ ]+ 353 [^ ]+ [=*@] #[^ ]+ :(.*)$/.exec(line)
  if (names) return { left: false, logins: names[1].toLowerCase().split(' ').filter(Boolean) }
  const change = /^:(\w+)![^ ]+ (JOIN|PART) #[^ ]+$/.exec(line)
  return change ? { left: change[2] === 'PART', logins: [change[1].toLowerCase()] } : null
}

/**
 * @typedef {object} TwitchChatModes
 * @property {boolean} emoteOnly
 * @property {boolean} subscribersOnly
 * @property {boolean} uniqueMessages
 * @property {number} followersOnlyMinutes how long viewers must have followed to write, -1 when anyone can
 * @property {number} slowSeconds how long viewers wait between messages, 0 when they don't
 */

/**
 * The chat's modes, which limit who can write and what. Twitch sends all of
 * them when joining the chat, and later only the ones that changed.
 * @param {string} line
 * @returns {Partial<TwitchChatModes> | null}
 */
export function parseTwitchRoomState(line) {
  const match = /^@([^ ]+) :[^ ]+ ROOMSTATE #[^ ]+$/.exec(line)
  if (!match) return null
  const tags = parseTags(match[1])
  /** @type {Partial<TwitchChatModes>} */
  const modes = {}
  if ('emote-only' in tags) modes.emoteOnly = tags['emote-only'] === '1'
  if ('subs-only' in tags) modes.subscribersOnly = tags['subs-only'] === '1'
  if ('r9k' in tags) modes.uniqueMessages = tags.r9k === '1'
  if ('followers-only' in tags) modes.followersOnlyMinutes = parseCount(tags['followers-only'], -1)
  if ('slow' in tags) modes.slowSeconds = parseCount(tags.slow, 0)
  return modes
}

/**
 * @param {string} value
 * @param {number} fallback
 */
function parseCount(value, fallback) {
  return /^-?\d{1,9}$/.test(value) ? Math.max(Number(value), fallback) : fallback
}

/**
 * Whether only accounts with a verified email or phone number can write in a
 * channel's chat, which, unlike its other modes, Twitch's chat doesn't tell.
 * @param {(url: string, options: RequestInit) => Promise<Response>} fetcher
 * @param {string} accessToken
 * @param {string} login the channel's
 * @param {AbortSignal} [signal]
 */
export async function fetchTwitchVerifiedAccountsOnly(fetcher, accessToken, login, signal) {
  const body = await postGql(fetcher, accessToken, 'query($login: String!) { user(login: $login) { chatSettings { requireVerifiedAccount } } }', { login }, signal)
  return body?.data?.user?.chatSettings?.requireVerifiedAccount === true
}

/**
 * The language a channel streams in, as its broadcast settings name it, such
 * as `EN` or `PT_BR`.
 * @param {(url: string, options: RequestInit) => Promise<Response>} fetcher
 * @param {{ login: string } | { id: string }} channel the channel's login, or its ID, which is all a replay knows of it
 * @param {AbortSignal} [signal]
 * @returns {Promise<string>} a language tag, or an empty string for other languages and sign languages
 * @throws {Error} when Twitch returns an error instead
 */
export async function fetchTwitchBroadcasterLanguage(fetcher, channel, signal) {
  const body = await postGql(fetcher, null, 'query($id: ID, $login: String) { user(id: $id, login: $login) { broadcastSettings { language } } }', channel, signal)
  // A failed request must not pass for a channel without a language, so that it can be asked again
  if (body?.errors?.length || !body?.data) throw new Error('Twitch returned no broadcast settings')
  return parseTwitchLanguage(body?.data?.user?.broadcastSettings?.language)
}

/**
 * @param {unknown} language Twitch's name of a language, such as `PT_BR`
 * @returns {string} a language tag, such as `pt-BR`
 */
export function parseTwitchLanguage(language) {
  if (typeof language !== 'string' || !/^[A-Z]{2,3}(?:_[A-Z]{2,4})?$/.test(language) || language === 'ASL') return ''
  const [base, region] = language.split('_')
  return region ? `${base.toLowerCase()}-${region}` : base.toLowerCase()
}

/**
 * IRC message tags, whose values can contain `=`.
 * @param {string | undefined} raw
 * @returns {Record<string, string>}
 */
function parseTags(raw) {
  return Object.fromEntries((raw ?? '').split(';').filter(Boolean).map(tag => {
    const separator = tag.indexOf('=')
    return separator === -1 ? [tag, ''] : [tag.slice(0, separator), tag.slice(separator + 1)]
  }))
}

const TAG_ESCAPES = { ':': ';', s: ' ', '\\': '\\', r: '\r', n: '\n' }

/**
 * Tag values escape spaces, semicolons, backslashes and line breaks.
 * @param {string | undefined} value
 */
export function unescapeTwitchTag(value) {
  return (value ?? '').replaceAll(/\\(.?)/g, (_, character) => TAG_ESCAPES[character] ?? character)
}

/**
 * @typedef {{ id: string, login: string, name: string, text: string, threadId: string }} TwitchChatReply
 * The message a message replies to, and the first message of their thread.
 */

/**
 * @param {Record<string, string>} tags
 * @returns {TwitchChatReply | null}
 */
function parseReply(tags) {
  const id = tags['reply-parent-msg-id']
  const login = tags['reply-parent-user-login']?.toLowerCase()
  if (!id || !login) return null
  return {
    id,
    login,
    name: unescapeTwitchTag(tags['reply-parent-display-name']) || login,
    text: unescapeTwitchTag(tags['reply-parent-msg-body']),
    threadId: tags['reply-thread-parent-msg-id'] || id
  }
}

/**
 * What chat messages and notices tell about their sender and where they were sent.
 * @param {Record<string, string>} tags
 * @param {string} login
 * @param {string} text the sender's message, whose emotes the tags name
 */
function parseSender(tags, login, text) {
  const name = unescapeTwitchTag(tags['display-name']) || login
  // In a shared chat, every message names the channel it was sent in, which
  // can be one of the other channels that share the chat.
  const sourceRoomId = ROOM_ID.test(tags['source-room-id'] ?? '') ? tags['source-room-id'] : null
  const foreign = sourceRoomId !== null && sourceRoomId !== tags['room-id']
  const months = /(?:^|,)(?:subscriber|founder)\/(\d{1,4})(?:,|$)/.exec(foreign ? tags['source-badge-info'] ?? '' : tags['badge-info'] ?? '')
  return {
    id: tags.id || `${tags['tmi-sent-ts']}-${name}-${text}`,
    login,
    name,
    ...(sourceRoomId === null ? {} : { sourceRoomId }),
    // Copies of a message in the other channels have IDs of their own, unlike the original.
    ...(foreign && tags['source-id'] ? { sourceId: tags['source-id'] } : {}),
    color: /^#[\da-f]{6}$/i.test(tags.color ?? '') ? tags.color : '',
    timestamp: Number(tags['tmi-sent-ts']) || Date.now(),
    emotes: parseTwitchEmotesTag(tags.emotes),
    // Like on Twitch, the badges are those of the channel the message was sent in.
    badges: parseTwitchBadgesTag(foreign ? tags['source-badges'] : tags.badges),
    ...(months ? { subscriberMonths: Number(months[1]) } : {})
  }
}

/** `/me` messages, which IRC sends as CTCP actions, between two \u0001 */
// eslint-disable-next-line no-control-regex
const ACTION = /^\u0001ACTION (.*?)\u0001?$/

/**
 * @param {string} text what was typed, such as `/me waves`
 * @returns {{ text: string, action: boolean }} the text Twitch shows, and whether it is an action
 */
export function parseTwitchAction(text) {
  const match = /^\/me (.*)$/.exec(text)
  return match ? { text: match[1], action: true } : { text, action: false }
}

export function parseTwitchIrcMessage(line) {
  const match = /^(?:@([^ ]+) )?:([^ ]+) PRIVMSG #[^ ]+ :(.*)$/.exec(line)
  if (!match) return null
  const tags = parseTags(match[1])
  const login = match[2].split('!')[0].toLowerCase()
  const action = ACTION.exec(match[3])
  // The emote positions of an action count from its text.
  const text = action ? action[1] : match[3]
  const reply = parseReply(tags)
  const bits = /^\d{1,9}$/.test(tags.bits ?? '') ? Number(tags.bits) : 0
  const effect = tags['msg-id']
  const rewardId = /^[\w-]{1,64}$/.test(tags['custom-reward-id'] ?? '') ? tags['custom-reward-id'] : null
  const { id, name, ...sender } = parseSender(tags, login, text)
  return {
    id,
    login,
    name,
    text,
    ...(action ? { action: true } : {}),
    ...(reply ? { reply } : {}),
    ...sender,
    // Like on Twitch, a viewer's first message in the channel, and the messages they made stand out.
    ...(tags['first-msg'] === '1' ? { first: true } : {}),
    ...(effect === 'highlighted-message' ? { highlighted: true } : {}),
    ...(effect === 'gigantified-emote-message' ? { gigantified: true } : {}),
    ...(rewardId === null ? {} : { rewardId }),
    ...(bits > 0 ? { bits } : {})
  }
}

/**
 * @typedef {'1' | '2' | '3' | 'prime'} TwitchSubTier
 * @typedef {{ type: 'sub', tier: TwitchSubTier, months: number }
 *   | { type: 'subgift', tier: TwitchSubTier, recipient: string, giftId: string }
 *   | { type: 'submysterygift', tier: TwitchSubTier, count: number, giftId: string }
 *   | { type: 'raid', viewers: number }
 *   | { type: 'announcement', color: string }
 *   | { type: 'newchatter' }
 *   | { type: 'watchstreak', count: number }
 *   | { type: 'bitsbadge', bits: number }
 *   | { type: 'giftupgrade', gifter: string }
 *   | { type: 'primeupgrade', tier: TwitchSubTier }
 *   | { type: 'payforward', recipient: string }
 *   | { type: 'other' }} TwitchNoticeEvent
 * `gifter` is empty for anonymous gifts, and `recipient` for gifts to the community.
 * @typedef {TwitchNoticeEvent & { system: string }} TwitchNotice
 * What happened, and what Twitch's own chat says about it in English, for the events this doesn't name.
 */

/**
 * @param {string | undefined} plan `Prime`, `1000`, `2000`, or `3000`
 * @returns {TwitchSubTier}
 */
function parseSubTier(plan) {
  if (plan === 'Prime') return 'prime'
  return plan === '2000' ? '2' : plan === '3000' ? '3' : '1'
}

/**
 * @param {string | undefined} value
 */
function parseNoticeCount(value) {
  return /^\d{1,9}$/.test(value ?? '') ? Number(value) : 0
}

const ANNOUNCEMENT_COLORS = new Set(['PRIMARY', 'BLUE', 'GREEN', 'ORANGE', 'PURPLE'])

/**
 * @param {string} type the notice's `msg-id`
 * @param {Record<string, string>} tags
 * @returns {TwitchNoticeEvent}
 */
function parseNoticeEvent(type, tags) {
  const tier = parseSubTier(tags['msg-param-sub-plan'])
  switch (type) {
    case 'sub':
    case 'resub':
      return { type: 'sub', tier, months: parseNoticeCount(tags['msg-param-cumulative-months']) }
    case 'subgift':
    case 'anonsubgift':
      return {
        type: 'subgift',
        tier,
        recipient: unescapeTwitchTag(tags['msg-param-recipient-display-name']) || tags['msg-param-recipient-user-name'] || '',
        giftId: tags['msg-param-community-gift-id'] ?? ''
      }
    case 'submysterygift':
    case 'anonsubmysterygift':
      return { type: 'submysterygift', tier, count: parseNoticeCount(tags['msg-param-mass-gift-count']), giftId: tags['msg-param-community-gift-id'] ?? '' }
    case 'raid':
      return { type: 'raid', viewers: parseNoticeCount(tags['msg-param-viewerCount']) }
    case 'announcement': {
      const color = tags['msg-param-color']
      return { type: 'announcement', color: ANNOUNCEMENT_COLORS.has(color) ? color.toLowerCase() : 'primary' }
    }
    case 'ritual':
      return tags['msg-param-ritual-name'] === 'new_chatter' ? { type: 'newchatter' } : { type: 'other' }
    case 'viewermilestone':
      return tags['msg-param-category'] === 'watch-streak' ? { type: 'watchstreak', count: parseNoticeCount(tags['msg-param-value']) } : { type: 'other' }
    case 'bitsbadgetier':
      return { type: 'bitsbadge', bits: parseNoticeCount(tags['msg-param-threshold']) }
    case 'giftpaidupgrade':
      return { type: 'giftupgrade', gifter: unescapeTwitchTag(tags['msg-param-sender-name']) || tags['msg-param-sender-login'] || '' }
    case 'anongiftpaidupgrade':
      return { type: 'giftupgrade', gifter: '' }
    case 'primepaidupgrade':
      return { type: 'primeupgrade', tier }
    case 'communitypayforward':
      return { type: 'payforward', recipient: '' }
    case 'standardpayforward':
      return { type: 'payforward', recipient: unescapeTwitchTag(tags['msg-param-recipient-display-name']) || tags['msg-param-recipient-user-name'] || '' }
    default:
      return { type: 'other' }
  }
}

/**
 * Twitch's notices of subscriptions, gifts, raids, announcements, and other
 * events, with the message the viewer added, if any. In a shared chat, the
 * notices of the other channels come as `sharedchatnotice`, which names the
 * event in `source-msg-id`.
 * @param {string} line
 */
export function parseTwitchUserNotice(line) {
  const match = /^@([^ ]+) :[^ ]+ USERNOTICE #[^ ]+(?: :(.*))?$/.exec(line)
  if (!match) return null
  const tags = parseTags(match[1])
  const type = tags['msg-id'] === 'sharedchatnotice' ? tags['source-msg-id'] : tags['msg-id']
  if (!type) return null
  const login = (tags.login ?? '').toLowerCase()
  const action = ACTION.exec(match[2] ?? '')
  const text = action ? action[1] : match[2] ?? ''
  const event = parseNoticeEvent(type, tags)
  return {
    ...parseSender(tags, login, text),
    text,
    ...(action ? { action: true } : {}),
    notice: { ...event, system: unescapeTwitchTag(tags['system-msg']) }
  }
}

const ROOM_ID = /^\d{1,20}$/

/**
 * @typedef {{ type: 'message', id: string } | { type: 'user', login: string, duration: number | null, timestamp: number } | { type: 'all' }} TwitchChatRemoval
 * A message a moderator deleted, the messages of a user they banned or timed
 * out for `duration` seconds, or the whole chat they cleared.
 */

/**
 * @param {string} line
 * @returns {TwitchChatRemoval | null}
 */
export function parseTwitchChatRemoval(line) {
  const deleted = /^@([^ ]+) :[^ ]+ CLEARMSG #[^ ]+(?: :.*)?$/.exec(line)
  if (deleted) {
    const id = parseTags(deleted[1])['target-msg-id']
    return id ? { type: 'message', id } : null
  }
  const cleared = /^(?:@([^ ]+) )?:[^ ]+ CLEARCHAT #[^ ]+(?: :(\w+))?$/.exec(line)
  if (!cleared) return null
  if (!cleared[2]) return { type: 'all' }
  const tags = parseTags(cleared[1])
  return {
    type: 'user',
    login: cleared[2].toLowerCase(),
    // A ban has no end.
    duration: /^\d{1,9}$/.test(tags['ban-duration'] ?? '') ? Number(tags['ban-duration']) : null,
    timestamp: Number(tags['tmi-sent-ts']) || Date.now()
  }
}

/**
 * @typedef {object} TwitchSharedChatChannel
 * @property {string} id
 * @property {string} login
 * @property {string} name
 * @property {string} [avatar]
 * @property {number | null} viewers null when the channel is offline
 */

const SHARED_CHAT_QUERY = 'query($id: ID!) { sharedChatSession(channelID: $id) { status participants { status ' +
  'channel { owner { id login displayName profileImageURL(width: 70) stream { viewersCount } } } } } }'

/**
 * The channels that share their chat with a channel, including that channel,
 * or null when it shares its chat with none.
 * @param {(url: string, options: RequestInit) => Promise<Response>} fetcher
 * @param {string} channelId the channel's Twitch user ID
 * @param {AbortSignal} [signal]
 * @returns {Promise<TwitchSharedChatChannel[] | null>}
 */
export async function fetchTwitchSharedChat(fetcher, channelId, signal) {
  return parseTwitchSharedChat(await postGql(fetcher, null, SHARED_CHAT_QUERY, { id: channelId }, signal))
}

/**
 * @param {any} body Twitch's answer to the shared chat query
 * @returns {TwitchSharedChatChannel[] | null}
 */
export function parseTwitchSharedChat(body) {
  if (body?.errors?.length || !body?.data) throw new Error('Twitch returned no shared chat')
  const session = body.data.sharedChatSession
  if (session?.status !== 'ACTIVE' || !Array.isArray(session.participants)) return null
  const channels = session.participants.flatMap(participant => {
    // Channels that left the session no longer share their chat.
    if (participant?.status !== 'ACTIVE') return []
    const channel = parseChannel(participant.channel?.owner)
    if (!channel) return []
    const viewers = participant.channel.owner.stream?.viewersCount
    return [{ ...channel, viewers: Number.isSafeInteger(viewers) && viewers >= 0 ? viewers : null }]
  })
  // A chat shared with no other channel is not shared.
  return channels.length > 1 ? channels : null
}

/** @type {{ login: string, pattern: RegExp } | null} */
let mentionPattern = null

/**
 * Whether a message is meant for the account, as Twitch highlights them: it
 * replies to the account, or names it, with or without an @.
 * @param {{ login?: string, text: string, own?: boolean, reply?: TwitchChatReply }} message
 * @param {string | null | undefined} login the account's
 */
export function mentionsTwitchAccount(message, login) {
  if (!login || message.own || message.login === login) return false
  if (message.reply?.login === login) return true
  if (mentionPattern?.login !== login) {
    // Logins are letters, digits, and underscores.
    mentionPattern = { login, pattern: new RegExp(`(?<![\\p{L}\\p{N}_])@?${login.replaceAll(/\W/g, '')}(?![\\p{L}\\p{N}_])`, 'iu') }
  }
  return mentionPattern.pattern.test(message.text)
}

/**
 * The length of the @ mention that starts a reply, which Twitch's own chat
 * adds and leaves out again, as the reply shows whom it answers. In a shared
 * chat, Twitch adds another to the copies in the other channels.
 * @param {string} text
 * @param {TwitchChatReply} reply
 */
export function getReplyMentionLength(text, reply) {
  const pattern = /^@(\S+) /
  let length = 0
  for (let mentions = 0; mentions < 2; mentions++) {
    const match = pattern.exec(text.slice(length))
    const name = match?.[1].toLowerCase()
    if (name !== reply.login && name !== reply.name.toLowerCase()) break
    length += match[0].length
  }
  return length
}

/**
 * The channel's user ID, which Twitch names in each message, and when a
 * signed-in chat joins it.
 * @param {string} line
 * @returns {string | null}
 */
export function parseTwitchRoomId(line) {
  const match = /^@(?:[^ ]*;)?room-id=(\d{1,20})(?=[; ])[^ ]* :[^ ]+ (?:ROOMSTATE|PRIVMSG) #/.exec(line)
  return match ? match[1] : null
}

export function parseTwitchReplayPage(payload) {
  const comments = payload?.data?.video?.comments
  if (!comments || !Array.isArray(comments.edges)) throw new Error('Twitch chat replay is unavailable')
  const messages = comments.edges.flatMap(({ node }) => {
    if (!node?.id || !Number.isFinite(node.contentOffsetSeconds)) return []
    const fragments = Array.isArray(node.message?.fragments) ? node.message.fragments : []
    return [{
      id: node.id,
      login: typeof node.commenter?.login === 'string' ? node.commenter.login.toLowerCase() : '',
      name: node.commenter?.displayName || node.commenter?.login || '',
      text: fragments.map(fragment => fragment.text ?? '').join(''),
      color: /^#[\da-f]{6}$/i.test(node.message?.userColor ?? '') ? node.message.userColor : '',
      offset: node.contentOffsetSeconds,
      emotes: getTwitchReplayEmotes(fragments),
      badges: getTwitchReplayBadges(node.message?.userBadges)
    }]
  })
  const channelId = payload.data.video.creator?.id
  return {
    messages,
    channelId: typeof channelId === 'string' && /^\d{1,20}$/.test(channelId) ? channelId : null,
    cursor: comments.pageInfo?.hasNextPage ? comments.edges.at(-1)?.cursor ?? null : null
  }
}

const RECENT_MESSAGES_QUERY = 'query($login: String!) { channel(name: $login) { recentChatMessages { ' +
  'id sentAt deletedAt sourceChannel { id } sender { login displayName chatColor displayBadges { setID version } } ' +
  'content { text fragments { text content { __typename ... on Emote { id } } } } ' +
  'parentMessage { id sender { login displayName } content { text } } threadParentMessage { id } } } }'

/**
 * What was said in a channel's chat before it opened, oldest first, as
 * Twitch shows it to signed-in viewers.
 * @param {(url: string, options: RequestInit) => Promise<Response>} fetcher
 * @param {string} accessToken
 * @param {string} login the channel's
 * @param {AbortSignal} [signal]
 */
export async function fetchTwitchRecentMessages(fetcher, accessToken, login, signal) {
  return parseTwitchRecentMessages(await postGql(fetcher, accessToken, RECENT_MESSAGES_QUERY, { login }, signal))
}

/**
 * @param {any} body Twitch's answer to the recent messages query
 */
export function parseTwitchRecentMessages(body) {
  const nodes = body?.data?.channel?.recentChatMessages
  if (!Array.isArray(nodes)) throw new Error('Twitch returned no recent chat messages')
  return nodes.flatMap(node => {
    const login = node?.sender?.login
    const timestamp = Date.parse(node?.sentAt)
    // Moderators removed the deleted ones.
    if (typeof node?.id !== 'string' || !node.id || typeof login !== 'string' || !login || !Number.isFinite(timestamp) || node.deletedAt) return []
    const fragments = Array.isArray(node.content?.fragments) ? node.content.fragments : []
    const text = typeof node.content?.text === 'string' ? node.content.text : fragments.map(fragment => fragment?.text ?? '').join('')
    const parent = node.parentMessage
    const parentLogin = parent?.sender?.login
    const reply = typeof parent?.id === 'string' && parent.id && typeof parentLogin === 'string' && parentLogin
      ? {
          id: parent.id,
          login: parentLogin.toLowerCase(),
          name: parent.sender.displayName || parentLogin,
          text: typeof parent.content?.text === 'string' ? parent.content.text : '',
          threadId: typeof node.threadParentMessage?.id === 'string' && node.threadParentMessage.id ? node.threadParentMessage.id : parent.id
        }
      : null
    // In a shared chat, the recent messages are the originals, sent in any of its channels.
    const sourceRoomId = node.sourceChannel?.id
    return [{
      id: node.id,
      login: login.toLowerCase(),
      name: node.sender.displayName || login,
      text,
      ...(reply ? { reply } : {}),
      ...(typeof sourceRoomId === 'string' && ROOM_ID.test(sourceRoomId) ? { sourceRoomId } : {}),
      color: /^#[\da-f]{6}$/i.test(node.sender.chatColor ?? '') ? node.sender.chatColor : '',
      timestamp,
      emotes: getTwitchReplayEmotes(fragments.map(fragment => ({
        text: fragment?.text,
        emote: fragment?.content?.__typename === 'Emote' ? { emoteID: fragment.content.id } : null
      }))),
      badges: getTwitchReplayBadges(node.sender.displayBadges)
    }]
  }).sort((a, b) => a.timestamp - b.timestamp)
}

/**
 * @typedef {object} TwitchChatUser
 * @property {string} id
 * @property {string} login
 * @property {string} name
 * @property {string | null} avatar
 * @property {number | null} createdAt
 * @property {number | null} followedAt when they followed the channel, null when they don't, or Twitch doesn't tell
 */

const CHAT_USER_FIELDS = 'id login displayName createdAt profileImageURL(width: 70)'

/**
 * What the card of someone in the chat shows about them.
 * @param {(url: string, options: RequestInit) => Promise<Response>} fetcher
 * @param {string | null} accessToken
 * @param {string} login
 * @param {string | null} channelId the Twitch user ID of the channel whose follow it tells, null while it is unknown
 * @param {AbortSignal} [signal]
 */
export async function fetchTwitchChatUser(fetcher, accessToken, login, channelId, signal) {
  const query = channelId === null
    ? `query($login: String!) { user(login: $login) { ${CHAT_USER_FIELDS} } }`
    : `query($login: String!, $channel: ID!) { user(login: $login) { ${CHAT_USER_FIELDS} follow(targetID: $channel) { followedAt } } }`
  return parseTwitchChatUser(await postGql(fetcher, accessToken, query, channelId === null ? { login } : { login, channel: channelId }, signal))
}

/**
 * @param {any} body Twitch's answer to the chat user query
 * @returns {TwitchChatUser | null} null for accounts that no longer exist
 */
export function parseTwitchChatUser(body) {
  if (body?.errors?.length || !body?.data) throw new Error('Twitch returned no user')
  const user = body.data.user
  if (!user || !ROOM_ID.test(user.id ?? '') || typeof user.login !== 'string' || !/^\w{1,25}$/.test(user.login)) return null
  const time = value => {
    const parsed = typeof value === 'string' ? Date.parse(value) : Number.NaN
    return Number.isFinite(parsed) ? parsed : null
  }
  const avatar = typeof user.profileImageURL === 'string' && user.profileImageURL.startsWith('https://static-cdn.jtvnw.net/') ? user.profileImageURL : null
  return {
    id: user.id,
    login: user.login.toLowerCase(),
    name: typeof user.displayName === 'string' && user.displayName ? user.displayName : user.login,
    avatar,
    createdAt: time(user.createdAt),
    followedAt: time(user.follow?.followedAt)
  }
}

/**
 * The logins of the accounts the signed-in account blocked, whose messages
 * don't show, like on Twitch.
 * @param {(url: string, options: RequestInit) => Promise<Response>} fetcher
 * @param {string} accessToken
 * @param {AbortSignal} [signal]
 * @returns {Promise<Set<string>>}
 */
export async function fetchTwitchBlockedUsers(fetcher, accessToken, signal) {
  const body = await postGql(fetcher, accessToken, 'query { currentUser { blockedUsers { login } } }', {}, signal)
  const users = body?.data?.currentUser?.blockedUsers
  if (body?.errors?.length || !Array.isArray(users)) throw new Error('Twitch returned no blocked users')
  return new Set(users.flatMap(user => typeof user?.login === 'string' && user.login ? [user.login.toLowerCase()] : []))
}

/** The colors Twitch names, which viewers can also choose by name */
export const TWITCH_NAMED_COLORS = new Map([
  ['blue', '#0000FF'], ['blueviolet', '#8A2BE2'], ['cadetblue', '#5F9EA0'], ['chocolate', '#D2691E'], ['coral', '#FF7F50'],
  ['dodgerblue', '#1E90FF'], ['firebrick', '#B22222'], ['goldenrod', '#DAA520'], ['green', '#008000'], ['hotpink', '#FF69B4'],
  ['orangered', '#FF4500'], ['red', '#FF0000'], ['seagreen', '#2E8B57'], ['springgreen', '#00FF7F'], ['yellowgreen', '#9ACD32']
])

/**
 * @param {string} value a color Twitch names, or `#RRGGBB`
 * @returns {string | null} the color as `#RRGGBB`, null when it is none
 */
export function parseTwitchChatColor(value) {
  const named = TWITCH_NAMED_COLORS.get(value.toLowerCase())
  if (named) return named
  const hex = /^#?([\da-f]{6})$/i.exec(value)
  return hex ? `#${hex[1].toUpperCase()}` : null
}

/**
 * Changes the color of the account's name in chat, as the `/color` command
 * did before Twitch stopped taking commands in chat.
 * @param {(url: string, options: RequestInit) => Promise<Response>} fetcher
 * @param {string} accessToken
 * @param {string} color `#RRGGBB`
 * @returns {Promise<string>} the new color
 */
export async function setTwitchChatColor(fetcher, accessToken, color) {
  const body = await postGql(fetcher, accessToken, 'mutation($color: String!) { updateChatColor(input: { color: $color }) { user { chatColor } } }', { color })
  const updated = body?.data?.updateChatColor?.user?.chatColor
  if (body?.errors?.length || typeof updated !== 'string') throw new Error(body?.errors?.[0]?.message || 'Twitch did not change the color')
  return updated
}
