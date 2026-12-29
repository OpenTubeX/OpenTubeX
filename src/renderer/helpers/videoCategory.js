import store from '../store'
import { getLocalVideoCategory } from './api/local'
import { getInvidiousVideoCategory } from './api/invidious'
import { requestWithFallback } from './api/fallback'

/**
 * Loads the category of a video, such as "Music", with the preferred backend
 * and its fallback.
 * @param {string} videoId
 * @param {AbortSignal} [signal]
 * @returns {Promise<string>}
 */
export async function loadVideoCategory(videoId, signal) {
  const { result } = await requestWithFallback({
    local: attemptSignal => getLocalVideoCategory(videoId, attemptSignal),
    invidious: attemptSignal => getInvidiousVideoCategory(videoId, attemptSignal),
  }, {
    backend: store.getters.getBackendPreference,
    fallback: store.getters.getBackendFallback,
    signal,
  })
  return result
}
