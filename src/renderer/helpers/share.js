import { isYtDlpMediaUrl } from '../../ytDlpArguments.js'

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

/**
 * Links to a moment of the video, replacing a time the URL already has, such
 * as the one of an external URL, so the link names only one.
 * @param {string} url
 * @param {number} timestamp
 * @returns {string}
 */
export function appendTimestamp(url, timestamp) {
  const fragmentStart = url.indexOf('#')
  const baseUrl = fragmentStart === -1 ? url : url.slice(0, fragmentStart)
  const fragment = fragmentStart === -1 ? '' : url.slice(fragmentStart)
  const queryStart = baseUrl.indexOf('?')
  const path = queryStart === -1 ? baseUrl : baseUrl.slice(0, queryStart)
  const parameters = queryStart === -1 ? [] : baseUrl.slice(queryStart + 1).split('&').filter(part => part !== '' && !/^t(=|$)/.test(part))
  return `${path}?${[...parameters, `t=${timestamp}`].join('&')}${fragment}`
}
