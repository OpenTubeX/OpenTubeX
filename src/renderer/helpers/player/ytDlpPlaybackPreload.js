import { isYtDlpPlaybackSourceCacheable } from './ytDlpPlaybackCache.js'

export const MAX_YT_DLP_PRELOAD_COUNT = 10
export const DEFAULT_YT_DLP_PRELOAD_CONCURRENCY = 2
export const MAX_YT_DLP_PRELOAD_CONCURRENCY = 32
const PRELOAD_RETRY_DELAYS_MS = [1000, 2000]
const NON_RETRYABLE_PRELOAD_ERRORS = new Set([
  'yt-dlp is not available',
  'yt-dlp could not be found',
])

const pendingPreloadTasks = []
let activePreloadTasks = 0

function startPendingPreloadTasks() {
  while (pendingPreloadTasks.length > 0) {
    const task = pendingPreloadTasks[0]
    if (activePreloadTasks >= task.concurrency) return

    pendingPreloadTasks.shift()
    activePreloadTasks++

    Promise.resolve()
      .then(task.loadSource)
      .then(task.resolve, task.reject)
      .finally(() => {
        activePreloadTasks--
        startPendingPreloadTasks()
      })
  }
}

function scheduleYtDlpPlaybackPreload(loadSource, concurrency) {
  return new Promise((resolve, reject) => {
    pendingPreloadTasks.push({ loadSource, concurrency, resolve, reject })
    startPendingPreloadTasks()
  })
}

/**
 * Identifies every setting that requires fresh yt-dlp stream URLs.
 * @param {Record<string, unknown>} getters
 */
export function buildYtDlpPlaybackCacheKey(getters) {
  return JSON.stringify([
    // Sources stored since v6 keep the media requests iOS registers again
    'captions-v6',
    getters.getYtDlpSource,
    getters.getYtDlpChannel,
    getters.getYtDlpPath,
    getters.getYtDlpPlaybackAuthMode,
    getters.getYtDlpPlaybackCookiesPath,
    getters.getYtDlpPlaybackCookiesBrowser,
    getters.getYtDlpPlaybackCookiesBrowserProfile,
  ])
}

/**
 * @param {unknown} value
 */
export function normalizeYtDlpPreloadCount(value) {
  const count = Number(value)
  if (!Number.isInteger(count) || count <= 0) return 0
  return Math.min(count, MAX_YT_DLP_PRELOAD_COUNT)
}

/**
 * @param {unknown} value
 */
export function normalizeYtDlpPreloadConcurrency(value) {
  const concurrency = Number(value)
  if (!Number.isInteger(concurrency) || concurrency <= 0) {
    return DEFAULT_YT_DLP_PRELOAD_CONCURRENCY
  }
  return Math.min(concurrency, MAX_YT_DLP_PRELOAD_CONCURRENCY)
}

/**
 * Selects the videos that can actually play next. The watch queue takes
 * precedence over a playlist, which takes precedence over recommendations.
 * @param {object} options
 * @param {string} options.currentVideoId
 * @param {number} options.limit
 * @param {{ videoId?: string, route?: { path?: string } }[]} options.queuedVideos
 * @param {{ videoId?: string }[] | null} options.playlistVideos null outside a playlist
 * @param {{ videoId?: string }[]} options.recommendedVideos
 */
export function selectYtDlpPreloadVideoIds({
  currentVideoId,
  limit,
  queuedVideos,
  playlistVideos,
  recommendedVideos,
}) {
  const normalizedLimit = normalizeYtDlpPreloadCount(limit)
  if (normalizedLimit === 0) return []

  const candidates = queuedVideos.length > 0
    ? queuedVideos
    : playlistVideos !== null
      ? playlistVideos
      : recommendedVideos
  const videoIds = []
  const seen = new Set([currentVideoId])

  for (const candidate of candidates) {
    const videoId = candidate?.videoId
    if (typeof videoId !== 'string' || videoId === '' || seen.has(videoId)) continue
    // Queued media from other sites plays on its own page, not as a YouTube video.
    if (candidate.route && !candidate.route.path?.startsWith('/watch/')) continue

    seen.add(videoId)
    videoIds.push(videoId)
    if (videoIds.length === normalizedLimit) break
  }

  return videoIds
}

/**
 * Selects the RSS episodes that can play next, like
 * {@link selectYtDlpPreloadVideoIds}: from the watch queue, or else the playlist.
 * @param {object} options
 * @param {string | null} options.currentUrl the media that plays
 * @param {number} options.limit
 * @param {{ videoId?: string, route?: { path?: string, query?: Record<string, unknown> } }[]} options.queuedVideos
 * @param {{ videoId?: string }[] | null} options.playlistVideos null outside a playlist
 * @param {(url: string) => boolean} options.isRssEpisode
 * @returns {string[]} the addresses that the media page opens
 */
export function selectRssPreloadUrls({
  currentUrl,
  limit,
  queuedVideos,
  playlistVideos,
  isRssEpisode,
}) {
  const normalizedLimit = normalizeYtDlpPreloadCount(limit)
  if (normalizedLimit === 0) return []

  const candidates = queuedVideos.length > 0 ? queuedVideos : playlistVideos ?? []
  const urls = []
  const seen = new Set([currentUrl])

  for (const candidate of candidates) {
    // The queue opens media from other sites by its route, while playlists save its address as the video ID.
    const url = candidate?.route
      ? candidate.route.path === '/external-media' ? candidate.route.query?.url : null
      : candidate?.videoId
    if (typeof url !== 'string' || seen.has(url) || !isRssEpisode(url)) continue

    seen.add(url)
    urls.push(url)
    if (urls.length === normalizedLimit) break
  }

  return urls
}

/**
 * @param {string[]} videoIds
 * @param {object} options
 * @param {(videoId: string) => Promise<unknown>} options.loadSource
 * @param {number} [options.concurrency]
 * @param {(progress: { requested: number, completed: number, preloaded: number, failed: number }) => void} [options.onProgress]
 */
export async function preloadYtDlpPlaybackSources(videoIds, {
  loadSource,
  concurrency = DEFAULT_YT_DLP_PRELOAD_CONCURRENCY,
  onProgress = () => {},
}) {
  const uniqueVideoIds = [...new Set(videoIds.filter(videoId => typeof videoId === 'string' && videoId !== ''))]
  const normalizedConcurrency = normalizeYtDlpPreloadConcurrency(concurrency)
  let preloaded = 0
  let failed = 0
  let retryVideoIds = []

  async function preloadVideo(videoId, concurrency, retryQueue) {
    try {
      const source = await scheduleYtDlpPlaybackPreload(
        () => loadSource(videoId),
        concurrency
      )
      if (source !== null && isYtDlpPlaybackSourceCacheable(source)) {
        preloaded++
      } else if (source?.incomplete && !source.isLive && retryQueue) {
        retryQueue.push(videoId)
      } else {
        failed++
      }
    } catch (error) {
      if (retryQueue && !NON_RETRYABLE_PRELOAD_ERRORS.has(error?.message)) {
        retryQueue.push(videoId)
      } else {
        failed++
      }
    }
    onProgress({
      requested: uniqueVideoIds.length,
      completed: preloaded + failed,
      preloaded,
      failed,
    })
  }

  async function preloadBatch(videoIds, concurrency, retryQueue) {
    let nextIndex = 0
    async function worker() {
      while (nextIndex < videoIds.length) {
        await preloadVideo(videoIds[nextIndex++], concurrency, retryQueue)
      }
    }
    const workerCount = Math.min(videoIds.length, concurrency)
    await Promise.all(Array.from({ length: workerCount }, worker))
  }

  await preloadBatch(uniqueVideoIds, normalizedConcurrency, retryVideoIds)

  // Immediate playback retries can all fail under a large preload's contention.
  // Reduce concurrency for recovery without making a large playlist wait for
  // every timeout serially. Only count a video as completed after its final attempt.
  const retryConcurrency = Math.max(1, Math.floor(normalizedConcurrency / 2))
  for (let retry = 0; retry < PRELOAD_RETRY_DELAYS_MS.length && retryVideoIds.length > 0; retry++) {
    await new Promise(resolve => setTimeout(resolve, PRELOAD_RETRY_DELAYS_MS[retry]))
    const pendingVideoIds = retryVideoIds
    retryVideoIds = []
    const retryQueue = retry < PRELOAD_RETRY_DELAYS_MS.length - 1 ? retryVideoIds : null
    await preloadBatch(pendingVideoIds, retryConcurrency, retryQueue)
  }

  return {
    requested: uniqueVideoIds.length,
    preloaded,
    failed,
  }
}
