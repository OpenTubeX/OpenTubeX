// @ts-check
import { siteUrl } from './platforms/normalize.js'

/**
 * Twitch's addresses and IDs, which the main process and the renderer check
 * the same way.
 */

/** The hosts of Twitch's site, whose pages name channels and videos */
export const TWITCH_HOSTS = Object.freeze(['twitch.tv', 'www.twitch.tv', 'm.twitch.tv', 'go.twitch.tv'])
/** The hosts of Twitch's embedded player and of its clip pages, which name channels in their own ways */
export const TWITCH_EMBED_HOSTS = Object.freeze(['player.twitch.tv', 'clips.twitch.tv'])

/**
 * Twitch asks new accounts for logins of 4 to 25 characters, but older
 * accounts have shorter ones, which Twitch's API returns like the others.
 */
export const TWITCH_LOGIN_PATTERN = /^[a-zA-Z0-9_]{1,25}$/
/** The IDs of users and videos */
export const TWITCH_ID_PATTERN = /^\d{1,20}$/
export const TWITCH_STREAM_ID_PATTERN = /^[\w-]{1,40}$/

/**
 * Marks the page of a live stream that the desktop app opened in a background
 * tab on its own, see main/twitchLiveAutoplay.js. The page drops it once the
 * user opens the tab, which makes the tab the user's.
 */
export const TWITCH_LIVE_AUTOPLAY_QUERY = 'liveAutoplay'

/**
 * The master playlist of a stream or VOD, with the parameters yt-dlp requests,
 * so the qualities stay the same.
 * @param {string} path
 * @param {{ value?: unknown, signature?: unknown } | null | undefined} token
 * @param {Record<string, string>} [extra]
 * @returns {string | null} null without a valid access token
 */
export function twitchUsherUrl(path, token, extra = {}) {
  if (typeof token?.value !== 'string' || typeof token.signature !== 'string') return null
  return `https://usher.ttvnw.net/${path}.m3u8?${new URLSearchParams({
    allow_source: 'true',
    allow_audio_only: 'true',
    allow_spectre: 'true',
    ...extra,
    platform: 'web',
    player: 'twitchweb',
    supported_codecs: 'av1,h265,h264',
    playlist_include_framerate: 'true',
    sig: token.signature,
    token: token.value
  })}`
}

/** Twitch's category slugs, which name their pages */
export const TWITCH_CATEGORY_PATTERN = /^[a-z0-9][a-z0-9-]{0,99}$/

/**
 * First path segments of Twitch pages that aren't channels. Android leaves the
 * same paths to the browser, see TwitchChannelLinkActivity in AndroidManifest.xml.
 */
const RESERVED_PATHS = new Set([
  'activate', 'bits', 'broadcast', 'collections', 'directory', 'downloads', 'drops', 'embed', 'friends',
  'inventory', 'jobs', 'login', 'messages', 'moderator', 'p', 'popout', 'prime', 'search', 'settings', 'signup',
  'subscriptions', 'team', 'turbo', 'u', 'videos', 'wallet'
])

/**
 * @param {unknown} value
 * @returns {value is string}
 */
export function isTwitchLogin(value) {
  return typeof value === 'string' && TWITCH_LOGIN_PATTERN.test(value)
}

/**
 * The login of a channel from its name or the address of one of its pages.
 * @param {unknown} input
 * @returns {string | null}
 */
export function parseTwitchChannelLogin(input) {
  if (typeof input !== 'string') return null
  const text = input.trim().replace(/^@/, '')
  if (isTwitchLogin(text)) return text.toLowerCase()
  const login = siteUrl(text, TWITCH_HOSTS, { bareHost: true })?.pathname.split('/')[1] ?? ''
  return isTwitchLogin(login) && !RESERVED_PATHS.has(login.toLowerCase()) ? login.toLowerCase() : null
}

/**
 * Whether an address on Twitch's site names neither a channel nor a video or
 * clip, such as one of Twitch's own pages.
 * @param {unknown} value
 */
export function isTwitchSitePage(value) {
  const url = siteUrl(value, TWITCH_HOSTS)
  return !!url && !parseTwitchChannelLogin(url.href) && !/^\/videos\/[^/]+\/?$/.test(url.pathname)
}

/**
 * @param {string} login
 */
export function getTwitchChannelUrl(login) {
  return `https://www.twitch.tv/${login}`
}

/**
 * The ID of the video a Twitch video page shows.
 * @param {unknown} value
 * @returns {string | null}
 */
export function parseTwitchVodId(value) {
  const url = siteUrl(value, TWITCH_HOSTS)
  return url ? /^\/videos\/(\d{1,20})\/?$/.exec(url.pathname)?.[1] ?? null : null
}

/**
 * The chat of a Twitch page: the replay of a video's, or the chat of a
 * channel that is live.
 * @param {unknown} value
 * @param {boolean} isLive whether the page shows a live stream
 * @returns {{ type: 'replay' | 'live', id: string } | null}
 */
export function getTwitchChatTarget(value, isLive) {
  const videoId = parseTwitchVodId(value)
  if (videoId) return { type: 'replay', id: videoId }
  const parts = siteUrl(value, TWITCH_HOSTS)?.pathname.split('/').filter(Boolean) ?? []
  return isLive && parts.length === 1 && isTwitchLogin(parts[0]) && !RESERVED_PATHS.has(parts[0].toLowerCase())
    ? { type: 'live', id: parts[0].toLowerCase() }
    : null
}

/**
 * Whether a host serves Twitch's recordings and their previews.
 * @param {string} hostname
 */
export function isTwitchMediaHost(hostname) {
  return /(?:^|\.)(?:cloudfront\.net|jtvnw\.net|ttvnw\.net|twitch\.tv)$/.test(hostname)
}
