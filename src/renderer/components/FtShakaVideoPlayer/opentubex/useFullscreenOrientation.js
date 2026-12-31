import { computed, ref, watch } from 'vue'
import store from '../../../store/index'
import {
  getFullscreenAspectRatio,
  requestOrientation,
  setFullscreenOrientation,
  shouldRotateFullscreenToLandscape,
} from '../../../helpers/capacitorUi'

/**
 * Which way full screen turns the display: the related settings, the orientation the viewer chose for this video, and the requests to the device.
 * @param {import('./playerContext').PlayerContext & {
 *   musicAudio: import('./useMusicAudio').MusicAudio,
 *   presentation: ReturnType<typeof import('./usePlayerPresentation').usePlayerPresentation>,
 *   touchControlsLock: ReturnType<typeof import('./useTouchControlsLock').useTouchControlsLock>,
 *   configurePlayerControls: (configure: () => void) => void,
 *   mobileAdjustmentsVisible: import('vue').Ref<boolean>,
 *   pictureInPictureActive: import('vue').Ref<boolean>,
 * }} options
 */
export function useFullscreenOrientation({
  props,
  video,
  isActiveTab,
  getUi,
  musicAudio,
  presentation,
  touchControlsLock,
  configurePlayerControls,
  mobileAdjustmentsVisible,
  pictureInPictureActive,
}) {
  let androidFullscreenEntering = false

  /** @type {import('vue').ComputedRef<'always' | 'button' | 'never'>} */
  const fullscreenLandscapeRotation = computed(() => store.getters.getFullscreenLandscapeRotation)
  // With the 'button' mode, fullscreen that a swipe entered stays in portrait
  // until the fullscreen button rotates it.
  const swipePortraitFullscreen = ref(props.startInPortraitFullscreen)

  const rotateFullscreenToLandscape = computed(() => {
    return fullscreenLandscapeRotation.value === 'always' ||
      (fullscreenLandscapeRotation.value === 'button' && !swipePortraitFullscreen.value)
  })
  // The Rotate Screen button's orientation replaces the automatic one, and
  // rotating the device no longer ends fullscreen, until fullscreen ends.
  /** @type {import('vue').Ref<'portrait' | 'landscape' | null>} */
  const chosenFullscreenOrientation = ref(props.startFullscreenOrientation)
  // The device was turned sideways in native fullscreen, which the system's
  // rotation lock would keep in portrait.
  const deviceTurnedLandscape = ref(props.startInDeviceLandscape)

  const fullscreenAspectRatio = computed(() => {
    if (musicAudio.audioOnlyMedia.value) return null
    return getFullscreenAspectRatio(props.videoAspectRatio, props.shortsPlayer)
  })

  const enableMobileFullscreenSwipe = computed(() => store.getters.getEnableMobileFullscreenSwipe)

  const fullscreenOnRotationEnabled = computed(() => {
    // iOS can emit an orientation change while moving to Home. Shaka exits
    // PiP before entering fullscreen, so only allow rotation while inline.
    return !process.env.IS_ANDROID && store.getters.getEnterFullscreenOnDisplayRotate &&
      (!process.env.IS_IOS || (mobileAdjustmentsVisible.value && !pictureInPictureActive.value))
  })

  // iOS handles rotation in bindIosFullscreen, which keeps it in the full window.
  const shakaFullscreenOnRotationEnabled = computed(() => !process.env.IS_IOS && fullscreenOnRotationEnabled.value)

  watch(shakaFullscreenOnRotationEnabled, (newValue) => {
    configurePlayerControls(() => getUi().configure({ enableFullscreenOnRotation: newValue }))
  }, { flush: 'sync' })

  watch([rotateFullscreenToLandscape, fullscreenAspectRatio, chosenFullscreenOrientation, deviceTurnedLandscape], () => {
    if (!presentation.isNativeFullscreenActive()) return
    requestFullscreenOrientation(true)
  })

  let androidFullscreenRotationRequested = false
  function requestFullscreenOrientation(fullscreen) {
    // Locked touch controls keep the orientation they locked, even when the video resizes.
    if (fullscreen && touchControlsLock.touchControlsLocked.value) return
    const orientation = chosenFullscreenOrientation.value ?? (deviceTurnedLandscape.value ? 'landscape' : null)
    if (fullscreen && orientation) {
      androidFullscreenRotationRequested ||= orientation === 'landscape'
      return requestOrientation(orientation).catch(() => {})
    }
    // Keep this until exit finishes: unlocking after a preference/metadata
    // change can still have a rotation in flight when fullscreen closes.
    androidFullscreenRotationRequested ||= shouldRotateFullscreenToLandscape(fullscreen, video.value, rotateFullscreenToLandscape.value, fullscreenAspectRatio.value)
    return setFullscreenOrientation(fullscreen, video.value, rotateFullscreenToLandscape.value, fullscreenAspectRatio.value).catch(() => {})
  }
  /** @returns {Promise<void> | undefined} Settles once the native orientation request was applied. */
  function updateFullscreenOrientation(fullscreen) {
    if (!isActiveTab.value || presentation.isNativeFullscreenActive() !== fullscreen) return
    if (fullscreen && androidFullscreenEntering) return
    return requestFullscreenOrientation(fullscreen)
  }

  return {
    getAndroidFullscreenEntering: () => androidFullscreenEntering,
    setAndroidFullscreenEntering: value => { androidFullscreenEntering = value },
    swipePortraitFullscreen,
    rotateFullscreenToLandscape,
    chosenFullscreenOrientation,
    deviceTurnedLandscape,
    fullscreenAspectRatio,
    enableMobileFullscreenSwipe,
    fullscreenOnRotationEnabled,
    shakaFullscreenOnRotationEnabled,
    getAndroidFullscreenRotationRequested: () => androidFullscreenRotationRequested,
    setAndroidFullscreenRotationRequested: value => { androidFullscreenRotationRequested = value },
    requestFullscreenOrientation,
    updateFullscreenOrientation,
  }
}

/** @typedef {ReturnType<typeof useFullscreenOrientation>} FullscreenOrientation */
