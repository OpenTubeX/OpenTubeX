// @ts-check
// Where links lead: those the system hands to the app, those inside pages, and
// shared text. Follows useCapacitorIntegrations.js and the link handling of
// src/renderer/App.vue.
import { getHomeWidgetPage } from '../../renderer/helpers/homeWidgetData'
import { shouldOpenExternalMediaUrl } from '../../renderer/helpers/externalMediaUrlChecks'
import { savedVideoRoute } from '../../renderer/helpers/externalMediaHistory'
import { lastViewedPlaylistQuery } from '../../renderer/helpers/history'
import { requestSubscriptionFeedRefresh } from '../../renderer/helpers/subscriptionFeedRefreshRequest'
import { isSyncServerOidcCallbackUrl } from '../../renderer/helpers/sync-server-oidc'
import { getAppShortcutPath } from '../../renderer/helpers/appShortcuts'
import { showToast } from '../../renderer/helpers/utils'
import { supportsYtDlp } from '../../renderer/helpers/ytDlpCapabilities'
import i18n from '../../renderer/i18n/index'
import store from '../../renderer/store/index'
import { getNotificationOpenFeedItem, getNotificationOpenLiveStream, getNotificationOpenUrl } from '../../notificationHistory'
import { getPlatformChannelRoute } from '../../platforms/routes'
import { isVideoId } from '../../sharedUtils.js'
import { removeTrackingParameters } from '../../trackingParameters'
import { isTwitchSitePage } from '../../twitchUrls'
import { askApp, openPage } from './app.js'

/** @type {any} */
const t = i18n.global.t

// Excludes the live chat, which YouTube opens in a window of its own.
const YOUTUBE_LINK = /^https?:\/\/((www\.|m\.)?youtube\.com(\/embed)?|youtu\.be)\/(?!.*live_chat).*$/

/**
 * The page of a YouTube link, or null when it has none.
 * @param {string} url
 * @param {{ tabId?: string | null, sourceTabId: string, newTab?: boolean }} options `tabId` is the tab it opens in, whose
 *   search filters apply, and `sourceTabId` the one with the link
 * @returns {Promise<{ path: string, query?: object, isUnknown?: boolean, isOutdated?: boolean, titled?: boolean } | null>}
 *   `isOutdated` when the tab showed another page before the link was resolved, which it must not replace
 */
export async function getYoutubePage(url, { tabId, sourceTabId, newTab = false }) {
  let result = await store.dispatch('getYoutubeUrlInfo', tabId ? { url, tabId } : url)
  if (result.urlType === 'clip') {
    const { getClipVideoInfo } = await import('../../renderer/helpers/videoMetadata')
    result = await getClipVideoInfo(result.clipId, sourceTabId, newTab)
    if (result === null) return { path: '', isOutdated: true }
  }
  switch (result.urlType) {
    case 'video':
      return {
        path: `/watch/${result.videoId}`,
        titled: true,
        query: {
          ...(result.isShort ? { short: 'true' } : {}),
          ...(result.timestamp ? { timestamp: result.timestamp } : {}),
          ...(result.playlistId ? { playlistId: result.playlistId } : {}),
          ...(result.commentId ? { commentId: result.commentId } : {}),
        },
      }
    case 'playlist': return { path: `/playlist/${result.playlistId}`, query: result.query, titled: true }
    case 'search': return { path: `/search/${encodeURIComponent(result.searchQuery)}`, query: result.query }
    case 'hashtag': return { path: `/hashtag/${encodeURIComponent(result.hashtag)}` }
    case 'post': return { path: `/post/${result.postId}`, query: result.query, titled: true }
    case 'channel': return { path: `/channel/${result.channelId}/${result.subPath}`, query: { url: result.url }, titled: true }
    case 'trending':
    case 'subscriptions':
    case 'history':
    case 'userplaylists':
      return { path: `/${result.urlType}` }
    case 'invalid_url': return null
    default: return { path: '', isUnknown: true }
  }
}

/**
 * @param {string} url
 * @param {{ tabId?: string | null, title?: string, newTab?: boolean, makeActive?: boolean, incognito?: boolean }} [options]
 */
export async function openYoutubeLink(url, { title, ...options } = {}) {
  const page = await getYoutubePage(url, { ...options, sourceTabId: options.tabId ?? store.getters.getPresentedTabId })
  if (!page || page.isOutdated) return
  if (page.isUnknown) {
    showToast({ message: t('Unknown YouTube url type, cannot be opened in app'), icon: ['fas', 'circle-exclamation'] })
    return
  }
  await openPage({ path: page.path, query: page.query, title: page.titled ? title : undefined, ...options })
}

/** @param {string} url */
export async function openExternalLink(url) {
  url = removeTrackingParameters(url)
  const handling = store.getters.getExternalLinkHandling
  if (handling === 'doNothing') {
    showToast({ message: t('External link opening has been disabled in Settings → Privacy'), icon: ['fas', 'link-slash'] })
    return
  }
  if (handling === 'openLinkAfterPrompt') {
    const answer = await askApp('confirm', {
      title: t('Are you sure you want to open this link?'),
      message: url,
      buttons: [
        { value: 'yes', label: t('Yes, Open Link'), icon: 'arrow-up-right-from-square', primary: true },
        { value: 'no', label: t('No'), icon: 'xmark' },
      ],
    })
    if (answer !== 'yes') return
  }
  await askApp('openExternal', { url })
}

/**
 * @param {string} url
 * @param {boolean} [newTab]
 */
async function openExternalMedia(url, newTab = false) {
  const { getExternalUrlRoute } = await import('../../renderer/helpers/externalMediaUrl')
  const { path, query } = getExternalUrlRoute(url, store.getters.getDisabledPlatforms)
  return openPage({ path, query, newTab })
}

/** @param {number} id */
async function playDownload(id) {
  const [{ ytDlp }, { playDownloadedFile, refreshDownloadRecords }] = await Promise.all([
    import('../../renderer/helpers/ytDlp'),
    import('../../renderer/helpers/downloadPlayback'),
  ])
  return playDownloadedFile(id, null, {
    // A download that cannot be looked up is reported like a missing one.
    refreshDownloads: (/** @type {number[]} */ ids) => refreshDownloadRecords(ytDlp, store, ids).catch(error => {
      console.error('Failed to read the downloads', error)
      return []
    }),
    playNative: (/** @type {number} */ downloadId, /** @type {string} */ path) => ytDlp.ytDlpPlayDownload(downloadId, path),
    navigate: (/** @type {any} */ { state, path, query }) => openPage({ path, query, title: state?.tabTitle }),
    fileNotFound: () => showToast({ message: t('Downloads.File Not Found'), icon: ['fas', 'circle-exclamation'] }),
  })
}

/** Continues in the video's playlist, like Home's Continue watching shelf. @param {string} videoId @param {number} seconds */
async function continueWatching(videoId, seconds) {
  await store.dispatch('ensureHistoryEntries', [videoId]).catch((/** @type {unknown} */ error) => console.error('Failed to read the watch history', error))
  const { getters } = store
  const { path, query } = savedVideoRoute(videoId, {
    ...(getters.getSaveVideoHistoryWithLastViewedPlaylist ? lastViewedPlaylistQuery(getters.getHistoryCacheById[videoId]) : {}),
    ...(seconds > 0 ? { timestamp: String(seconds) } : {}),
  })
  await openPage({ path, query })
}

/**
 * Opens a link from outside the app: a web link, a notification, a widget or a
 * sign-in that returns.
 * @param {string} url
 */
async function openAppLink(url) {
  const tabId = store.getters.getPresentedTabId
  // RSS feed items and live streams open their media page, like in the feeds
  const media = getNotificationOpenFeedItem(url) ?? getNotificationOpenLiveStream(url)
  if (media) {
    if (!supportsYtDlp) return
    await askApp('settings.close')
    await openPage({ path: media.path, query: media.query, newTab: true })
    return
  }
  // Notifications wrap their link, so it opens in a new tab like the notification list's.
  const notificationUrl = getNotificationOpenUrl(url)
  const newTab = notificationUrl != null
  if (newTab) url = notificationUrl
  if (isSyncServerOidcCallbackUrl(url)) {
    store.dispatch('receiveSyncServerOidcCallback', url)
    return
  }
  const widgetPage = /** @type {any} */ (getHomeWidgetPage(url))
  if (widgetPage) {
    if (widgetPage.route?.settings) {
      if (supportsYtDlp) await askApp('settings.open', { view: widgetPage.route.settings })
      return
    }
    await askApp('settings.close')
    if (widgetPage.downloadId !== undefined) {
      if (supportsYtDlp) await playDownload(widgetPage.downloadId)
    } else if (widgetPage.videoId !== undefined) await continueWatching(widgetPage.videoId, widgetPage.seconds)
    else if (widgetPage.route) await openPage(widgetPage.route)
    else await askApp('search.focus')
    return
  }
  const target = url.replace(/^opentubex(?:-nightly)?:(?:\/\/)?/, '').replace(/^(https?)\/\//, '$1://')
  await askApp('settings.close')
  if (supportsYtDlp && shouldOpenExternalMediaUrl(target, store.getters.getCurrentInvidiousInstanceUrl)) {
    const mediaUrl = new URL(target)
    // Android intent filters cannot require Facebook's video ID query parameter,
    // or tell Twitch's own pages from channels by case or by the shape of a login.
    if (((mediaUrl.hostname === 'facebook.com' || mediaUrl.hostname.endsWith('.facebook.com')) &&
      /^\/watch\/?$/.test(mediaUrl.pathname) && !/^\d+$/.test(mediaUrl.searchParams.get('v') ?? '')) ||
      isTwitchSitePage(target)) {
      await openExternalLink(target)
    } else await openExternalMedia(target, newTab)
    return
  }
  // Looking up a clip can take a while, and the next link from outside must not wait for it.
  openYoutubeLink(target, { newTab, tabId }).catch(error => showToast({ message: error.message, icon: ['fas', 'circle-exclamation'] }))
}

export const linkApi = {
  /** @param {{ url: string }} input */
  'shell.openAppLink': ({ url }) => openAppLink(url),
  /**
   * A link in a page, such as one of a description.
   * @param {{ url: string, tabId?: string | null, title?: string, newTab?: boolean, makeActive?: boolean }} input
   */
  'shell.openLink': async ({ url, ...options }) => {
    // The link stays with its tab while the lookups below run.
    const tabId = options.tabId ?? store.getters.getPresentedTabId
    const incognito = store.getters.getTabIncognito(tabId)
    if (YOUTUBE_LINK.test(url)) {
      await openYoutubeLink(url, { ...options, tabId, incognito })
      return
    }
    const { findEnabledPlatformChannel } = await import('../../renderer/helpers/enabledPlatforms')
    // PeerTube channel paths are left to the browser, as other sites use them too.
    const channel = await findEnabledPlatformChannel(url, { anyHost: false })
    if (channel) {
      const { path, query } = /** @type {any} */ (getPlatformChannelRoute(channel.platform, channel.id))
      await openPage({ path, query, ...options, tabId, incognito })
    } else await openExternalLink(url)
  },
  /** @param {{ url: string }} input */
  'shell.openExternalLink': ({ url }) => openExternalLink(url),
  /**
   * Text another app shared. Media of other sites opens right away; for a
   * YouTube link the app asks what to do with it.
   * @param {{ text: string }} input
   */
  'shell.sharedText': async ({ text }) => {
    const { extractSharedMediaLink, extractSharedYoutubeLink } = await import('../../renderer/helpers/sharedYoutubeLink')
    const url = extractSharedYoutubeLink(text)
    const mediaUrl = !url && supportsYtDlp ? extractSharedMediaLink(text, store.getters.getCurrentInvidiousInstanceUrl) : null
    if (mediaUrl) {
      await askApp('settings.close')
      await openExternalMedia(mediaUrl)
      return null
    }
    /** @type {any} */
    let info = null
    try {
      info = url ? await store.dispatch('getYoutubeUrlInfo', url) : null
    } catch (error) {
      console.error('Unable to resolve shared YouTube link', error)
    }
    if (!info || ['invalid_url', 'unknown'].includes(info.urlType) || (info.urlType === 'video' && !isVideoId(info.videoId))) {
      showToast({ message: t('Share.No YouTube Link'), icon: ['fas', 'circle-exclamation'] })
      return null
    }
    return { url, videoId: info.videoId ?? '' }
  },
  /** @param {{ videoId: string, action: 'playlist' | 'queue' }} input */
  'shell.addSharedVideo': async ({ videoId, action }, /** @type {{ signal: AbortSignal }} */ { signal }) => {
    const { loadVideoMetadata } = await import('../../renderer/helpers/videoMetadata')
    const video = await loadVideoMetadata(videoId, signal)
    signal.throwIfAborted()
    if (action === 'playlist') await store.dispatch('showAddToPlaylistPromptForManyVideos', { videos: [video] })
    else {
      store.commit('addVideoToWatchQueue', { video })
      showToast({ message: t('Video.Added to Queue'), icon: ['fas', 'queue'] })
    }
  },
  /** @param {{ id: string }} input an app shortcut of the launcher */
  'shell.openShortcut': async ({ id }) => {
    if (id === 'downloads') {
      if (supportsYtDlp) await askApp('settings.open', { view: 'downloads' })
      return
    }
    const path = getAppShortcutPath(id)
    if (!path) return
    if (id === 'refreshSubscriptions') requestSubscriptionFeedRefresh()
    await askApp('settings.close')
    await openPage({ path })
  },
  /**
   * A finger went down on a link, or its page is about to open. Loading the
   * video starts before the page shows.
   * @param {{ path: string, startTime?: number }} input
   */
  'shell.prefetch': async ({ path, startTime }) => {
    const videoId = /^\/watch\/([\w-]{11})$/.exec(path)?.[1]
    if (!videoId || !process.env.SUPPORTS_LOCAL_API) return
    const { prefetchLocalVideoStreams } = await import('../../renderer/helpers/api/local')
    await prefetchLocalVideoStreams(videoId, { startTime })
  },
}
