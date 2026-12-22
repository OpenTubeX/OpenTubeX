// @ts-check

// A touch that rests this long without moving presses the link, while one
// that starts a scroll moves sooner. Taps usually release before it.
export const TOUCH_PRESS_DELAY_MS = 90
const TOUCH_MOVE_TOLERANCE_PX = 10

const WATCH_LINK = /^#\/watch\/([\w-]{11})(?=$|[?#/])/

/**
 * @param {EventTarget | null} target
 * @returns {string | null} the ID of the video a link opens
 */
export function findWatchLinkVideoId(target) {
  const link = target instanceof Element ? target.closest('a[href^="#/watch/"]') : null
  return WATCH_LINK.exec(link?.getAttribute('href') ?? '')?.[1] ?? null
}

/**
 * Starts loading a video's streams when the viewer presses a link to it, a
 * moment before the click opens it. Unlike hovering, pressing shows the intent
 * to watch it, so YouTube only hears about videos the viewer opens: mouse
 * presses count at once, touches once they rest or lift without scrolling, and
 * keys when Enter activates the link.
 * @param {object} options
 * @param {(videoId: string) => void} options.prefetch
 * @param {EventTarget} [options.target]
 * @returns {() => void} removes the listeners
 */
export function installVideoPrefetchIntent({ prefetch, target = document }) {
  /** @type {{ pointerId: number, videoId: string, x: number, y: number, timer: ReturnType<typeof setTimeout> } | null} */
  let touch = null

  const cancelTouch = () => {
    if (touch === null) return
    clearTimeout(touch.timer)
    touch = null
  }

  const pressTouch = () => {
    if (touch === null) return
    const { videoId } = touch
    cancelTouch()
    prefetch(videoId)
  }

  /** @param {Event} event */
  const handlePointerDown = (event) => {
    const pointerEvent = /** @type {PointerEvent} */ (event)
    cancelTouch()
    const videoId = findWatchLinkVideoId(pointerEvent.target)
    if (videoId === null) return
    if (pointerEvent.pointerType === 'mouse') {
      // The primary button opens the video here, the middle one in a new tab
      if (pointerEvent.button === 0 || pointerEvent.button === 1) prefetch(videoId)
      return
    }
    touch = {
      pointerId: pointerEvent.pointerId,
      videoId,
      x: pointerEvent.clientX,
      y: pointerEvent.clientY,
      timer: setTimeout(pressTouch, TOUCH_PRESS_DELAY_MS)
    }
  }

  /** @param {Event} event */
  const handlePointerMove = (event) => {
    const pointerEvent = /** @type {PointerEvent} */ (event)
    if (touch === null || pointerEvent.pointerId !== touch.pointerId) return
    if (Math.hypot(pointerEvent.clientX - touch.x, pointerEvent.clientY - touch.y) > TOUCH_MOVE_TOLERANCE_PX) cancelTouch()
  }

  /** @param {Event} event */
  const handlePointerUp = (event) => {
    if (touch !== null && /** @type {PointerEvent} */ (event).pointerId === touch.pointerId) pressTouch()
  }

  /** @param {Event} event */
  const handleKeyDown = (event) => {
    const keyboardEvent = /** @type {KeyboardEvent} */ (event)
    if (keyboardEvent.key !== 'Enter' || keyboardEvent.repeat) return
    const videoId = findWatchLinkVideoId(keyboardEvent.target)
    if (videoId !== null) prefetch(videoId)
  }

  /** @type {[string, (event: Event) => void][]} */
  const listeners = [
    ['pointerdown', handlePointerDown],
    ['pointermove', handlePointerMove],
    ['pointerup', handlePointerUp],
    ['pointercancel', cancelTouch],
    ['scroll', cancelTouch],
    ['keydown', handleKeyDown],
  ]
  for (const [type, listener] of listeners) {
    target.addEventListener(type, listener, { capture: true, passive: true })
  }

  return () => {
    cancelTouch()
    for (const [type, listener] of listeners) {
      target.removeEventListener(type, listener, { capture: true })
    }
  }
}
