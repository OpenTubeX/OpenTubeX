import store from '../store/index'
import { videoLinkDownloadPrompt } from './contextMenuPrompts'
import {
  getExternalMediaLinkDetails,
  getExternalMediaLinkMenuItems,
  loadMediaLinkEntry,
  markMediaLinkAsWatched,
  quickBookmarkMenuItems,
  removeFromHistoryMenuItem,
  showHistoryUpdateFailed,
  unwatchMenuItem
} from './external-media-link-context-menu'
import { usesInvidiousInstance } from '../../apiBackends'
import { getPlatformChannelRoute } from '../../platforms/routes'
import { findEnabledPlatformChannel } from './enabledPlatforms'
import { getDataScope } from '../../datastores/handlers/dataScope.js'
import { canMarkHistoryEntryAsWatched, isHistoryEntryWatched } from './history'
import { saveVideoAsWatched } from './markAsWatched'
import { loadVideoDetails } from './videoDetails'
import { openElsewhereMenuItems } from './openElsewhereMenuItems'
import { getDeviceMenuItem } from './tab-device-menu'
import { downloadMenuItem } from './templateDownloads'
import {
  copyToClipboard,
  getCachedOembedTitle,
  getVideoParamsFromUrl,
  getVideoThumbnailUrl,
  openExternalLink,
  openInternalPath,
  showToast
} from './utils'
import { share } from '../platform/share'
import { supportsYtDlp } from './ytDlpCapabilities'
import { getLinkedCommentQuery, isVideoId } from '../../sharedUtils.js'

// The YouTube addresses that the app opens itself when clicked, see `handleLinkClick` in `App.vue`
const YOUTUBE_URL_PATTERN = /^https?:\/\/(?:(?:www\.|m\.)?youtube\.com|youtu\.be)\/(?!.*live_chat)/
// The channel page tabs of YouTube channel sections, like `getYoutubeUrlInfo` opens them
const CHANNEL_TABS = new Map([
  ['videos', 'videos'], ['shorts', 'shorts'], ['live', 'live'], ['streams', 'live'], ['playlists', 'playlists'],
  ['podcasts', 'podcasts'], ['courses', 'courses'], ['shows', 'shows'], ['releases', 'releases'],
  ['channels', 'about'], ['about', 'about'], ['community', 'community']
])

/**
 * The app's address for a link that the app opens itself when clicked: a
 * YouTube channel, playlist, hashtag, post or search, or a channel of another
 * platform, so that its menu offers the same commands as for links within the
 * app. Other links, and links to videos, which have menus of their own, keep
 * their own address.
 * @param {string} href
 * @returns {string}
 */
export function getAppLinkUrl(href) {
  const route = getAppLinkRoute(href)
  return route ? `${window.location.href.split('#')[0]}#${route}` : href
}

/**
 * @param {string} href
 * @returns {string | null}
 */
function getAppLinkRoute(href) {
  // Like `handleLinkClick` in `App.vue`, which opens these channels in the app
  const platformChannel = !YOUTUBE_URL_PATTERN.test(href) ? findEnabledPlatformChannel(href, { anyHost: false }) : null
  if (platformChannel) {
    const { path, query } = getPlatformChannelRoute(platformChannel.platform, platformChannel.id)
    return `${path}?${new URLSearchParams(query)}`
  }
  if (!YOUTUBE_URL_PATTERN.test(href)) return null

  const url = new URL(href)
  const [, channelId, handle, name, channelSection] =
    url.pathname.match(/^\/(?:channel\/(UC[\w-]{22})|(@[^/]+)|(?:c|user)\/([^/]+))(?:\/([^/]+))?\/?$/) ?? []
  // Community links with `lb` link a post, and other sections aren't channel tabs
  const channelTab = channelSection && !url.searchParams.has('lb') ? CHANNEL_TABS.get(channelSection) : undefined
  const hashtag = url.pathname.match(/^\/hashtag\/([^#&/?]+)\/?$/)?.[1]
  const postId = url.pathname.match(/^\/post\/([\w-]+)$/)?.[1]
  const showId = url.pathname.match(/^\/show\/VL([\w-]+)$/)?.[1]
  // Watch links with only a playlist play it, those with a video are video links
  const playlistId = /^\/(?:playlist|watch|embed\/videoseries)\/?$/.test(url.pathname) && !getVideoParamsFromUrl(href).videoId
    ? url.searchParams.get('list')
    : null
  const searchQuery = url.pathname === '/results' ? url.searchParams.get('search_query') : null
  if ((channelId || handle || name) && (!channelSection || channelTab)) {
    const tabPath = channelTab ? `/${channelTab}` : ''
    if (channelId) return `/channel/${channelId}${tabPath}`
    // Handles and custom names resolve to the channel's ID when the page opens, like `handleYoutubeLink` opens them
    const youTubeUrl = `https://www.youtube.com${url.pathname.replace(/\/$/, '')}`
    return `/channel/${handle ?? name}${tabPath}?${new URLSearchParams({ url: youTubeUrl })}`
  } else if (showId) {
    // The playlist page lists a show's seasons, and opens the season a link names
    const season = url.searchParams.get('season')
    return `/playlist/${showId}?${new URLSearchParams({ show: '1', ...(season ? { season } : {}) })}`
  } else if (playlistId && /^[\w-]+$/.test(playlistId)) {
    return `/playlist/${playlistId}`
  } else if (hashtag) {
    return `/hashtag/${hashtag}`
  } else if (postId) {
    const authorId = url.searchParams.get('ucid')
    const query = new URLSearchParams({ ...(authorId ? { authorId } : {}), ...getLinkedCommentQuery(url) }).toString()
    return `/post/${postId}${query ? `?${query}` : ''}`
  } else if (searchQuery?.trim()) {
    // They search YouTube, whichever platform the search page last searched
    return `/search/${encodeURIComponent(searchQuery)}?platform=youtube`
  }
  return null
}

/**
 * @typedef VideoLink
 * @property {string} videoId
 * @property {string} title the video's title, or an empty string if the link doesn't show it
 * @property {string | null} [avatar] the creator avatar the link shows, for the tab it opens
 * @property {Record<string, string>} query the Watch page's query, e.g. a timestamp or playlist
 */

/**
 * The video that a link opens: a YouTube video address, as descriptions and
 * comments link them, or a Watch page of the app outside a video card. Links
 * to the media page, such as notifications of feed items, open media from
 * other sites, which has commands of its own.
 * @param {HTMLAnchorElement} link
 * @returns {VideoLink | import('./external-media-link-context-menu').ExternalMediaLink | null}
 */
export function getVideoLinkDetails(link) {
  // Timestamps seek in the current video, and cards have menus of their own
  if (link.matches('[data-time]') || link.closest('.ft-list-item')) return null

  const appUrl = window.location.href.split('#')[0]
  const [linkBase, linkRoute = ''] = link.href.split('#')
  if (linkBase === appUrl) {
    const media = getExternalMediaLinkDetails(link, linkRoute)
    if (media) return media
  }
  let videoId = null
  const query = {}
  if (linkBase === appUrl && linkRoute.startsWith('/watch/')) {
    const url = new URL(linkRoute, 'https://app.invalid')
    // Not decoded, since IDs have no escapes and malformed ones would throw
    videoId = url.pathname.slice('/watch/'.length)
    Object.assign(query, Object.fromEntries(url.searchParams))
  } else if (YOUTUBE_URL_PATTERN.test(link.href)) {
    const params = getVideoParamsFromUrl(link.href)
    videoId = params.videoId
    // Like `handleYoutubeLink` in `App.vue`
    if (params.isShort) query.short = 'true'
    if (params.timestamp) query.timestamp = String(params.timestamp)
    if (params.playlistId) query.playlistId = params.playlistId
    if (params.commentId) query.commentId = params.commentId
  }
  if (!isVideoId(videoId)) return null

  // Description links shown with an icon show the video's title instead of its address
  const title = link.dataset.tabTitle?.trim() ||
    (link.hasAttribute('data-link-icon') ? link.textContent?.trim() : '') ||
    getCachedOembedTitle(videoId) ||
    ''
  return { videoId, title, query, avatar: link.dataset.tabAvatar || null }
}

/**
 * Runs an action with the video's details, or reports that they didn't load.
 * An action whose details load after a profile switch is dropped, so that it
 * can't write into the other profile's data.
 * @template Result
 * @param {string} videoId
 * @param {(key: string) => string} t
 * @param {(video: object) => Result} action
 * @param {boolean} [forHistory] See `loadVideoDetails`
 * @returns {Promise<Awaited<Result> | null>} the action's result, or null without the details
 */
async function withVideo(videoId, t, action, forHistory = false) {
  const scope = getDataScope()
  let video
  try {
    video = await loadVideoDetails(videoId, forHistory)
  } catch (error) {
    console.error('Unable to load video information for a link', error)
    showToast({ message: t('Share.Video Information Failed'), icon: ['fas', 'circle-exclamation'] })
    return null
  }
  if (scope !== getDataScope()) return null
  return await action(video)
}

/**
 * Loads the playlist entry of what a link plays, or reports that it didn't load.
 * @param {VideoLink | import('./external-media-link-context-menu').ExternalMediaLink} link
 * @param {(key: string) => string} t
 * @returns {Promise<object | null>}
 */
export function loadLinkPlaylistEntry(link, t) {
  if ('externalUrl' in link) return loadMediaLinkEntry(link.externalUrl, t)
  const { videoId } = link
  // Like video cards, playlists don't keep descriptions or watch progress
  return withVideo(videoId, t, ({ title, author, authorId, lengthSeconds, published }) => (
    { videoId, title, author, authorId, lengthSeconds, published }
  ))
}

/**
 * @param {VideoLink | import('./external-media-link-context-menu').ExternalMediaLink} link
 * @param {(key: string) => string} t
 * @param {boolean} [fully] whether it also counts as played to its end
 */
export function markLinkAsWatched(link, t, fully = false) {
  if ('externalUrl' in link) return markMediaLinkAsWatched(link.externalUrl, t, fully)
  const { videoId } = link
  const thumbnail = getLinkThumbnail(videoId)
  // `loadVideoDetails` returns the history entry if there is one, which keeps its progress,
  // with the current state of a stream that was live when it was saved
  return withVideo(videoId, t, async (video) => {
    // Like video cards, which offer it only for videos that already ended
    if (!canMarkHistoryEntryAsWatched(video)) {
      showToast({ message: t('Video.Live videos cannot be marked as watched'), image: thumbnail, icon: ['fas', 'circle-exclamation'] })
      return
    }
    if (!await saveVideoAsWatched(videoId, video, fully)) {
      showHistoryUpdateFailed(t)
      return
    }
    showToast({ message: t('Video.Video has been marked as watched'), image: thumbnail, icon: ['fas', 'eye'] })
  }, true)
}

/** @param {string} videoId */
function getLinkThumbnail(videoId) {
  const { getBackendPreference, getCurrentInvidiousInstanceUrl, getThumbnailPreference } = store.getters
  return getVideoThumbnailUrl(videoId, getBackendPreference, getCurrentInvidiousInstanceUrl, getThumbnailPreference)
}

/**
 * Commands for a linked video, like those of video cards.
 * @param {VideoLink | import('./external-media-link-context-menu').ExternalMediaLink} video
 * @param {{ t: (key: string, parameters?: object) => string, locale: import('vue').Ref<string> }} i18n
 * @param {{ morphFrom?: Element | null, hasPlaylistButton?: boolean }} [options] `morphFrom` is the link, which
 *   morphs into new tabs. The menu leaves out "Add to Playlist" for links that have a button for it.
 * @returns {object[]}
 */
export function getVideoLinkMenuItems(video, i18n, options = {}) {
  if ('externalUrl' in video) return getExternalMediaLinkMenuItems(video, i18n, options)
  return getYouTubeVideoLinkMenuItems(video, i18n, options)
}

/**
 * @param {VideoLink} link
 * @param {{ t: (key: string, parameters?: object) => string, locale: import('vue').Ref<string> }} i18n
 * @param {{ morphFrom?: Element | null, hasPlaylistButton?: boolean }} [options]
 * @returns {object[]}
 */
function getYouTubeVideoLinkMenuItems(link, { t, locale }, { morphFrom = null, hasPlaylistButton = false } = {}) {
  const { videoId, title, query, avatar = null } = link
  const path = `/watch/${videoId}`
  const playlistId = query.playlistId ?? ''
  const invidiousUrl = store.getters.getCurrentInvidiousInstanceUrl
  const thumbnail = getLinkThumbnail(videoId)
  const displayTitle = title || videoId
  const items = openElsewhereMenuItems(t, options => openInternalPath({ path, query, title: title || undefined, avatar, morphFrom, ...options }))

  const addToQueue = playNext => withVideo(videoId, t, (video) => {
    store.commit('addVideoToWatchQueue', { video, playNext })
    showToast({
      message: playNext ? t('Video.Added to Play Next') : t('Video.Added to Queue'),
      image: thumbnail,
      icon: ['fas', 'list']
    })
  })
  items.push(
    { type: 'separator' },
    { label: t('Video.Play Next'), actionId: 'playNext', shortLabel: t('Video.Play Next'), quickAction: true, icon: ['fas', 'play-next'], run: () => addToQueue(true) },
    { label: t('Video.Add to Queue'), actionId: 'addToQueue', shortLabel: t('Video.Queue'), quickAction: true, icon: ['fas', 'add-to-queue'], run: () => addToQueue(false) }
  )
  if (!hasPlaylistButton && !store.getters.getHidePlaylists) {
    items.push({
      label: t('User Playlists.Add to Playlist'),
      icon: store.getters.getPlaylistVideoCounts.has(videoId) ? ['fac', 'playlist-check'] : ['fac', 'playlist-add'],
      run: async () => {
        const video = await loadLinkPlaylistEntry(link, t)
        if (video) store.dispatch('showAddToPlaylistPromptForManyVideos', { videos: [video] })
      }
    }, ...quickBookmarkMenuItems(videoId, thumbnail, () => loadLinkPlaylistEntry(link, t)))
  }
  items.push({ type: 'separator' })

  const historyEntry = store.getters.getHistoryCacheById[videoId]
  if (isHistoryEntryWatched(historyEntry)) {
    items.push(unwatchMenuItem(videoId, historyEntry, thumbnail, t))
  } else {
    items.push({
      label: t('Video.Mark As Watched'),
      actionId: 'history',
      icon: ['fas', 'eye'],
      run: () => markLinkAsWatched(link, t)
    })
  }
  if (historyEntry) items.push(removeFromHistoryMenuItem(videoId, thumbnail, t))
  if (supportsYtDlp && store.getters.getEnableDownloads) {
    items.push(downloadMenuItem({
      label: t('Downloads.Download'),
      actionId: 'download',
      target: () => ({ videoId, title: displayTitle, thumbnail }),
      customize: () => { videoLinkDownloadPrompt.value = { videoId, title: displayTitle, thumbnail } },
      t,
      locale
    }))
  }

  // The link's playlist, time and linked comment
  const youTubeParameters = new URLSearchParams()
  if (playlistId) youTubeParameters.set('list', playlistId)
  if (query.timestamp) youTubeParameters.set('t', query.timestamp)
  if (query.commentId) youTubeParameters.set('lc', query.commentId)
  const youTubeShareUrl = `https://youtu.be/${videoId}${youTubeParameters.size > 0 ? `?${youTubeParameters}` : ''}`
  const youTubeUrl = `https://www.youtube.com/watch?v=${videoId}${youTubeParameters.size > 0 ? `&${youTubeParameters}` : ''}`
  const copyItems = [{
    label: t('Context Menu.Copy YouTube Link'),
    actionId: 'copyYoutube',
    icon: ['fab', 'youtube'],
    run: () => copyToClipboard(youTubeShareUrl, { messageOnSuccess: t('Share.YouTube URL copied to clipboard') })
  }]
  const openItems = [{
    label: t('Video.Open in YouTube'),
    actionId: 'openYoutube',
    icon: ['fab', 'youtube'],
    run: () => openExternalLink(youTubeUrl)
  }]
  if (usesInvidiousInstance(store.getters.getBackendPreference, store.getters.getBackendFallback)) {
    const invidiousParameters = new URLSearchParams({ v: videoId })
    if (playlistId) invidiousParameters.set('list', playlistId)
    if (query.timestamp) invidiousParameters.set('t', query.timestamp)
    const invidiousVideoUrl = `${invidiousUrl}/watch?${invidiousParameters}`
    copyItems.push({ label: t('Context Menu.Copy Invidious Link'), icon: ['fas', 'link'], run: () => copyToClipboard(invidiousVideoUrl) })
    openItems.push({ label: t('Video.Open in Invidious'), icon: ['fas', 'up-right-from-square'], run: () => openExternalLink(invidiousVideoUrl) })
  }
  items.push(
    { type: 'separator' },
    copyItems.length === 1 ? copyItems[0] : { label: t('Share.Copy Link'), icon: ['fas', 'link'], submenu: copyItems },
    openItems.length === 1 ? openItems[0] : { label: t('Share.Open Link'), icon: ['fas', 'up-right-from-square'], submenu: openItems }
  )

  const deviceItem = getDeviceMenuItem([{ videoId, title, timestamp: query.timestamp }], t)
  if (deviceItem) items.push(deviceItem)
  if (process.env.IS_CAPACITOR) {
    items.push({
      label: t('Share.Share Link'),
      icon: ['fas', 'share-nodes'],
      run: () => share.shareLink(youTubeShareUrl)
    })
  }

  return withEnabled(items)
}

/** @param {object[]} items */
function withEnabled(items) {
  return items.map(item => item.type === 'separator'
    ? item
    : { enabled: true, ...item, ...(item.submenu ? { submenu: withEnabled(item.submenu) } : {}) })
}
