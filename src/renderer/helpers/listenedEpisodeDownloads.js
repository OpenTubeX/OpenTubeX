// @ts-check

import { isHistoryEntryWatched } from '../../history.js'
import { downloadedFileMimeType, isRssEpisodeDownload } from './downloadPlayback.js'
import { getExternalMediaHistoryId } from './externalMediaHistory.js'

/**
 * Pages hold a shared lock on each episode they show, playing its file or
 * streaming it. The episode cleanup waits for the exclusive lock, so it never
 * removes a download while its episode plays. Removing a download from
 * Downloads doesn't wait.
 */
export const EPISODE_LOCK_PREFIX = 'opentubex-episode:'

/**
 * @typedef {object} EpisodeHold
 * @property {boolean} held false while the cleanup holds or waits for the
 *   episode, which is about to remove its download
 * @property {Promise<void>} ready resolves once `held` tells whether the page
 *   could hold the episode right away
 * @property {() => void} release
 */

/**
 * Keeps the episode cleanup from deleting the downloads of an episode while a
 * page shows it.
 * @param {string} historyId
 * @returns {EpisodeHold}
 */
export function holdEpisode(historyId) {
  /** @type {EpisodeHold} */
  const hold = { held: true, ready: Promise.resolve(), release: () => {} }
  if (typeof navigator === 'undefined' || !navigator.locks) return hold
  const name = `${EPISODE_LOCK_PREFIX}${historyId}`
  const released = new Promise(resolve => { hold.release = () => resolve(undefined) })
  /** @type {() => void} */
  let ready = () => {}
  hold.held = false
  hold.ready = new Promise(resolve => { ready = () => resolve(undefined) })
  const holdUntilReleased = () => {
    hold.held = true
    return released
  }
  navigator.locks.request(name, { mode: 'shared', ifAvailable: true }, lock => {
    ready()
    // Held once the cleanup is done
    return lock ? holdUntilReleased() : navigator.locks.request(name, { mode: 'shared' }, holdUntilReleased)
  }).catch(error => {
    ready()
    console.warn('Could not hold the episode', error)
  })
  return hold
}

/**
 * Whether the cleanup runs: its setting is synced, so it also needs the
 * downloads and RSS feeds that show it on this device.
 * @param {Record<string, any>} getters
 */
export function isListenedEpisodeCleanupEnabled(getters) {
  return getters.getDeleteListenedEpisodeDownloads === true && getters.getEnableDownloads === true &&
    getters.getEnableRssFeeds === true
}

/**
 * The history entries that a write made count as watched, by the watched
 * threshold or by marking them, and that didn't before. Rewriting an entry
 * that was watched already, such as when listening to an episode again,
 * doesn't count, and neither does unmarking it or a write of several entries.
 * @param {string[]} videoIds the entries the write saved
 * @param {Record<string, object | undefined>} before the entries before the write, by ID
 * @param {Record<string, object | undefined>} after the entries after it, by ID
 * @returns {Set<string>}
 */
export function newlyWatchedHistoryIds(videoIds, before, after) {
  // Writes of several entries, such as marking the whole history as watched,
  // are bulk changes, not listening
  if (videoIds.length !== 1) return new Set()
  return new Set(videoIds.filter(videoId => !isHistoryEntryWatched(before[videoId]) && isHistoryEntryWatched(after[videoId])))
}

/** Downloads that can still complete */
const UNFINISHED_STATUSES = new Set(['queued', 'preparing', 'downloading', 'processing', 'pausing', 'paused'])

/**
 * The downloads of RSS episodes with the given history IDs, completed or still
 * downloading. Other downloads, such as YouTube videos and media opened from
 * elsewhere, stay.
 * @param {Record<string, any>} downloads
 * @param {Set<string>} historyIds
 * @returns {number[]}
 */
export function findEpisodeDownloadIds(downloads, historyIds) {
  if (historyIds.size === 0) return []
  return Object.values(downloads)
    .filter(download => (download.status === 'completed' || UNFINISHED_STATUSES.has(download.status)) &&
      isRssEpisodeDownload(download) &&
      historyIds.has(/** @type {string} */ (getExternalMediaHistoryId(download.retryPayload.externalUrl))))
    .map(download => download.id)
}

/**
 * What the cleanup does with the download once it gets its turn: the viewer
 * can turn the setting off, unmark the episode or remove the download
 * meanwhile, also in other windows. An episode listened to while it still
 * downloads waits until its download completes.
 * @param {any} download the current record, undefined once it was removed
 * @param {object | undefined} historyEntry
 * @param {boolean} enabled
 * @returns {'remove' | 'wait' | 'keep'}
 */
export function listenedEpisodeAction(download, historyEntry, enabled) {
  if (!enabled || !isRssEpisodeDownload(download) || !isHistoryEntryWatched(historyEntry)) return 'keep'
  // Feeds can also link other files than media, such as images, which no one listens to
  if (download.status === 'completed') {
    return download.files?.some(file => downloadedFileMimeType(download, file) !== undefined) ? 'remove' : 'keep'
  }
  return UNFINISHED_STATUSES.has(download.status) ? 'wait' : 'keep'
}
