import { computed, onUnmounted, ref } from 'vue'
import store from '../../../store/index'

/**
 * Whether the controls, the title and the actions show over the video, also while it is paused.
 * @param {import('./playerContext').PlayerContext & {
 *   fullscreenActions: import('./useFullscreenActions').FullscreenActions,
 *   presentation: ReturnType<typeof import('./usePlayerPresentation').usePlayerPresentation>,
 *   getControlsKeptForNavigation: () => boolean,
 *   showAllControls: () => void,
 * }} options
 */
export function usePlayerInterface({
  props,
  playerPaused,
  getUi,
  fullscreenActions,
  presentation,
  getControlsKeptForNavigation,
  showAllControls,
}) {
  const pausedInterfaceRevealed = ref(false)
  const shakaControlsShown = ref(false)
  const isSubMenuOpened = ref(false)
  const actionDockFocused = ref(false)

  /** @type {number|null} */
  let pausedInterfaceRevealTimeout = null

  const showPlayerControlsWhenPaused = computed(() => store.getters.getShowPlayerControlsWhenPaused)

  const showFullscreenActionsWhenPaused = computed(() => store.getters.getShowFullscreenActionsWhenPaused)
  const playingInterfaceHideDelay = computed(() => store.getters.getPlayingInterfaceHideDelay)

  const playerControlsShown = computed(() => (
    shakaControlsShown.value &&
    (
      !playerPaused.value ||
      showPlayerControlsWhenPaused.value ||
      pausedInterfaceRevealed.value ||
      !presentation.fullscreenOrFullWindow.value
    )
  ))
  const actionDockVisible = computed(() => (
    fullscreenActions.visibleFullscreenActions.value.length > 0 &&
    !isSubMenuOpened.value &&
    (
      actionDockFocused.value || (
        (shakaControlsShown.value || props.shortsPlayer) &&
        (!playerPaused.value || showFullscreenActionsWhenPaused.value || pausedInterfaceRevealed.value)
      )
    )
  ))
  function clearPausedInterfaceReveal() {
    if (pausedInterfaceRevealTimeout !== null) {
      clearTimeout(pausedInterfaceRevealTimeout)
      pausedInterfaceRevealTimeout = null
    }

    pausedInterfaceRevealed.value = false
  }

  function revealPausedInterface() {
    if (!playerPaused.value || !presentation.fullscreenOrFullWindow.value) {
      return
    }

    pausedInterfaceRevealed.value = true

    if (pausedInterfaceRevealTimeout !== null) {
      clearTimeout(pausedInterfaceRevealTimeout)
    }

    pausedInterfaceRevealTimeout = window.setTimeout(() => {
      pausedInterfaceRevealTimeout = null
      // A control with a visible focus keeps the interface until the focus
      // leaves, see releaseControlsKeptForNavigation().
      if (getControlsKeptForNavigation()) return
      pausedInterfaceRevealed.value = false
    }, store.getters.getPausedInterfaceHideDelay * 1000)
  }

  onUnmounted(clearPausedInterfaceReveal)

  function setShowUiOnPaused(value) {
    const config = getUi()?.getControls().getConfig()
    if (config) config.showUIOnPaused = value
  }

  function showOverlayControls() {
    // Fullscreen can end after a playback-engine fallback released the UI.
    const controls = getUi()?.getControls()
    if (!controls) return
    showAllControls()
    controls.showUI()
    // showUI() acts like a pointer move, which ends Shaka's keyboard navigation.
    // A gamepad seek from the seek bar shows its result this way, while the
    // focus stays in the controls, see keepControlsShownForNavigation().
    if (getControlsKeptForNavigation()) {
      controls.getControlsContainer().classList.add('shaka-keyboard-navigation')
    }
  }

  return {
    pausedInterfaceRevealed,
    shakaControlsShown,
    isSubMenuOpened,
    actionDockFocused,
    getPausedInterfaceRevealTimeout: () => pausedInterfaceRevealTimeout,
    showPlayerControlsWhenPaused,
    showFullscreenActionsWhenPaused,
    playingInterfaceHideDelay,
    playerControlsShown,
    actionDockVisible,
    clearPausedInterfaceReveal,
    revealPausedInterface,
    setShowUiOnPaused,
    showOverlayControls,
  }
}

/** @typedef {ReturnType<typeof usePlayerInterface>} PlayerInterface */
