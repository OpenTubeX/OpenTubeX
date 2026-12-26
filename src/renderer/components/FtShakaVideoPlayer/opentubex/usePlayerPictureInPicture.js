import { keepControlsShown } from '../../../helpers/player/keepControlsShown'
import { ref, watch } from 'vue'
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
  isActiveTab,
  getUi,
  autoPictureInPicture,
  controlIcons,
  scrollMiniPlayer,
  videoGeometry,
  pictureInPictureActive,
  pictureInPictureStartPending,
}) {
  // Firefox closes the window when the video moves in the page. So a mini player
  // over another page stays where it is, hidden, instead of returning to its page.
  const heldInMiniPlayerLayer = ref(false)

  // The page shows the player again and needs it back.
  watch(isActiveTab, active => {
    if (active) heldInMiniPlayerLayer.value = false
  })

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

    heldInMiniPlayerLayer.value = !process.env.IS_NATIVE && scrollMiniPlayer.scrollMiniPlayerDetached.value
    if (scrollMiniPlayer.scrollMiniPlayerActive.value) {
      scrollMiniPlayer.deactivateScrollMiniPlayer()
    }

    autoPictureInPicture.notifyPictureInPictureState(true)
    controlIcons.syncPipToggleState(true)
  }

  function handleLeavePictureInPicture() {
    pictureInPictureActive.value = false
    heldInMiniPlayerLayer.value = false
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

  return { heldInMiniPlayerLayer, handleEnterPictureInPicture, handleLeavePictureInPicture }
}
