import { useId, watch } from 'vue'
import store from '../../../store/index'
import { tabMediaCoordinator } from '../../../tabs/TabMediaCoordinator'
import { takesTimestampNotes } from './takesTimestampNotes'

/**
 * The system's media controls: which actions they offer, what these do, and the position they show.
 * @param {import('./playerContext').PlayerContext & {
 *   autoPictureInPicture: ReturnType<typeof import('./useAutoPictureInPicture').useAutoPictureInPicture>,
 *   playbackState: import('./playbackState').PlaybackState,
 *   musicAudio: import('./useMusicAudio').MusicAudio,
 *   playbackIntent: import('./usePlaybackIntent').PlaybackIntent,
 *   seeking: import('./useSeeking').Seeking,
 *   videoLoop: import('./useVideoLoop').VideoLoop,
 *   addTimestampMarker: () => Promise<void>,
 *   chaptersAvailable: import('vue').ComputedRef<boolean>,
 *   navigateChapters: (action: "next" | "previous" | "restart") => number | null,
 *   pauseWhenMuted: ReturnType<typeof import('../../../helpers/player/pauseWhenMuted').createPauseWhenMutedController>,
 * }} options
 */
export function useMediaSession({
  props,
  tabId,
  mediaTabId,
  video,
  isLive,
  seekingIsPossible,
  shortsNavigationSuspended,
  getUi,
  autoPictureInPicture,
  playbackState,
  musicAudio,
  playbackIntent,
  seeking,
  videoLoop,
  addTimestampMarker,
  chaptersAvailable,
  navigateChapters,
  pauseWhenMuted,
}) {
  // A tab can hold a retained mini player next to another player.
  const mediaSessionSource = `player-${useId()}`

  // Native media controls offer seeking and chapters only while the player can
  // seek, markers only while timestamp notes are on, and the loop button that
  // matches whether the video loops.
  watch(() => [
    seekingIsPossible.value,
    store.getters.getEnableTimestampNotes,
    isLive.value,
    chaptersAvailable.value,
    videoLoop.loopActive.value,
  ], () => {
    if (getUi() && !shortsNavigationSuspended.value) registerMediaSessionHandlers()
  })

  function registerMediaSessionHandlers() {
    tabMediaCoordinator.setActionHandlers(mediaTabId, mediaSessionSource, {
      play: (details = {}) => {
        const videoElement = video.value
        if (!videoElement) return
        playbackIntent.setFormatSwitchPaused(false)
        playbackState.backgroundPlayRequested = details.allowBackground === true
        const playPromise = videoElement.play()
        playPromise.catch(() => {
          playbackState.backgroundPlayRequested = false
        })
        return playPromise
      },
      pause: (details = {}) => {
        // Also when a screenshot or note has paused the element but its pause event is still queued.
        playbackState.automaticResumeCanceled = true
        if (details.pending && !playbackIntent.isPlaybackIntended()) {
          // The device's media volume can rise with the new output, which would end Pause When Muted.
          pauseWhenMuted.cancelResume()
          return
        }
        playbackIntent.pause()
      },
      stop: () => {
        const videoElement = video.value
        if (!videoElement) return
        const wasPaused = videoElement.paused
        playbackState.mediaSessionStopped = true
        pauseWhenMuted.cancelResume()
        playbackState.initialAutoplayCanceled = true
        playbackIntent.setFormatSwitchPaused(true)
        if (wasPaused) videoElement.autoplay = false
        videoElement.pause()
        // Android stops the session when its paused notification is dismissed,
        // so playing again resumes, and the saved progress stays, where it paused.
        if (wasPaused) {
          tabMediaCoordinator.setPlaybackState(mediaTabId, 'none')
        }
      },
      // Null keys stop another player in the same tab from supplying seek actions this player lacks.
      ...(seekingIsPossible.value
        ? {
            seekbackward: (details = {}) => {
              seeking.seekBySeconds(-(details.seekOffset ?? store.getters.getDefaultSkipInterval), false, true)
            },
            seekforward: (details = {}) => {
              seeking.seekBySeconds(details.seekOffset ?? store.getters.getDefaultSkipInterval, false, true)
            },
            seekto: (details = {}) => {
              const videoElement = video.value
              if (!videoElement || !seeking.canSeek() || !Number.isFinite(details.seekTime)) return
              playbackState.accumulatedSeekSeconds = 0
              seeking.pendingSeek.value = null
              seeking.rememberSeekPosition(details.seekTime, true)
              if (details.fastSeek === true && typeof videoElement.fastSeek === 'function') {
                videoElement.fastSeek(details.seekTime)
              } else {
                videoElement.currentTime = details.seekTime
              }
            }
          }
        : { seekbackward: null, seekforward: null, seekto: null }),
      // Buttons that users can add to the Android media notification
      previouschapter: seekingIsPossible.value && chaptersAvailable.value
        ? () => { navigateChapters('previous') }
        : null,
      nextchapter: seekingIsPossible.value && chaptersAvailable.value
        ? () => { navigateChapters('next') }
        : null,
      enableloop: !isLive.value && !videoLoop.loopActive.value ? videoLoop.toggleLoop : null,
      disableloop: !isLive.value && videoLoop.loopActive.value ? videoLoop.toggleLoop : null,
      enterpictureinpicture: (details = {}) => {
        // Browsers also call this when the app gets hidden, for the user's triggers to decide
        if (details.enterPictureInPictureReason === 'contentoccluded') {
          autoPictureInPicture.handleContentOccluded()
        } else if (!musicAudio.audioOnlyMedia.value && getUi()?.getControls?.().isPiPAllowed()) {
          getUi().getControls().togglePiP()
        }
      },
      // The Android notification and lock screen offer it while notes are on
      mark: takesTimestampNotes(props, isLive) ? addTimestampMarker : null,
    })
  }

  function syncMediaSessionPosition() {
    const videoElement = video.value
    if (
      !videoElement ||
      !Number.isFinite(videoElement.duration) ||
      videoElement.duration <= 0 ||
      !Number.isFinite(videoElement.currentTime)
    ) {
      return
    }

    const ended = !playbackState.mediaSessionStopped && videoElement.ended
    tabMediaCoordinator.setPositionState(
      mediaTabId,
      {
        duration: videoElement.duration,
        position: Math.min(videoElement.duration, Math.max(0, videoElement.currentTime)),
        playbackRate: videoElement.playbackRate,
      },
      ended ? null : playbackState.mediaSessionStopped ? 'none' : videoElement.paused ? 'paused' : 'playing'
    )
    if (ended) tabMediaCoordinator.endPlayback(mediaTabId)
  }

  function releaseTabMedia() {
    tabMediaCoordinator.setMiniPlayer(mediaTabId, false)
    tabMediaCoordinator.setActionHandlers(mediaTabId, mediaSessionSource, {})
    tabMediaCoordinator.setPlaybackState(mediaTabId, 'none')

    // Clear tab playback state indicator when the active player is destroyed.
    if (process.env.IS_ELECTRON) window.ftElectron.tabs.setPlaybackState('none', tabId)
  }

  return { mediaSessionSource, registerMediaSessionHandlers, syncMediaSessionPosition, releaseTabMedia }
}

/** @typedef {ReturnType<typeof useMediaSession>} MediaSession */
