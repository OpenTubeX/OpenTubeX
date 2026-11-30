// @ts-check

/**
 * How long requests that playback doesn't need, such as the dislike count or
 * the late metadata, wait for a video to start playing before they go anyway.
 */
export const PLAYBACK_START_GATE_MAX_DELAY_MS = 2500

/**
 * Holds back work that would compete with a video's first media requests and
 * frames until the video plays, or until the delay passes.
 * @param {number} [maxDelayMs]
 * @returns {{ promise: Promise<void>, open: () => void, cancel: () => void, readonly isOpen: boolean }}
 */
export function createPlaybackStartGate(maxDelayMs = PLAYBACK_START_GATE_MAX_DELAY_MS) {
  let isOpen = false
  /** @type {() => void} */
  let resolve = () => {}
  /** @type {Promise<void>} */
  const promise = new Promise(_resolve => { resolve = () => _resolve() })
  const open = () => {
    if (isOpen) return
    isOpen = true
    clearTimeout(timer)
    resolve()
  }
  const timer = setTimeout(open, maxDelayMs)
  return {
    promise,
    open,
    /**
     * Drops the held work of a load that ended, such as one replaced by another
     * video or a closed tab. Without its timer, nothing keeps that work alive.
     */
    cancel() {
      if (isOpen) return
      clearTimeout(timer)
      resolve = () => {}
    },
    get isOpen() { return isOpen }
  }
}
