import { FULLSCREEN_DOCK_HEADER_SELECTOR } from './useFullscreenDocks'
import { isMobilePlayer } from '../../../helpers/mobilePlayer'

/**
 * Clicks and double clicks on the video and its controls: resetting the playback rate, and which of them may enter or leave full screen.
 * @param {import('./playerContext').PlayerContext & {
 *   valueChangePopup: import('./useValueChangePopup').ValueChangePopup,
 *   getFullscreenTitleOverlay: () => HTMLElement | null,
 *   getResetPlaybackRate: () => number,
 *   getMobileTapDirection: (clientX: any, bounds?: any) => -1 | 0 | 1,
 *   getSkipDistance: import('./useSeeking').Seeking['getSkipDistance'],
 *   setPlaybackRate: (rate: number) => void,
 * }} options
 */
export function useControlsContainerClicks({
  video,
  getUi,
  valueChangePopup,
  getFullscreenTitleOverlay,
  getResetPlaybackRate,
  getMobileTapDirection,
  getSkipDistance,
  setPlaybackRate,
}) {
  /**
   * @param {MouseEvent} event
   */
  function handleControlsContainerClick(event) {
    if (event.ctrlKey || event.metaKey) {
      // stop shaka-player's click handler firing
      event.stopPropagation()

      const rate = getResetPlaybackRate()
      setPlaybackRate(rate)

      valueChangePopup.showValueChange(`${rate}x`, 'gauge')
    }
  }

  /**
   * Shaka handles double taps outside the phone layout, with one distance for
   * both sides of the video and in whole seconds. Give it that of the tapped side.
   * @param {MouseEvent} event
   */
  function updateTapSeekDistance(event) {
    const rewinds = event.target instanceof Element && event.target.closest('.shaka-rewind-container') !== null
    getUi().getControls().getConfig().tapSeekDistance = Math.max(1, Math.round(Math.abs(getSkipDistance(rewinds ? -1 : 1))))
  }

  let fullscreenTitleClickPending = false

  /**
   * Remember that a potential double-click began on the title because opening
   * its metadata dock can move the title before the second click lands.
   * @param {MouseEvent} event
   */
  function rememberFullscreenTitleClick(event) {
    if (event.detail === 1) {
      fullscreenTitleClickPending = true
    }
  }

  /**
   * Keep a double-click that began on the fullscreen title from reaching
   * Shaka's fullscreen toggle after the metadata layout moves its target.
   * @param {MouseEvent} event
   */
  function handleControlsContainerDoubleClick(event) {
    if (!fullscreenTitleClickPending) {
      return
    }

    fullscreenTitleClickPending = false
    event.preventDefault()
    event.stopImmediatePropagation()
  }

  /**
   * Shaka handles fullscreen double-clicks on the controls container itself.
   * Stop gestures that began on an actual control before that handler can
   * observe them; bubble-phase `.stop` handlers run too late for this case.
   * @param {MouseEvent} event
   */
  function handlePlayerControlDoubleClick(event) {
    if (!(event.target instanceof Element)) {
      return
    }

    if (event.target.closest(`${FULLSCREEN_DOCK_HEADER_SELECTOR}, .fullscreenDockResizeHandle, .fullscreenDockWidthHandle`)) {
      return
    }

    const interactiveTarget = event.target.closest(
      '.playerFullscreenTitleOverlay, .fullscreenActions, .dockedPanelOverlay, .chapterOverlay, .shortsTopControls, ' +
      '.shaka-controls-button-panel, .shaka-settings-menu, .shaka-context-menu'
    )
    if (!interactiveTarget && isMobilePlayer()) {
      // Keep side double-tap seeking, but replace center double-tap
      // fullscreen with the vertical phone gesture. A center double tap plays
      // or pauses instead (useMobileFullscreenGestures.js).
      if (getMobileTapDirection(event.clientX) !== 0) {
        return
      }
    } else if (!interactiveTarget) {
      return
    }

    event.preventDefault()
    event.stopImmediatePropagation()
  }

  /**
   * Clear a previous title click when a new click gesture starts elsewhere.
   * @param {MouseEvent} event
   */
  function handleFullscreenTitleMouseDown(event) {
    if (event.detail === 1 && event.target !== getFullscreenTitleOverlay()) {
      fullscreenTitleClickPending = false
    }
  }

  /**
   * Only start click-and-hold playback from the non-interactive player surface.
   * @param {EventTarget | null} target
   * @returns {boolean}
   */
  function isPlayerSurfaceTarget(target) {
    if (target === video.value) return true
    if (!(target instanceof Element)) return false

    // Play and replay buttons own their clicks, including Android end screens.
    if (target.closest('.shaka-play-button')) return false

    // Seek feedback remains hit-testable while transparent, including its
    // text and SVG paths. Those descendants belong to the player surface.
    return target.closest('.shaka-fast-forward-container, .shaka-rewind-container') !== null || [
      'playerTouchSurface',
      'shaka-scrim-container',
      'shaka-controls-container',
    ].some(className => target.classList.contains(className))
  }

  return {
    handleControlsContainerClick,
    updateTapSeekDistance,
    rememberFullscreenTitleClick,
    handleControlsContainerDoubleClick,
    handlePlayerControlDoubleClick,
    handleFullscreenTitleMouseDown,
    isPlayerSurfaceTarget,
  }
}

/** @typedef {ReturnType<typeof useControlsContainerClicks>} ControlsContainerClicks */
