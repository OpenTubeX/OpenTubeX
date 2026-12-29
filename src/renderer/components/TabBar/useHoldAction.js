import { lightHaptic } from '../../helpers/mobileHaptics'
import { DRAG_HOLD_DELAY, startPointerHold } from '../../helpers/pointerHold'

/**
 * A button whose tap runs one action and whose hold, context menu, or
 * ContextMenu key runs another, like the tab cards' actions menu. Bind
 * `start`, `move`, `cancel` (pointerup, pointercancel, pointerleave),
 * `contextMenu`, `keydown` and `click`.
 *
 * @param {() => void} hold
 * @param {() => boolean} [isHoldOpen] true while the hold action's view is showing
 */
export function useHoldAction(hold, isHoldOpen = () => false) {
  /** @type {ReturnType<typeof startPointerHold> | null} */
  let press = null
  let held = false

  function cancel() {
    press?.cancel()
    press = null
  }

  function runHold() {
    cancel()
    held = true
    hold()
  }

  return {
    cancel,
    /** @param {PointerEvent} event */
    start(event) {
      held = false
      cancel()
      if (event.button !== 0) return
      // Same as the tab cards beside it, which pick up after this long.
      press = startPointerHold(event, {
        delay: DRAG_HOLD_DELAY,
        onHold: () => {
          lightHaptic()
          runHold()
        },
      })
    },
    // A finger that slides off the button scrolls or drags instead.
    /** @param {PointerEvent} event */
    move(event) {
      press?.move(event)
    },
    // Android also reports a touch hold as a context menu after the timer.
    contextMenu() {
      if (!isHoldOpen()) runHold()
    },
    /** @param {KeyboardEvent} event */
    keydown(event) {
      if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
      event.preventDefault()
      runHold()
    },
    /**
     * Skips only the click that ends a pointer hold. Keyboard clicks
     * (detail 0) always tap, even right after the ContextMenu key.
     * @param {MouseEvent} event
     * @param {() => void} tap
     */
    click(event, tap) {
      const endsHold = held && event.detail !== 0
      held = false
      if (!endsHold) tap()
    },
  }
}
