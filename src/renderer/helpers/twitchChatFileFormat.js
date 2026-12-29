// @ts-check
import { TWITCH_ID_PATTERN, isTwitchLogin } from '../../twitchUrls.js'
import { getTwitchReplayBadges } from '../views/ExternalMedia/twitchBadges.js'
import { getTwitchReplayEmotes } from '../views/ExternalMedia/twitchEmotes.js'

/**
 * Reads the saved chat of a Twitch VOD: the JSON files of TwitchDownloader
 * (https://github.com/lay295/TwitchDownloader), which
 * src/ytDlpPlugins/opentubex_twitch_chat.py also writes for the app's own
 * downloads. The messages are the same as those of an online replay.
 *
 * @typedef {'twitch' | 'badges' | 'bttv' | 'ffz' | '7tv'} ChatImageService
 * @typedef {object} ChatMessage
 * @property {string} id
 * @property {string} login
 * @property {string} name
 * @property {string} text
 * @property {string} color
 * @property {number} offset seconds from the start of the VOD
 * @property {import('../views/ExternalMedia/twitchEmotes.js').TwitchEmoteRange[]} emotes
 * @property {string[]} badges
 *
 * @typedef {object} ChatVideo
 * @property {string | null} id the VOD's, also for a chat of a part or clip of it
 * @property {string | null} title
 * @property {string | null} description
 * @property {string | null} category
 * @property {number | null} createdAt in ms since the epoch
 * @property {number | null} viewCount
 * @property {number} start the second of the VOD that the chat starts at, above 0 for a part of it
 * @property {number | null} end
 * @property {number | null} length the VOD's
 * @property {{ start_time: number, end_time: number, title: string }[]} chapters
 * @property {string | null} channelId
 * @property {string | null} channelLogin
 * @property {string | null} channelName
 *
 * @typedef {object} ChatImages
 * @property {ChatImageService[]} services whose images the file holds, so they needn't load
 * @property {[string, Blob][]} twitch the images of Twitch's emotes by ID
 * @property {{ name: string, image: Blob, zeroWidth: boolean, provider?: string }[]} thirdParty
 *   TwitchDownloader doesn't say whose emotes they are
 * @property {{ key: string, title: string, image: Blob }[]} badges
 *
 * @typedef {{ video: ChatVideo, messages: ChatMessage[], images: ChatImages }} ChatFile
 */

/** @type {ChatImageService[]} */
const SERVICES = ['twitch', 'badges', 'bttv', 'ffz', '7tv']
const GZIP_MAGIC = [0x1f, 0x8b]

/** @param {unknown} value */
const text = value => typeof value === 'string' && value.trim() !== '' ? value : null
/** @param {unknown} value */
const number = value => typeof value === 'number' && Number.isFinite(value) ? value : null
/**
 * @param {unknown} value
 * @returns {any[]}
 */
const list = value => Array.isArray(value) ? value : []

/**
 * @param {ArrayBuffer} buffer the file, which TwitchDownloader can compress
 * @returns {Promise<ChatFile>}
 * @throws when it isn't the chat of a Twitch VOD
 */
export async function parseTwitchChatFile(buffer) {
  const bytes = new Uint8Array(buffer)
  const json = bytes[0] === GZIP_MAGIC[0] && bytes[1] === GZIP_MAGIC[1]
    ? await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text()
    : new TextDecoder().decode(bytes)
  const root = JSON.parse(json)
  if (!root || typeof root !== 'object' || !Array.isArray(root.comments)) throw new Error('Not a Twitch chat')
  const messages = root.comments.flatMap(parseComment).sort((a, b) => a.offset - b.offset)
  return { video: parseVideo(root), messages, images: parseImages(root.embeddedData ?? root.emotes) }
}

/**
 * @param {any} comment
 * @returns {ChatMessage[]} empty for an invalid one
 */
function parseComment(comment) {
  const id = text(comment?._id)
  const offset = number(comment?.content_offset_seconds)
  if (id === null || offset === null) return []
  const message = comment.message ?? {}
  const fragments = list(message.fragments).map(fragment => ({
    text: typeof fragment?.text === 'string' ? fragment.text : '',
    emote: fragment?.emoticon ? { emoteID: String(fragment.emoticon.emoticon_id ?? '') } : null
  }))
  const color = message.user_color
  return [{
    id,
    login: (text(comment.commenter?.name) ?? '').toLowerCase(),
    name: text(comment.commenter?.display_name) ?? text(comment.commenter?.name) ?? '',
    text: fragments.length > 0 ? fragments.map(fragment => fragment.text).join('') : typeof message.body === 'string' ? message.body : '',
    color: typeof color === 'string' && /^#[\da-f]{6}$/i.test(color) ? color : '',
    offset,
    emotes: getTwitchReplayEmotes(fragments),
    badges: getTwitchReplayBadges(list(message.user_badges).map(badge => ({ setID: badge?._id, version: badge?.version })))
  }]
}

/**
 * @param {any} root
 * @returns {ChatVideo}
 */
function parseVideo({ video, streamer, comments }) {
  // Older versions only name the video and channel in each message
  const id = String(video?.id ?? comments[0]?.content_id ?? '')
  const channelId = String(streamer?.id || comments[0]?.channel_id || '')
  const login = streamer?.login ?? (isTwitchLogin(streamer?.name) ? streamer.name : null)
  const createdAt = Date.parse(video?.created_at ?? '')
  const start = Math.max(0, number(video?.start) ?? 0)
  const end = number(video?.end)
  const length = number(video?.length)
  return {
    id: TWITCH_ID_PATTERN.test(id) ? id : null,
    title: text(video?.title),
    description: text(video?.description),
    category: text(video?.game),
    // Missing dates are saved as the year 1
    createdAt: createdAt > 0 ? createdAt : null,
    viewCount: number(video?.viewCount) || null,
    start,
    end: end !== null && end > start ? end : null,
    length: length !== null && length > 0 ? length : null,
    chapters: list(video?.chapters).flatMap(chapter => {
      const from = number(chapter?.startMilliseconds)
      const duration = number(chapter?.lengthMilliseconds)
      const title = text(chapter?.gameDisplayName) ?? text(chapter?.description)
      return from === null || !duration || title === null ? [] : [{ start_time: from / 1000, end_time: (from + duration) / 1000, title }]
    }),
    channelId: TWITCH_ID_PATTERN.test(channelId) ? channelId : null,
    channelLogin: isTwitchLogin(login) ? login.toLowerCase() : null,
    channelName: text(streamer?.name)
  }
}

/**
 * @param {unknown} data as Base64
 * @returns {Blob | null}
 */
function parseImage(data) {
  if (typeof data !== 'string' || data === '') return null
  try {
    const decoded = atob(data)
    const bytes = new Uint8Array(decoded.length)
    for (let index = 0; index < decoded.length; index++) bytes[index] = decoded.charCodeAt(index)
    // Without a type, <img> reads it from the image and takes no SVG
    return new Blob([bytes])
  } catch {
    return null
  }
}

/**
 * @param {any} embedded
 * @returns {ChatImages}
 */
function parseImages(embedded) {
  /** @type {ChatImages['twitch']} */
  const twitch = list(embedded?.firstParty).flatMap(emote => {
    const image = parseImage(emote?.data)
    return image && emote.id ? [[String(emote.id), image]] : []
  })
  const thirdParty = list(embedded?.thirdParty).flatMap(emote => {
    const image = parseImage(emote?.data)
    const name = text(emote?.name)
    if (!image || name === null) return []
    return [{ name, image, zeroWidth: emote.isZeroWidth === true, ...(SERVICES.includes(emote.service) ? { provider: emote.service } : {}) }]
  })
  const badges = list(embedded?.twitchBadges).flatMap(badge => Object.entries(badge?.versions ?? {}).flatMap(([version, data]) => {
    // Older versions save the image itself
    const image = parseImage(typeof data === 'string' ? data : data?.bytes)
    const [key] = getTwitchReplayBadges([{ setID: badge.name, version }])
    return image && key ? [{ key, title: text(data?.title) ?? badge.name, image }] : []
  }))
  /** @type {ChatImageService[]} */
  const services = Array.isArray(embedded?.services)
    ? SERVICES.filter(service => embedded.services.includes(service))
    // TwitchDownloader saves the images of all of them or of none
    : [
        ...(twitch.length > 0 ? [SERVICES[0]] : []),
        ...(badges.length > 0 ? [SERVICES[1]] : []),
        ...(thirdParty.length > 0 ? SERVICES.slice(2) : [])
      ]
  return { services, twitch, thirdParty, badges }
}

/** How many messages a page of the replay has */
export const CHAT_PAGE_MESSAGES = 100
/** How many earlier messages show right away where playback starts or continues, like on Twitch */
const EARLIER_MESSAGES = 30

/**
 * A page of the replay.
 * @param {ChatMessage[]} messages
 * @param {number | { index: number }} position the second it starts at, or where the page before it ended
 * @returns {{ messages: ChatMessage[], next: { index: number } | null }}
 */
export function getChatPage(messages, position) {
  let index
  if (typeof position === 'number') {
    let low = 0
    let high = messages.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (messages[middle].offset < position) low = middle + 1
      else high = middle
    }
    index = Math.max(0, low - EARLIER_MESSAGES)
  } else {
    index = position.index
  }
  const end = index + CHAT_PAGE_MESSAGES
  return { messages: messages.slice(index, end), next: end < messages.length ? { index: end } : null }
}
