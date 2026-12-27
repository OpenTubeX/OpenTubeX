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
/** The longest stream Twitch allows, for entries that don't tell when theirs started */
const MAX_STREAM_MS = 48 * 60 * 60_000
/** Kick only lists the latest recordings of a channel, this many */
const KICK_LIST_SIZE = 30
const MAX_PAGES = 10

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
      const { ended, recording } = await findRecording(entry, getPlatform(channel.platform), channel.id)
      if (ended) await replaceEntry(entry, recording)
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
 * @param {import('../../platforms/types').Platform} platform
 * @param {string} channelId
 * @returns {Promise<{ ended: boolean, recording?: PlatformItem }>} `ended` tells that the entry
 *   can go: its recording was found, or it is certain that the channel lists none
 */
async function findRecording(entry, platform, channelId) {
  const fetch = getPlatformFetch(platform.id)
  const loaded = await platform.getChannelWithPage(fetch, channelId, 'videos')
  // Without a channel, such as a deleted one, there are no recordings either
  if (!loaded) return { ended: isOverdue(entry) }

  const watchedAt = entry.timeWatched
  const earliestStart = (entry.published > 0 ? entry.published : watchedAt - MAX_STREAM_MS) - TOLERANCE_MS
  let page = await loaded.page
  for (let pages = 1; ; pages++) {
    const items = page.results.flatMap(result => result.kind === 'item' ? [result.item] : [])
    // Still the watched stream
    if (items.some(item => item.isLive && (item.published === null || item.published - TOLERANCE_MS <= watchedAt))) return { ended: false }

    const recording = pickRecording(items, watchedAt, entry.published)
    if (recording) return { ended: true, recording }

    // The newest videos come first, so the recording can't follow one from before the stream
    if (items.some(item => !item.isLive && item.published !== null && item.published < earliestStart)) return { ended: isOverdue(entry) }
    if (!page.continuation) return { ended: isOverdue(entry) && (platform.id !== 'kick' || items.length < KICK_LIST_SIZE) }
    if (pages === MAX_PAGES) return { ended: false }
    page = await platform.getChannelPage(fetch, loaded.channel, 'videos', page.continuation)
  }
}

/** Whether the recording of an entry's stream would have appeared by now */
function isOverdue(entry) {
  return Date.now() - entry.timeWatched >= RECORDING_WAIT_MS
}

/**
 * @param {object} entry
 * @param {PlatformItem} [recording]
 */
async function replaceEntry(entry, recording) {
  // Watched again, removed, or of another profile since
  const current = store.getters.getHistoryCacheById[entry.videoId]
  if (current?.isLive !== true || current.timeWatched !== entry.timeWatched) return

  // The entry can change while the recording is saved, so only what was copied is removed
  const { videoId, timeWatched, watchProgress } = current
  if (recording && !await store.dispatch('mergeHistoryBackup', [toRecordingEntry(current, recording)])) return
  await store.dispatch('removeFromHistoryIfUnchanged', { videoId, timeWatched, watchProgress })
}

/** @param {PlatformItem} item */
function startOf(item) {
  return item.startedAt ?? item.published
}

/**
 * The video that recorded the channel at a time. The next stream can start
 * within the tolerance, so the closest one wins.
 * @param {PlatformItem[]} items
 * @param {number} watchedAt
 * @param {number} streamStart 0 when unknown
 * @returns {PlatformItem | undefined}
 */
function pickRecording(items, watchedAt, streamStart) {
  /** How long before or after the video the stream was watched, 0 for during it */
  const gap = (/** @type {PlatformItem} */ item) => Math.max(startOf(item) - watchedAt, watchedAt - startOf(item) - item.duration * 1000, 0)
  const distance = (/** @type {PlatformItem} */ item) => streamStart > 0 ? Math.abs(startOf(item) - streamStart) : gap(item)
  return items
    .filter(item => !item.isLive && !item.isUpload && item.duration > 0 && startOf(item) !== null && gap(item) <= TOLERANCE_MS)
    .sort((a, b) => distance(a) - distance(b))[0]
}

/**
 * @param {object} entry the live stream's
 * @param {PlatformItem} recording
 */
function toRecordingEntry(entry, recording) {
  let reached = entry.watchProgress
  // Earlier versions didn't save how far a live stream was watched, only when
  if (!(reached > 0)) reached = store.getters.getWatchedProgressSavingMode === 'never' ? 0 : (entry.timeWatched - startOf(recording)) / 1000
  const watchProgress = Math.min(Math.max(reached - REWIND_SECONDS, 0), recording.duration)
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
