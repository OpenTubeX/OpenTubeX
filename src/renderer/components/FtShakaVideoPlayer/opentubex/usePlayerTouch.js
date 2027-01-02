import { onMounted, onUnmounted, readonly, ref } from 'vue'
import { keepControlsShown } from '../../../helpers/player/keepControlsShown'
import { isFullscreenDockTarget } from './useControlsKeptForNavigation'

/**
 * Keeps the controls shown while a finger is on the player. Shaka only holds
 * them while the finger moves, so they would hide under one that rests, or that
 * scrolls something, for which the browser cancels its pointer. The touch events
 * go on until the finger leaves.
 * @param {import('./playerContext').PlayerContext} options
 */
export function usePlayerTouch({ container, getUi }) {
  const playerTouched = ref(false)

  /**
   * The side docks have nothing to do with the controls.
   * @param {EventTarget | null} target
   */
  function holdsControls(target) {
    return target instanceof Node && container.value?.contains(target) === true && !isFullscreenDockTarget(target)
  }

  /** @param {TouchEvent} event */
  function handlePlayerTouchStart(event) {
    const controls = getUi()?.getControls()
    if (!controls || !holdsControls(event.target)) return
    playerTouched.value = true
    keepControlsShown(controls, 'touch', true)
  }

  /** Lets the controls hide again, after their whole delay. */
  function endPlayerTouch() {
    if (!playerTouched.value) return
    playerTouched.value = false
    const controls = getUi()?.getControls()
    if (!controls) return
    keepControlsShown(controls, 'touch', false)
    // Shaka's timer may have run out meanwhile. showUI() would reveal hidden controls.
    if (controls.getControlsContainer().hasAttribute('shown')) controls.showUI()
  }

  /** @param {TouchEvent} event */
  function handleTouchEnd(event) {
    if (!Array.from(event.touches).some(({ target }) => holdsControls(target))) endPlayerTouch()
  }

  // On the window, as the player stops the end of some touches.
  const listeners = new AbortController()
  onMounted(() => {
    for (const type of ['touchend', 'touchcancel']) {
      window.addEventListener(type, handleTouchEnd, { capture: true, passive: true, signal: listeners.signal })
    }
  })
  onUnmounted(() => listeners.abort())

  return { playerTouched: readonly(playerTouched), handlePlayerTouchStart, endPlayerTouch }
}

/** @typedef {ReturnType<typeof usePlayerTouch>} PlayerTouch */
