import store from '../store/index'
import { classifyInvidiousAvailability, classifyPlayerAvailability } from '../../removedVideos.js'
import { createLocalPlaylistAvailabilityChecker } from './api/local'
import { getInvidiousVideoAvailability } from './api/invidious'
import { requestWithFallback } from './api/fallback'

const CHECK_TIMEOUT_MS = 20_000

/** The desktop app's main process tracks removed videos, which needs the metadata history. */
export const supportsRemovedVideoTracking = !!process.env.IS_ELECTRON

export function isRemovedVideoTrackingEnabled() {
  return supportsRemovedVideoTracking && store.getters.getEnableVideoMetadataCache && store.getters.getTrackRemovedVideos
}

/**
 * Checks one video with the preferred API, and the other one if allowed when
 * the result is uncertain.
 * @param {string} videoId
 * @param {() => Promise<(videoId: string, signal: AbortSignal) => Promise<any>>} getLocalChecker
 * @returns {Promise<import('../../removedVideos.js').VideoAvailability>}
 */
async function checkVideo(videoId, getLocalChecker) {
  const certain = status => {
    if (status === 'uncertain') throw new Error(`Could not determine whether ${videoId} was removed`)
    return status
  }
  try {
    const { result } = await requestWithFallback({
      local: async () => certain(classifyPlayerAvailability(
        await (await getLocalChecker())(videoId, AbortSignal.timeout(CHECK_TIMEOUT_MS)), videoId)),
      invidious: async () => certain(classifyInvidiousAvailability(
        await getInvidiousVideoAvailability(videoId, AbortSignal.timeout(CHECK_TIMEOUT_MS)), videoId))
    }, { backend: store.getters.getBackendPreference, fallback: store.getters.getBackendFallback })
    return result
  } catch (error) {
    console.warn('Could not check a video that disappeared from a subscription feed', videoId, error)
    return 'uncertain'
  }
}

let checking = null
let checkAgain = false

async function checkClaimedVideos() {
  // One session for all checks. It is generated locally, and each request has its own timeout.
  let localChecker = null
  const getLocalChecker = () => (localChecker ??= createLocalPlaylistAvailabilityChecker().catch(error => {
    localChecker = null
    throw error
  }))
  while (isRemovedVideoTrackingEnabled()) {
    const claimed = await window.ftElectron.removedVideos.claim()
    if (!claimed || claimed.videoIds.length === 0) return
    const results = []
    // One at a time, as a channel can remove many videos at once.
    for (const videoId of claimed.videoIds) results.push({ videoId, status: await checkVideo(videoId, getLocalChecker) })
    await window.ftElectron.removedVideos.report(claimed.claim, results)
  }
}

/**
 * Checks the videos the main process found missing from subscription feeds
 * and that are due. Other windows check the ones they claimed.
 */
export function checkRemovedVideos() {
  if (!isRemovedVideoTrackingEnabled()) return Promise.resolve()
  if (checking) {
    checkAgain = true
    return checking
  }
  checking = (async () => {
    do {
      checkAgain = false
      await checkClaimedVideos()
    } while (checkAgain)
  })()
    .catch(error => console.error('Failed to check removed subscription videos', error))
    .finally(() => { checking = null })
  return checking
}

/**
 * Checks due videos now and whenever the main process finds more.
 * @returns {() => void} stops listening
 */
export function startRemovedVideoChecks() {
  if (!supportsRemovedVideoTracking) return () => {}
  checkRemovedVideos()
  // Checks that came due while tracking was off wait for it to be turned on again.
  const stopWatching = store.watch(() => isRemovedVideoTrackingEnabled(), (enabled) => {
    if (enabled) checkRemovedVideos()
  })
  const stopListening = window.ftElectron.removedVideos.onPending(checkRemovedVideos)
  return () => {
    stopWatching()
    stopListening()
  }
}
