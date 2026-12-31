import { onActivated, onDeactivated } from 'vue'
import store from '../../../store/index'
import { tabMediaCoordinator } from '../../../tabs/TabMediaCoordinator'
import { remembersPlaybackSpeed } from '../../../helpers/player/rememberedPlaybackSpeed'
import { DEFAULT_VIDEO_ZOOM } from '../../../helpers/player/videoZoom'

/**
 * Suspends the player while its Short is swiped away, and resumes it when the viewer returns.
 * @param {import('./playerContext').PlayerContext & {
 *   playbackState: import('./playbackState').PlaybackState,
 *   abRepeat: ReturnType<typeof import('./useAbRepeat').useAbRepeat>,
 *   errors: import('./usePlayerErrors').PlayerErrors,
 *   mediaEvents: import('./useMediaEvents').MediaEvents,
 *   mediaSession: import('./useMediaSession').MediaSession,
 *   musicAudio: import('./useMusicAudio').MusicAudio,
 *   playbackSpeed: import('./usePlayerPlaybackRate').PlayerPlaybackRate,
 *   playerConfig: import('./usePlayerConfig').PlayerConfig,
 *   presentationModes: import('./usePresentationModes').PresentationModes,
 *   seeking: import('./useSeeking').Seeking,
 *   sponsorBlock: import('./useSponsorBlockSegments').SponsorBlockSegments,
 *   videoZoomGestures: ReturnType<typeof import('./useVideoZoom').useVideoZoom>,
 *   getPlayerHandoffState: () => object,
 *   isTabPresented: null,
 *   mirrorVideo: import('vue').ComputedRef<any>,
 *   musicMode: import('vue').ComputedRef<any>,
 *   pauseWhenMuted: ReturnType<typeof import('../../../helpers/player/pauseWhenMuted').createPauseWhenMutedController>,
 *   sleepTimer: ReturnType<typeof import('./useSleepTimer').useSleepTimer>,
 *   videoHidden: import('vue').ComputedRef<any>,
 * }} options
 */
export function useShortsNavigation({
  props,
  emit,
  tabId,
  mediaTabId,
  container,
  video,
  playbackEnded,
  shortsNavigationSuspended,
  playbackState,
  abRepeat,
  errors,
  mediaEvents,
  mediaSession,
  musicAudio,
  playbackSpeed,
  playerConfig,
  presentationModes,
  seeking,
  sponsorBlock,
  videoZoomGestures,
  getPlayerHandoffState,
  isTabPresented,
  mirrorVideo,
  musicMode,
  pauseWhenMuted,
  sleepTimer,
  videoHidden,
}) {
  let suspendedShortsError = null
  let suspendedShortsSabrReload = null

  let resumeShortsAfterActivation = false

  function suspendForShortsNavigation() {
    if (!props.shortsPlayer || shortsNavigationSuspended.value || !video.value) return
    resumeShortsAfterActivation = !video.value.paused
    pauseWhenMuted.cancelResume()
    video.value.pause()
    shortsNavigationSuspended.value = true
    sleepTimer.pauseCountdown()
    sponsorBlock.cancelSponsorBlockSkipSchedule()
    abRepeat.clearAbRepeatBoundarySchedule()
    tabMediaCoordinator.setActionHandlers(mediaTabId, mediaSession.mediaSessionSource, {})
    tabMediaCoordinator.setPlaybackState(mediaTabId, 'none')
    // The pause above is ignored while suspended, so clear the tab's playing
    // indicator before the next Short reports its own state.
    if (process.env.IS_ELECTRON) window.ftElectron.tabs.setPlaybackState('none', tabId)
  }

  /**
   * The frame the video shows, which previews a retained Short while a swipe
   * brings it back, as its player shows that frame again.
   * @returns {Promise<Blob | null>} null when the video shows no frame of its own
   */
  async function captureShortsFrame() {
    const element = video.value
    // A zoomed video shows only part of its frame
    if (!element || element.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || element.videoWidth === 0 ||
      videoHidden.value || musicAudio.audioPlayerMode.value || playerConfig.useVrMode.value || videoZoomGestures.videoZoom.value !== DEFAULT_VIDEO_ZOOM) return null
    // The preview fills the player, so more pixels than it shows are wasted
    const scale = Math.min(1, (container.value?.clientHeight ?? 0) * window.devicePixelRatio / element.videoHeight) || 1
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(element.videoWidth * scale)
    canvas.height = Math.round(element.videoHeight * scale)
    const context = canvas.getContext('2d')
    if (!context) return null
    // The preview shows the frame as the mirrored video does
    if (mirrorVideo.value) context.setTransform(-1, 0, 0, 1, canvas.width, 0)
    context.drawImage(element, 0, 0, canvas.width, canvas.height)
    try {
      return await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9))
    } catch {
      // Progressive media from another origin taints the canvas
      return null
    }
  }

  /**
   * Replays a stream error when this retained Short is presented again,
   * after the watch page stopped waiting to recover it.
   * @param {shaka.util.Error} error
   */
  function deferErrorUntilActivated(error) {
    errors.setIgnoreErrors(false)
    suspendedShortsError = { error, context: 'shaka error handler', details: undefined, resumePlayback: true }
  }

  onDeactivated(suspendForShortsNavigation)
  onActivated(() => {
    if (!shortsNavigationSuspended.value) return
    shortsNavigationSuspended.value = false
    const resume = resumeShortsAfterActivation
    resumeShortsAfterActivation = false
    if (musicMode.value) {
      seeking.setCurrentTime(0)
    }
    // The viewer can have picked another speed since
    if (musicMode.value || remembersPlaybackSpeed(store)) playbackSpeed.applyStartingPlaybackRate()
    mediaSession.registerMediaSessionHandlers()
    if (suspendedShortsSabrReload) {
      const reloadContext = suspendedShortsSabrReload
      suspendedShortsSabrReload = null
      // An error from the aborted transport is part of this same recovery.
      suspendedShortsError = null
      emit('player-reload-requested', { ...getPlayerHandoffState(), ...reloadContext, wasPlaying: resume })
      return
    }
    // Fullscreen may have ended while suspended, so restore the bars and docks first.
    presentationModes.fullscreenChangeHandler()
    if (suspendedShortsError) {
      const { error, context, details, resumePlayback } = suspendedShortsError
      suspendedShortsError = null
      errors.handleError(error, context, details)
      // The retried stream plays once its server answers
      if (resumePlayback && resume && isTabPresented?.value !== false) {
        video.value?.play().catch(error => {
          console.warn('Could not resume retained Short', error)
        })
      }
      return
    }
    emit('loaded', {
      duration: video.value.duration,
      width: video.value.videoWidth,
      height: video.value.videoHeight
    })
    // A Short that played to its end starts over, like one whose player was unloaded.
    const restart = playbackEnded.value
    if (restart) seeking.setCurrentTime(0)
    mediaEvents.handleTimeupdate()
    // This only restores the paused interface, so keep the viewer's own pause state.
    const pausedAt = playbackState.rewindOnResumePausedAt
    mediaEvents.handlePause()
    playbackState.rewindOnResumePausedAt = pausedAt
    if ((resume || restart) && isTabPresented?.value !== false) {
      video.value?.play().catch(error => {
        console.warn('Could not resume retained Short', error)
      })
    }
  })

  return {
    setSuspendedShortsError: value => { suspendedShortsError = value },
    setSuspendedShortsSabrReload: value => { suspendedShortsSabrReload = value },
    suspendForShortsNavigation,
    captureShortsFrame,
    deferErrorUntilActivated,
  }
}
