import { onBeforeUnmount, ref, watch } from 'vue'
import { androidRotationFullscreenHandoffs } from '../../../helpers/player/androidFullscreen'
import store from '../../../store/index'
import { isLandscapeLocked, isRequestedTurnPending, requestOrientation, setLandscapeOrientation } from '../../../helpers/capacitorUi'
import {
  isAndroidDeviceLandscape,
  observeAndroidDisplayRotation,
  observeAndroidDeviceRotation,
  setAndroidNavigationBarVisible,
  setVideoBehindStatusBar,
} from '../../../helpers/androidUi'

/** @param {HTMLElement} host */
function closePopover(host) {
  // Leaving full window and the top layer in the same style pass makes Android's
  // WebView 119 drop the contents of size containers that a rotated layout
  // rebuilt, such as the comments beside the video.
  host.getBoundingClientRect()
  if (host.matches(':popover-open')) host.hidePopover()
  host.removeAttribute('popover')
}

/**
 * Full screen that follows rotating the device. Browsers only allow native full screen after a tap, so this shows the player in a popover with full window instead, and hands it over to the next video.
 * @param {import('./playerContext').PlayerContext & {
 *   fullscreenOrientation: import('./useFullscreenOrientation').FullscreenOrientation,
 *   musicAudio: import('./useMusicAudio').MusicAudio,
 *   presentation: ReturnType<typeof import('./usePlayerPresentation').usePlayerPresentation>,
 *   scrollMiniPlayer: ReturnType<typeof import('./useScrollMiniPlayer').useScrollMiniPlayer>,
 *   systemBars: import('./useAndroidSystemBars').AndroidSystemBars,
 *   touchControlsLock: ReturnType<typeof import('./useTouchControlsLock').useTouchControlsLock>,
 *   getAndroidFullscreenHost: () => any,
 *   getFullWindowListenerReady: () => boolean,
 *   mobileAdjustmentsVisible: import('vue').Ref<boolean>,
 *   pictureInPictureActive: import('vue').Ref<boolean>,
 *   setStartInFullscreen: (value: boolean) => void,
 *   setStartInFullwindow: (value: boolean) => void,
 *   syncFullscreenButtonState: () => void,
 * }} options
 */
export function useAndroidRotationFullscreen({
  props,
  events,
  video,
  isActiveTab,
  getUi,
  fullscreenOrientation,
  musicAudio,
  presentation,
  scrollMiniPlayer,
  systemBars,
  touchControlsLock,
  getAndroidFullscreenHost,
  getFullWindowListenerReady,
  mobileAdjustmentsVisible,
  pictureInPictureActive,
  setStartInFullscreen,
  setStartInFullwindow,
  syncFullscreenButtonState,
}) {
  let androidRotationFullscreen = false
  // The same, for state that depends on it
  const androidRotationFullscreenShown = ref(false)
  let androidRotationOrientationLocked = false
  let androidRotationLockAttempt = 0

  function exitAndroidRotationFullscreen() {
    androidRotationLockAttempt++
    if (!androidRotationFullscreen) return
    androidRotationFullscreen = androidRotationFullscreenShown.value = false
    fullscreenOrientation.swipePortraitFullscreen.value = false
    fullscreenOrientation.chosenFullscreenOrientation.value = null
    syncFullscreenButtonState()
    if (androidRotationOrientationLocked) {
      androidRotationOrientationLocked = false
      setLandscapeOrientation(false).catch(() => {})
    }
    if (presentation.fullWindowEnabled.value) events.dispatchEvent(new CustomEvent('setFullWindow', { detail: false }))
    const host = getAndroidFullscreenHost()
    if (host) closePopover(host)
    setAndroidNavigationBarVisible(true).catch(() => {})
    systemBars.syncAndroidStatusBarVisibility()
  }

  function handleAndroidRotationPopoverToggle(event) {
    if (event.newState === 'closed') exitAndroidRotationFullscreen()
  }

  function handleAndroidRotation(landscape) {
    if (!isActiveTab.value || !getUi() || !getFullWindowListenerReady() || touchControlsLock.touchControlsLocked.value) return
    if (pictureInPictureActive.value || fullscreenOrientation.getAndroidFullscreenEntering()) return
    // Fullscreen turns the screen itself, which must not toggle it again. Physical rotation is current.
    if (!store.getters.getFullscreenRotationIgnoresSystemLock && isRequestedTurnPending()) return
    // The screen keeps the orientation that the Rotate Screen button chose.
    if (fullscreenOrientation.chosenFullscreenOrientation.value && (androidRotationFullscreen || presentation.isNativeFullscreenActive())) return
    if (!landscape) {
      if (androidRotationFullscreen) exitAndroidRotationFullscreen()
      // A late portrait display event from the previous exit must not end
      // fullscreen that was entered again since. Physical rotation is current.
      else if (presentation.isNativeFullscreenActive() && (store.getters.getFullscreenRotationIgnoresSystemLock || !isLandscapeLocked())) {
        document.exitFullscreen().catch(() => {})
      } else if (!presentation.isNativeFullscreenActive() && fullscreenOrientation.deviceTurnedLandscape.value && !fullscreenOrientation.chosenFullscreenOrientation.value) {
        // This player still starts. It would continue the previous one's
        // fullscreen once the video has loaded, or already does so before Shaka
        // knows the fullscreen host.
        fullscreenOrientation.deviceTurnedLandscape.value = false
        setStartInFullscreen(false)
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
      }
      return
    }
    // Resume can deliver portrait before the visibility event reaches the renderer.
    if (!mobileAdjustmentsVisible.value) return
    // Fullscreen that is still in portrait turns with the device, as it does
    // when the system rotates the screen.
    if (store.getters.getFullscreenRotationIgnoresSystemLock) {
      if (presentation.isNativeFullscreenActive()) {
        fullscreenOrientation.deviceTurnedLandscape.value = true
        return
      }
      if (androidRotationFullscreen) {
        if (!androidRotationOrientationLocked) lockAndroidRotationFullscreenOrientation()
        return
      }
    }
    // Use display rotation by default; physical rotation is an explicit opt-in.
    if (!store.getters.getEnterFullscreenOnDisplayRotate) return
    // Fullscreen would cover them.
    if (store.getters.getSettingsWindowOpen || store.getters.isAnyPromptOpen) return
    fullscreenOrientation.chosenFullscreenOrientation.value = null
    enterAndroidRotationFullscreen(store.getters.getFullscreenRotationIgnoresSystemLock)
  }

  // The sensor reports each turn once, so this player misses one that came
  // while it replaced the previous one, whose fullscreen it continues.
  function applyMissedDeviceRotation() {
    if (props.startInDeviceLandscape && isAndroidDeviceLandscape() === false) handleAndroidRotation(false)
  }

  // Unlike native fullscreen, this needs no user activation, so it also serves
  // the Full Screen default viewing mode.
  function enterAndroidRotationFullscreen(lockLandscape) {
    if (scrollMiniPlayer.scrollMiniPlayerActive.value || musicAudio.audioOnlyMedia.value || props.shortsPlayer) return
    if (!video.value?.readyState || pictureInPictureActive.value) return
    if (androidRotationFullscreen || presentation.isNativeFullscreenActive() || !getAndroidFullscreenHost()) return
    getAndroidFullscreenHost().setAttribute('popover', 'manual')
    getAndroidFullscreenHost().showPopover()
    androidRotationFullscreen = androidRotationFullscreenShown.value = true
    events.dispatchEvent(new CustomEvent('setFullWindow', { detail: true }))
    if (!presentation.fullWindowEnabled.value) {
      exitAndroidRotationFullscreen()
      return
    }
    syncFullscreenButtonState()
    if (lockLandscape || fullscreenOrientation.chosenFullscreenOrientation.value) lockAndroidRotationFullscreenOrientation()
    setAndroidNavigationBarVisible(false).catch(() => {})
    systemBars.syncAndroidStatusBarVisibility()
  }

  /** Locks landscape, or the orientation that the Rotate Screen button chose. */
  function lockAndroidRotationFullscreenOrientation() {
    androidRotationOrientationLocked = true
    const attempt = ++androidRotationLockAttempt
    requestOrientation(fullscreenOrientation.chosenFullscreenOrientation.value ?? 'landscape').catch(() => {
      if (attempt === androidRotationLockAttempt) exitAndroidRotationFullscreen()
    })
  }

  function rotateScreen() {
    if (!isActiveTab.value || touchControlsLock.touchControlsLocked.value || !presentation.fullscreenOrFullWindow.value) return
    // Repeated presses toggle the choice before the screen has turned.
    const landscape = fullscreenOrientation.chosenFullscreenOrientation.value
      ? fullscreenOrientation.chosenFullscreenOrientation.value === 'landscape'
      : window.innerWidth > window.innerHeight
    fullscreenOrientation.chosenFullscreenOrientation.value = landscape ? 'portrait' : 'landscape'
    // The orientation watcher turns native fullscreen.
    if (androidRotationFullscreen) lockAndroidRotationFullscreenOrientation()
  }

  // Keep rotation fullscreen while Watch loads the next video. Until another
  // player adopts it, portrait or closing Watch still ends it.
  function handOffAndroidRotationFullscreen() {
    const host = getAndroidFullscreenHost()
    if (!androidRotationFullscreen || !host?.isConnected) return
    androidRotationFullscreen = androidRotationFullscreenShown.value = false
    const handoff = {
      orientationLocked: androidRotationOrientationLocked,
      released: false,
      setPosterShown(shown) {
        if (!handoff.released) setVideoBehindStatusBar(shown).catch(() => {})
      },
      release() {
        if (handoff.released) return
        handoff.setPosterShown(false)
        handoff.released = true
        handoff.stopRotation()
        if (handoff.orientationLocked) setLandscapeOrientation(false).catch(() => {})
        closePopover(host)
        setAndroidNavigationBarVisible(true).catch(() => {})
      },
    }
    androidRotationFullscreenHandoffs.set(host, handoff)
    // Portrait that the Rotate Screen button chose keeps the fullscreen.
    const portraitEndsFullscreen = !fullscreenOrientation.chosenFullscreenOrientation.value
    handoff.stopRotation = (store.getters.getFullscreenRotationIgnoresSystemLock ? observeAndroidDeviceRotation : observeAndroidDisplayRotation)(landscape => {
      if (!landscape && portraitEndsFullscreen) handoff.release()
    })
  }

  function adoptAndroidRotationFullscreen() {
    const handoff = androidRotationFullscreenHandoffs.get(getAndroidFullscreenHost())
    if (!handoff) return
    androidRotationFullscreenHandoffs.delete(getAndroidFullscreenHost())
    // Portrait already ended this fullscreen while the video loaded.
    if (handoff.released) {
      setStartInFullwindow(false)
      return
    }
    if (!props.startInFullwindow || props.shortsPlayer || !isActiveTab.value) {
      handoff.release()
      return
    }
    handoff.stopRotation()
    androidRotationFullscreen = androidRotationFullscreenShown.value = true
    androidRotationOrientationLocked = handoff.orientationLocked
    // Request the chosen orientation again, so a lock that fails ends this fullscreen.
    if (fullscreenOrientation.chosenFullscreenOrientation.value) lockAndroidRotationFullscreenOrientation()
    syncFullscreenButtonState()
    systemBars.syncAndroidStatusBarVisibility()
  }

  let stopAndroidRotation = () => {}
  watch([() => store.getters.getEnterFullscreenOnDisplayRotate, isActiveTab, () => store.getters.getFullscreenRotationIgnoresSystemLock], ([enabled, active, ignoreLock]) => {
    stopAndroidRotation()
    exitAndroidRotationFullscreen()
    stopAndroidRotation = enabled && active && process.env.IS_ANDROID
      ? (ignoreLock ? observeAndroidDeviceRotation : observeAndroidDisplayRotation)(handleAndroidRotation)
      : () => {}
  }, { immediate: true })
  onBeforeUnmount(() => {
    handOffAndroidRotationFullscreen()
    stopAndroidRotation()
    exitAndroidRotationFullscreen()
    getAndroidFullscreenHost()?.removeEventListener('toggle', handleAndroidRotationPopoverToggle)
  })

  return {
    getAndroidRotationFullscreen: () => androidRotationFullscreen,
    androidRotationFullscreenShown,
    getAndroidRotationOrientationLocked: () => androidRotationOrientationLocked,
    exitAndroidRotationFullscreen,
    handleAndroidRotationPopoverToggle,
    applyMissedDeviceRotation,
    enterAndroidRotationFullscreen,
    lockAndroidRotationFullscreenOrientation,
    rotateScreen,
    adoptAndroidRotationFullscreen,
  }
}

/** @typedef {ReturnType<typeof useAndroidRotationFullscreen>} AndroidRotationFullscreen */
