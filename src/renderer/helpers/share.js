import { isYtDlpMediaUrl } from '../../ytDlpMediaUrl.js'
import { DOWNLOADED_MEDIA_MIME_TYPES } from '../../constants.js'
import { peerTubeYtDlpUrl } from '../../platforms/peertube.js'
import { findPlatformByHost } from '../../platforms/routes.js'

/**
 * @param {string} currentInvidiousInstanceUrl
 * @param {string} videoId
 * @param {string} [playlistId]
 * @returns {string}
 */
export function getInvidiousVideoUrl(currentInvidiousInstanceUrl, videoId, playlistId = '') {
  let videoUrl = `${currentInvidiousInstanceUrl}/watch?v=${videoId}`

  if (playlistId) {
    videoUrl += `&list=${playlistId}`
  }

  return videoUrl
}

/**
 * @param {string} videoId
 * @param {string} [playlistId]
 * @returns {string}
 */
export function getYoutubeVideoShareUrl(videoId, playlistId = '') {
  const videoUrl = `https://youtu.be/${videoId}`

  if (playlistId) {
    return `${videoUrl}?list=${playlistId}`
  }

  return videoUrl
}

/**
 * @param {string} videoId
 * @param {string} commentId
 * @returns {string}
 */
export function getYoutubeVideoCommentUrl(videoId, commentId) {
  const url = new URL('https://www.youtube.com/watch')
  url.searchParams.set('v', videoId)
  url.searchParams.set('lc', commentId)

  return url.toString()
}

/**
 * @param {string} postId
 * @param {string} commentId
 * @returns {string}
 */
export function getYoutubeCommunityPostCommentUrl(postId, commentId) {
  const url = new URL(`https://www.youtube.com/post/${postId}`)
  url.searchParams.set('lc', commentId)

  return url.toString()
}

/**
 * @param {string | null | undefined} route
 * @returns {boolean}
 */
export function isShareableOpenTubeXRoute(route) {
  if (!route) {
    return false
  }

  return ['/channel', '/watch', '/hashtag', '/post'].some(p => route.startsWith(p)) ||
    (route.startsWith('/playlist') && !/playlistType=user/.test(route)) ||
    // Searches of other platforms have no YouTube or Invidious address
    (route.startsWith('/search/') && new URLSearchParams(route.split('?')[1]).get('platform') === 'youtube')
}

/**
 * The address of the media from another site that an `/external-media` route plays.
 * @param {string | null | undefined} route
 * @returns {string | null}
 */
export function getExternalMediaRouteUrl(route) {
  if (!route?.startsWith('/external-media?')) return null

  const url = new URLSearchParams(route.slice(route.indexOf('?') + 1).split('#')[0]).get('url')
  return isYtDlpMediaUrl(url) ? url : null
}

/**
 * The link to copy for a tab's route: its YouTube address, or the address of
 * media from another site.
 * @param {string | null | undefined} route
 * @returns {{ url: string, isYouTube: boolean } | null}
 */
export function getTabShareLink(route) {
  if (isShareableOpenTubeXRoute(route)) {
    const url = transformOpenTubeXRouteUrl(route, true)
    return url ? { url, isYouTube: true } : null
  }

  const url = getExternalMediaRouteUrl(route)
  return url ? { url, isYouTube: false } : null
}

// The channel sections of the app's channel tabs. Other tabs link the channel itself.
const YOUTUBE_CHANNEL_SECTIONS = new Map([
  ['videos', 'videos'], ['shorts', 'shorts'], ['live', 'streams'], ['playlists', 'playlists'], ['podcasts', 'podcasts'],
  ['courses', 'courses'], ['releases', 'releases'], ['community', 'community'], ['about', 'about']
])
const INVIDIOUS_CHANNEL_SECTIONS = new Map([
  ['videos', 'videos'], ['shorts', 'shorts'], ['live', 'streams'], ['playlists', 'playlists'], ['podcasts', 'podcasts'],
  ['releases', 'releases'], ['community', 'community']
])

/**
 * @param {string} routeWithQuery
 * @param {boolean} toYouTube
 * @returns {string | undefined}
 */
export function transformOpenTubeXRouteUrl(routeWithQuery, toYouTube) {
  const origin = toYouTube
    ? 'https://www.youtube.com'
    : 'https://redirect.invidious.io'
  const [path, query] = routeWithQuery.split('?')
  const [route, id] = path.split('/').filter(p => p)

  switch (route) {
    case 'playlist':
      return `${origin}/playlist?list=${id}`
    case 'channel': {
      // Handles and custom names, whose ID the channel page resolves
      const channelUrl = new URLSearchParams(query).get('url')
      const tab = path.split('/').filter(p => p)[2]
      const section = (toYouTube ? YOUTUBE_CHANNEL_SECTIONS : INVIDIOUS_CHANNEL_SECTIONS).get(tab)
      if (channelUrl?.startsWith('https://www.youtube.com/')) {
        if (toYouTube) return channelUrl
        // Invidious names some sections differently, so only the channel part stays
        const channelPath = new URL(channelUrl).pathname.match(/^\/(?:@[^/]+|(?:c|user)\/[^/]+)/)?.[0] ?? new URL(channelUrl).pathname
        return `${origin}${channelPath}${section ? `/${section}` : ''}`
      }
      return `${origin}/channel/${id}${section ? `/${section}` : ''}`
    }
    case 'hashtag':
      return `${origin}/hashtag/${id}`
    case 'search': {
      let searchQuery = id
      try {
        // Malformed escapes stay as the route has them
        searchQuery = encodeURIComponent(decodeURIComponent(id))
      } catch {}
      return toYouTube ? `${origin}/results?search_query=${searchQuery}` : `${origin}/search?q=${searchQuery}`
    }
    case 'watch': {
      let url

      if (toYouTube) {
        url = new URL(`https://youtu.be/${id}`)
      } else {
        url = new URL(`https://redirect.invidious.io/watch?v=${id}`)
      }

      if (query) {
        const params = new URLSearchParams(query)
        const newParams = new URLSearchParams(url.search)
        let hasParams = false

        if (params.has('playlistId') && params.get('playlistType') !== 'user') {
          newParams.set('list', params.get('playlistId'))
          hasParams = true
        }

        if (params.has('timestamp')) {
          newParams.set('t', params.get('timestamp'))
          hasParams = true
        }

        if (hasParams) {
          url.search = newParams.toString()
        }
      }

      return url.toString()
    }
    case 'post': {
      if (toYouTube) {
        return `${origin}/post/${id}`
      }

      if (query) {
        const authorId = new URLSearchParams(query).get('authorId')

        if (authorId) {
          return `${origin}/post/${id}?ucid=${authorId}`
        }
      }

      return `${origin}/post/${id}`
    }
  }
}

/** @param {number} seconds as `1h2m3s`, leaving out leading units that are zero */
function unitTime(seconds) {
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor(seconds / 60) % 60
  const rest = seconds % 60
  if (hours > 0) return `${hours}h${minutes}m${rest}s`
  return minutes > 0 ? `${minutes}m${rest}s` : `${rest}s`
}

/** @param {number} seconds as `1:02:03` or `2:03` */
function clockTime(seconds) {
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor(seconds / 60) % 60
  const rest = String(seconds % 60).padStart(2, '0')
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`
}

/**
 * @typedef {{ name: string, fragment?: true, format?: (seconds: number) => string }} TimestampFormat
 * how a site's links name a moment: the query parameter or, with `fragment`,
 * the fragment parameter, and its value, seconds unless `format` says otherwise
 */

/** @type {Record<string, TimestampFormat>} */
const PLATFORM_TIMESTAMP_FORMATS = {
  twitch: { name: 't', format: unitTime },
  soundcloud: { name: 't', fragment: true, format: clockTime },
  rumble: { name: 'start' },
  dailymotion: { name: 'start' },
  mediaccc: { name: 't', fragment: true },
  peertube: { name: 'start' }
}

/** YouTube's, which Odysee, Bilibili and many other sites also take */
const DEFAULT_TIMESTAMP_FORMAT = { name: 't' }

/**
 * @param {string} url
 * @returns {TimestampFormat | null} null for the sites whose format isn't known
 */
function getKnownTimestampFormat(url) {
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  const platform = findPlatformByHost(parsed.hostname.toLowerCase())?.id ?? (peerTubeYtDlpUrl(url) ? 'peertube' : null)
  if (platform !== null) return Object.hasOwn(PLATFORM_TIMESTAMP_FORMATS, platform) ? PLATFORM_TIMESTAMP_FORMATS[platform] : DEFAULT_TIMESTAMP_FORMAT
  // Media files, such as podcast episodes, take a media fragment
  const extension = parsed.pathname.match(/\.(\w+)$/)?.[1]?.toLowerCase()
  if (extension !== undefined && Object.hasOwn(DOWNLOADED_MEDIA_MIME_TYPES, extension)) return { name: 't', fragment: true }
  return null
}

/**
 * @param {string} url
 * @returns {TimestampFormat}
 */
function getTimestampFormat(url) {
  return getKnownTimestampFormat(url) ?? DEFAULT_TIMESTAMP_FORMAT
}

/**
 * Reads a time the way sites write it: as seconds, `1h2m3s`, or `1:02:03`.
 * Media fragments can also name an end, as in `10,20`, and the format, as in `npt:10`.
 * @param {string} value
 * @returns {number | null} in seconds
 */
function parseTimestamp(value) {
  const start = value.replace(/^npt:/, '').split(',')[0]
  if (/^\d+(\.\d+)?$/.test(start)) return Number(start)
  const units = start.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?$/)
  if (units && start !== '') return Number(units[1] ?? 0) * 3600 + Number(units[2] ?? 0) * 60 + Number(units[3] ?? 0)
  const clock = start.match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/)
  if (clock) return Number(clock[1] ?? 0) * 3600 + Number(clock[2]) * 60 + Number(clock[3])
  return null
}

/**
 * Removes the parameter from `&`-separated parameters and adds it with the value
 * @param {string} parameters
 * @param {string} name
 * @param {string} value
 */
function withParameter(parameters, name, value) {
  const others = parameters.split('&').filter(part => part !== '' && part !== name && !part.startsWith(`${name}=`))
  return [...others, `${name}=${value}`].join('&')
}

/**
 * The moment that a link names in the way its site does, see `appendTimestamp`,
 * and the link without it. Links of other sites keep their parameters, which
 * can mean something else there.
 * @param {string} url
 * @returns {{ url: string, seconds: number } | null} null when the link names no moment
 */
export function takeTimestamp(url) {
  const format = getKnownTimestampFormat(url)
  if (format === null) return null
  const { name, fragment: inFragment } = format
  const fragmentStart = url.indexOf('#')
  const baseUrl = fragmentStart === -1 ? url : url.slice(0, fragmentStart)
  const fragment = fragmentStart === -1 ? null : url.slice(fragmentStart + 1)
  const queryStart = baseUrl.indexOf('?')
  const path = queryStart === -1 ? baseUrl : baseUrl.slice(0, queryStart)
  const query = queryStart === -1 ? null : baseUrl.slice(queryStart + 1)

  const parts = (inFragment ? fragment : query)?.split('&') ?? []
  const part = parts.find(part => part.startsWith(`${name}=`))
  if (part === undefined) return null
  let value
  try {
    value = decodeURIComponent(part.slice(name.length + 1))
  } catch {
    return null
  }
  const seconds = parseTimestamp(value)
  if (seconds === null) return null

  // A link can repeat the parameter, which then names no other moment.
  const rest = parts.filter(other => !other.startsWith(`${name}=`)).join('&')
  const newQuery = inFragment ? query : rest
  const newFragment = inFragment ? rest : fragment
  return { url: `${path}${newQuery ? `?${newQuery}` : ''}${newFragment ? `#${newFragment}` : ''}`, seconds }
}

/**
 * Links to a moment of the video in the way its site does, replacing a time
 * the URL already has, such as the one of an external URL, so the link names only one.
 * @param {string} url
 * @param {number} timestamp in whole seconds
 * @returns {string}
 */
export function appendTimestamp(url, timestamp) {
  const { name, fragment: inFragment, format } = getTimestampFormat(url)
  const value = format ? format(timestamp) : String(timestamp)
  const fragmentStart = url.indexOf('#')
  const baseUrl = fragmentStart === -1 ? url : url.slice(0, fragmentStart)
  const fragment = fragmentStart === -1 ? '' : url.slice(fragmentStart + 1)
  if (inFragment) return `${baseUrl}#${withParameter(fragment, name, value)}`
  const queryStart = baseUrl.indexOf('?')
  const path = queryStart === -1 ? baseUrl : baseUrl.slice(0, queryStart)
  const query = queryStart === -1 ? '' : baseUrl.slice(queryStart + 1)
  return `${path}?${withParameter(query, name, value)}${fragmentStart === -1 ? '' : `#${fragment}`}`
}
