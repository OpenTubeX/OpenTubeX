import { onBeforeUnmount, onMounted, ref } from 'vue'
import { playMedia } from './playMedia'

// Every change to what isAwaitingAutoplay() reads comes with one of these events or an
// autoplay attribute change, as canceling autoplay before it starts fires no pause.
const AUTOPLAY_PENDING_EVENTS = ['loadstart', 'emptied', 'loadedmetadata', 'loadeddata', 'canplay',
  'canplaythrough', 'play', 'pause', 'seeking', 'seeked', 'waiting']

/**
 * Plays and pauses, and tells whether the video is meant to play, also while it still loads or switches formats.
 * @param {import('./playerContext').PlayerContext & {
 *   playbackState: import('./playbackState').PlaybackState,
 *   handlePause: () => void,
 *   pauseWhenMuted: ReturnType<typeof import('../../../helpers/player/pauseWhenMuted').createPauseWhenMutedController>,
 * }} options
 */
export function usePlaybackIntent({
  props,
  video,
  playerPaused,
  shortsNavigationSuspended,
  playbackState,
  handlePause,
  pauseWhenMuted,
}) {
  /**
   * Autoplay starts once the browser has enough data, not when Shaka stops
   * buffering, and startup seeks (saved progress, SponsorBlock) restart that wait.
   * @param {HTMLVideoElement} mediaElement
   */
  function isAwaitingAutoplay(mediaElement) {
    return mediaElement.paused && mediaElement.autoplay && mediaElement.played.length === 0 &&
      !playbackState.initialAutoplayCanceled && mediaElement.readyState < HTMLMediaElement.HAVE_ENOUGH_DATA
  }

  /** Has to run in the error event, as playerPaused learns of the pause by the media element right after it */
  function handleMediaError() {
    const mediaElement = video.value
    playbackState.playingAtMediaError = !playerPaused.value ||
      (mediaElement.autoplay && mediaElement.played.length === 0 && !playbackState.initialAutoplayCanceled)
  }

  /**
   * A video still waiting for autoplay counts as playing, and so does one that only an error paused.
   * @param {HTMLVideoElement} mediaElement
   */
  function isPausedByUser(mediaElement) {
    if (mediaElement.error && playbackState.playingAtMediaError) return false
    return mediaElement.paused && !isAwaitingAutoplay(mediaElement)
  }

  // Shows the spinner instead of the play button until autoplay starts, so a
  // video that is about to play never looks paused while it loads.
  const autoplayPending = ref(false)
  function updateAutoplayPending() {
    autoplayPending.value = !!video.value && isAwaitingAutoplay(video.value)
  }

  /** @type {MutationObserver|undefined} */
  let autoplayAttributeObserver
  onMounted(() => {
    const mediaElement = video.value
    for (const type of AUTOPLAY_PENDING_EVENTS) mediaElement.addEventListener(type, updateAutoplayPending)
    autoplayAttributeObserver = new MutationObserver(updateAutoplayPending)
    autoplayAttributeObserver.observe(mediaElement, { attributeFilter: ['autoplay'] })
    updateAutoplayPending()
  })
  onBeforeUnmount(() => autoplayAttributeObserver?.disconnect())

  function togglePlayback() {
    // A tap that waited for a double tap can land after navigation suspended this Short.
    if (shortsNavigationSuspended.value) return
    // Format switches pause the element while they load, and restore the state
    // the viewer asked for once they finish.
    if (isPlaybackIntended()) {
      pause()
    } else {
      setPauseRequested(false)
      playMedia(video.value)
    }
  }

  function pause() {
    playbackState.initialAutoplayCanceled = true
    setPauseRequested(true)
    // Pause When Muted pauses through here too, and only then takes over resuming.
    pauseWhenMuted.cancelResume()
    const videoElement = video.value
    if (!videoElement) return
    const wasPaused = videoElement.paused
    if (wasPaused) videoElement.autoplay = false
    videoElement.pause()
    // Pending autoplay has no play event yet, so pause() emits no pause event.
    if (wasPaused) handlePause()
  }

  /**
   * Records a play or pause request that the media element can't follow. While a format switch
   * or a legacy quality selection loads, they otherwise restore the state from before they started,
   * and a failed element is already paused.
   * @param {boolean} paused
   */
  function setPauseRequested(paused) {
    playbackState.playingAtMediaError = !paused
    if (playbackState.selectionPlaybackState !== null) playbackState.selectionPlaybackState.wasPaused = paused
    if (playbackState.pendingFormatSwitchState === null) return
    playbackState.pendingFormatSwitchState.wasPaused = paused
    if (!paused) playbackState.pendingFormatSwitchState.awaitingAutoplay = false
  }

  /** @param {import('./playbackState').FormatSwitchState} switchState */
  function formatSwitchEndsPaused(switchState) {
    return switchState.wasPaused || (switchState.awaitingAutoplay && playbackState.initialAutoplayCanceled) || props.pauseForStreamRecovery
  }

  /**
   * Whether the video plays or is about to, as format switches and legacy
   * quality selections pause the element while they load.
   */
  function isPlaybackIntended() {
    if (playbackState.pendingFormatSwitchState !== null) return !formatSwitchEndsPaused(playbackState.pendingFormatSwitchState)
    if (playbackState.selectionPlaybackState !== null) return !playbackState.selectionPlaybackState.wasPaused
    return !!video.value && !isPausedByUser(video.value) && !video.value.ended
  }

  function play() {
    setPauseRequested(false)
    return video.value.play()
  }

  return {
    handleMediaError,
    isPausedByUser,
    autoplayPending,
    updateAutoplayPending,
    togglePlayback,
    pause,
    setPauseRequested,
    formatSwitchEndsPaused,
    isPlaybackIntended,
    play,
  }
}

/** @typedef {ReturnType<typeof usePlaybackIntent>} PlaybackIntent */
