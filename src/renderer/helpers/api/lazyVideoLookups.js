// Video lookups that load their API client on first use, which keeps the
// clients out of the startup bundle of the list cards that offer them.

/**
 * @param {string} videoId
 * @returns {Promise<any[]>}
 */
export async function getLocalVideoChannels(videoId) {
  const { getLocalVideoChannels } = await import('./local')
  return getLocalVideoChannels(videoId)
}

/**
 * @param {string} videoId
 * @param {AbortSignal} [signal]
 * @returns {Promise<any>}
 */
export async function invidiousGetVideoInformation(videoId, signal) {
  const { invidiousGetVideoInformation } = await import('./invidious')
  return invidiousGetVideoInformation(videoId, signal)
}
