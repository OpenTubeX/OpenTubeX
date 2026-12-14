// @ts-check

import { isHistoryEntryWatched } from '../../history.js'
import { isRssEpisodeDownload } from './downloadPlayback.js'
import { getExternalMediaHistoryId } from './externalMediaHistory.js'

/**
 * Windows hold a shared lock on each downloaded file they play. Deleting it
 * waits for the exclusive lock, so a file never goes away while it plays.
 */
export const DOWNLOAD_FILE_LOCK_PREFIX = 'opentubex-download-file:'

/**
 * Keeps the episode cleanup from deleting a downloaded file while it plays.
 * @param {number} downloadId
 * @returns {() => void} ends the hold
 */
export function holdDownloadFile(downloadId) {
  if (typeof navigator === 'undefined' || !navigator.locks) return () => {}
  /** @type {() => void} */
  let release = () => {}
  const released = new Promise(resolve => { release = () => resolve(undefined) })
  navigator.locks.request(`${DOWNLOAD_FILE_LOCK_PREFIX}${downloadId}`, { mode: 'shared' }, () => released)
    .catch(error => console.warn('Could not hold the downloaded file', error))
  return release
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

/**
 * The completed downloads of RSS episodes with the given history IDs. Other
 * downloads, such as YouTube videos and media opened from elsewhere, stay.
 * @param {Record<string, any>} downloads
 * @param {Set<string>} historyIds
 * @returns {number[]}
 */
export function findEpisodeDownloadIds(downloads, historyIds) {
  if (historyIds.size === 0) return []
  return Object.values(downloads)
    .filter(download => download.status === 'completed' && isRssEpisodeDownload(download) &&
      historyIds.has(/** @type {string} */ (getExternalMediaHistoryId(download.retryPayload.externalUrl))))
    .map(download => download.id)
}

/**
 * Whether the cleanup may still delete the download once it gets its turn:
 * the viewer can turn the setting off, unmark the episode or remove the
 * download meanwhile, also in other windows.
 * @param {any} download the current record, undefined once it was removed
 * @param {object | undefined} historyEntry
 * @param {boolean} enabled
 */
export function canRemoveListenedEpisode(download, historyEntry, enabled) {
  return enabled && download?.status === 'completed' && isRssEpisodeDownload(download) &&
    isHistoryEntryWatched(historyEntry)
}
