import { nextTick, ref, watch } from 'vue'
import store from '../../../store/index'
import { FullWindowButton } from '../player-components/FullWindowButton'
import { applyAnimationSpeed, getAnimationSpeedMultiplier } from '../../../helpers/animationSpeed'
import { updateOverlayScrollbars } from '../../../helpers/overlayScrollbars'
import { coverPage, keepFocusOffCoveredPage, uncoverPage } from '../../../helpers/player/fullWindowPage'
import { isReducedMotionEnabled } from '../../../helpers/reducedMotion'
import { shakaControls, shakaOverflowMenu } from './usePlayerControls'

const FULL_WINDOW_ANIMATION_DURATION_MS = 400

/**
 * Expands the player to the whole window, and animates the change.
 * @param {import('./playerContext').PlayerContext & {
 *   chaptersOverlay: import('./useChaptersOverlay').ChaptersOverlay,
 *   fullscreenPanels: import('./useFullscreenPanels').FullscreenPanels,
 *   gestures: import('./useMobileGestures').MobileGestures,
 *   playerControls: import('./usePlayerControls').PlayerControls,
 *   presentation: ReturnType<typeof import('./usePlayerPresentation').usePlayerPresentation>,
 *   rotationFullscreen: import('./useAndroidRotationFullscreen').AndroidRotationFullscreen,
 *   shortsControls: import('./useShortsControls').ShortsControls,
 *   applyPendingPresentationModes: () => void,
 *   exitPresentationModes: () => Promise<void>,
 * }} options
 */
export function useFullWindow({
  mediaTabId,
  events,
  container,
  isActiveTab,
  chaptersOverlay,
  fullscreenPanels,
  gestures,
  playerControls,
  presentation,
  rotationFullscreen,
  shortsControls,
  applyPendingPresentationModes,
  exitPresentationModes,
}) {
  const fullWindowPlaceholderHeight = ref(0)
  /** @type {Animation|null} */
  let fullWindowAnimation = null
  // The setFullWindow listener is attached once the player is mounted. An
  // early isActiveTab tick can run applyPendingPresentationModes before then, so
  // gate the full-window request on the listener being ready to avoid consuming
  // (and dropping) the startup flag while nothing is listening for the event.
  let fullWindowListenerReady = false
  // A video that starts in full window has no inline player to grow from.
  let skipNextFullWindowAnimation = false

  watch(() => isActiveTab.value && (presentation.isFullscreen.value || presentation.fullWindowLayout.value), (covers, _, onCleanup) => {
    if (covers) onCleanup(keepFocusOffCoveredPage(() => container.value, exitPresentationModes))
  })

  /**
   * Listens for full-window requests. The listener needs the mounted container
   * but not the Shaka UI, so a video that starts in full window is laid out
   * there before its first paint.
   */
  function registerFullWindowListener() {
    events.addEventListener('setFullWindow', async (/** @type {CustomEvent} */ event) => {
      const skipAnimation = skipNextFullWindowAnimation
      skipNextFullWindowAnimation = false

      // Moving the player while its overflow menu is open can leave both the
      // menu DOM and its submenu state stuck. Reset both synchronously; the
      // public hide method uses a timer and can otherwise lose a race with
      // the layout transition and the next overflow-button click.
      shortsControls.resetShortsOverflowMenu()

      fullWindowAnimation?.cancel()
      fullWindowAnimation = null

      const playerContainer = container.value
      const shouldAnimate = !skipAnimation && playerContainer !== null && !isReducedMotionEnabled()
      const animationDuration = shouldAnimate
        ? FULL_WINDOW_ANIMATION_DURATION_MS / getAnimationSpeedMultiplier(store.getters.getAnimationSpeed)
        : FULL_WINDOW_ANIMATION_DURATION_MS
      fullscreenPanels.suppressPanelTransitions(animationDuration + 50)
      let previousRect = shouldAnimate ? playerContainer.getBoundingClientRect() : null
      // Start from where a fullscreen swipe displaced the video, which fills the
      // player, without the video zoom that stays on it.
      const swipe = gestures.releaseMobileFullscreenSwipe()
      if (previousRect && swipe) {
        const { x, y, width, height } = previousRect
        const { offset, scale } = swipe
        previousRect = new DOMRect(x + width * (1 - scale) / 2, y + height * (1 - scale) / 2 + offset, width * scale, height * scale)
      }

      if (event.detail) {
        fullWindowPlaceholderHeight.value = playerContainer.getBoundingClientRect().height
      }

      presentation.fullWindowEnabled.value = event.detail
      chaptersOverlay.syncChapterOverlayButton()

      if (presentation.fullWindowEnabled.value) {
        fullscreenPanels.restoreDockedPanels()
      }

      if (presentation.fullWindowEnabled.value) {
        coverPage(mediaTabId)
      } else if (uncoverPage(mediaTabId)) {
        // Nested fullscreen or Picture-in-Picture can leave the page instance
        // with the zero-overflow range it measured while this class was active.
        updateOverlayScrollbars(document.body)
      }

      if (process.env.IS_IOS) document.dispatchEvent(new Event('fullscreenchange'))

      if (previousRect === null) {
        return
      }

      await nextTick()
      const nextRect = playerContainer.getBoundingClientRect()
      const animation = applyAnimationSpeed(playerContainer.animate([
        {
          transform: `translate(${previousRect.left - nextRect.left}px, ${previousRect.top - nextRect.top}px) scale(${previousRect.width / nextRect.width}, ${previousRect.height / nextRect.height})`,
          transformOrigin: 'top left'
        },
        {
          transform: 'none',
          transformOrigin: 'top left'
        }
      ], {
        duration: FULL_WINDOW_ANIMATION_DURATION_MS,
        easing: 'cubic-bezier(0.4, 0, 0.2, 1)'
      }))

      fullWindowAnimation = animation
      animation.addEventListener('finish', () => {
        if (fullWindowAnimation === animation) {
          fullWindowAnimation = null
        }
      })
    })

    // A rotation fullscreen that portrait ended while the video loaded must not
    // start in full window, so adopt the handoff first. It keeps watching for
    // portrait until this player can handle rotation.
    rotationFullscreen.adoptAndroidRotationFullscreen()
    fullWindowListenerReady = true
    applyPendingPresentationModes()
  }

  /** Enters full window for a video that starts there, without the animation. */
  function startInFullWindow() {
    skipNextFullWindowAnimation = true
    events.dispatchEvent(new CustomEvent('setFullWindow', { detail: true }))
  }

  function registerFullWindowButton() {
    applyPendingPresentationModes()

    /**
     * @implements {shaka.extern.IUIElement.Factory}
     */
    class FullWindowButtonFactory {
      create(rootElement, controls) {
        return new FullWindowButton(presentation.fullWindowEnabled.value, events, rootElement, controls)
      }
    }

    const fullWindowButtonFactory = new FullWindowButtonFactory()

    playerControls.registerOwnElement(shakaControls, 'ft_full_window', fullWindowButtonFactory)
    playerControls.registerOwnElement(shakaOverflowMenu, 'ft_full_window', fullWindowButtonFactory)
  }

  return {
    fullWindowPlaceholderHeight,
    getFullWindowAnimation: () => fullWindowAnimation,
    setFullWindowAnimation: value => { fullWindowAnimation = value },
    getFullWindowListenerReady: () => fullWindowListenerReady,
    registerFullWindowListener,
    registerFullWindowButton,
    startInFullWindow,
  }
}

/** @typedef {ReturnType<typeof useFullWindow>} FullWindow */
