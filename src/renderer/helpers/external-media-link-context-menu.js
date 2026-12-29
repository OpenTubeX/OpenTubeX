import store from '../store/index'
import { videoLinkDownloadPrompt } from './contextMenuPrompts'
import { getDataScope } from '../../datastores/handlers/dataScope.js'
import { findPlatformChannel } from '../../platforms/index.js'
import { findPlatformByHost, PLATFORM_ICONS } from '../../platforms/routes'
import { getExternalMediaHistoryId } from './externalMediaHistory'
import { isHistoryEntryWatched } from './history'
import { openElsewhereMenuItems } from './openElsewhereMenuItems'
import { getDeviceMenuItem } from './tab-device-menu'
import { downloadMenuItem } from './templateDownloads'
import { copyToClipboard, openExternalLink, openInternalPath, showToast } from './utils'
import { share } from '../platform/share'
import { supportsYtDlp } from './ytDlpCapabilities'
import { normalizeHttpUrl } from '../../sharedUtils'
import { removeTrackingParameters } from '../../trackingParameters'

/**
 * @typedef ExternalMediaLink
 * @property {string} externalUrl the address of the media, such as a feed item or episode
 * @property {string} title the media's title, or an empty string if the link doesn't show it
 * @property {string | null} [avatar] the creator avatar the link shows, for the tab it opens
 * @property {Record<string, string>} query the media page's query, with the address and e.g. a timestamp
 */

/**
 * The media from another site that a link to the media page of the app plays,
 * such as a notification of a feed item.
 * @param {HTMLAnchorElement} link
 * @param {string} linkRoute the part of the link's address after the `#`
 * @returns {ExternalMediaLink | null}
 */
export function getExternalMediaLinkDetails(link, linkRoute) {
  if (!linkRoute.startsWith('/external-media?')) return null
  const query = Object.fromEntries(new URL(linkRoute, 'https://app.invalid').searchParams)
  if (getExternalMediaHistoryId(query.url) === null) return null
  return { externalUrl: query.url, title: link.dataset.tabTitle?.trim() ?? '', query, avatar: link.dataset.tabAvatar || null }
}

/** @param {(key: string) => string} t */
export function showHistoryUpdateFailed(t) {
  showToast({ message: t('Video.History could not be updated'), icon: ['fas', 'circle-exclamation'] })
}

/**
 * @param {string} historyId
 * @param {object} historyEntry the entry when the menu opened
 * @param {string | null} thumbnail the image the toast shows
 * @param {(key: string) => string} t
 */
export function unwatchMenuItem(historyId, historyEntry, thumbnail, t) {
  return {
    label: t('Video.Unmark As Watched'),
    icon: ['fas', 'eye-slash'],
    run: async () => {
      // Like the cards, which keep the progress when it counts as watched by itself.
      // Progress saved since the menu opened stays.
      const latestEntry = store.getters.getHistoryCacheById[historyId] ?? historyEntry
      const saved = await (store.getters.getWatchedPercentageThreshold === 0
        ? store.dispatch('removeFromHistory', historyId)
        : store.dispatch('updateHistory', { ...latestEntry, isWatched: false }))
      if (saved === false) {
        showHistoryUpdateFailed(t)
        return
      }
      showToast({ message: t('Video.Video has been unmarked as watched'), image: thumbnail, icon: ['fas', 'eye-slash'] })
    }
  }
}

/**
 * @param {string} historyId
 * @param {string | null} thumbnail the image the toast shows
 * @param {(key: string) => string} t
 */
export function removeFromHistoryMenuItem(historyId, thumbnail, t) {
  return {
    label: t('Video.Remove From History'),
    icon: ['fas', 'trash'],
    run: async () => {
      if (await store.dispatch('removeFromHistory', historyId) === false) {
        showHistoryUpdateFailed(t)
        return
      }
      showToast({ message: t('Video.Video has been removed from your history'), image: thumbnail, icon: ['fas', 'trash'] })
    }
  }
}

/**
 * Runs an action with the media's playlist entry, from its feed, the history
 * or yt-dlp, or reports that it didn't load. Like for video links, an action
 * whose details load after a profile switch is dropped.
 * @param {string} url
 * @param {(key: string) => string} t
 * @param {(entry: object) => unknown} action
 */
async function withMedia(url, t, action) {
  const scope = getDataScope()
  let entry
  try {
    // Loaded on demand, as the feeds and yt-dlp would otherwise load with the app's startup bundle.
    const { loadSharedMediaEntry } = await import('./sharedMediaEntry')
    entry = await loadSharedMediaEntry(url, new AbortController().signal, { feedPages: true })
  } catch (error) {
    console.error('Unable to load media information for a link', error)
  }
  if (scope !== getDataScope()) return
  // yt-dlp found a live stream, which playlists and the history don't keep
  if (!entry) {
    showToast({ message: t('Share.Video Information Failed'), icon: ['fas', 'circle-exclamation'] })
    return
  }
  await action(entry)
}

/**
 * Like opening it on the media page, marking a feed item as watched also marks
 * it as seen, in every feed that has it.
 * @param {string} url
 */
async function markFeedItemSeen(url) {
  if (!store.getters.getEnableRssFeeds) return
  const { rssFeedItems, setRssFeedItemsSeen } = await import('./rssFeeds')
  // Feeds save their addresses normalized, while links keep their spelling
  const href = normalizeHttpUrl(url)
  const newItems = rssFeedItems.value.filter(item => item.isNew === true && item.url === href)
  if (newItems.length > 0) setRssFeedItemsSeen(newItems, true)
}

/**
 * Commands for linked media from another site, like those of its feed item
 * cards and of video links.
 * @param {ExternalMediaLink} media
 * @param {{ t: (key: string, parameters?: object) => string, locale: import('vue').Ref<string> }} i18n
 * @param {{ morphFrom?: Element | null }} [options] the link, which morphs into new tabs
 * @returns {object[]}
 */
export function getExternalMediaLinkMenuItems({ externalUrl, title, query, avatar = null }, { t, locale }, { morphFrom = null } = {}) {
  const historyId = /** @type {string} */ (getExternalMediaHistoryId(externalUrl))
  const historyEntry = store.getters.getHistoryCacheById[historyId]
  const thumbnail = historyEntry?.thumbnail || null
  const displayTitle = title || historyEntry?.title || externalUrl
  // Live streams play from their channel's address, like Twitch notifications,
  // so the history and playlists don't keep them.
  const isLive = findPlatformChannel(externalUrl) !== null
  const route = { path: '/external-media', query }
  const items = openElsewhereMenuItems(t, options => openInternalPath({ ...route, title: title || undefined, avatar, morphFrom, ...options }))

  // The media page only exists where yt-dlp plays the media.
  if (supportsYtDlp) {
    const addToQueue = (playNext) => {
      const queue = (video) => {
        store.commit('addVideoToWatchQueue', { video: { ...video, route: { path: '/external-media', query: { url: externalUrl } } }, playNext })
        showToast({
          message: playNext ? t('Video.Added to Play Next') : t('Video.Added to Queue'),
          image: video.thumbnail || null,
          icon: ['fas', 'list']
        })
      }
      // Like feed item cards, live streams start live in the queue.
      if (isLive) return queue({ videoId: historyId, title: displayTitle, author: '', authorId: '', isLive: true })
      return withMedia(externalUrl, t, queue)
    }
    items.push(
      { type: 'separator' },
      { label: t('Video.Play Next'), shortLabel: t('Video.Play Next'), quickAction: true, icon: ['fas', 'play-next'], run: () => addToQueue(true) },
      { label: t('Video.Add to Queue'), shortLabel: t('Video.Queue'), quickAction: true, icon: ['fas', 'add-to-queue'], run: () => addToQueue(false) }
    )
    if (!isLive && !store.getters.getHidePlaylists) {
      items.push({
        label: t('User Playlists.Add to Playlist'),
        icon: store.getters.getPlaylistVideoCounts.has(historyId) ? ['fac', 'playlist-check'] : ['fac', 'playlist-add'],
        run: () => withMedia(externalUrl, t, entry => store.dispatch('showAddToPlaylistPromptForManyVideos', { videos: [entry] }))
      })
    }
    items.push({ type: 'separator' })
  }

  if (!isLive) {
    if (isHistoryEntryWatched(historyEntry)) {
      items.push(unwatchMenuItem(historyId, historyEntry, thumbnail, t))
    } else {
      items.push({
        label: t('Video.Mark As Watched'),
        icon: ['fas', 'eye'],
        run: () => withMedia(externalUrl, t, async (entry) => {
          // Startup may not have read the history yet, and the record keeps its details
          try {
            await store.dispatch('ensureHistoryEntries', [historyId])
          } catch (error) {
            console.error(error)
            showHistoryUpdateFailed(t)
            return
          }
          const latestEntry = store.getters.getHistoryCacheById[historyId]
          // Like feed item cards, the record keeps its details and only gains them when it has none.
          const saved = await store.dispatch('updateHistory', {
            ...entry,
            description: '',
            isLive: false,
            isUpcoming: false,
            ...latestEntry,
            lengthSeconds: latestEntry?.lengthSeconds > 0 ? latestEntry.lengthSeconds : entry.lengthSeconds,
            watchProgress: latestEntry?.watchProgress ?? 0,
            isWatched: true,
            timeWatched: latestEntry?.timeWatched ?? Date.now(),
            type: 'video'
          })
          if (saved === false) {
            showHistoryUpdateFailed(t)
            return
          }
          await markFeedItemSeen(externalUrl)
          showToast({ message: t('Video.Video has been marked as watched'), image: entry.thumbnail || null, icon: ['fas', 'eye'] })
        })
      })
    }
    if (historyEntry) items.push(removeFromHistoryMenuItem(historyId, thumbnail, t))
  }
  if (supportsYtDlp && store.getters.getEnableDownloads) {
    items.push(downloadMenuItem({
      label: t('Downloads.Download'),
      target: () => ({ externalUrl, title: displayTitle, thumbnail }),
      customize: () => { videoLinkDownloadPrompt.value = { externalUrl, title: displayTitle, thumbnail } },
      t,
      locale
    }))
  }

  // Media of sites that aren't a supported platform, such as feed items, open any website
  const platform = findPlatformByHost(new URL(externalUrl).hostname.toLowerCase())
  const outsideUrl = removeTrackingParameters(externalUrl)
  if (items.length > 0 && items.at(-1).type !== 'separator') items.push({ type: 'separator' })
  items.push(
    { label: t('Share.Copy Link'), icon: ['fas', 'link'], run: () => copyToClipboard(outsideUrl) },
    {
      label: platform ? t('Platforms.Open Website', { platform: platform.name }) : t('Share.Open Link'),
      icon: (platform && PLATFORM_ICONS[platform.id]) ?? ['fas', 'up-right-from-square'],
      run: () => openExternalLink(outsideUrl)
    }
  )
  const deviceItem = getDeviceMenuItem([{ videoId: historyId, title: displayTitle, timestamp: query.timestamp }], t)
  if (deviceItem) items.push(deviceItem)
  if (process.env.IS_CAPACITOR) {
    items.push({ label: t('Share.Share Link'), icon: ['fas', 'share-nodes'], run: () => share.shareLink(outsideUrl) })
  }

  return items.map(item => item.type === 'separator' ? item : { enabled: true, ...item })
}
