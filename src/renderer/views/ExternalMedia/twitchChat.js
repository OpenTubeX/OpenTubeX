import { getTwitchReplayEmotes, parseTwitchEmotesTag } from './twitchEmotes.js'
import { getTwitchReplayBadges, parseTwitchBadgesTag } from './twitchBadges.js'
import { postGql } from '../../../twitchAccount.js'
import { parseChannel } from '../../../twitchFollows.js'

export function getTwitchChatTarget(value, isLive) {
  try {
    const url = new URL(value)
    if (!['twitch.tv', 'www.twitch.tv', 'm.twitch.tv'].includes(url.hostname.toLowerCase())) return null
    const parts = url.pathname.split('/').filter(Boolean)
    if (parts[0] === 'videos' && /^\d+$/.test(parts[1]) && parts.length === 2) {
      return { type: 'replay', id: parts[1] }
    }
    if (isLive && parts.length === 1 && /^[a-z\d_]{3,25}$/i.test(parts[0])) {
      return { type: 'live', id: parts[0].toLowerCase() }
    }
  } catch { /* A non-Twitch URL has no chat. */ }
  return null
}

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

export function parseTwitchIrcMessage(line) {
  const match = /^(?:@([^ ]+) )?:([^ ]+) PRIVMSG #[^ ]+ :(.*)$/.exec(line)
  if (!match) return null
  const tags = parseTags(match[1])
  const login = match[2].split('!')[0].toLowerCase()
  const name = unescapeTwitchTag(tags['display-name']) || login
  const reply = parseReply(tags)
  // In a shared chat, every message names the channel it was sent in, which
  // can be one of the other channels that share the chat.
  const sourceRoomId = ROOM_ID.test(tags['source-room-id'] ?? '') ? tags['source-room-id'] : null
  const foreign = sourceRoomId !== null && sourceRoomId !== tags['room-id']
  return {
    id: tags.id || `${tags['tmi-sent-ts']}-${name}-${match[3]}`,
    login,
    name,
    text: match[3],
    ...(reply ? { reply } : {}),
    ...(sourceRoomId === null ? {} : { sourceRoomId }),
    // Copies of a message in the other channels have IDs of their own, unlike the original.
    ...(foreign && tags['source-id'] ? { sourceId: tags['source-id'] } : {}),
    color: /^#[\da-f]{6}$/i.test(tags.color ?? '') ? tags.color : '',
    timestamp: Number(tags['tmi-sent-ts']) || Date.now(),
    emotes: parseTwitchEmotesTag(tags.emotes),
    // Like on Twitch, the badges are those of the channel the message was sent in.
    badges: parseTwitchBadgesTag(foreign ? tags['source-badges'] : tags.badges)
  }
}

const ROOM_ID = /^\d{1,20}$/

/**
 * @typedef {{ type: 'message', id: string } | { type: 'user', login: string } | { type: 'all' }} TwitchChatRemoval
 * A message a moderator deleted, the messages of a user they banned or timed
 * out, or the whole chat they cleared.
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
  const cleared = /^(?:@[^ ]+ )?:[^ ]+ CLEARCHAT #[^ ]+(?: :(\w+))?$/.exec(line)
  if (!cleared) return null
  return cleared[1] ? { type: 'user', login: cleared[1].toLowerCase() } : { type: 'all' }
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
