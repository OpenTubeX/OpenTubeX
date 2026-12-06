import { getTwitchReplayEmotes, parseTwitchEmotesTag } from './twitchEmotes.js'
import { getTwitchReplayBadges, parseTwitchBadgesTag } from './twitchBadges.js'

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
  return {
    id: tags.id || `${tags['tmi-sent-ts']}-${name}-${match[3]}`,
    login,
    name,
    text: match[3],
    ...(reply ? { reply } : {}),
    color: /^#[\da-f]{6}$/i.test(tags.color ?? '') ? tags.color : '',
    timestamp: Number(tags['tmi-sent-ts']) || Date.now(),
    emotes: parseTwitchEmotesTag(tags.emotes),
    badges: parseTwitchBadgesTag(tags.badges)
  }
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
 * adds and leaves out again, as the reply shows whom it answers.
 * @param {string} text
 * @param {TwitchChatReply} reply
 */
export function getReplyMentionLength(text, reply) {
  const match = /^@(\S+) /.exec(text)
  if (!match) return 0
  const name = match[1].toLowerCase()
  return name === reply.login || name === reply.name.toLowerCase() ? match[0].length : 0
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
