// @ts-check
import { withTimeoutFallback } from '../../sharedUtils.js'

const TIMEOUT_MS = 20_000

/**
 * Reads the length and size of a media file, which also tells whether the app can play it.
 * @param {string} url
 * @returns {Promise<{ duration: number | null, width: number, height: number }>} rejects when it can't be played
 */
export async function probeMedia(url) {
  const video = document.createElement('video')
  video.preload = 'metadata'
  video.muted = true
  const loaded = new Promise((resolve, reject) => {
    video.onloadedmetadata = () => resolve({
      duration: Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null,
      width: video.videoWidth,
      height: video.videoHeight
    })
    video.onerror = () => reject(new Error(video.error?.message || 'The file can not be played'))
  })
  video.src = url
  return await withTimeoutFallback(loaded, TIMEOUT_MS, null).then(info => {
    if (info === null) throw new Error('The file did not load')
    return info
  }).finally(() => {
    video.onloadedmetadata = null
    video.onerror = null
    video.removeAttribute('src')
    video.load()
  })
}
