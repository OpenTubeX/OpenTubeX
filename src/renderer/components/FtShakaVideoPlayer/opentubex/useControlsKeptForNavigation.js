import store from '../../../store/index'

/** @param {EventTarget | null} target */
export function isFullscreenDockTarget(target) {
  return target instanceof Element && target.closest('.fullscreenDockSheet') !== null
}

/**
 * Keeps the controls shown while keys, a TV remote or a gamepad move the focus through them, and remembers a focus that a closing full screen panel took away.
 * @param {import('./playerContext').PlayerContext & {
 *   fullscreenPanels: import('./useFullscreenPanels').FullscreenPanels,
 *   gestures: import('./useMobileGestures').MobileGestures,
 *   playerInterface: import('./usePlayerInterface').PlayerInterface,
 *   scrollMiniPlayer: ReturnType<typeof import('./useScrollMiniPlayer').useScrollMiniPlayer>,
 *   tvOverlayRequested: import('vue').Ref<boolean>,
 * }} options
 */
export function useControlsKeptForNavigation({
  container,
  fullscreenPanels,
  gestures,
  playerInterface,
  scrollMiniPlayer,
  tvOverlayRequested,
}) {
  function handlePlayerFocusIn(event) {
    scrollMiniPlayer.handleScrollMiniPlayerEnter(event)
    if (!fullscreenDockFocusLost && !isFullscreenDockTarget(event.target)) playerInterface.revealPausedInterface()
    keepControlsShownForNavigation(event.target)
  }

  // Whether a visible focus in the controls holds them, see keepControlsShownForNavigation().
  let controlsKeptForNavigation = false

  /**
   * Whether an element is one of Shaka's controls, or of the fullscreen actions
   * beside them, which show and hide with them.
   * @param {EventTarget | null} target
   */
  function isInControls(target) {
    return target instanceof Node && (
      container.value?.querySelector('.shaka-controls-container')?.contains(target) ||
      fullscreenPanels.fullscreenActionsElement.value?.contains(target)
    ) === true
  }

  /**
   * Shaka keeps its controls shown while the keyboard moves the focus among
   * them, but it sees no keys from gamepads, and not the focus on the fullscreen
   * actions. Their focus is visible, though. So is one that a pointer gives the
   * seek bar or the volume slider after a key press, but the app hides it.
   * @param {EventTarget | null} target
   */
  function keepControlsShownForNavigation(target) {
    const controlsContainer = container.value?.querySelector('.shaka-controls-container')
    if (!(target instanceof Element) || controlsContainer == null || !isInControls(target) ||
      store.getters.getOutlinesHidden || !target.matches(':focus-visible')) {
      return
    }
    // Controls that only show the seek bar after a seek must show the focused one.
    gestures.showAllControls()
    // Shaka already started it for a focus from the keyboard, such as with Tab,
    // which a gamepad seek then has to keep too.
    if (!controlsContainer.classList.contains('shaka-keyboard-navigation')) {
      // Shows the controls and restarts their timer, which then sees the navigation.
      playerInterface.showOverlayControls()
      controlsContainer.classList.add('shaka-keyboard-navigation')
    }
    controlsKeptForNavigation = true
  }

  function releaseControlsKeptForNavigation() {
    const controlsContainer = container.value?.querySelector('.shaka-controls-container')
    if (controlsContainer == null) return
    controlsKeptForNavigation = false
    if (controlsContainer.classList.contains('shaka-keyboard-navigation') && !tvOverlayRequested.value) {
      // Lets them fade like after the pointer leaves.
      controlsContainer.classList.remove('shaka-keyboard-navigation')
      playerInterface.showOverlayControls()
    }
    // The paused interface's timeout passed while the focus held it, so it
    // starts again, or the interface hides when nothing reveals it anymore.
    if (playerInterface.pausedInterfaceRevealed.value && playerInterface.getPausedInterfaceRevealTimeout() === null) {
      playerInterface.pausedInterfaceRevealed.value = false
      playerInterface.revealPausedInterface()
    }
  }

  // Closing a dock hides its focused element, so Shaka and FtMobileSheet move the
  // focus back into the player. Only the viewer's next input may reveal the
  // paused interface again.
  let fullscreenDockFocusLost = false

  /** @param {FocusEvent} event */
  function handlePlayerFocusOut(event) {
    scrollMiniPlayer.handleScrollMiniPlayerLeave(event)
    if (controlsKeptForNavigation && !isInControls(event.relatedTarget)) releaseControlsKeptForNavigation()
    if (event.relatedTarget === null && isFullscreenDockTarget(event.target)) fullscreenDockFocusLost = true
  }

  /** @param {KeyboardEvent} event */
  function handleWindowKeyDown(event) {
    fullscreenDockFocusLost = false
    if (event.key === 'Tab' && !event.ctrlKey && !event.altKey && !event.metaKey) letTabReachHiddenControls()
  }

  function handleWindowPointerDown() {
    fullscreenDockFocusLost = false
    // Shaka ends the navigation when a mouse moves, but not for a tap.
    if (container.value?.querySelector('.shaka-controls-container.shaka-keyboard-navigation')) releaseControlsKeptForNavigation()
  }

  /**
   * Shaka shows its controls once one of them gets the focus. The hidden control
   * row can't take it (controlBar.css), so Tab would skip the whole row. Leave
   * it transparent, but focusable, until the browser has moved the focus.
   */
  function letTabReachHiddenControls() {
    const controlRow = container.value?.querySelector('.shaka-controls-container:not([shown]) .shaka-controls-button-panel')
    if (!(controlRow instanceof HTMLElement)) return
    controlRow.style.visibility = 'visible'
    controlRow.style.transition = 'none'
    setTimeout(() => {
      controlRow.style.visibility = ''
      controlRow.style.transition = ''
    })
  }

  // Shaka hides the cursor in its whole container while the pointer rests, and
  // movement over the docks doesn't reach it (useVideoPointerGestures.js).
  function showFullscreenDockCursor() {
    container.value?.classList.remove('no-cursor')
  }

  return {
    handlePlayerFocusIn,
    getControlsKeptForNavigation: () => controlsKeptForNavigation,
    handlePlayerFocusOut,
    handleWindowKeyDown,
    handleWindowPointerDown,
    showFullscreenDockCursor,
  }
}

/** @typedef {ReturnType<typeof useControlsKeptForNavigation>} ControlsKeptForNavigation */
