import { keepControlsShown } from '../../../helpers/player/keepControlsShown'
import { watch } from 'vue'
import { tabMediaCoordinator } from '../../../tabs/TabMediaCoordinator'

/**
 * Follows the Picture-in-Picture window that the browser opens and closes.
 * @param {import('./playerContext').PlayerContext & {
 *   autoPictureInPicture: ReturnType<typeof import('./useAutoPictureInPicture').useAutoPictureInPicture>,
 *   controlIcons: import('./useControlStateIcons').ControlStateIcons,
 *   scrollMiniPlayer: ReturnType<typeof import('./useScrollMiniPlayer').useScrollMiniPlayer>,
 *   videoGeometry: import('./useVideoGeometry').VideoGeometry,
 *   pictureInPictureActive: import('vue').Ref<boolean>,
 *   pictureInPictureStartPending: import('vue').Ref<boolean>,
 * }} options
 */
export function usePlayerPictureInPicture({
  mediaTabId,
  getUi,
  autoPictureInPicture,
  controlIcons,
  scrollMiniPlayer,
  videoGeometry,
  pictureInPictureActive,
  pictureInPictureStartPending,
}) {
  /**
   * @param {PictureInPictureEvent} event
   */
  function handleEnterPictureInPicture(event) {
    pictureInPictureActive.value = true
    pictureInPictureStartPending.value = false
    videoGeometry.setPipWindow(event.pictureInPictureWindow)
    tabMediaCoordinator.setPictureInPicture(mediaTabId, true)
    videoGeometry.handlePictureInPictureResize()
    videoGeometry.getPipWindow().addEventListener('resize', videoGeometry.handlePictureInPictureResize)

    if (scrollMiniPlayer.scrollMiniPlayerActive.value) {
      scrollMiniPlayer.deactivateScrollMiniPlayer()
    }

    autoPictureInPicture.notifyPictureInPictureState(true)
    controlIcons.syncPipToggleState(true)
  }

  function handleLeavePictureInPicture() {
    pictureInPictureActive.value = false
    tabMediaCoordinator.setPictureInPicture(mediaTabId, false)

    if (videoGeometry.getPipWindow()) {
      videoGeometry.getPipWindow().removeEventListener('resize', videoGeometry.handlePictureInPictureResize)
    }

    videoGeometry.setPipWindow(null)
    videoGeometry.pipWindowWidth.value = null
    videoGeometry.pipWindowHeight.value = null

    autoPictureInPicture.notifyPictureInPictureState(false)
    controlIcons.syncPipToggleState(false)

    scrollMiniPlayer.updateScrollMiniPlayer()
  }

  // The inline player only shows a poster during Picture-in-Picture, so keep its
  // controls up instead of fading them as over a playing video. showUI()
  // restarts the fade once Picture-in-Picture ends.
  watch(pictureInPictureActive, active => {
    const controls = getUi()?.getControls()
    if (!controls) return
    keepControlsShown(controls, 'pictureInPicture', active)
    controls.showUI()
  })

  return { handleEnterPictureInPicture, handleLeavePictureInPicture }
}

/** @typedef {ReturnType<typeof usePlayerPictureInPicture>} PlayerPictureInPicture */
