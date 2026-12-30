import store from '../store/index'
import { getExternalMediaHistoryId } from './externalMediaHistory'
import { removeWatchedVideoNotifications } from './notificationHistory'
import { fillHistoryEntry } from './videoDetails'
import { normalizeHttpUrl } from '../../sharedUtils'

/**
 * Marks a video as watched, which leaves nothing to announce about it.
 * @param {string} videoId
 * @param {object} video its details for the history, see `loadVideoDetails`
 * @param {boolean} [fully] whether it also counts as played to its end
 * @returns {Promise<boolean>} whether it was saved
 */
export async function saveVideoAsWatched(videoId, video, fully = false) {
  // Playback can have saved its progress, or an import a record without details, while the details loaded.
  const latestEntry = store.getters.getHistoryCacheById[videoId]
  const lengthSeconds = video.lengthSeconds || latestEntry?.lengthSeconds
  const saved = await store.dispatch('updateHistory', {
    record: {
      ...video,
      ...(latestEntry ? fillHistoryEntry(latestEntry, video) : {}),
      videoId,
      lengthSeconds,
      watchProgress: fully ? lengthSeconds : latestEntry?.watchProgress ?? 0,
      isWatched: true,
      timeWatched: latestEntry?.timeWatched ?? Date.now(),
      isLive: false,
      isStation: false,
      isUpcoming: false,
      type: 'video'
    },
    // Marking it fully watched sets the progress even when it already equals the length
    explicitFields: fully ? ['watchProgress'] : []
  })
  if (saved === false) return false
  removeWatchedVideoNotifications([videoId])
  return true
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
 * Marks media from another site as watched, like `saveVideoAsWatched`.
 * @param {string} url
 * @param {object} entry its playlist entry
 * @param {boolean} [fully] whether it also counts as played to its end
 * @returns {Promise<boolean>} whether it was saved
 */
export async function saveMediaAsWatched(url, entry, fully = false) {
  const historyId = /** @type {string} */ (getExternalMediaHistoryId(url))
  // Startup may not have read the history yet, and the record keeps its details
  try {
    await store.dispatch('ensureHistoryEntries', [historyId])
  } catch (error) {
    console.error(error)
    return false
  }
  const latestEntry = store.getters.getHistoryCacheById[historyId]
  const lengthSeconds = latestEntry?.lengthSeconds > 0 ? latestEntry.lengthSeconds : entry.lengthSeconds
  // Like feed item cards, the record keeps its details and only gains them when it has none.
  const saved = await store.dispatch('updateHistory', {
    record: {
      ...entry,
      description: '',
      isLive: false,
      isUpcoming: false,
      ...(latestEntry ? fillHistoryEntry(latestEntry, entry) : {}),
      lengthSeconds,
      watchProgress: fully ? lengthSeconds : latestEntry?.watchProgress ?? 0,
      isWatched: true,
      timeWatched: latestEntry?.timeWatched ?? Date.now(),
      type: 'video'
    },
    // Marking it fully watched sets the progress even when it already equals the length
    explicitFields: fully ? ['watchProgress'] : []
  })
  if (saved === false) return false
  await markFeedItemSeen(url)
  removeWatchedVideoNotifications([historyId])
  return true
}
