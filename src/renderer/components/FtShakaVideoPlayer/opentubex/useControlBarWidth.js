import { ref } from 'vue'

const USE_OVERFLOW_MENU_WIDTH_THRESHOLD = 634

/**
 * Moves the control bar buttons to the overflow menu while the player is too narrow for them.
 * @param {import('./playerContext').PlayerContext & {
 *   scrollMiniPlayer: ReturnType<typeof import('./useScrollMiniPlayer').useScrollMiniPlayer>,
 *   scheduleControlPanelLayout: (controlPanel: HTMLElement, panelResized?: boolean) => void,
 * }} options
 */
export function useControlBarWidth({ container, getUi, scrollMiniPlayer, scheduleControlPanelLayout }) {
  const onlyUseOverFlowMenu = ref(false)

  /** @type {ResizeObserver|null} */
  let containerResizeObserver = null

  /** @type {ResizeObserverCallback} */
  function resized(entries) {
    const inlineSize = entries[0].contentBoxSize[0].inlineSize
    // Ignore measurements taken while the tab is hidden (an ancestor is
    // display:none, so the inline size collapses to 0). Treating that as
    // "narrow" would wrongly fold the whole control bar into the overflow
    // menu, and it would stay collapsed once the tab is presented again.
    if (inlineSize === 0) {
      return
    }
    // Mini-player controls are separate from Shaka's hidden inline controls.
    // Changing their layout here rebuilds every Shaka control at both ends of
    // the animation, even though the inline layout often has not changed.
    // Mobile players always use the overflow menu.
    if (!getUi()?.isMobile() && !scrollMiniPlayer.scrollMiniPlayerActive.value && !scrollMiniPlayer.scrollMiniPlayerAnimating.value && !scrollMiniPlayer.scrollMiniPlayerDragStyle.value) {
      onlyUseOverFlowMenu.value = inlineSize <= USE_OVERFLOW_MENU_WIDTH_THRESHOLD
    }
    scrollMiniPlayer.rememberInlinePlayerLayoutHeight()
    scrollMiniPlayer.repairScrollMiniPlaceholderHeight()
  }

  // Remeasure the control bar layout once the tab becomes presented. A player
  // that mounted in a background tab could not measure its real width, and the
  // ResizeObserver does not always fire for an ancestor display:none toggle.
  function remeasureControlPanelWidth() {
    if (!getUi() || scrollMiniPlayer.scrollMiniPlayerActive.value || scrollMiniPlayer.scrollMiniPlayerAnimating.value || scrollMiniPlayer.scrollMiniPlayerDragStyle.value) {
      return
    }
    const width = container.value?.getBoundingClientRect().width ?? 0
    if (width > 0) {
      if (!getUi().isMobile()) onlyUseOverFlowMenu.value = width <= USE_OVERFLOW_MENU_WIDTH_THRESHOLD

      const controlPanel = container.value?.querySelector('.shaka-controls-button-panel')
      if (controlPanel instanceof HTMLElement) {
        scheduleControlPanelLayout(controlPanel)
      }
    }
  }

  /** Measures the player now and whenever it is resized. */
  function trackControlBarWidth() {
    if (getUi().isMobile()) {
      onlyUseOverFlowMenu.value = true
    } else {
      const initialWidth = container.value.getBoundingClientRect().width
      // A zero width means the player mounted in a non-presented tab (an
      // ancestor is display:none), not that the player is actually narrow.
      // Default to the full control bar; the resize/presentation remeasure
      // decides the real layout once the tab is visible.
      onlyUseOverFlowMenu.value = initialWidth > 0 && initialWidth <= USE_OVERFLOW_MENU_WIDTH_THRESHOLD
    }
    // Also remembers the inline height, which a mini player docking from a
    // hidden Watch view needs on phones too.
    containerResizeObserver = new ResizeObserver(resized)
    containerResizeObserver.observe(container.value)
  }

  function releaseControlBarWidth() {
    containerResizeObserver?.disconnect()
    containerResizeObserver = null
  }

  return { onlyUseOverFlowMenu, remeasureControlPanelWidth, trackControlBarWidth, releaseControlBarWidth }
}

/** @typedef {ReturnType<typeof useControlBarWidth>} ControlBarWidth */
