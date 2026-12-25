import store from '../../../store/index'
import { tabMediaCoordinator } from '../../../tabs/TabMediaCoordinator'
import { isMobilePlayer } from './useMobileFullscreenGestures'
import { playMedia } from './playMedia'

/**
 * Handles the events of the video element, and passes them on to the player's features and the Watch page.
 * @param {import('./playerContext').PlayerContext & {
 *   playbackState: import('./playbackState').PlaybackState,
 *   abRepeat: ReturnType<typeof import('./useAbRepeat').useAbRepeat>,
 *   autoPictureInPicture: ReturnType<typeof import('./useAutoPictureInPicture').useAutoPictureInPicture>,
 *   autoplay: import('./useAutoplay').Autoplay,
 *   bufferingSpinner: import('./useBufferingSpinner').BufferingSpinner,
 *   controlIcons: import('./useControlStateIcons').ControlStateIcons,
 *   endedScreen: import('./useEndedScreen').EndedScreen,
 *   fullscreenOrientation: import('./useFullscreenOrientation').FullscreenOrientation,
 *   idleRefreshRate: import('./useAndroidIdleRefreshRate').AndroidIdleRefreshRate,
 *   mediaSession: import('./useMediaSession').MediaSession,
 *   miniPlayerButtons: import('./useMiniPlayerButtons').MiniPlayerButtons,
 *   paidPromotionBadge: import('./usePaidPromotion').PaidPromotion,
 *   networkQuality: import('./useNetworkQualityLimit').NetworkQualityLimit,
 *   playbackIntent: import('./usePlaybackIntent').PlaybackIntent,
 *   playbackSpeed: import('./usePlayerPlaybackRate').PlayerPlaybackRate,
 *   playerInterface: import('./usePlayerInterface').PlayerInterface,
 *   playerStats: import('./usePlayerStats').PlayerStats,
 *   presentation: ReturnType<typeof import('./usePlayerPresentation').usePlayerPresentation>,
 *   scrollMiniPlayer: ReturnType<typeof import('./useScrollMiniPlayer').useScrollMiniPlayer>,
 *   secondaryCaptions: ReturnType<typeof import('./useSecondaryCaptions').useSecondaryCaptions>,
 *   seeking: import('./useSeeking').Seeking,
 *   shortsControls: import('./useShortsControls').ShortsControls,
 *   sponsorBlock: import('./useSponsorBlockSegments').SponsorBlockSegments,
 *   videoAnnotations: import('./useVideoAnnotations').VideoAnnotations,
 *   videoGeometry: import('./useVideoGeometry').VideoGeometry,
 *   waitCountdown: import('./useWaitCountdown').WaitCountdown,
 *   applyPendingPresentationModes: () => void,
 *   autoplayCanceled: import('vue').Ref<boolean>,
 *   miniPlayerStartPending: import('vue').Ref<boolean>,
 *   pauseWhenMuted: ReturnType<typeof import('../../../helpers/player/pauseWhenMuted').createPauseWhenMutedController>,
 *   pictureInPictureStartPending: import('vue').Ref<boolean>,
 *   shortsPaused: import('vue').Ref<boolean>,
 *   sleepTimer: ReturnType<typeof import('./useSleepTimer').useSleepTimer>,
 * }} options
 */
export function useMediaEvents({
  props,
  emit,
  tabId,
  mediaTabId,
  video,
  isActiveTab,
  isLive,
  hasLoaded,
  hasPlaybackPosition,
  playerPaused,
  playbackEnded,
  seekingIsPossible,
  showPoster,
  videoLayoutReady,
  shortsNavigationSuspended,
  getPlayer,
  getUi,
  playbackState,
  abRepeat,
  autoPictureInPicture,
  autoplay,
  bufferingSpinner,
  controlIcons,
  endedScreen,
  fullscreenOrientation,
  idleRefreshRate,
  mediaSession,
  miniPlayerButtons,
  networkQuality,
  paidPromotionBadge,
  playbackIntent,
  playbackSpeed,
  playerInterface,
  playerStats,
  presentation,
  scrollMiniPlayer,
  secondaryCaptions,
  seeking,
  shortsControls,
  sponsorBlock,
  videoAnnotations,
  videoGeometry,
  waitCountdown,
  applyPendingPresentationModes,
  autoplayCanceled,
  miniPlayerStartPending,
  pauseWhenMuted,
  pictureInPictureStartPending,
  shortsPaused,
  sleepTimer,
}) {
  /**
   * Shaka's MediaSource recovery replaces the media, which moves the element to
   * 0 until Shaka restores the position once the new media has metadata.
   * @param {HTMLMediaElement} mediaElement
   */
  function hasLostMediaPosition(mediaElement) {
    return hasPlaybackPosition.value && mediaElement.readyState === HTMLMediaElement.HAVE_NOTHING &&
      mediaElement.currentTime === 0 && playbackState.lastMediaPosition > 0
  }

  function handleRateChange() {
    mediaSession.syncMediaSessionPosition()
    controlIcons.syncPlaybackRateToggleState()
    idleRefreshRate.syncIdleRefreshRate()
  }

  function handlePlay() {
    // A play event that was queued before a pause doesn't start playback.
    if (!video.value?.paused) playbackState.automaticResumeCanceled = false
    pauseWhenMuted.handlePlay()
    const allowBackgroundPlay = playbackState.backgroundPlayRequested
    playbackState.backgroundPlayRequested = false
    if (shortsNavigationSuspended.value) {
      video.value.pause()
      return
    }
    if (playbackEnded.value || isEndSeekPosition()) {
      seeking.setCurrentTime(getPlayer().seekRange().start)
    }
    if (!video.value.paused) playbackState.initialAutoplayCanceled = false
    if (!playbackSpeed.isTemporaryPlaybackRateActive()) playerInterface.setShowUiOnPaused(true)
    playerPaused.value = false
    playerInterface.clearPausedInterfaceReveal()
    shortsPaused.value = false
    playbackEnded.value = false
    const isCurrentPictureInPictureVideo = document.pictureInPictureElement === video.value
    if (
      !isActiveTab.value &&
      !allowBackgroundPlay &&
      !props.playsSilentlyInBackground &&
      !isCurrentPictureInPictureVideo &&
      !scrollMiniPlayer.scrollMiniPlayerDetached.value &&
      !miniPlayerStartPending.value &&
      !pictureInPictureStartPending.value
    ) {
      video.value.pause()
      return
    }

    if (playbackState.rewindOnResumePausedAt !== null) {
      const pausedSeconds = (performance.now() - playbackState.rewindOnResumePausedAt) / 1000
      playbackState.rewindOnResumePausedAt = null
      if (store.getters.getRewindOnResume > 0 && pausedSeconds >= store.getters.getRewindOnResumeMinimumPause && seeking.canSeek()) {
        const currentTime = video.value.currentTime
        const rewindTime = sponsorBlock.clampRewindToSponsorBlockSkips(
          Math.max(getPlayer().seekRange().start, currentTime - store.getters.getRewindOnResume),
          currentTime
        )
        // Not the viewer's own seek, so it stays out of the seek history.
        if (rewindTime !== currentTime) seeking.setCurrentTime(rewindTime)
      }
    }

    playbackState.mediaSessionStopped = false

    playbackSpeed.flushPendingMusicPlaybackRateToast()

    controlIcons.syncPlayPauseControlIcons()

    sleepTimer.resumeCountdown()
    sponsorBlock.startSponsorBlockHighlightLabelCountdown()
    sponsorBlock.scheduleSponsorBlockSkip()
    abRepeat.scheduleAbRepeatBoundary()

    tabMediaCoordinator.setPlaybackState(mediaTabId, 'playing')

    autoPictureInPicture.updateAutoPip()
    scrollMiniPlayer.scheduleScrollMiniPlayerUpdate()

    // Paused mini players show their controls, so only restart their hide timer.
    // Hidden ones docked after playback started, before this event arrived.
    if (scrollMiniPlayer.scrollMiniPlayerActive.value && scrollMiniPlayer.scrollMiniPlayPauseVisible.value) {
      scrollMiniPlayer.showScrollMiniPlayPause(true)
    }

    emit('play')
  }

  function handlePlaying() {
    if (shortsNavigationSuspended.value) return
    autoplay.autoplayRequested.value = false
    hasPlaybackPosition.value = true
    // A decoded video frame replaces the retained startup/format-switch poster.
    showPoster.value = false
    bufferingSpinner.mediaWaiting.value = false
    paidPromotionBadge.startPaidPromotionTimer()

    if (process.env.IS_ELECTRON && window.ftElectron?.tabs?.setPlaybackState) {
      window.ftElectron.tabs.setPlaybackState('playing', tabId)
    }
    emit('playing')
  }

  function handleWaiting() {
    bufferingSpinner.mediaWaiting.value = true
    if (shortsNavigationSuspended.value) return
    if (process.env.IS_ELECTRON && window.ftElectron?.tabs?.setPlaybackState) {
      window.ftElectron.tabs.setPlaybackState('waiting', tabId)
    }
    emit('waiting')
  }

  function handlePause() {
    if (shortsNavigationSuspended.value) return
    if (video.value?.paused && !getUi()?.getControls().isSeeking() && !playbackState.resumeAutoplayAfterSeek) {
      playbackState.initialAutoplayCanceled = true
    }
    // Also called directly, without a pause event.
    playbackIntent.updateAutoplayPending()
    const temporaryPlaybackRatePause = playbackSpeed.consumeTemporaryPlaybackRatePause()
    if (!temporaryPlaybackRatePause) playerInterface.setShowUiOnPaused(true)
    // Only a pause during playback rewinds on resume. Ending, scrubbing,
    // format switches, screenshots, notes and releasing a hold that started paused don't.
    const video_ = video.value
    const rewindOnResumeApplies = !!video_ && video_.played.length > 0 && !video_.ended &&
      !getUi()?.getControls().isSeeking() && playbackState.pendingFormatSwitchState === null && !temporaryPlaybackRatePause &&
      !playbackState.actionPausePending
    playbackState.actionPausePending = false
    // Keep the earlier time when a play in a background tab is paused again.
    playbackState.rewindOnResumePausedAt = rewindOnResumeApplies ? (playbackState.rewindOnResumePausedAt ?? performance.now()) : null
    playerPaused.value = true
    playerInterface.clearPausedInterfaceReveal()
    shortsPaused.value = true
    controlIcons.syncPlayPauseControlIcons()

    sleepTimer.pauseCountdown()
    sponsorBlock.pauseSponsorBlockHighlightLabelCountdown()
    sponsorBlock.cancelSponsorBlockSkipSchedule()
    abRepeat.clearAbRepeatBoundarySchedule()

    if (playbackState.mediaSessionStopped) {
      tabMediaCoordinator.setPlaybackState(mediaTabId, 'none')
    } else if (video.value?.ended) {
      tabMediaCoordinator.endPlayback(mediaTabId)
    } else {
      tabMediaCoordinator.setPlaybackState(mediaTabId, 'paused')
      // Paused while it still loads, so it won't play once it has loaded
      if (playbackState.initialAutoplayCanceled && video_?.played.length === 0) tabMediaCoordinator.releasePlaybackStart(mediaTabId)
    }

    if (process.env.IS_ELECTRON && window.ftElectron?.tabs?.setPlaybackState) {
      window.ftElectron.tabs.setPlaybackState('paused', tabId)
    }

    autoPictureInPicture.updateAutoPip()
    scrollMiniPlayer.scheduleScrollMiniPlayerUpdate()

    // A pause event that arrives after playback resumed must not pin the controls.
    if (scrollMiniPlayer.scrollMiniPlayerActive.value && video_?.paused) {
      scrollMiniPlayer.showScrollMiniPlayPause(false)
    }

    emit('pause')
  }

  function handleEnded() {
    if (shortsNavigationSuspended.value) return
    playbackState.endSeekTarget = null
    waitCountdown.clearSabrBackoffTimer({ refreshPreview: true })
    const sleepTimerEnded = sleepTimer.consumeEndOfVideo()
    if (!sleepTimerEnded && abRepeat.abRepeatEnabled.value && abRepeat.hasValidAbRepeatRange()) {
      // Seeking to the media end can queue ended after seeked has returned
      // playback to A, which must not count or seek again.
      abRepeat.checkAbRepeatBoundary()
      playMedia(video.value)
      return
    }

    playerInterface.setShowUiOnPaused(true)
    shortsPaused.value = true
    autoplayCanceled.value = false
    playbackEnded.value = true
    controlIcons.syncPlayPauseControlIcons()

    if (isMobilePlayer()) {
      playerInterface.showOverlayControls()
    }

    sleepTimer.pauseCountdown()

    sponsorBlock.pauseSponsorBlockHighlightLabelCountdown()
    sponsorBlock.cancelSponsorBlockSkipSchedule()
    sponsorBlock.promptSponsorBlockSegments.value = []
    abRepeat.clearAbRepeatBoundarySchedule()

    tabMediaCoordinator.endPlayback(mediaTabId)

    if (process.env.IS_ELECTRON && window.ftElectron?.tabs?.setPlaybackState) {
      window.ftElectron.tabs.setPlaybackState('none', tabId)
    }

    autoPictureInPicture.updateAutoPip()

    scrollMiniPlayer.updateScrollMiniPlayer()
    if (scrollMiniPlayer.scrollMiniPlayerActive.value) {
      scrollMiniPlayer.showScrollMiniPlayPause(false)
    }

    emit('ended', sleepTimerEnded)
  }

  function isEndSeekPosition() {
    if (playbackState.endSeekTarget === null || !video.value) return false
    const currentTime = video.value.currentTime
    const backoff = getPlayer().getConfiguration().streaming.durationBackoff
    const backedOffTarget = Math.max(getPlayer().seekRange().start, playbackState.endSeekTarget - backoff)
    // Accept Shaka's duration clamp, but discard a superseding timeline or
    // Media Session seek. The seek bar stops 1 ms before duration; allow
    // timestamp rounding as well, only for an explicitly requested end seek.
    return Math.abs(currentTime - playbackState.endSeekTarget) < 0.002 ||
      Math.abs(currentTime - backedOffTarget) < 0.001
  }

  // Start positions are applied before the first frame and keep the poster.
  let mediaFrameLoaded = false
  let seekRevealsFrame = false

  /** @param {boolean} loaded */
  function handleMediaFrameLoaded(loaded) {
    mediaFrameLoaded = loaded
    // The new source has its own dimensions, see unloadForFormatSwitch
    if (loaded) video.value?.style.removeProperty('aspect-ratio')
    // A replaced source never seeks to the old start position.
    if (!loaded) playbackState.startPositionSeekPending = false
  }

  function handleSeeking() {
    if (shortsNavigationSuspended.value) return
    if (hasLoaded.value) networkQuality.reloadUnseenQuality()
    seekRevealsFrame = mediaFrameLoaded && !playbackState.startPositionSeekPending
    playbackState.startPositionSeekPending = false
    hasPlaybackPosition.value = true
    // A position chosen while paused is where playback should resume.
    if (video.value?.paused) playbackState.rewindOnResumePausedAt = null
    if (!isEndSeekPosition()) playbackState.endSeekTarget = null
    playbackEnded.value = false
    sleepTimer.checkChapterBoundary()
    sponsorBlock.cancelSponsorBlockSkipSchedule()
    abRepeat.handleAbRepeatSeeking()
    controlIcons.syncPlayPauseControlIcons()
    emit('seeking', video.value?.currentTime ?? 0)
  }

  function handleSeeked() {
    if (shortsNavigationSuspended.value) return
    // A paused seek decodes the new frame without a playing event.
    if (seekRevealsFrame && video.value?.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
        video.value.videoWidth > 0) {
      showPoster.value = false
    }
    scrollMiniPlayer.updateMobileMiniBarProgress()
    if (isEndSeekPosition()) playbackEnded.value = true
    // A paused seek can reach the end without dispatching an ended event.
    // Show replay without starting autoplay from a paused video.
    if (!props.shortsPlayer && video.value?.paused && !video.value.loop && !isLive.value &&
        !(abRepeat.abRepeatEnabled.value && abRepeat.hasValidAbRepeatRange()) &&
        (playbackEnded.value || video.value.ended || getPlayer()?.isEnded())) {
      playbackEnded.value = true
      autoplayCanceled.value = true
    }
    if (playbackEnded.value || video.value?.ended) {
      controlIcons.syncPlayPauseControlIcons()
    }
    sponsorBlock.sponsorBlockCurrentTime.value = video.value?.currentTime ?? 0
    secondaryCaptions.updateSecondaryCaptionText()
    sleepTimer.handleSeeked()
    abRepeat.checkAbRepeatBoundary(false)
    emit('seeked', video.value?.currentTime ?? 0)
  }

  function handleCanPlay() {
    // Metadata initialization can restore Shaka's original start time after
    // an earlier seek. Apply that seek before playback becomes ready.
    if (playbackState.pendingMetadataSeek !== null) {
      // Restoring an existing seek must preserve its accumulated OSD feedback.
      if (seekingIsPossible.value) {
        seeking.rememberSeekPosition(playbackState.pendingMetadataSeek)
        video.value.currentTime = playbackState.pendingMetadataSeek
      }
      playbackState.pendingMetadataSeek = null
    }

    // PiP can only be activated once the video's readyState and video track are populated.
    applyPendingPresentationModes()

    // Re-evaluate auto-PiP now that PiP is actually allowed (the video was possibly
    // in a hidden tab / scrolled out of view while still loading).
    autoPictureInPicture.updateAutoPip()
    handleVideoResize()
    videoLayoutReady.value = true
  }

  function handleVideoResize() {
    videoGeometry.updateVideoIntrinsicSize()
    videoAnnotations.updateAnnotationVideoAspectRatio()
    scrollMiniPlayer.updateScrollMiniVideoAspectRatio()
    scrollMiniPlayer.scheduleScrollMiniPlayerUpdate()

    if (isActiveTab.value && presentation.isNativeFullscreenActive()) {
      fullscreenOrientation.requestFullscreenOrientation(true)
    }
  }

  function handleTimeupdate() {
    if (shortsNavigationSuspended.value) return
    if (video.value) {
      if (hasLostMediaPosition(video.value)) return
      playbackState.lastMediaPosition = video.value.currentTime
      if (sleepTimer.checkChapterBoundary()) return
      abRepeat.checkAbRepeatBoundary()
      const currentTime = video.value.currentTime
      if (scrollMiniPlayer.scrollMiniPlayerActive.value || scrollMiniPlayer.scrollMiniPlayerAnimating.value || scrollMiniPlayer.scrollMiniPlayerDragStyle.value) {
        scrollMiniPlayer.updateMobileMiniBarProgress()
        // A live seek range moves on without changing the progress, so refresh its time text.
        miniPlayerButtons.renderMiniPlayerProgress()
      }
      sponsorBlock.sponsorBlockCurrentTime.value = currentTime
      videoAnnotations.setAnnotationCurrentTime(currentTime)
      videoAnnotations.updateActiveAnnotations()
      endedScreen.preloadEndScreenImages(currentTime)
      shortsControls.updateHiddenShortsSeekBar(currentTime)
      secondaryCaptions.updateSecondaryCaptionText()

      emit('timeupdate', currentTime)
      sponsorBlock.emitTerminalSponsorBlockOutroStarted(currentTime)
      mediaSession.syncMediaSessionPosition()

      if (playerStats.showStats.value && hasLoaded.value) {
        playerStats.updateStats()
      }

      sponsorBlock.handleSponsorBlockPreviewSkip(currentTime)

      if (sponsorBlock.useSponsorBlock.value && sponsorBlock.getSponsorBlockSegments().length > 0 && seeking.canSeek()) {
        sponsorBlock.syncPromptSponsorBlockSegments(currentTime)
        sponsorBlock.updateSponsorBlockHighlightState(currentTime)
        sponsorBlock.syncSponsorBlockMuteSegments(currentTime, !props.sponsorBlockAutoSkipDisabled)

        if (!props.sponsorBlockAutoSkipDisabled) {
          sponsorBlock.skipSponsorBlockSegments(currentTime)
          sponsorBlock.scheduleSponsorBlockSkip()
        } else {
          sponsorBlock.releaseLeftUnskippedSponsorBlockSegments(currentTime)
        }
      } else {
        sponsorBlock.sponsorBlockMuteController.setSourceActive('segments', false)
      }

      scrollMiniPlayer.updateScrollMiniDragHandleContrast()
    }
  }

  return {
    hasLostMediaPosition,
    handleRateChange,
    handlePlay,
    handlePlaying,
    handleWaiting,
    handlePause,
    handleEnded,
    handleMediaFrameLoaded,
    handleSeeking,
    handleSeeked,
    handleCanPlay,
    handleVideoResize,
    handleTimeupdate,
  }
}

/** @typedef {ReturnType<typeof useMediaEvents>} MediaEvents */
