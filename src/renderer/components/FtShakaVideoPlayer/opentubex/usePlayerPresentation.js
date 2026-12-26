import { computed, ref } from 'vue'

/**
 * Whether the player is shown fullscreen or full window.
 *
 * Shaka knows about a fullscreen change before the player has handled its
 * `fullscreenchange` event, so the predicates ask Shaka. The refs follow the
 * changes the player handled, for the template and computed state.
 * @param {{ getUi: () => import('shaka-player').ui.Overlay | null }} options
 */
export function usePlayerPresentation({ getUi }) {
  /** Native fullscreen, as of the last fullscreen change the player handled */
  const isFullscreen = ref(false)
  const fullWindowEnabled = ref(false)
  // Android's fullscreen host covers the page in document fullscreen, and
  // after leaving it until the device has rotated back.
  const androidFullscreenHostActive = ref(false)

  /** The reactive counterpart of {@link isFullscreenOrFullWindow} */
  const fullscreenOrFullWindow = computed(() => isFullscreen.value || fullWindowEnabled.value)
  /** Android's fullscreen host keeps the full-window layout while it covers the page */
  const fullWindowLayout = computed(() => fullWindowEnabled.value || androidFullscreenHostActive.value)

  function isNativeFullscreenActive() {
    return Boolean(getUi()?.getControls?.()?.isFullScreenEnabled?.())
  }

  /** Whether the panels open in the player's docks rather than beside it */
  function isFullscreenOrFullWindow() {
    return isNativeFullscreenActive() || fullWindowEnabled.value
  }

  /**
   * Whether the player covers the screen, also while Android's fullscreen
   * host stays after leaving fullscreen, which keeps the controls lock usable
   * during the rotation back.
   */
  function isPlayerFullscreenOrFullWindow() {
    return isFullscreenOrFullWindow() || androidFullscreenHostActive.value
  }

  return {
    isFullscreen,
    fullWindowEnabled,
    androidFullscreenHostActive,
    fullscreenOrFullWindow,
    fullWindowLayout,
    isNativeFullscreenActive,
    isFullscreenOrFullWindow,
    isPlayerFullscreenOrFullWindow,
  }
}
