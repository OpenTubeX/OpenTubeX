import router from '../router/index'
import store from '../store'
import { getLocalClip, getLocalHistoryMetadata } from './api/local'
import { getClipInvidious, getInvidiousHistoryMetadata } from './api/invidious'
import { requestWithFallback } from './api/fallback'
import { anyRequestSignal } from './networkRecovery'
import { parseHistoryRepairPlayer } from '../../historyRepair'

/**
 * Loads the title, author and duration of a video with the preferred backend
 * and its fallback, as a video object for playlists and the watch queue.
 * @param {string} videoId
 * @param {AbortSignal} signal
 */
export async function loadVideoMetadata(videoId, signal) {
  const loadMetadata = async (loader, attemptSignal) => {
    const requestSignal = anyRequestSignal([attemptSignal, AbortSignal.timeout(20_000)])
    const metadata = await loader(videoId, requestSignal)
    requestSignal.throwIfAborted()
    return metadata
  }
  const loadInvidious = async attemptSignal => {
    const info = await loadMetadata(getInvidiousHistoryMetadata, attemptSignal)
    if (info?.error || info?.videoId !== videoId) throw new Error('Video metadata unavailable')
    return { ...info, published: info.published * 1000, isLive: info.liveNow }
  }
  const loadLocal = async attemptSignal => parseHistoryRepairPlayer(await loadMetadata(getLocalHistoryMetadata, attemptSignal), videoId)
  const { result: info } = await requestWithFallback({ local: loadLocal, invidious: loadInvidious }, {
    backend: store.getters.getBackendPreference,
    fallback: store.getters.getBackendFallback,
    signal,
  })
  if (typeof info.title !== 'string' || !info.title.trim()) throw new Error('Video title unavailable')
  return { ...info, videoId, type: 'video', lengthSeconds: Number(info.lengthSeconds) || 0 }
}

/**
 * Finds the video and start time that a clip link stands for.
 * @param {string} clipId
 * @param {string | null} sourceTabId the tab with the link, `null` without tabs
 * @param {boolean} opensNewPage whether the video opens in a new tab or window
 * @returns {Promise<object | null>} the result `getYoutubeUrlInfo` has for a link to that video,
 *   or `null` if its tab closed or opened another page meanwhile, which the video must not replace
 */
export async function getClipVideoInfo(clipId, sourceTabId, opensNewPage) {
  const getPage = () => sourceTabId ? store.getters.getTabById(sourceTabId)?.route.path : router.currentRoute.value.path
  const page = getPage()
  const result = await resolveClip(clipId)
  return opensNewPage || getPage() === page ? result : null
}

/** @param {string} clipId */
async function resolveClip(clipId) {
  try {
    const { result: { videoId, startTime } } = await requestWithFallback({
      local: signal => getLocalClip(clipId, signal),
      invidious: signal => getClipInvidious(clipId, signal),
    }, {
      backend: store.getters.getBackendPreference,
      fallback: store.getters.getBackendFallback,
      signal: AbortSignal.timeout(20_000),
    })
    return { urlType: 'video', videoId, timestamp: String(startTime) }
  } catch (error) {
    console.error('Unable to resolve the clip link', error)
    return { urlType: 'unknown' }
  }
}
