/** How long a press picks up a tab or card to drag it */
export const DRAG_HOLD_DELAY = 400
/** How long a press opens a context menu or another secondary action */
export const MENU_HOLD_DELAY = 500
/** How far a held pointer may wander, in CSS pixels, before the hold counts as a scroll or drag instead */
export const HOLD_TOLERANCE = 10

/**
 * Runs `onHold` once the press that `event` started has stayed down and
 * within `tolerance` of where it started for `delay`. Feed the press's moves
 * to `move` and end it with `cancel` when it is released or cancelled.
 *
 * @param {PointerEvent} event
 * @param {object} options
 * @param {number} options.delay
 * @param {number} [options.tolerance]
 * @param {() => void} options.onHold
 */
export function startPointerHold(event, { delay, tolerance = HOLD_TOLERANCE, onHold }) {
  const { pointerId, clientX: startX, clientY: startY } = event
  let timer = setTimeout(() => {
    timer = null
    onHold()
  }, delay)

  function cancel() {
    clearTimeout(timer)
    timer = null
  }

  return {
    /** Whether the hold has neither run nor been abandoned yet */
    get pending() {
      return timer !== null
    },
    /**
     * @param {PointerEvent} moveEvent
     * @returns {boolean} true if this move abandoned the pending hold
     */
    move(moveEvent) {
      if (timer === null || moveEvent.pointerId !== pointerId ||
        Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) <= tolerance) return false
      cancel()
      return true
    },
    cancel,
  }
}

/**
 * Releasing a hold or a drag, even a cancelled one, would otherwise click the
 * element it started on. The release's click is skipped until the next press:
 * Android's WebView can dispatch it after timers that the release queued.
 */
export function suppressReleaseClick() {
  const suppress = event => {
    // Keyboard activations are never the release's click.
    if (event.detail === 0) return
    event.preventDefault()
    event.stopPropagation()
    stop()
  }
  const stop = () => {
    window.removeEventListener('click', suppress, true)
    window.removeEventListener('blur', stop)
    window.removeEventListener('pointerdown', stop, true)
  }
  window.addEventListener('click', suppress, true)
  // A release without a click, such as one away from the element, or in
  // another window, leaves the next press's click alone.
  window.addEventListener('pointerdown', stop, true)
  window.addEventListener('blur', stop)
}
