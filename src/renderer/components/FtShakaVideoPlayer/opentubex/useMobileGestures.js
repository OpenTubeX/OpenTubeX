import { isAppHidden } from '../../../helpers/appVisibility.js'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import shaka from 'shaka-player'
import store from '../../../store/index'
import { showToast } from '../../../helpers/utils'
import { getAnimationSpeedMultiplier } from '../../../helpers/animationSpeed'
import { isReducedMotionEnabled } from '../../../helpers/reducedMotion'
import { getDeviceMediaVolume } from '../../../helpers/androidMediaSession'
import { createMobilePlayerAdjustments, SYSTEM_BRIGHTNESS } from '../../../helpers/mobilePlayerAdjustments'
import { isMobilePlayer } from '../../../helpers/mobilePlayer'
import { useMobileFullscreenGestures } from './useMobileFullscreenGestures'
import { holdPageGesture } from '../../../helpers/pageGestures'

// Two-finger taps belong to chapter navigation even without chapters, so
// they never reach Shaka's per-touch tap handling and seek instead.
function mobileChapterTapsEnabled() {
  return isMobilePlayer() && store.getters.getEnableMobileChapterTaps
}

/**
 * Touch gestures of the mobile player: full screen swipes, seeking, and adjusting the volume and brightness.
 * @param {import('./playerContext').PlayerContext & {
 *   containerClicks: import('./useControlsContainerClicks').ControlsContainerClicks,
 *   fullscreenOrientation: import('./useFullscreenOrientation').FullscreenOrientation,
 *   fullscreenPanels: import('./useFullscreenPanels').FullscreenPanels,
 *   playbackIntent: import('./usePlaybackIntent').PlaybackIntent,
 *   playbackSpeed: import('./usePlayerPlaybackRate').PlayerPlaybackRate,
 *   playerInterface: import('./usePlayerInterface').PlayerInterface,
 *   presentation: ReturnType<typeof import('./usePlayerPresentation').usePlayerPresentation>,
 *   rotationFullscreen: import('./useAndroidRotationFullscreen').AndroidRotationFullscreen,
 *   scrollMiniPlayer: ReturnType<typeof import('./useScrollMiniPlayer').useScrollMiniPlayer>,
 *   seeking: import('./useSeeking').Seeking,
 *   valueChangePopup: import('./useValueChangePopup').ValueChangePopup,
 *   applyPendingPresentationModes: () => void,
 *   getFinishAndroidFullscreenExit: () => (preserveOrientation?: boolean) => void,
 *   mobileAdjustmentsVisible: import('vue').Ref<boolean>,
 *   navigateChapters: (action: "next" | "previous" | "restart") => number | null,
 *   pauseWhenMuted: ReturnType<typeof import('../../../helpers/player/pauseWhenMuted').createPauseWhenMutedController>,
 *   videoPlaybackRateInterval: import('vue').ComputedRef<number>,
 * }} options
 */
export function useMobileGestures({
  props,
  emit,
  t,
  container,
  video,
  isActiveTab,
  playerPaused,
  playbackEnded,
  getPlayer,
  getUi,
  containerClicks,
  fullscreenOrientation,
  fullscreenPanels,
  playbackIntent,
  playbackSpeed,
  playerInterface,
  presentation,
  rotationFullscreen,
  scrollMiniPlayer,
  seeking,
  valueChangePopup,
  applyPendingPresentationModes,
  getFinishAndroidFullscreenExit,
  mobileAdjustmentsVisible,
  navigateChapters,
  pauseWhenMuted,
  videoPlaybackRateInterval,
}) {
  const mobileAdjustments = createMobilePlayerAdjustments({
    // iOS sets the device brightness, which has no override to hand back.
    systemBrightness: !process.env.IS_IOS,
    // Swipes move in Playback speed steps; the slider is there for finer speeds.
    getPlaybackRateOptions: () => ({ maximum: playbackSpeed.maxVideoPlaybackRate.value, step: videoPlaybackRateInterval.value }),
    async read(action) {
      if (action === 'speed') {
        playbackSpeed.cancelTemporaryPlaybackRateHolds()
        return playbackSpeed.getCurrentPlaybackRate()
      }
      if (action === 'brightness') {
        const { ScreenBrightness } = await import('@capacitor-community/screen-brightness')
        return (await ScreenBrightness.getBrightness()).brightness
      }
      return await getDeviceMediaVolume()
    },
    async write(action, value) {
      if (action === 'speed') {
        playbackSpeed.applyPlaybackRate(value, false)
      } else if (action === 'brightness') {
        const { ScreenBrightness } = await import('@capacitor-community/screen-brightness')
        await ScreenBrightness.setBrightness({ brightness: value })
      } else {
        const { Volume } = await import('@capawesome/capacitor-volume')
        await Volume.setVolume({ volume: value })
      }
    },
    onChange(action, value) {
      // applyPlaybackRate already shows the multiplier OSD. Like it, the
      // brightness and volume OSDs show only their icon and value.
      if (action === 'speed') return
      if (value === SYSTEM_BRIGHTNESS) {
        valueChangePopup.showValueChange(t('Global.Auto'), 'sun', { revealControls: false })
        return
      }
      valueChangePopup.showValueChange(`${Math.round(value * 100)}%`, action === 'brightness' ? 'sun' : 'volume-high', { revealControls: false, level: value })
    },
    onError(error) {
      console.error('Mobile player adjustment failed', error)
      showToast({ message: t('Settings.Player Settings.Swipe Gestures.Unavailable'), icon: ['fas', 'circle-exclamation'] })
    },
  })

  // While a touch gesture seeks, the controls show only the seek bar, and keep
  // doing so afterwards until they show again or the video pauses. Hiding
  // keeps the state, so that the other controls do not fade in while they fade out.
  const seekOnlyControls = ref(false)

  const fullscreenGestures = useMobileFullscreenGestures({
    getContainer: () => container.value,
    getControls: () => getUi()?.getControls(),
    getSeekState: () => {
      if (!video.value || !seeking.canSeek()) return null
      const { start, end } = getPlayer().seekRange()
      const time = seeking.pendingSeek.value?.time ?? video.value.currentTime
      return Number.isFinite(start) && Number.isFinite(end) && Number.isFinite(time) && end > start
        ? { time, start, end }
        : null
    },
    seekToTime: time => {
      if (!video.value || !seeking.canSeek()) return
      // WebView can mark VOD ended within its last frame, even before duration.
      const target = !getPlayer().isDynamic() && time === video.value.duration
        ? Math.max(0, time - 0.1)
        : time
      seeking.pendingSeek.value = null
      seeking.seekBySeconds(target - video.value.currentTime, true, false, false)
    },
    commitPendingSeek: seeking.commitPendingSeek,
    showAllControls,
    isFullscreenActive: () => presentation.isNativeFullscreenActive() || rotationFullscreen.getAndroidRotationFullscreen(),
    isFullscreenMetadataShown: () => fullscreenPanels.dockedPanels.metadata.shown,
    isFullscreenSwipeEnabled: () => store.getters.getEnableMobileFullscreenSwipe,
    isSeekSwipeEnabled: () => store.getters.getEnableMobileFullscreenSeek,
    // Seeking to the end while paused shows the end screen without an ended event.
    isPlaybackEnded: () => playbackEnded.value || video.value?.ended === true,
    isPlayerSurfaceTarget: containerClicks.isPlayerSurfaceTarget,
    isScrollMiniPlayerActive: () => scrollMiniPlayer.scrollMiniPlayerActive.value,
    isShortsPlayer: () => props.shortsPlayer,
    togglePlayback: playbackIntent.togglePlayback,
    seekOnDoubleTap: seconds => {
      if (!seeking.canSeek()) return 0
      const multiplier = store.getters.getSeekIntervalMultiplyByPlaybackRate ? playbackSpeed.getCurrentPlaybackRate() : 1
      const distance = seconds * multiplier
      seeking.seekBySeconds(distance, true, false, false, 'touch')
      return distance
    },
    isDoubleTapSeekEnabled: () => store.getters.getEnableDoubleTapSeek,
    isTwoFingerTapEnabled: mobileChapterTapsEnabled,
    onTwoFingerDoubleTap: direction => {
      const index = navigateChapters(direction > 0 ? 'next' : 'restart')
      if (index === null) return false
      valueChangePopup.showValueChange(props.chapters[index].title, direction > 0 ? 'forward-step' : 'backward-step', { revealControls: false })
      return true
    },
    getSwipeAction: side => process.env.IS_CAPACITOR
      ? store.getters[side === 'left' ? 'getMobileLeftSwipeAction' : 'getMobileRightSwipeAction']
      : 'disabled',
    getAnimationSpeedMultiplier: () => getAnimationSpeedMultiplier(store.getters.getAnimationSpeed),
    holdPageGesture,
    adjustments: mobileAdjustments,
    miniPlayerDrag: {
      canDismiss: () => scrollMiniPlayer.mobileMiniBarCanDismiss.value && !mobileMiniBarControlsDisabled.value,
      canSkip: direction => (direction > 0 ? props.canSkipNext : props.canSkipPrevious) && !mobileMiniBarControlsDisabled.value,
      skip: direction => emit(direction > 0 ? 'skip-to-next' : 'skip-to-prev'),
      dismiss: () => scrollMiniPlayer.dismissCrossTabMiniPlayer(),
      dismissDuration: () => isReducedMotionEnabled() ? 0 : 140 / getAnimationSpeedMultiplier(store.getters.getAnimationSpeed),
      begin: (restoring, startTime) => scrollMiniPlayer.beginScrollMiniPlayerDrag(restoring, startTime),
      move: (x, y) => scrollMiniPlayer.moveScrollMiniPlayerDrag(x, y),
      distance: () => scrollMiniPlayer.getScrollMiniPlayerDragDistance(),
      finish: commit => scrollMiniPlayer.finishScrollMiniPlayerDrag(commit),
      restore: () => scrollMiniPlayer.restoreScrollMiniPlayerFromTap(),
      cancel: () => scrollMiniPlayer.cancelScrollMiniPlayerDrag(),
    },
    setFullscreenMetadata: open => fullscreenPanels.setDockedPanel('metadata', open),
    setShowUiOnPaused: playerInterface.setShowUiOnPaused,
    showOverlayControls: playerInterface.showOverlayControls,
    togglePlayerFullScreen: async () => {
      getFinishAndroidFullscreenExit()(true)
      if (rotationFullscreen.getAndroidRotationFullscreen()) {
        rotationFullscreen.exitAndroidRotationFullscreen()
        return
      }
      const controls = getUi()?.getControls()
      if (!controls) return
      // Set before entering, so the entry already requests portrait.
      const entering = !presentation.isNativeFullscreenActive()
      if (entering) {
        // Only the mobile apps rotate the screen, so elsewhere the fullscreen button exits.
        fullscreenOrientation.swipePortraitFullscreen.value = !!process.env.IS_CAPACITOR && store.getters.getFullscreenLandscapeRotation === 'button'
        fullscreenOrientation.chosenFullscreenOrientation.value = null
      }
      try {
        await controls.toggleFullScreen()
      } finally {
        if (entering && !presentation.isNativeFullscreenActive()) fullscreenOrientation.swipePortraitFullscreen.value = false
      }
    },
  })
  const { cancelMobileFullscreenGesture, mobileMiniPlayerDismissSettling, mobileSeekPreview } = fullscreenGestures

  const seekPreviewTime = computed(() => mobileSeekPreview.value?.time ?? seeking.pendingSeek.value?.time ?? null)
  // Held keys and D-pad directions preview their target too, but keep all the
  // controls, which the pointer or the focus may be on.
  const touchSeekActive = computed(() => mobileSeekPreview.value !== null || seeking.pendingSeek.value?.touch === true)

  watch([
    seekPreviewTime,
    // Only the swipe shows a thumbnail. The other seeks show their offset instead.
    () => mobileSeekPreview.value !== null && store.getters.getShowMobileSeekPreview,
    touchSeekActive,
  ], ([time, showPreview, touchSeek]) => {
    if (touchSeek) {
      seekOnlyControls.value = true
    } else if (video.value?.paused) {
      // Paused controls stay shown, so bring back the play button right away.
      seekOnlyControls.value = false
    }
    getUi()?.getControls().dispatchEvent(new shaka.util.FakeEvent('seekpreviewchange', { time, showPreview }))
  })

  watch([playerInterface.shakaControlsShown, playerPaused], ([shown, paused], [wasShown]) => {
    // Controls that show again, or stay shown while paused, show all of them.
    if (((shown && !wasShown) || paused) && !touchSeekActive.value) seekOnlyControls.value = false
  })

  /**
   * Shows the other controls again after a seek, when the viewer asks for them.
   */
  function showAllControls() {
    if (!touchSeekActive.value) seekOnlyControls.value = false
  }

  function resetMobileAdjustments(preserveGesture = false) {
    if (!preserveGesture) cancelMobileFullscreenGesture()
    mobileAdjustments.reset()
  }

  const mobileMiniBarControlsDisabled = computed(() => Boolean(scrollMiniPlayer.scrollMiniPlayerDragStyle.value || scrollMiniPlayer.scrollMiniPlayerAnimating.value || mobileMiniPlayerDismissSettling.value))

  const mobileFullscreenBrightnessActive = computed(() => process.env.IS_CAPACITOR &&
    isActiveTab.value && !scrollMiniPlayer.scrollMiniPlayerActive.value && mobileAdjustmentsVisible.value &&
    presentation.isFullscreen.value && store.getters.getMobileFullscreenBrightness)
  watch(mobileFullscreenBrightnessActive, enabled => mobileAdjustments.setFullscreenBrightness(Boolean(enabled)))
  watch([isActiveTab, scrollMiniPlayer.scrollMiniPlayerActive, mobileAdjustmentsVisible, () => props.videoId], ([active, , visible, videoId], [, , previousVisible, previousVideoId]) => {
    // Revealing retained Watch during an upward drag presents this player
    // again. That transition must not cancel the gesture that caused it.
    // A committed close also survives visibility changes for the same video.
    resetMobileAdjustments(Boolean(videoId === previousVideoId && (
      (scrollMiniPlayer.scrollMiniPlayerDragStyle.value && active && visible) ||
      (mobileMiniPlayerDismissSettling.value && visible !== previousVisible)
    )))
    if (mobileFullscreenBrightnessActive.value) mobileAdjustments.setFullscreenBrightness(true)
  })
  watch(() => [store.getters.getMobileLeftSwipeAction, store.getters.getMobileRightSwipeAction, store.getters.getEnableMobileFullscreenSeek], () => {
    cancelMobileFullscreenGesture()
    mobileAdjustments.cancel()
  })
  function handleMobileAdjustmentsVisibility() {
    mobileAdjustmentsVisible.value = !isAppHidden()
    // A Full Screen start that arrived while hidden waits for the app to return.
    if (process.env.IS_ANDROID && mobileAdjustmentsVisible.value) applyPendingPresentationModes()
    if (process.env.IS_IOS && !mobileAdjustmentsVisible.value && !store.getters.getContinuePlaybackWhenScreenIsLocked) {
      pauseWhenMuted.cancelResume()
      video.value?.pause()
    }
  }
  onMounted(() => document.addEventListener('visibilitychange', handleMobileAdjustmentsVisibility))
  onBeforeUnmount(() => {
    document.removeEventListener('visibilitychange', handleMobileAdjustmentsVisibility)
    resetMobileAdjustments()
  })

  return { ...fullscreenGestures, seekOnlyControls, showAllControls, mobileMiniBarControlsDisabled }
}

/** @typedef {ReturnType<typeof useMobileGestures>} MobileGestures */
