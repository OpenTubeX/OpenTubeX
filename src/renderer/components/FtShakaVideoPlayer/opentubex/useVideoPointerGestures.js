import { onBeforeUnmount, watch } from 'vue'
import { isMobilePlayer } from '../../../helpers/mobilePlayer'

const TEMPORARY_PLAYBACK_RATE_POINTER_SOURCE = 'pointer'

/**
 * Pointer input on the video: zooming and panning, touch gestures, holding to play faster, and which pointers Shaka must leave alone.
 * @param {import('./playerContext').PlayerContext & {
 *   containerClicks: import('./useControlsContainerClicks').ControlsContainerClicks,
 *   gestures: import('./useMobileGestures').MobileGestures,
 *   playbackSpeed: import('./usePlayerPlaybackRate').PlayerPlaybackRate,
 *   playerConfig: import('./usePlayerConfig').PlayerConfig,
 *   playerTouch: import('./usePlayerTouch').PlayerTouch,
 *   presentation: ReturnType<typeof import('./usePlayerPresentation').usePlayerPresentation>,
 *   scrollMiniPlayer: ReturnType<typeof import('./useScrollMiniPlayer').useScrollMiniPlayer>,
 *   shortsControls: import('./useShortsControls').ShortsControls,
 *   videoZoomGestures: ReturnType<typeof import('./useVideoZoom').useVideoZoom>,
 *   holdPlaybackRateMultiplier: import('vue').ComputedRef<number>,
 *   pictureInPictureActive: import('vue').Ref<boolean>,
 * }} options
 */
export function useVideoPointerGestures({
  props,
  container,
  video,
  getUi,
  containerClicks,
  gestures,
  playbackSpeed,
  playerConfig,
  playerTouch,
  presentation,
  scrollMiniPlayer,
  shortsControls,
  videoZoomGestures,
  holdPlaybackRateMultiplier,
  pictureInPictureActive,
}) {
  // Teleporting the player releases Chromium's pointer capture. Keep the
  // active stream on window so a fast swipe can finish outside the player.
  const playerPointerIds = new Set()
  function trackPlayerPointer(event) {
    playerPointerIds.add(event.pointerId)
    window.addEventListener('pointermove', handlePlayerPointerMove, true)
    window.addEventListener('pointerup', handlePlayerPointerEnd, true)
    window.addEventListener('pointercancel', handlePlayerPointerEnd, true)
  }
  function handlePlayerPointerMove(event) {
    if (!playerPointerIds.has(event.pointerId)) return
    gestures.trackMobileTwoFingerTap(event)
    handleVideoZoomPointerMove(event)
  }
  function handlePlayerPointerEnd(event) {
    if (!playerPointerIds.has(event.pointerId)) return
    gestures.trackMobileTwoFingerTap(event)
    playerPointerIds.delete(event.pointerId)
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
    endVideoZoomPanDuringHold(event)
    if (videoZoomGestures.moveVideoZoomPan(event) && event.pointerId === temporaryPlaybackRatePointerId) {
      playbackSpeed.finishTemporaryPlaybackRateHold(TEMPORARY_PLAYBACK_RATE_POINTER_SOURCE)
    }
  }

  /**
   * A press that has sped up playback no longer pans, also after it leaves the player.
   * @param {PointerEvent} event
   */
  function endVideoZoomPanDuringHold(event) {
    if (
      event.pointerId === temporaryPlaybackRatePointerId &&
      playbackSpeed.isTemporaryPlaybackRateSourceActive(TEMPORARY_PLAYBACK_RATE_POINTER_SOURCE)
    ) {
      videoZoomGestures.endVideoZoomPan(event)
    }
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
    videoZoomGestures.endVideoZoomPan(event)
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

  // A finger that speeds up the video is there to watch it, so the controls hide as usual.
  watch(playbackSpeed.showTemporaryPlaybackRateIndicator, active => {
    if (active) playerTouch.endPlayerTouch()
  })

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
    if (suppressTemporaryPlaybackRateClick) {
      event.preventDefault()
      event.stopImmediatePropagation()
      // A drag that canceled the hold showed the controls
      gestures.handleStoppedPlayerTouchEnd()
      return
    }
    gestures.handleMobilePlayerTouchEnd(event)
  }

  /**
   * Center buttons stay tappable while they start fading out (see
   * FtShakaVideoPlayer.css), and Shorts keep the seek bar with its note markers
   * visible. Shaka takes a tap while its controls are hidden only for revealing
   * them and cancels the button's click. The end of the touch still reveals
   * them, which Shaka's play button needs to act on its click.
   * @param {EventTarget | null} target
   */
  function allowsTapWhileControlsHidden(target) {
    return isMobilePlayer() && target instanceof Element &&
      target.closest('.shaka-big-buttons-container > button, .timestampNoteMarker') !== null
  }

  /**
   * In fullscreen Shaka's controls surface fills the viewport, so mouse
   * movement over the empty space beside a playing Short would keep the
   * controls visible. Treat the explicit video-space column like the inline
   * player's hover area.
   * @param {MouseEvent} event
   */
  function isOutsideShortsVideoSpace(event) {
    if (!props.shortsPlayer || !presentation.isFullscreen.value || video.value.paused) return false
    const bounds = container.value?.querySelector('.shortsFullscreenVideoSpace')?.getBoundingClientRect()
    return bounds !== undefined && (event.clientX < bounds.left || event.clientX > bounds.right ||
      event.clientY < bounds.top || event.clientY > bounds.bottom)
  }

  /**
   * Shaka reveals its controls for any pointer that moves over the player, and
   * for the end of a touch.
   * @param {PointerEvent} event
   * @returns {boolean} whether Shaka must leave the pointer alone
   */
  function ignoresShakaPointer(event) {
    const target = event.target instanceof Element ? event.target : null
    // Notices keep their own interactions without revealing the controls.
    if (target?.closest('.skippedSegmentsWrapper')) return true
    if (event.pointerType !== 'touch' && isOutsideShortsVideoSpace(event)) {
      container.value.classList.remove('no-cursor')
      getUi()?.getControls().getControlsContainer().removeAttribute('shown')
      return true
    }
    // Reading, scrolling or rearranging the side docks leaves the player controls
    // hidden: only activity over the video reveals them.
    if (target?.closest('.fullscreenDockSheet')) return true
    if (event.pointerType !== 'touch') {
      // Shaka reveals the controls for mouse movement, so reveal all of them.
      if (gestures.seekOnlyControls.value) gestures.showAllControls()
      return false
    }
    if (event.type !== 'pointermove' && suppressTemporaryPlaybackRateClick) return true
    return gestures.ignoresMobilePointer(event)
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

    endVideoZoomPanDuringHold(event)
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

    // Like the end of a hold, its cancellation doesn't show the controls
    suppressTemporaryPlaybackRateClick = playbackSpeed.isTemporaryPlaybackRateSourceActive(TEMPORARY_PLAYBACK_RATE_POINTER_SOURCE)
    if (suppressTemporaryPlaybackRateClick) {
      setTimeout(() => {
        suppressTemporaryPlaybackRateClick = false
      })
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

  function resetTemporaryPlaybackRatePointer() {
    temporaryPlaybackRatePointerId = null
    temporaryPlaybackRatePointerCancelled = false
    suppressTemporaryPlaybackRateClick = false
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
    resetTemporaryPlaybackRatePointer,
    handleTemporaryPlaybackRatePointerDown,
    handleTemporaryPlaybackRatePointerUp,
    handlePlayerTouchEnd,
    allowsTapWhileControlsHidden,
    ignoresShakaPointer,
    handlePlayerContextMenu,
    handleTemporaryPlaybackRatePointerLeave,
    handleTemporaryPlaybackRatePointerCancel,
    handleTemporaryPlaybackRateClick,
    handlePlayerMouseLeave,
  }
}

/** @typedef {ReturnType<typeof useVideoPointerGestures>} VideoPointerGestures */
