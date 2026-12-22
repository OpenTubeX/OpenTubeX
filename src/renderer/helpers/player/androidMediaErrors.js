/** @type {WeakSet<Event>} */
const loadInterruptions = new WeakSet()

/**
 * Makes Shaka give up on a src= file that hasn't delivered its metadata yet.
 * It otherwise holds back every other load and unload until that arrives.
 * @param {HTMLVideoElement} video
 */
export function interruptSourceLoad(video) {
  const event = new Event('error')
  loadInterruptions.add(event)
  video.dispatchEvent(event)
}

/**
 * Android WebView can deliver an error event while video.error is null.
 * Shaka rejects an in-flight load even without a MediaError.
 * Keep those stale events out of the new load, but deliver actual failures.
 * @param {HTMLVideoElement} video
 * @returns {() => void}
 */
export function bindAndroidMediaErrors(video) {
  const handleError = event => {
    if (event.target === video && video.error === null && !loadInterruptions.has(event)) {
      event.stopImmediatePropagation()
    }
  }
  video.addEventListener('error', handleError, { capture: true })
  return () => video.removeEventListener('error', handleError, { capture: true })
}
