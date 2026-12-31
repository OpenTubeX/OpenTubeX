import { nextTick } from 'vue'
import { shouldRotateFullscreenToLandscape } from '../../../helpers/capacitorUi'

/**
 * Enters the presentation modes that this video starts in, follows full screen changes, and leaves full screen and full window on request.
 * @param {import('./playerContext').PlayerContext & {
 *   autoPictureInPicture: ReturnType<typeof import('./useAutoPictureInPicture').useAutoPictureInPicture>,
 *   chaptersOverlay: import('./useChaptersOverlay').ChaptersOverlay,
 *   fullWindow: import('./useFullWindow').FullWindow,
 *   fullscreenButtonSync: import('./useFullscreenButton').FullscreenButton,
 *   fullscreenOrientation: import('./useFullscreenOrientation').FullscreenOrientation,
 *   fullscreenPanels: import('./useFullscreenPanels').FullscreenPanels,
 *   gestures: import('./useMobileGestures').MobileGestures,
 *   musicAudio: import('./useMusicAudio').MusicAudio,
 *   platformFullscreen: import('./usePlatformFullscreen').PlatformFullscreen,
 *   playerInterface: import('./usePlayerInterface').PlayerInterface,
 *   presentation: ReturnType<typeof import('./usePlayerPresentation').usePlayerPresentation>,
 *   rotationFullscreen: import('./useAndroidRotationFullscreen').AndroidRotationFullscreen,
 *   scrollMiniPlayer: ReturnType<typeof import('./useScrollMiniPlayer').useScrollMiniPlayer>,
 *   shortsControls: import('./useShortsControls').ShortsControls,
 *   systemBars: import('./useAndroidSystemBars').AndroidSystemBars,
 *   touchControlsLock: ReturnType<typeof import('./useTouchControlsLock').useTouchControlsLock>,
 *   videoZoomGestures: ReturnType<typeof import('./useVideoZoom').useVideoZoom>,
 *   getAndroidFullscreenHost: () => any,
 *   mobileAdjustmentsVisible: import('vue').Ref<boolean>,
 *   getStartInPip: () => boolean,
 *   setStartInPip: (value: boolean) => void,
 * }} options
 */
export function usePresentationModes({
  props,
  tabId,
  events,
  video,
  isActiveTab,
  hasLoaded,
  shortsNavigationSuspended,
  getUi,
  autoPictureInPicture,
  chaptersOverlay,
  fullWindow,
  fullscreenButtonSync,
  fullscreenOrientation,
  fullscreenPanels,
  gestures,
  musicAudio,
  platformFullscreen,
  playerInterface,
  presentation,
  rotationFullscreen,
  scrollMiniPlayer,
  shortsControls,
  systemBars,
  touchControlsLock,
  videoZoomGestures,
  getAndroidFullscreenHost,
  mobileAdjustmentsVisible,
  getStartInPip,
  setStartInPip,
}) {
  let startInFullwindow = props.startInFullwindow
  let startInFullscreen = props.startInFullscreen

  function applyPendingPresentationModes() {
    // Full window needs no Shaka UI, so the player starts in it before its first paint.
    if (isActiveTab.value && startInFullwindow && fullWindow.getFullWindowListenerReady()) {
      startInFullwindow = false
      fullWindow.startInFullWindow()
    }

    if (!getUi()) {
      return
    }

    // Only Picture-in-Picture continues while the Watch page is hidden.
    if (isActiveTab.value) {
      if (startInFullscreen && hasLoaded.value && process.env.IS_CAPACITOR) {
        // A manual entry in progress also fulfills the request.
        if (presentation.androidFullscreenHostActive.value || rotationFullscreen.getAndroidRotationFullscreen() || fullscreenOrientation.getAndroidFullscreenEntering()) {
          startInFullscreen = false
        } else if (!process.env.IS_IOS && fullWindow.getFullWindowListenerReady() && video.value?.readyState && mobileAdjustmentsVisible.value) {
          // Native fullscreen would need a user gesture, which has expired by now.
          startInFullscreen = false
          if (!touchControlsLock.touchControlsLocked.value) {
            rotationFullscreen.enterAndroidRotationFullscreen(fullscreenOrientation.deviceTurnedLandscape.value ||
              shouldRotateFullscreenToLandscape(true, video.value, fullscreenOrientation.rotateFullscreenToLandscape.value, fullscreenOrientation.fullscreenAspectRatio.value))
          }
        }
      } else if (startInFullscreen && hasLoaded.value && process.env.IS_ELECTRON) {
        startInFullscreen = false
        window.ftElectron.requestFullscreen(tabId)
      }
    }

    if (
      getStartInPip() &&
      !musicAudio.audioOnlyMedia.value &&
      video.value?.readyState >= HTMLMediaElement.HAVE_METADATA &&
      getUi().getControls().isPiPAllowed() &&
      process.env.IS_ELECTRON
    ) {
      setStartInPip(false)
      autoPictureInPicture.restorePictureInPicture(props.autoPictureInPictureState?.autoPipActive === true)
    }
  }

  function fullscreenChangeHandler() {
    const fullscreen = presentation.isNativeFullscreenActive()
    const wasFullscreen = presentation.isFullscreen.value
    const retainDuringRotation = !shortsNavigationSuspended.value && isActiveTab.value &&
      wasFullscreen && !fullscreen && process.env.IS_ANDROID &&
      !!getAndroidFullscreenHost() && fullscreenOrientation.getAndroidFullscreenRotationRequested()
    // A fullscreen swipe's preview ends in the first frame of the new
    // presentation. The retained exit surface keeps it until rotation.
    if (!retainDuringRotation) gestures.releaseMobileFullscreenSwipe()
    if (shortsNavigationSuspended.value) return
    platformFullscreen.getFinishAndroidFullscreenExit()(true)
    presentation.androidFullscreenHostActive.value = !!getAndroidFullscreenHost() && document.fullscreenElement === getAndroidFullscreenHost()
    videoZoomGestures.handleVideoZoomFullscreenChange(fullscreen)
    if (!fullscreen) {
      fullscreenOrientation.swipePortraitFullscreen.value = false
      fullscreenOrientation.chosenFullscreenOrientation.value = null
      fullscreenOrientation.deviceTurnedLandscape.value = false
    }
    presentation.isFullscreen.value = fullscreen
    // Shaka's button updates on this event too, after this handler once Shaka
    // rebuilt its controls. The frame callback still runs before the next paint.
    if (fullscreenButtonSync.fullscreenButtonRotates.value) requestAnimationFrame(fullscreenButtonSync.syncFullscreenButtonState)
    if (props.shortsPlayer) {
      shortsControls.resetShortsOverflowMenu()
    }
    fullscreenPanels.suppressPanelTransitions(process.env.IS_CAPACITOR ? 500 : 100)
    chaptersOverlay.syncChapterOverlayButton()

    // Switching tabs can exit native fullscreen after this player becomes inactive.
    // The dock still needs to return to its inline location in that case.
    if (wasFullscreen && !fullscreen && !presentation.fullWindowEnabled.value) {
      fullscreenPanels.rememberAndCloseDockedPanels()
    }

    if (!isActiveTab.value) {
      // Switching tabs can exit native fullscreen after this player hid the bar.
      systemBars.syncAndroidNavigationBarVisibility()
      return
    }

    const orientationApplied = fullscreenOrientation.updateFullscreenOrientation(fullscreen)
    if (retainDuringRotation) platformFullscreen.retainAndroidFullscreenDuringRotation(orientationApplied)
    systemBars.syncAndroidStatusBarVisibility()

    if (fullscreen) {
      if (scrollMiniPlayer.scrollMiniPlayerActive.value) {
        scrollMiniPlayer.deactivateScrollMiniPlayer()
      }
      fullscreenPanels.restoreDockedPanels()
    } else {
      scrollMiniPlayer.updateScrollMiniPlayer()
    }

    nextTick(playerInterface.showOverlayControls)
  }

  async function exitPresentationModes() {
    if (!getUi()) return

    try {
      const controls = getUi().getControls()
      // Exit fullscreen if enabled
      if (controls.isFullScreenEnabled()) {
        const documentFullscreen = document.fullscreenElement !== null
        await controls.toggleFullScreen()
        // The exit promise can resolve before fullscreenchange closes the docks.
        if (documentFullscreen && presentation.isFullscreen.value) {
          await new Promise(resolve => {
            document.addEventListener('fullscreenchange', resolve, { once: true })
          })
        }
      }

      // Exit fullwindow if enabled
      if (presentation.fullWindowEnabled.value) {
        events.dispatchEvent(new CustomEvent('setFullWindow', {
          detail: false
        }))
      }
      // The full-window listener creates its exit animation after rendering.
      // Cancel it before navigation relocates the container into the mini-player.
      await nextTick()
      fullWindow.cancelFullWindowAnimation()
    } catch (error) {
      // Silently ignore errors if component is not fully initialized
      console.error('Error exiting player presentation modes:', error)
    }
  }

  return {
    setStartInFullwindow: value => { startInFullwindow = value },
    setStartInFullscreen: value => { startInFullscreen = value },
    applyPendingPresentationModes,
    fullscreenChangeHandler,
    exitPresentationModes,
  }
}

/** @typedef {ReturnType<typeof usePresentationModes>} PresentationModes */
