import store from '../store/index'
import { videoLinkDownloadPrompt } from './contextMenuPrompts'
import { getExternalMediaLinkDetails, getExternalMediaLinkMenuItems } from './external-media-link-context-menu'
import { usesInvidiousInstance } from '../../apiBackends'
import { getPlatformChannelRoute } from '../../platforms/routes'
import { findEnabledPlatformChannel } from './enabledPlatforms'
import { getDataScope } from '../../datastores/handlers/dataScope.js'
import { canMarkHistoryEntryAsWatched, isHistoryEntryWatched } from './history'
import { getSyncServerDeviceIcon } from './sync-server-sessions'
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

export { videoLinkDownloadPrompt }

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
 * The video's details for the watch queue, a playlist or the history. The
 * history has them already, otherwise they load like for shared links.
 * @param {string} videoId
 * @param {boolean} [refreshLive] Whether a history entry saved while the video was live or upcoming loads its current state, keeping its progress
 * @param {boolean} [forHistory] Whether the details replace the history record, which then must have been read
 */
async function loadVideo(videoId, refreshLive = false, forHistory = false) {
  // Startup may not have read the history yet
  try {
    await store.dispatch('ensureHistoryEntries', [videoId])
  } catch (error) {
    // A record built without the stored one would replace its details.
    if (forHistory) throw error
    console.error(error)
  }
  const entry = store.getters.getHistoryCacheById[videoId]
  if (entry && (!refreshLive || canMarkHistoryEntryAsWatched(entry))) return { ...entry, type: 'video' }
  // Loaded on demand, as the backends it uses would otherwise load with the app's startup bundle.
  const { loadVideoMetadata } = await import('./videoMetadata')
  const video = await loadVideoMetadata(videoId, new AbortController().signal)
  if (!entry) return video
  // Only the state, since the backends don't load every detail the entry has
  return { ...entry, type: 'video', isLive: video.isLive, isUpcoming: video.isUpcoming, lengthSeconds: video.lengthSeconds || entry.lengthSeconds }
}

/** @param {(key: string) => string} t */
function showHistoryUpdateFailed(t) {
  showToast({ message: t('Video.History could not be updated'), icon: ['fas', 'circle-exclamation'] })
}

/**
 * Runs an action with the video's details, or reports that they didn't load.
 * An action whose details load after a profile switch is dropped, so that it
 * can't write into the other profile's data.
 * @param {string} videoId
 * @param {(key: string) => string} t
 * @param {(video: object) => unknown} action
 * @param {boolean} [refreshLive] See `loadVideo`
 * @param {boolean} [forHistory] See `loadVideo`
 */
async function withVideo(videoId, t, action, refreshLive = false, forHistory = false) {
  const scope = getDataScope()
  let video
  try {
    video = await loadVideo(videoId, refreshLive, forHistory)
  } catch (error) {
    console.error('Unable to load video information for a link', error)
    showToast({ message: t('Share.Video Information Failed'), icon: ['fas', 'circle-exclamation'] })
    return
  }
  if (scope !== getDataScope()) return
  await action(video)
}

/**
 * Commands for a linked video, like those of video cards.
 * @param {VideoLink | import('./external-media-link-context-menu').ExternalMediaLink} video
 * @param {{ t: (key: string, parameters?: object) => string, locale: import('vue').Ref<string> }} i18n
 * @param {{ morphFrom?: Element | null }} [options] the link, which morphs into new tabs
 * @returns {object[]}
 */
export function getVideoLinkMenuItems(video, i18n, options = {}) {
  if ('externalUrl' in video) return getExternalMediaLinkMenuItems(video, i18n, options)
  return getYouTubeVideoLinkMenuItems(video, i18n, options)
}

/**
 * @param {VideoLink} video
 * @param {{ t: (key: string, parameters?: object) => string, locale: import('vue').Ref<string> }} i18n
 * @param {{ morphFrom?: Element | null }} [options]
 * @returns {object[]}
 */
function getYouTubeVideoLinkMenuItems({ videoId, title, query, avatar = null }, { t, locale }, { morphFrom = null } = {}) {
  const path = `/watch/${videoId}`
  const playlistId = query.playlistId ?? ''
  const invidiousUrl = store.getters.getCurrentInvidiousInstanceUrl
  const thumbnail = getVideoThumbnailUrl(videoId, store.getters.getBackendPreference, invidiousUrl, store.getters.getThumbnailPreference)
  const displayTitle = title || videoId
  const open = options => openInternalPath({ path, query, title: title || undefined, avatar, ...options })

  const items = []
  if (store.getters.getTabsEnabled) {
    items.push({
      label: t('Context Menu.Open in a New Tab'),
      shortLabel: t('New Tab'),
      quickAction: true,
      icon: ['fas', 'arrow-up-right-from-square'],
      run: () => open({ doCreateNewTab: true, makeActive: !store.getters.getOpenNewTabsInBackground, morphFrom })
    })
  }
  if (process.env.IS_ELECTRON) {
    items.push({
      label: t('Context Menu.Open in a New Window'),
      shortLabel: t('New Window'),
      quickAction: true,
      icon: ['fas', 'up-right-from-square'],
      run: () => open({ doCreateNewWindow: true })
    })
  }
  if (store.getters.getIncognitoTabsEnabled) {
    items.push({
      label: t('Context Menu.Open in an Incognito Tab'),
      icon: ['fas', 'user-secret'],
      run: () => open({ doCreateNewTab: true, incognito: true, morphFrom })
    })
  }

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
    { label: t('Video.Play Next'), shortLabel: t('Video.Play Next'), quickAction: true, icon: ['fas', 'play-next'], run: () => addToQueue(true) },
    { label: t('Video.Add to Queue'), shortLabel: t('Video.Queue'), quickAction: true, icon: ['fas', 'add-to-queue'], run: () => addToQueue(false) },
    {
      label: t('User Playlists.Add to Playlist'),
      icon: ['fac', 'playlist-add'],
      run: () => withVideo(videoId, t, video => store.dispatch('showAddToPlaylistPromptForManyVideos', {
        // Like video cards, playlists don't keep descriptions or watch progress
        videos: [{
          videoId,
          title: video.title,
          author: video.author,
          authorId: video.authorId,
          lengthSeconds: video.lengthSeconds,
          published: video.published
        }]
      }))
    },
    { type: 'separator' }
  )

  const historyEntry = store.getters.getHistoryCacheById[videoId]
  if (isHistoryEntryWatched(historyEntry)) {
    items.push({
      label: t('Video.Unmark As Watched'),
      icon: ['fas', 'eye-slash'],
      run: async () => {
        // Like video cards, which keep the progress when it counts as watched by itself
        let saved
        if (store.getters.getWatchedPercentageThreshold === 0) {
          saved = await store.dispatch('removeFromHistory', videoId)
        } else {
          // Progress saved since the menu opened stays
          const latestEntry = store.getters.getHistoryCacheById[videoId] ?? historyEntry
          saved = await store.dispatch('updateHistory', { ...latestEntry, isWatched: false })
        }
        if (saved === false) {
          showHistoryUpdateFailed(t)
          return
        }
        showToast({ message: t('Video.Video has been unmarked as watched'), image: thumbnail, icon: ['fas', 'eye-slash'] })
      }
    })
  } else {
    items.push({
      label: t('Video.Mark As Watched'),
      icon: ['fas', 'eye'],
      // `loadVideo` returns the history entry if there is one, which keeps its progress,
      // with the current state of a stream that was live when it was saved
      run: () => withVideo(videoId, t, async (video) => {
        // Like video cards, which offer it only for videos that already ended
        if (!canMarkHistoryEntryAsWatched(video)) {
          showToast({ message: t('Video.Live videos cannot be marked as watched'), image: thumbnail, icon: ['fas', 'circle-exclamation'] })
          return
        }
        const saved = await store.dispatch('updateHistory', {
          ...video,
          videoId,
          watchProgress: video.watchProgress ?? 0,
          isWatched: true,
          timeWatched: video.timeWatched ?? Date.now(),
          isLive: false,
          isStation: false,
          isUpcoming: false,
          type: 'video'
        })
        if (saved === false) {
          showHistoryUpdateFailed(t)
          return
        }
        showToast({ message: t('Video.Video has been marked as watched'), image: thumbnail, icon: ['fas', 'eye'] })
      }, true, true)
    })
  }
  if (historyEntry) {
    items.push({
      label: t('Video.Remove From History'),
      icon: ['fas', 'trash'],
      run: async () => {
        if (await store.dispatch('removeFromHistory', videoId) === false) {
          showHistoryUpdateFailed(t)
          return
        }
        showToast({ message: t('Video.Video has been removed from your history'), image: thumbnail, icon: ['fas', 'trash'] })
      }
    })
  }
  if (supportsYtDlp && store.getters.getEnableDownloads) {
    items.push(downloadMenuItem({
      label: t('Downloads.Download'),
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
    icon: ['fab', 'youtube'],
    run: () => copyToClipboard(youTubeShareUrl, { messageOnSuccess: t('Share.YouTube URL copied to clipboard') })
  }]
  const openItems = [{
    label: t('Video.Open in YouTube'),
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

  if (store.getters.getSyncServerEnabled && store.getters.getSyncServerLiveSupported) {
    const devices = store.getters.getSyncServerDevices
    items.push({
      label: t('Settings.Sync Settings.Open On Device'),
      icon: ['fas', 'devices'],
      enabled: devices.length > 0,
      submenu: devices.map(device => ({
        label: device.name,
        icon: getSyncServerDeviceIcon(device.platform),
        run: async () => {
          try {
            await store.dispatch('sendSyncServerVideo', { recipient: device.id, videoId, title })
            showToast({ message: t('Settings.Sync Settings.Video Sent'), icon: ['fas', 'devices'] })
          } catch (error) {
            showToast({ message: error.message, icon: ['fas', 'circle-exclamation'] })
          }
        }
      }))
    })
  }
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
