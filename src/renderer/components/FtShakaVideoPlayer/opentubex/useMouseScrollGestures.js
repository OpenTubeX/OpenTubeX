import store from '../../../store/index'
import { throttle } from '../../../helpers/utils'

/**
 * Scrolling over the video to change the volume, the playback rate or the position.
 * @param {import('./playerContext').PlayerContext & {
 *   playbackSpeed: import('./usePlayerPlaybackRate').PlayerPlaybackRate,
 *   playerVolume: import('./usePlayerVolume').PlayerVolume,
 *   seeking: import('./useSeeking').Seeking,
 *   videoVolumeMouseScroll: import('vue').ComputedRef<boolean>,
 * }} options
 */
export function useMouseScrollGestures({
  video,
  playbackSpeed,
  playerVolume,
  seeking,
  videoVolumeMouseScroll,
}) {
  /**
   * @param {WheelEvent} event
   */
  function handleControlsContainerWheel(event) {
    const target = event.target
    if (!(target instanceof Element)) return

    if (target.classList.contains('shaka-controls-container') || target.closest(
      '.playerTouchSurface, .shaka-scrim-container, .shaka-fast-forward-container, .shaka-rewind-container, .shaka-play-button-container, .shaka-play-button, .shaka-spacer'
    )) {
      if (event.ctrlKey || event.metaKey) {
        if (store.getters.getVideoPlaybackRateMouseScroll) {
          mouseScrollPlaybackRateHandler(event)
        }
      } else {
        if (videoVolumeMouseScroll.value) {
          mouseScrollVolumeHandler(event)
        } else if (store.getters.getVideoSkipMouseScroll) {
          mouseScrollSkipHandler(event)
        }
      }
    }
  }

  const mouseScrollThrottleWaitMs = 200

  /**
   * @param {WheelEvent} event
   */
  function mouseScrollPlaybackRate(event) {
    if ((event.deltaY < 0 || event.deltaX > 0)) {
      playbackSpeed.changePlayBackRate(0.05)
    } else if ((event.deltaY > 0 || event.deltaX < 0)) {
      playbackSpeed.changePlayBackRate(-0.05)
    }
  }
  const mouseScrollPlaybackRateThrottle = throttle(mouseScrollPlaybackRate, mouseScrollThrottleWaitMs)
  /**
   * @param {WheelEvent} event
   */
  function mouseScrollPlaybackRateHandler(event) {
    event.preventDefault()

    // Touchpad scroll = small deltaX/deltaY
    if (Math.abs(event.deltaX) <= 5 && Math.abs(event.deltaY) <= 5) {
      mouseScrollPlaybackRateThrottle(event)
    } else {
      mouseScrollPlaybackRate(event)
    }
  }

  /**
   * @param {WheelEvent} event
   */
  function mouseScrollSkip(event) {
    const seekMultiplier = store.getters.getSeekIntervalMultiplyByPlaybackRate ? playbackSpeed.getCurrentPlaybackRate() : 1
    if ((event.deltaY < 0 || event.deltaX > 0)) {
      seeking.seekBySeconds(store.getters.getDefaultSkipInterval * seekMultiplier, true)
    } else if ((event.deltaY > 0 || event.deltaX < 0)) {
      seeking.seekBySeconds(-store.getters.getDefaultSkipInterval * seekMultiplier, true)
    }
  }
  const mouseScrollSkipThrottle = throttle(mouseScrollSkip, mouseScrollThrottleWaitMs)
  /**
   * @param {WheelEvent} event
   */
  function mouseScrollSkipHandler(event) {
    if (seeking.canSeek()) {
      event.preventDefault()

      // Touchpad scroll = small deltaX/deltaY
      if (Math.abs(event.deltaX) <= 5 && Math.abs(event.deltaY) <= 5) {
        mouseScrollSkipThrottle(event)
      } else {
        mouseScrollSkip(event)
      }
    }
  }

  /**
   * @param {WheelEvent} event
   */
  function mouseScrollVolume(event) {
    const video_ = video.value

    if (video_.muted && (event.deltaY < 0 || event.deltaX > 0)) {
      video_.muted = false
      video_.volume = 0
    }

    if (!video_.muted) {
      if ((event.deltaY < 0 || event.deltaX > 0)) {
        playerVolume.changeVolume(1)
      } else if ((event.deltaY > 0 || event.deltaX < 0)) {
        playerVolume.changeVolume(-1)
      }
    }
  }
  const mouseScrollVolumeThrottle = throttle(mouseScrollVolume, mouseScrollThrottleWaitMs)
  /**
   * @param {WheelEvent} event
   */
  function mouseScrollVolumeHandler(event) {
    if (!event.ctrlKey && !event.metaKey) {
      event.preventDefault()
      event.stopPropagation()

      // Touchpad scroll = small deltaX/deltaY
      if (Math.abs(event.deltaX) <= 5 && Math.abs(event.deltaY) <= 5) {
        mouseScrollVolumeThrottle(event)
      } else {
        mouseScrollVolume(event)
      }
    }
  }

  return { handleControlsContainerWheel }
}

/** @typedef {ReturnType<typeof useMouseScrollGestures>} MouseScrollGestures */
