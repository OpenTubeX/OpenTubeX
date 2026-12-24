import { ref } from 'vue'

const SCROLL_MINI_VOLUME_HIDE_MS = 250
const SCROLL_MINI_POINTER_REVEAL_SUPPRESS_MS = 250
const SCROLL_MINI_POINTER_REVEAL_MIN_DISTANCE = 8

/**
 * Shows and hides the scroll mini-player's controls and volume popup.
 * A mini player that appears during playback keeps its controls hidden. They
 * come back on hover or when the pointer moves over the player, and hide again
 * after the regular player's playing interface hide delay, but not while the
 * volume slider is open.
 *
 * @param {{
 *   scrollMiniPlayerActive: import('vue').Ref<boolean>,
 *   video: import('vue').Ref<HTMLVideoElement | null>,
 *   getPlayingInterfaceHideDelay: () => number
 * }} options
 */
export function useScrollMiniPlayerControls({ scrollMiniPlayerActive, video, getPlayingInterfaceHideDelay }) {
  const scrollMiniPlayPauseVisible = ref(true)
  const scrollMiniVolumeExpanded = ref(false)

  /** @type {number | null} */
  let scrollMiniPlayPauseHideTimeout = null
  /** @type {number | null} */
  let scrollMiniVolumeHideTimeout = null
  let scrollMiniPointerRevealSuppressedUntil = 0
  // The first pointer position over the player since its controls hid or the
  // pointer left it. The controls come back once the pointer has moved far
  // enough from there, however small the steps between pointer events are.
  /** @type {number | null} */
  let scrollMiniPointerRevealAnchorX = null
  /** @type {number | null} */
  let scrollMiniPointerRevealAnchorY = null

  function resetScrollMiniPointerRevealAnchor() {
    scrollMiniPointerRevealAnchorX = null
    scrollMiniPointerRevealAnchorY = null
  }

  function clearScrollMiniPlayPauseHideTimeout() {
    if (scrollMiniPlayPauseHideTimeout != null) {
      clearTimeout(scrollMiniPlayPauseHideTimeout)
      scrollMiniPlayPauseHideTimeout = null
    }
  }

  function clearScrollMiniVolumeHideTimeout() {
    if (scrollMiniVolumeHideTimeout != null) {
      clearTimeout(scrollMiniVolumeHideTimeout)
      scrollMiniVolumeHideTimeout = null
    }
  }

  function showScrollMiniVolume() {
    clearScrollMiniVolumeHideTimeout()
    scrollMiniVolumeExpanded.value = true
  }

  function scheduleScrollMiniVolumeHide() {
    clearScrollMiniVolumeHideTimeout()

    scrollMiniVolumeHideTimeout = window.setTimeout(() => {
      scrollMiniVolumeHideTimeout = null
      scrollMiniVolumeExpanded.value = false
    }, SCROLL_MINI_VOLUME_HIDE_MS)
  }

  function hideScrollMiniPlayPause() {
    clearScrollMiniPlayPauseHideTimeout()
    scrollMiniPlayPauseVisible.value = false
    resetScrollMiniPointerRevealAnchor()
  }

  function scheduleScrollMiniPlayPauseHide() {
    clearScrollMiniPlayPauseHideTimeout()

    const videoElement = video.value
    if (!videoElement || videoElement.paused) {
      return
    }

    scrollMiniPlayPauseHideTimeout = window.setTimeout(() => {
      scrollMiniPlayPauseHideTimeout = null

      if (scrollMiniVolumeExpanded.value) {
        scheduleScrollMiniPlayPauseHide()
      } else if (video.value && !video.value.paused) {
        hideScrollMiniPlayPause()
      }
    }, (Number(getPlayingInterfaceHideDelay()) || 2.5) * 1000)
  }

  /** @param {boolean} [autoHide] */
  function showScrollMiniPlayPause(autoHide = false) {
    scrollMiniPlayPauseVisible.value = true
    clearScrollMiniPlayPauseHideTimeout()

    if (autoHide) {
      scheduleScrollMiniPlayPauseHide()
    }
  }

  function canRevealScrollMiniPlayPauseFromPointer() {
    return performance.now() >= scrollMiniPointerRevealSuppressedUntil
  }

  function suppressScrollMiniPlayPausePointerReveal() {
    scrollMiniPointerRevealSuppressedUntil = performance.now() + SCROLL_MINI_POINTER_REVEAL_SUPPRESS_MS
  }

  /** @param {MouseEvent | FocusEvent} event */
  function handleScrollMiniPlayerLeave(event) {
    if (!scrollMiniPlayerActive.value) return

    const videoElement = video.value
    if (!videoElement || videoElement.paused) return

    const currentTarget = event.currentTarget
    const relatedTarget = event.relatedTarget
    if (
      currentTarget instanceof Node &&
      relatedTarget instanceof Node &&
      currentTarget.contains(relatedTarget)
    ) {
      return
    }

    resetScrollMiniPointerRevealAnchor()

    if (scrollMiniPlayPauseVisible.value) {
      scheduleScrollMiniPlayPauseHide()
    }
  }

  function handleScrollMiniPlayerEnter() {
    if (!scrollMiniPlayerActive.value) return

    const videoElement = video.value
    if (!videoElement || videoElement.paused) return

    clearScrollMiniPlayPauseHideTimeout()

    if (scrollMiniPlayPauseVisible.value) {
      scheduleScrollMiniPlayPauseHide()
    }
  }

  function handleScrollMiniPlayPauseMouseEnter() {
    if (!scrollMiniPlayerActive.value) return

    const videoElement = video.value
    if (!videoElement || videoElement.paused) return

    showScrollMiniPlayPause(true)
  }

  /** @param {PointerEvent} event */
  function handleScrollMiniControlsPointerMove(event) {
    const videoElement = video.value
    if (!scrollMiniPlayerActive.value || !videoElement || videoElement.paused) return
    if (scrollMiniPlayPauseVisible.value) return
    if (!canRevealScrollMiniPlayPauseFromPointer()) return
    if (event.pointerType === 'mouse' && event.buttons !== 0) return

    if (scrollMiniPointerRevealAnchorX == null || scrollMiniPointerRevealAnchorY == null) {
      scrollMiniPointerRevealAnchorX = event.clientX
      scrollMiniPointerRevealAnchorY = event.clientY
      return
    }

    const dx = event.clientX - scrollMiniPointerRevealAnchorX
    const dy = event.clientY - scrollMiniPointerRevealAnchorY
    if (Math.hypot(dx, dy) < SCROLL_MINI_POINTER_REVEAL_MIN_DISTANCE) return

    showScrollMiniPlayPause(true)
  }

  // Appearing is not an interaction, so it reveals the controls only when paused.
  function restoreScrollMiniPlayPause() {
    if (video.value && !video.value.paused) {
      hideScrollMiniPlayPause()
    } else {
      showScrollMiniPlayPause()
    }
  }

  return {
    scrollMiniPlayPauseVisible,
    scrollMiniVolumeExpanded,
    clearScrollMiniPlayPauseHideTimeout,
    clearScrollMiniVolumeHideTimeout,
    showScrollMiniVolume,
    scheduleScrollMiniVolumeHide,
    showScrollMiniPlayPause,
    suppressScrollMiniPlayPausePointerReveal,
    handleScrollMiniPlayerLeave,
    handleScrollMiniPlayerEnter,
    handleScrollMiniPlayPauseMouseEnter,
    handleScrollMiniControlsPointerMove,
    restoreScrollMiniPlayPause,
  }
}
