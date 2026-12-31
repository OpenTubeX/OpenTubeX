import { computed, watch } from 'vue'
import shaka from 'shaka-player'
import store from '../../../store/index'
import { usePhoneLayout } from '../../../composables/usePhoneLayout'
import { shouldRotateFullscreenToLandscape } from '../../../helpers/capacitorUi'
import { setPressed } from '../../../helpers/player/toggleState'

/**
 * Shaka's full screen button only knows native full screen. Keeps it in sync with rotation full screen, and turns portrait full screen to landscape for wide videos.
 * @param {import('./playerContext').PlayerContext & {
 *   fullscreenOrientation: import('./useFullscreenOrientation').FullscreenOrientation,
 *   presentation: ReturnType<typeof import('./usePlayerPresentation').usePlayerPresentation>,
 *   rotationFullscreen: import('./useAndroidRotationFullscreen').AndroidRotationFullscreen,
 *   scrollMiniPlayer: ReturnType<typeof import('./useScrollMiniPlayer').useScrollMiniPlayer>,
 *   touchControlsLock: ReturnType<typeof import('./useTouchControlsLock').useTouchControlsLock>,
 *   videoGeometry: import('./useVideoGeometry').VideoGeometry,
 *   getFinishAndroidFullscreenExit: () => (preserveOrientation?: boolean) => void,
 * }} options
 */
export function useFullscreenButton({
  t,
  getUi,
  fullscreenOrientation,
  presentation,
  rotationFullscreen,
  scrollMiniPlayer,
  touchControlsLock,
  videoGeometry,
  getFinishAndroidFullscreenExit,
}) {
  // Shaka's fullscreen button only knows native fullscreen and updates on
  // fullscreenchange. Rotation fullscreen also exits through it, so show that.
  // Overriding isFullScreenEnabled instead would make Shaka exit native
  // fullscreen on unload and Picture-in-Picture while none is active.
  function syncFullscreenButtonState() {
    const controls = getUi()?.getControls()
    const button = controls?.getControlsContainer().querySelector('.shaka-fullscreen-button')
    if (!(button instanceof HTMLElement)) return
    const enabled = rotationFullscreen.getAndroidRotationFullscreen() || controls.isFullScreenEnabled()
    const rotates = fullscreenButtonRotates.value
    button.querySelector(':scope > .shaka-ui-icon > path')?.setAttribute('d', enabled && !rotates
      ? shaka.ui.Enums.MaterialDesignSVGIcons.EXIT_FULLSCREEN
      : shaka.ui.Enums.MaterialDesignSVGIcons.FULLSCREEN)
    button.ariaLabel = rotates
      ? t('Video.Player.Rotate to Landscape')
      : controls.getLocalization().resolve(enabled ? 'EXIT_FULL_SCREEN' : 'FULL_SCREEN')
    setPressed(button, rotates ? null : enabled)
  }

  const isLandscape = usePhoneLayout('(orientation: landscape)')
  // The fullscreen button turns the portrait fullscreen that a swipe entered
  // to landscape for wide videos, instead of leaving it.
  const fullscreenButtonRotates = computed(() => store.getters.getFullscreenLandscapeRotation === 'button' && !isLandscape.value &&
    fullscreenOrientation.swipePortraitFullscreen.value && !fullscreenOrientation.chosenFullscreenOrientation.value &&
    (presentation.isFullscreen.value || rotationFullscreen.androidRotationFullscreenShown.value) && !touchControlsLock.touchControlsLocked.value &&
    shouldRotateFullscreenToLandscape(true, { videoWidth: videoGeometry.videoIntrinsicSize.value.width, videoHeight: videoGeometry.videoIntrinsicSize.value.height }, true, fullscreenOrientation.fullscreenAspectRatio.value))
  watch(fullscreenButtonRotates, syncFullscreenButtonState, { flush: 'sync' })

  function handleFullscreenButtonClick(event) {
    if (fullscreenButtonRotates.value) {
      event.preventDefault()
      event.stopImmediatePropagation()
      // The orientation watcher rotates the native fullscreen it leaves in
      // place. Rotation fullscreen, which a next video can continue the swipe's
      // fullscreen with, rotates here.
      fullscreenOrientation.swipePortraitFullscreen.value = false
      if (rotationFullscreen.getAndroidRotationFullscreen()) rotationFullscreen.lockAndroidRotationFullscreenOrientation()
      return
    }
    // Entering with the button rotates, also when the previous player's swipe
    // fullscreen or Rotate Screen choice was still to continue.
    if (!presentation.isFullscreen.value) {
      fullscreenOrientation.swipePortraitFullscreen.value = false
      fullscreenOrientation.chosenFullscreenOrientation.value = null
      fullscreenOrientation.deviceTurnedLandscape.value = false
    }
    getFinishAndroidFullscreenExit()(true)
    if (rotationFullscreen.getAndroidRotationFullscreen()) {
      event.preventDefault()
      event.stopImmediatePropagation()
      rotationFullscreen.exitAndroidRotationFullscreen()
      return
    }
    scrollMiniPlayer.handleFullscreenButtonClick(event)
  }

  return { syncFullscreenButtonState, fullscreenButtonRotates, handleFullscreenButtonClick }
}

/** @typedef {ReturnType<typeof useFullscreenButton>} FullscreenButton */
