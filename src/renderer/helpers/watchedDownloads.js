// @ts-check

import { isHistoryEntryWatched } from '../../history.js'
import { isVideoId } from '../../sharedUtils.js'
import { downloadedFileMimeType, isExternalMediaDownload, isRssEpisodeDownload, isSectionDownload } from './downloadPlayback.js'
import { UNFINISHED_DOWNLOAD_STATUSES } from './downloadStatuses.js'
import { getExternalMediaHistoryId } from './externalMediaHistory.js'
import { hasDownloadSectionsArgument } from '../../ytDlpArguments.js'

/**
 * Pages hold a shared lock on each video or episode they show, by its history
 * ID, playing its file or streaming it. The cleanup waits for the exclusive
 * lock, so it never removes a download while its media plays. Removing a
 * download from Downloads doesn't wait.
 */
export const MEDIA_LOCK_PREFIX = 'opentubex-media:'

/**
 * @typedef {object} MediaHold
 * @property {string} historyId the media it holds
 * @property {boolean} held false while the cleanup holds or waits for the
 *   media, which is about to remove its download
 * @property {boolean} pending true until `ready` resolves, which takes a
 *   moment, not the cleanup. Until then, `held` and `blocked` aren't known.
 * @property {boolean} blocked whether the cleanup was removing the download
 *   when the page asked for the media, until it is done
 * @property {Promise<void>} ready resolves once `held` tells whether the page
 *   could hold the media right away
 * @property {() => void} release
 */

/**
 * Keeps the cleanup from deleting the downloads of a video or episode while a
 * page shows it.
 * @param {string} historyId
 * @returns {MediaHold}
 */
export function holdMedia(historyId) {
  /** @type {MediaHold} */
  const hold = { historyId, held: true, pending: false, blocked: false, ready: Promise.resolve(), release: () => {} }
  if (typeof navigator === 'undefined' || !navigator.locks) return hold
  const name = `${MEDIA_LOCK_PREFIX}${historyId}`
  const released = new Promise(resolve => { hold.release = () => resolve(undefined) })
  /** @type {() => void} */
  let ready = () => {}
  hold.held = false
  hold.pending = true
  hold.ready = new Promise(resolve => { ready = () => resolve(undefined) }).then(() => { hold.pending = false })
  const holdUntilReleased = () => {
    hold.held = true
    hold.blocked = false
    return released
  }
  navigator.locks.request(name, { mode: 'shared', ifAvailable: true }, lock => {
    hold.blocked = !lock
    ready()
    // Held once the cleanup is done
    return lock ? holdUntilReleased() : navigator.locks.request(name, { mode: 'shared' }, holdUntilReleased)
  }).catch(error => {
    ready()
    console.warn('Could not hold the media', error)
  })
  return hold
}

/**
 * @typedef {{ episodes: boolean, videos: boolean }} CleanupKinds which
 * downloads the cleanup removes: those of RSS episodes, and those of videos
 * and other media, such as YouTube videos and Twitch videos
 */

/**
 * Which downloads the cleanup removes. Its settings are synced, so they also
 * need the downloads and RSS feeds that show them on this device.
 * @param {Record<string, any>} getters
 * @returns {CleanupKinds}
 */
export function getCleanupKinds(getters) {
  const downloads = getters.getEnableDownloads === true
  return {
    episodes: downloads && getters.getDeleteListenedEpisodeDownloads === true && getters.getEnableRssFeeds === true,
    // While the arguments of every download save sections, new downloads are
    // sections too, and so are those that started before they were saved with them
    videos: downloads && getters.getDeleteWatchedVideoDownloads === true &&
      !hasDownloadSectionsArgument(getters.getYtDlpDownloadCustomArgs)
  }
}

/**
 * Whether the cleanup removes any downloads
 * @param {Record<string, any>} getters
 */
export function isCleanupEnabled(getters) {
  const { episodes, videos } = getCleanupKinds(getters)
  return episodes || videos
}

/**
 * The history ID of the media that a download saved alone, or null for
 * downloads of several videos, such as playlists.
 * @param {any} download
 * @returns {string | null}
 */
export function getDownloadHistoryId(download) {
  if (isExternalMediaDownload(download)) return getExternalMediaHistoryId(download.retryPayload.externalUrl)
  return isVideoId(download?.videoId) ? download.videoId : null
}

/**
 * Whether the cleanup removes the download once its media was watched. Videos
 * only count as a whole: sections and playlists stay, and so do files that the
 * app didn't download.
 * @param {any} download
 * @param {CleanupKinds} kinds
 */
function isCleanedDownload(download, kinds) {
  if (download?.imported === true) return false
  if (isRssEpisodeDownload(download)) return kinds.episodes
  return kinds.videos && ['video', 'audio'].includes(download?.mode) && !isSectionDownload(download) &&
    getDownloadHistoryId(download) !== null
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
 * The downloads that the cleanup removes of the media with the given history
 * IDs, completed or still downloading.
 * @param {Record<string, any>} downloads
 * @param {Set<string>} historyIds
 * @param {CleanupKinds} kinds
 * @returns {number[]}
 */
export function findWatchedDownloadIds(downloads, historyIds, kinds) {
  if (historyIds.size === 0) return []
  return Object.values(downloads)
    .filter(download => (download.status === 'completed' || UNFINISHED_DOWNLOAD_STATUSES.has(download.status)) &&
      isCleanedDownload(download, kinds) &&
      historyIds.has(/** @type {string} */ (getDownloadHistoryId(download))))
    .map(download => download.id)
}

/**
 * What the cleanup does with the download once it gets its turn: the viewer
 * can turn the setting off, unmark the media or remove the download
 * meanwhile, also in other windows. Media watched while it still downloads
 * waits until its download completes.
 * @param {any} download the current record, undefined once it was removed
 * @param {object | undefined} historyEntry
 * @param {CleanupKinds} kinds
 * @returns {'remove' | 'wait' | 'keep'}
 */
export function watchedDownloadAction(download, historyEntry, kinds) {
  if (!download || !isCleanedDownload(download, kinds) || !isHistoryEntryWatched(historyEntry)) return 'keep'
  // Feeds can also link other files than media, such as images, which no one listens to
  if (download.status === 'completed') {
    return download.files?.some(file => downloadedFileMimeType(download, file) !== undefined) ? 'remove' : 'keep'
  }
  return UNFINISHED_DOWNLOAD_STATUSES.has(download.status) ? 'wait' : 'keep'
}
