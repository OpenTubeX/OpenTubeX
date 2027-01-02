import { ref, watch } from 'vue'

const SCROLL_MINI_VOLUME_HIDE_MS = 250
const SCROLL_MINI_POINTER_REVEAL_SUPPRESS_MS = 250
const SCROLL_MINI_POINTER_REVEAL_MIN_DISTANCE = 8

/**
 * Shows and hides the scroll mini-player's controls and volume popup.
 * A mini player that appears during playback keeps its controls hidden. They
 * come back on hover or when the pointer moves over the player, and hide again
 * after the regular player's playing interface hide delay, but not while the
 * volume slider is open or a finger is on the player.
 *
 * @param {{
 *   scrollMiniPlayerActive: import('vue').Ref<boolean>,
 *   video: import('vue').Ref<HTMLVideoElement | null>,
 *   playerTouched: Readonly<import('vue').Ref<boolean>>,
 *   getPlayingInterfaceHideDelay: () => number
 * }} options
 */
export function useScrollMiniPlayerControls({ scrollMiniPlayerActive, video, playerTouched, getPlayingInterfaceHideDelay }) {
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
  /** @type {{ x: number, y: number } | null} */
  let scrollMiniPointerRevealAnchor = null

  function isPlayingInMiniPlayer() {
    return scrollMiniPlayerActive.value && video.value?.paused === false
  }

  function clearScrollMiniPlayPauseHideTimeout() {
    clearTimeout(scrollMiniPlayPauseHideTimeout)
    scrollMiniPlayPauseHideTimeout = null
  }

  function clearScrollMiniVolumeHideTimeout() {
    clearTimeout(scrollMiniVolumeHideTimeout)
    scrollMiniVolumeHideTimeout = null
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
    scrollMiniPointerRevealAnchor = null
  }

  function scheduleScrollMiniPlayPauseHide() {
    clearScrollMiniPlayPauseHideTimeout()

    if (video.value?.paused !== false) {
      return
    }

    scrollMiniPlayPauseHideTimeout = window.setTimeout(() => {
      scrollMiniPlayPauseHideTimeout = null
      if (playerTouched.value) return

      if (scrollMiniVolumeExpanded.value) {
        scheduleScrollMiniPlayPauseHide()
      } else if (video.value && !video.value.paused) {
        hideScrollMiniPlayPause()
      }
    }, (Number(getPlayingInterfaceHideDelay()) || 2.5) * 1000)
  }

  watch(playerTouched, touched => {
    if (!touched && isPlayingInMiniPlayer() && scrollMiniPlayPauseVisible.value) scheduleScrollMiniPlayPauseHide()
  })

  /** @param {boolean} [autoHide] */
  function showScrollMiniPlayPause(autoHide = false) {
    scrollMiniPlayPauseVisible.value = true
    clearScrollMiniPlayPauseHideTimeout()

    if (autoHide) {
      scheduleScrollMiniPlayPauseHide()
    }
  }

  function suppressScrollMiniPlayPausePointerReveal() {
    scrollMiniPointerRevealSuppressedUntil = performance.now() + SCROLL_MINI_POINTER_REVEAL_SUPPRESS_MS
  }

  /** @param {MouseEvent | FocusEvent} event */
  function handleScrollMiniPlayerLeave(event) {
    if (!isPlayingInMiniPlayer()) return

    const currentTarget = event.currentTarget
    const relatedTarget = event.relatedTarget
    if (
      currentTarget instanceof Node &&
      relatedTarget instanceof Node &&
      currentTarget.contains(relatedTarget)
    ) {
      return
    }

    scrollMiniPointerRevealAnchor = null

    if (scrollMiniPlayPauseVisible.value) {
      scheduleScrollMiniPlayPauseHide()
    }
  }

  function handleScrollMiniPlayerEnter() {
    if (isPlayingInMiniPlayer() && scrollMiniPlayPauseVisible.value) {
      scheduleScrollMiniPlayPauseHide()
    }
  }

  function handleScrollMiniPlayPauseMouseEnter() {
    if (isPlayingInMiniPlayer()) showScrollMiniPlayPause(true)
  }

  /** @param {PointerEvent} event */
  function handleScrollMiniControlsPointerMove(event) {
    if (!isPlayingInMiniPlayer() || scrollMiniPlayPauseVisible.value) return
    if (performance.now() < scrollMiniPointerRevealSuppressedUntil) return
    if (event.pointerType === 'mouse' && event.buttons !== 0) return

    const { clientX: x, clientY: y } = event
    scrollMiniPointerRevealAnchor ??= { x, y }
    if (Math.hypot(x - scrollMiniPointerRevealAnchor.x, y - scrollMiniPointerRevealAnchor.y) < SCROLL_MINI_POINTER_REVEAL_MIN_DISTANCE) return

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
