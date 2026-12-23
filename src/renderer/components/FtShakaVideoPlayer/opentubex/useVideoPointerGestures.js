import { onBeforeUnmount } from 'vue'
import { isMobilePlayer } from './useMobileFullscreenGestures'
import { playMedia } from './playMedia'

const TEMPORARY_PLAYBACK_RATE_POINTER_SOURCE = 'pointer'

/**
 * Pointer input on the video: zooming and panning, touch gestures, clicks on the VR surface, and holding to play faster.
 * @param {import('./playerContext').PlayerContext & {
 *   containerClicks: import('./useControlsContainerClicks').ControlsContainerClicks,
 *   gestures: import('./useMobileGestures').MobileGestures,
 *   playbackSpeed: import('./usePlayerPlaybackRate').PlayerPlaybackRate,
 *   playerConfig: import('./usePlayerConfig').PlayerConfig,
 *   scrollMiniPlayer: ReturnType<typeof import('./useScrollMiniPlayer').useScrollMiniPlayer>,
 *   shortsControls: import('./useShortsControls').ShortsControls,
 *   videoZoomGestures: ReturnType<typeof import('./useVideoZoom').useVideoZoom>,
 *   holdPlaybackRateMultiplier: import('vue').ComputedRef<number>,
 *   pictureInPictureActive: import('vue').Ref<boolean>,
 * }} options
 */
export function useVideoPointerGestures({
  props,
  video,
  getUi,
  containerClicks,
  gestures,
  playbackSpeed,
  playerConfig,
  scrollMiniPlayer,
  shortsControls,
  videoZoomGestures,
  holdPlaybackRateMultiplier,
  pictureInPictureActive,
}) {
  // Teleporting the player releases Chromium's pointer capture. Keep the
  // active stream on window so a fast swipe can finish outside the player.
  const playerPointerIds = new Set()
  let vrClickPointerId = null
  let vrClickStart = { x: 0, y: 0 }
  let vrClickDragged = false
  function trackPlayerPointer(event) {
    playerPointerIds.add(event.pointerId)
    window.addEventListener('pointermove', handlePlayerPointerMove, true)
    window.addEventListener('pointerup', handlePlayerPointerEnd, true)
    window.addEventListener('pointercancel', handlePlayerPointerEnd, true)
  }
  function handlePlayerPointerMove(event) {
    if (playerPointerIds.has(event.pointerId)) gestures.trackMobileTwoFingerTap(event)
    if (event.pointerId === vrClickPointerId &&
      Math.hypot(event.clientX - vrClickStart.x, event.clientY - vrClickStart.y) > 8) {
      vrClickDragged = true
    }
    if (playerPointerIds.has(event.pointerId)) handleVideoZoomPointerMove(event)
  }
  function handlePlayerPointerEnd(event) {
    if (!playerPointerIds.has(event.pointerId)) return
    gestures.trackMobileTwoFingerTap(event)
    playerPointerIds.delete(event.pointerId)
    if (event.type === 'pointercancel' && event.pointerId === vrClickPointerId) {
      vrClickPointerId = null
      vrClickDragged = false
    }
    if (!playerPointerIds.size) clearPlayerPointers()
    if (event.type === 'pointercancel') handleVideoZoomPointerCancel(event)
    else handleVideoZoomPointerUp(event)
  }
  function clearPlayerPointers() {
    playerPointerIds.clear()
    window.removeEventListener('pointermove', handlePlayerPointerMove, true)
    window.removeEventListener('pointerup', handlePlayerPointerEnd, true)
    window.removeEventListener('pointercancel', handlePlayerPointerEnd, true)
  }
  onBeforeUnmount(clearPlayerPointers)

  /** @param {PointerEvent} event */
  function handleVideoZoomPointerDown(event) {
    trackPlayerPointer(event)
    gestures.trackMobileTwoFingerTap(event)
    if (playerConfig.useVrMode.value && event.button === 0 && event.isPrimary && containerClicks.isPlayerSurfaceTarget(event.target)) {
      vrClickPointerId = event.pointerId
      vrClickStart = { x: event.clientX, y: event.clientY }
      vrClickDragged = false
    }
    if (event.pointerType === 'touch' && !event.isPrimary && temporaryPlaybackRatePointerId !== null) {
      temporaryPlaybackRatePointerCancelled = true
      playbackSpeed.finishTemporaryPlaybackRateHold(TEMPORARY_PLAYBACK_RATE_POINTER_SOURCE)
    }
    gestures.startMobileFullscreenGesture(event)
    videoZoomGestures.startVideoZoomGesture(event)
  }

  /** @param {PointerEvent} event */
  function handleVideoZoomPointerMove(event) {
    if (event.pointerType === 'touch' && event.pointerId === temporaryPlaybackRatePointerId &&
      Math.hypot(event.clientX - temporaryPlaybackRatePointerStart.x, event.clientY - temporaryPlaybackRatePointerStart.y) > 12) {
      temporaryPlaybackRatePointerCancelled = true
      playbackSpeed.finishTemporaryPlaybackRateHold(TEMPORARY_PLAYBACK_RATE_POINTER_SOURCE)
    }
    if (videoZoomGestures.moveVideoZoomPinch(event)) return
    if (gestures.moveMobileFullscreenGesture(event)) return
    videoZoomGestures.moveVideoZoomPan(event)
  }

  /** @param {PointerEvent} event */
  function handleVideoZoomPointerUp(event) {
    if (videoZoomGestures.endVideoZoomPinchPointer(event)) return
    if (gestures.finishMobileFullscreenGesture(event)) return

    if (!videoZoomGestures.endVideoZoomPan(event)) {
      return
    }

    event.preventDefault()
    event.stopPropagation()
  }

  /** @param {PointerEvent} event */
  function handleVideoZoomPointerCancel(event) {
    if (videoZoomGestures.endVideoZoomPinchPointer(event, true)) return
    gestures.cancelMobileFullscreenGesture(event)
    videoZoomGestures.cancelVideoZoomPan(event)
  }

  /** @param {MouseEvent} event */
  function handleVideoZoomClickCapture(event) {
    if (gestures.handleMobilePlayerSurfaceClick(event)) {
      return
    }

    videoZoomGestures.suppressVideoZoomClick(event)
  }

  /** @type {number | null} */
  let temporaryPlaybackRatePointerId = null
  let temporaryPlaybackRatePointerStart = { x: 0, y: 0 }
  let temporaryPlaybackRatePointerCancelled = false
  let suppressTemporaryPlaybackRateClick = false

  /**
   * @param {PointerEvent} event
   */
  function handleTemporaryPlaybackRatePointerDown(event) {
    if (
      !['mouse', 'touch'].includes(event.pointerType) ||
      event.button !== 0 ||
      !event.isPrimary ||
      event.ctrlKey ||
      event.metaKey ||
      playerConfig.useVrMode.value ||
      !holdPlaybackRateMultiplier.value ||
      temporaryPlaybackRatePointerId !== null ||
      !containerClicks.isPlayerSurfaceTarget(event.target)
    ) {
      return
    }

    temporaryPlaybackRatePointerId = event.pointerId
    temporaryPlaybackRatePointerStart = { x: event.clientX, y: event.clientY }
    temporaryPlaybackRatePointerCancelled = false
    suppressTemporaryPlaybackRateClick = false
    playbackSpeed.startTemporaryPlaybackRateHold(TEMPORARY_PLAYBACK_RATE_POINTER_SOURCE)
  }

  /**
   * @param {PointerEvent} event
   */
  function handleTemporaryPlaybackRatePointerUp(event) {
    if (event.pointerId !== temporaryPlaybackRatePointerId) {
      return
    }

    const wasActive = playbackSpeed.isTemporaryPlaybackRateSourceActive(TEMPORARY_PLAYBACK_RATE_POINTER_SOURCE)
    playbackSpeed.finishTemporaryPlaybackRateHold(TEMPORARY_PLAYBACK_RATE_POINTER_SOURCE)

    temporaryPlaybackRatePointerId = null
    suppressTemporaryPlaybackRateClick = wasActive || temporaryPlaybackRatePointerCancelled
    temporaryPlaybackRatePointerCancelled = false

    if (suppressTemporaryPlaybackRateClick) {
      setTimeout(() => {
        suppressTemporaryPlaybackRateClick = false
      }, event.pointerType === 'touch' ? 350 : 0)
    }
  }

  /** @param {TouchEvent} event */
  function handlePlayerTouchEnd(event) {
    // Fullscreen gestures send a synthetic container touchend to restart
    // Shaka's idle timer. Only suppress the real post-hold touch event.
    if (suppressTemporaryPlaybackRateClick && event.isTrusted) {
      event.preventDefault()
      event.stopImmediatePropagation()
      // A drag that canceled the hold showed the controls
      gestures.handleStoppedPlayerTouchEnd()
      return
    }
    gestures.handleMobilePlayerTouchEnd(event)

    // Center buttons stay tappable while they start fading out (see
    // FtShakaVideoPlayer.css), and Shorts keep the seek bar with its note
    // markers visible. Shaka treats a touch that ends while its controls are
    // hidden as a tap that only reveals them and cancels the button's click.
    if (
      !event.defaultPrevented &&
      isMobilePlayer() &&
      event.target instanceof Element &&
      event.target.closest('.shaka-big-buttons-container > button, .timestampNoteMarker') &&
      !getUi()?.getControls()?.isOpaque()
    ) {
      event.stopPropagation()
    }
  }

  /** @param {MouseEvent} event */
  function handlePlayerContextMenu(event) {
    if (isMobilePlayer() && containerClicks.isPlayerSurfaceTarget(event.target)) {
      event.preventDefault()
      event.stopImmediatePropagation()
    }
  }

  /**
   * @param {PointerEvent} event
   */
  function handleTemporaryPlaybackRatePointerLeave(event) {
    if (event.pointerId !== temporaryPlaybackRatePointerId) {
      return
    }

    temporaryPlaybackRatePointerCancelled = true
    playbackSpeed.finishTemporaryPlaybackRateHold(TEMPORARY_PLAYBACK_RATE_POINTER_SOURCE)
  }

  /**
   * @param {PointerEvent} event
   */
  function handleTemporaryPlaybackRatePointerCancel(event) {
    if (event.pointerId !== temporaryPlaybackRatePointerId) {
      return
    }

    playbackSpeed.finishTemporaryPlaybackRateHold(TEMPORARY_PLAYBACK_RATE_POINTER_SOURCE)
    temporaryPlaybackRatePointerId = null
    temporaryPlaybackRatePointerCancelled = false
  }

  /**
   * @param {MouseEvent} event
   */
  function handleTemporaryPlaybackRateClick(event) {
    if (!suppressTemporaryPlaybackRateClick) {
      return
    }

    suppressTemporaryPlaybackRateClick = false
    event.preventDefault()
    event.stopImmediatePropagation()
  }

  /** @param {MouseEvent} event */
  function handleVrSurfaceClick(event) {
    if (!playerConfig.useVrMode.value || !containerClicks.isPlayerSurfaceTarget(event.target)) return

    const dragged = vrClickDragged
    vrClickPointerId = null
    vrClickDragged = false
    if (dragged) return

    // Shaka skips its usual surface play/pause handler while VR is active.
    if (video.value.paused) {
      playMedia(video.value)
    } else {
      video.value.pause()
    }
  }

  function handlePlayerMouseLeave(event) {
    scrollMiniPlayer.handleScrollMiniPlayerLeave(event)
    shortsControls.setShortsQuickPlaybackRateOpacity(shortsControls.getShortsQuickPlaybackRatePanel(), '')

    // Dragging the seek bar keeps the controls up until the drag ends.
    if (props.shortsPlayer && !video.value.paused && !pictureInPictureActive.value && !getUi()?.getControls().isSeeking()) {
      getUi()?.getControls().getControlsContainer().removeAttribute('shown')
    }
  }

  return {
    handleVideoZoomPointerDown,
    handleVideoZoomClickCapture,
    setTemporaryPlaybackRatePointerId: value => { temporaryPlaybackRatePointerId = value },
    setTemporaryPlaybackRatePointerCancelled: value => { temporaryPlaybackRatePointerCancelled = value },
    setSuppressTemporaryPlaybackRateClick: value => { suppressTemporaryPlaybackRateClick = value },
    handleTemporaryPlaybackRatePointerDown,
    handleTemporaryPlaybackRatePointerUp,
    handlePlayerTouchEnd,
    handlePlayerContextMenu,
    handleTemporaryPlaybackRatePointerLeave,
    handleTemporaryPlaybackRatePointerCancel,
    handleTemporaryPlaybackRateClick,
    handleVrSurfaceClick,
    handlePlayerMouseLeave,
  }
}

/** @typedef {ReturnType<typeof useVideoPointerGestures>} VideoPointerGestures */
