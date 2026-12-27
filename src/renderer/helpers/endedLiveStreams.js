import { toRaw } from 'vue'

import { getDataScope } from '../../datastores/handlers/dataScope.js'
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

/**
 * Saves the recording of a live stream whose history entry the channel's next
 * stream took over. Never rejects.
 * @param {object} stream the entry as it was before
 * @param {number} nextTimeWatched the watch time that the next stream's entry got
 * @returns {Promise<void>}
 */
export async function saveLiveStreamRecording(stream, nextTimeWatched) {
  if (supportsYtDlp) await replaceStream(stream, getDataScope(), nextTimeWatched)
}

async function replaceAll() {
  await store.dispatch('ensureHistoryLoaded')
  if (findLiveEntries().length === 0) return
  // Another window may have replaced them meanwhile
  await withLock(LOCK_NAME, () => {
    const scope = getDataScope()
    return mapConcurrently(findLiveEntries(), CONCURRENCY, entry => replaceStream(entry, scope))
  })
}

function findLiveEntries() {
  return toRaw(store.getters.getHistoryCacheSorted)
    .filter(entry => entry.isLive === true && isExternalMediaHistoryId(entry.videoId) && Number.isFinite(entry.timeWatched))
}

/**
 * @param {object} entry
 * @param {string | null} scope the data scope the entry is from
 * @param {number} [nextTimeWatched]
 */
async function replaceStream(entry, scope, nextTimeWatched) {
  // Another profile's history has nothing to do with it
  if (scope !== getDataScope()) return
  // What the entry says now, as playback changes it
  const stream = { ...toRaw(entry) }
  try {
    const { findPlatformChannel, getPlatform } = await import('../../platforms/index')
    const channel = findPlatformChannel(stream.videoId, { anyHost: false })
    if (!channel || !PLATFORM_IDS.has(channel.platform) || !isPlatformEnabled(channel.platform)) return
    const { ended, recording } = await findRecording(stream, getPlatform(channel.platform), channel.id)
    if (!ended || scope !== getDataScope()) return
    await store.dispatch('moveLiveStreamToRecording', {
      stream,
      recording: recording ? toRecordingEntry(stream, recording) : null,
      nextTimeWatched,
    })
  } catch (error) {
    // The next check tries again
    console.warn('Could not look up the recording of a watched live stream', error)
  }
}

/**
 * @param {object} stream the history entry
 * @param {import('../../platforms/types').Platform} platform
 * @param {string} channelId
 * @returns {Promise<{ ended: boolean, recording?: PlatformItem }>} `ended` tells that the entry
 *   can go: its recording was found, or it is certain that the channel lists none
 */
async function findRecording(stream, platform, channelId) {
  const fetch = getPlatformFetch(platform.id)
  const loaded = await platform.getChannelWithPage(fetch, channelId, 'videos')
  // A renamed channel still has its recordings, and a suspended one can return
  if (!loaded) return { ended: false }

  const earliestStart = (stream.published > 0 ? stream.published : stream.timeWatched - MAX_STREAM_MS) - TOLERANCE_MS
  /** @type {PlatformItem[]} */
  const videos = []
  let page = await loaded.page
  let isComplete = false
  for (let pages = 1; !isComplete; pages++) {
    const items = page.results.flatMap(result => result.kind === 'item' ? [result.item] : [])
    if (items.some(item => item.isLive && isSameStream(item, stream))) return { ended: false }
    videos.push(...items.filter(item => !item.isLive && item.published !== null))
    // The newest videos come first, so the recording can't follow one from before the stream
    isComplete = videos.some(video => video.published < earliestStart) || (!page.continuation && !page.isPartial)
    if (isComplete || !page.continuation || pages === MAX_PAGES) break
    page = await platform.getChannelPage(fetch, loaded.channel, 'videos', page.continuation)
  }
  // A video that wasn't listed could match better
  if (!isComplete) return { ended: false }
  const recording = pickRecording(videos, stream)
  return { ended: Boolean(recording) || Date.now() - stream.timeWatched >= RECORDING_WAIT_MS, recording }
}

/**
 * Whether the channel's live stream is the watched one, and not a later one.
 * @param {PlatformItem} item
 * @param {object} stream
 */
function isSameStream(item, stream) {
  return item.published === null || item.published - TOLERANCE_MS <= (stream.published > 0 ? stream.published : stream.timeWatched)
}

/** @param {PlatformItem} item */
function startOf(item) {
  return item.startedAt ?? item.published
}

/**
 * The video that recorded a stream, which starts with it. For streams whose
 * start is unknown, it is the one that was recording when they were watched.
 * @param {PlatformItem[]} videos
 * @param {object} stream
 * @returns {PlatformItem | undefined}
 */
function pickRecording(videos, stream) {
  const distance = (/** @type {PlatformItem} */ video) => stream.published > 0
    ? Math.abs(startOf(video) - stream.published)
    : Math.max(startOf(video) - stream.timeWatched, stream.timeWatched - startOf(video) - video.duration * 1000, 0)
  // The next stream can start within the tolerance, so the closest one wins
  return videos
    .filter(video => !video.isUpload && video.duration > 0 && distance(video) <= TOLERANCE_MS)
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
    ...entry,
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
