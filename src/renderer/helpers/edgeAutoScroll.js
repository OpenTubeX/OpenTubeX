/** How close to a scroller's edge, in CSS pixels, a dragged item starts scrolling it */
export const AUTO_SCROLL_EDGE = 48

// A longer hold at the edge speeds up from this many milliseconds on, over this many more.
const HOLD_BOOST_DELAY = 500
const HOLD_BOOST_RAMP = 2000

/**
 * How fast a drag scrolls toward one end of a scroller: from -1 toward the
 * start to 1 toward the end, growing as the pointer nears or passes that edge,
 * and 0 between the edge zones.
 *
 * @param {number} pointer the pointer's position along the scroll axis
 * @param {number} start where the scroller starts along that axis
 * @param {number} end where it ends
 * @param {number} edge how wide each edge zone is
 */
export function edgeScrollSpeed(pointer, start, end, edge) {
  if (pointer < start + edge) return -Math.min(1, (start + edge - pointer) / edge)
  return Math.max(0, Math.min(1, (pointer - end + edge) / edge))
}

/**
 * Scrolls once per frame while a drag holds the pointer in an edge zone,
 * by `speed * pixelsPerMs` for each millisecond of the frame.
 *
 * @param {object} options
 * @param {() => number} options.getSpeed from -1 to 1, see edgeScrollSpeed
 * @param {(distance: number) => void} options.scrollBy
 * @param {number} [options.pixelsPerMs] at full speed
 * @param {number} [options.holdBoost] how much faster a long hold at full speed
 *   gets, as a multiple of `pixelsPerMs`. Slower speeds gain less, so moving
 *   away from the edge regains control.
 * @param {number} [options.maxFrameMs] limits the jump after a stalled frame
 * @param {boolean} [options.keepRunning] runs every frame until stopped, even
 *   at speed 0, for callers that also update the drag from it. Otherwise a
 *   frame at speed 0 stops it, and the next pointer move starts it again.
 */
export function createEdgeAutoScroll({ getSpeed, scrollBy, pixelsPerMs = 0.6, holdBoost = 0, maxFrameMs = 32, keepRunning = false }) {
  let frame = null
  let previousTime = 0
  let heldMs = 0
  let direction = 0

  /** @param {number} time */
  function step(time) {
    const speed = getSpeed()
    if (Math.sign(speed) !== direction) {
      direction = Math.sign(speed)
      heldMs = 0
    }
    if (speed === 0 && !keepRunning) {
      frame = null
      return
    }
    const elapsed = Math.max(0, Math.min(time - previousTime, maxFrameMs))
    previousTime = time
    heldMs += elapsed
    const boost = holdBoost * Math.max(0, Math.min(1, (heldMs - HOLD_BOOST_DELAY) / HOLD_BOOST_RAMP))
    scrollBy(speed * (1 + Math.abs(speed) * boost) * pixelsPerMs * elapsed)
    frame = requestAnimationFrame(step)
  }

  return {
    /**
     * Call on every pointer move. It only schedules the next frame, which
     * reads the speed, so pointer events read no layout.
     */
    start() {
      if (frame !== null) return
      previousTime = performance.now()
      frame = requestAnimationFrame(step)
    },
    stop() {
      cancelAnimationFrame(frame)
      frame = null
      heldMs = 0
    },
  }
}
