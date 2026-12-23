/** @param {EventTarget | null} target */
export function isFullscreenDockTarget(target) {
  return target instanceof Element && target.closest('.fullscreenDockSheet') !== null
}

/**
 * Keeps the controls shown while keys, a TV remote or a gamepad move the focus through them, and remembers a focus that a closing full screen panel took away.
 * @param {import('./playerContext').PlayerContext & {
 *   gestures: import('./useMobileGestures').MobileGestures,
 *   playerInterface: import('./usePlayerInterface').PlayerInterface,
 *   scrollMiniPlayer: ReturnType<typeof import('./useScrollMiniPlayer').useScrollMiniPlayer>,
 *   tvOverlayRequested: import('vue').Ref<boolean>,
 * }} options
 */
export function useControlsKeptForNavigation({
  container,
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
   * Shaka keeps its controls shown while the keyboard moves the focus among
   * them, but it sees no keys from gamepads. Their focus is visible, though.
   * @param {EventTarget | null} target
   */
  function keepControlsShownForNavigation(target) {
    const controlsContainer = container.value?.querySelector('.shaka-controls-container')
    if (!(target instanceof Element) || !controlsContainer?.contains(target) || !target.matches(':focus-visible')) {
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

  /** @param {FocusEvent} event */
  function releaseControlsKeptForNavigation(event) {
    const controlsContainer = container.value?.querySelector('.shaka-controls-container')
    if (!controlsKeptForNavigation || controlsContainer == null ||
      (event.relatedTarget instanceof Node && controlsContainer.contains(event.relatedTarget))) {
      return
    }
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
    releaseControlsKeptForNavigation(event)
    if (event.relatedTarget === null && isFullscreenDockTarget(event.target)) fullscreenDockFocusLost = true
  }

  function clearFullscreenDockFocusLost() {
    fullscreenDockFocusLost = false
  }

  /**
   * Reading, scrolling or rearranging the side docks leaves the player controls
   * hidden: only activity over the video reveals them, so keep the movement from
   * Shaka. Shaka hides the cursor in its whole container while the pointer
   * rests, so show it again here.
   * @param {MouseEvent} event
   */
  function handleFullscreenDockMouseMove(event) {
    event.stopPropagation()
    container.value?.classList.remove('no-cursor')
  }

  return {
    handlePlayerFocusIn,
    getControlsKeptForNavigation: () => controlsKeptForNavigation,
    handlePlayerFocusOut,
    clearFullscreenDockFocusLost,
    handleFullscreenDockMouseMove,
  }
}

/** @typedef {ReturnType<typeof useControlsKeptForNavigation>} ControlsKeptForNavigation */
