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

  /**
   * Handles a wheel event, and limits the many small steps of a touchpad.
   * @param {(direction: 1 | -1) => void} scroll takes 1 for scrolling up or right
   * @returns {(event: WheelEvent) => void}
   */
  function throttleTouchpad(scroll) {
    const throttledScroll = throttle(scroll, 200)
    return event => {
      event.preventDefault()
      const { deltaX, deltaY } = event
      if (deltaX === 0 && deltaY === 0) return
      const isTouchpad = Math.abs(deltaX) <= 5 && Math.abs(deltaY) <= 5
      const step = isTouchpad ? throttledScroll : scroll
      step(deltaY < 0 || deltaX > 0 ? 1 : -1)
    }
  }

  const mouseScrollPlaybackRateHandler = throttleTouchpad(direction => playbackSpeed.changePlayBackRate(0.05 * direction))

  const mouseScrollSkip = throttleTouchpad(direction => {
    const seekMultiplier = store.getters.getSeekIntervalMultiplyByPlaybackRate ? playbackSpeed.getCurrentPlaybackRate() : 1
    seeking.seekBySeconds(direction * store.getters.getDefaultSkipInterval * seekMultiplier, true)
  })

  /** @param {WheelEvent} event */
  function mouseScrollSkipHandler(event) {
    if (seeking.canSeek()) mouseScrollSkip(event)
  }

  const mouseScrollVolume = throttleTouchpad(direction => {
    const video_ = video.value
    if (video_.muted) {
      if (direction < 0) return
      video_.muted = false
      video_.volume = 0
    }
    playerVolume.changeVolume(direction)
  })

  /** @param {WheelEvent} event */
  function mouseScrollVolumeHandler(event) {
    event.stopPropagation()
    mouseScrollVolume(event)
  }

  return { handleControlsContainerWheel }
}

/** @typedef {ReturnType<typeof useMouseScrollGestures>} MouseScrollGestures */
