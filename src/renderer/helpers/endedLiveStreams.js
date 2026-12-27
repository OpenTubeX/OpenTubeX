import { toRaw } from 'vue'

import store from '../store/index'
import { mapConcurrently } from './concurrent-map.js'
import { getExternalMediaHistoryId, isExternalMediaHistoryId } from './externalMediaHistory.js'
import { hasReachedWatchedThreshold } from './history'
import { withLock } from './locks.js'
import { isPlatformEnabled } from './platformEnabled'
import { getPlatformFetch } from './platformFetch'
import { supportsYtDlp } from './ytDlpCapabilities'

// Live streams on Twitch and Kick play from their channel's address, so once
// they end, their history entries lead to a channel that isn't live. Their
// recordings have addresses of their own, which take the entries over.

const LOCK_NAME = 'opentubex-ended-live-streams'
/** The platforms whose live streams play from their channel's address, and which list their recordings */
const PLATFORM_IDS = new Set(['twitch', 'kick'])
const CONCURRENCY = 4
/** How far the device's clock and the platform's times can be apart */
const TOLERANCE_MS = 5 * 60_000
/** Some recordings only appear a while after their stream */
const RECORDING_WAIT_MS = 24 * 60 * 60_000
/**
 * Live playback trails the broadcast, and recordings start seconds after their
 * stream, so the recording continues a little earlier instead of skipping that
 */
const REWIND_SECONDS = 15

/** @typedef {import('../../platforms/types').PlatformItem} PlatformItem */

/** @type {Promise<void> | null} */
let running = null

/**
 * Replaces the history entries of live streams that ended with their
 * recordings, at the position the stream was left at, and removes those whose
 * recording didn't appear. Never rejects.
 * @returns {Promise<void>}
 */
export function replaceEndedLiveStreams() {
  if (!supportsYtDlp) return Promise.resolve()
  running ??= replaceAll()
    .catch(error => console.error('Failed to look up the recordings of watched live streams', error))
    .finally(() => { running = null })
  return running
}

async function replaceAll() {
  await store.dispatch('ensureHistoryLoaded')
  if (findLiveEntries().length === 0) return
  const { findPlatformChannel, getPlatform } = await import('../../platforms/index')
  // Another window may have replaced them meanwhile
  await withLock(LOCK_NAME, () => mapConcurrently(findLiveEntries(), CONCURRENCY, async (entry) => {
    const channel = findPlatformChannel(entry.videoId, { anyHost: false })
    if (!channel || !PLATFORM_IDS.has(channel.platform) || !isPlatformEnabled(channel.platform)) return
    try {
      const loaded = await getPlatform(channel.platform).getChannelWithPage(getPlatformFetch(channel.platform), channel.id, 'videos')
      // Without a channel, such as a deleted one, there are no recordings either
      const results = loaded ? (await loaded.page).results : []
      await replaceEntry(entry, results.flatMap(result => result.kind === 'item' ? [result.item] : []))
    } catch (error) {
      // The next check tries again
      console.warn('Could not look up the recording of a watched live stream', error)
    }
  }))
}

function findLiveEntries() {
  return toRaw(store.getters.getHistoryCacheSorted)
    .filter(entry => entry.isLive === true && isExternalMediaHistoryId(entry.videoId) && Number.isFinite(entry.timeWatched))
}

/**
 * @param {object} entry
 * @param {PlatformItem[]} items the channel's live stream and latest videos
 */
async function replaceEntry(entry, items) {
  const watchedAt = entry.timeWatched
  // Still the watched stream
  if (items.some(item => item.isLive && (item.published === null || item.published - TOLERANCE_MS <= watchedAt))) return

  const recording = findRecording(items, watchedAt, entry.published)
  if (!recording && Date.now() - watchedAt < RECORDING_WAIT_MS) return

  // Watched again, removed, or of another profile since
  const current = store.getters.getHistoryCacheById[entry.videoId]
  if (current?.isLive !== true || current.timeWatched !== watchedAt) return

  if (recording && !await store.dispatch('mergeHistoryBackup', [toRecordingEntry(current, recording)])) return
  await store.dispatch('removeFromHistory', entry.videoId)
}

/** @param {PlatformItem} item */
function startOf(item) {
  return item.startedAt ?? item.published
}

/**
 * The video that recorded the channel at a time. An upload can cover it too,
 * so the one that starts closest to the stream wins.
 * @param {PlatformItem[]} items
 * @param {number} watchedAt
 * @param {number} streamStart 0 when unknown
 * @returns {PlatformItem | undefined}
 */
function findRecording(items, watchedAt, streamStart) {
  const distance = (/** @type {PlatformItem} */ item) => Math.abs(startOf(item) - (streamStart > 0 ? streamStart : watchedAt))
  return items
    .filter(item => !item.isLive && item.duration > 0 && startOf(item) !== null &&
      watchedAt >= startOf(item) - TOLERANCE_MS && watchedAt <= startOf(item) + item.duration * 1000 + TOLERANCE_MS)
    .sort((a, b) => distance(a) - distance(b))[0]
}

/**
 * @param {object} entry the live stream's
 * @param {PlatformItem} recording
 */
function toRecordingEntry(entry, recording) {
  // Earlier versions didn't save how far a live stream was watched, only when
  const reached = entry.watchProgress > 0 ? entry.watchProgress : (entry.timeWatched - startOf(recording)) / 1000
  const watchProgress = store.getters.getWatchedProgressSavingMode === 'never'
    ? 0
    : Math.min(Math.max(reached - REWIND_SECONDS, 0), recording.duration)
  return {
    ...toRaw(entry),
    videoId: getExternalMediaHistoryId(recording.url),
    title: recording.title,
    thumbnail: recording.thumbnail,
    published: recording.published,
    lengthSeconds: recording.duration,
    ...(Number.isFinite(recording.viewCount) ? { viewCount: recording.viewCount } : {}),
    watchProgress,
    isWatched: hasReachedWatchedThreshold(watchProgress, recording.duration, store.getters.getWatchedPercentageThreshold),
    isLive: false,
  }
}
