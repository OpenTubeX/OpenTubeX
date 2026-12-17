import { toRaw } from 'vue'
import { isHistoryEntryWatched } from '../../history'

/** How often the Auto watched progress saving mode saves the position while a video plays */
export const WATCH_PROGRESS_AUTOSAVE_INTERVAL_MS = 2000

export {
  canMarkHistoryEntryAsWatched,
  compareHistoryRecordsNewestFirst,
  getRetentionCutoff,
  hasReachedWatchedThreshold,
  HISTORY_MIN_PLAYBACK_SECONDS,
  isHistoryEntryWatched,
  migrateLegacyHistoryRecord,
  DEFAULT_WATCHED_PERCENTAGE_THRESHOLD,
  WATCHED_MAX_REMAINING_SECONDS,
} from '../../history'

/**
 * Drops watched videos from search results and recommendations when the user hides them.
 * Items without a video ID, such as channels and playlists, stay.
 * @template {{ videoId?: string }} T
 * @param {T[]} items
 * @param {object} getters the store getters
 * @returns {T[]}
 */
export function withoutWatchedDiscoveryVideos(items, getters) {
  if (!getters.getHideWatchedInSearchAndRecommendations) return items
  getters.getHistoryEntriesRevision // eslint-disable-line no-unused-expressions
  const historyById = toRaw(getters.getHistoryCacheById)
  return items.filter(item => item.videoId == null || !isHistoryEntryWatched(historyById[item.videoId]))
}

/**
 * How far the progress line of a thumbnail reaches, from 0 to 1, like on the
 * cards of media from other sites: all the way for watched entries, and not at
 * all for live streams, which have no position.
 * @param {{ watchProgress?: number, lengthSeconds?: number, isLive?: boolean } | null | undefined} entry
 * @param {unknown} [fallbackLength] the length the list knows, for entries saved without one
 * @returns {number}
 */
export function getHistoryEntryProgress(entry, fallbackLength) {
  if (!entry || entry.isLive) return 0
  if (isHistoryEntryWatched(entry)) return 1
  const seconds = Number(entry.watchProgress)
  const length = entry.lengthSeconds > 0 ? entry.lengthSeconds : Number(fallbackLength)
  return length > 0 && seconds > 0 ? Math.min(seconds / length, 1) : 0
}
