import { computed, nextTick, onUnmounted, ref } from 'vue'
import { lightHaptic } from '../../../helpers/mobileHaptics.js'
import { isMobileWeb, usesMobilePlayer } from '../../../helpers/mobilePlayer.js'
import { getTwoFingerTapPoint, isTwoFingerDoubleTap, TWO_FINGER_DOUBLE_TAP_GAP } from '../../../helpers/player/twoFingerTap.js'

// A vertical swipe of this distance commits on release, even without a fling.
const MOBILE_SWIPE_COMMIT_DISTANCE = 64
// The video follows the finger up to the commit distance, then resists, approaching
// this much further travel.
const MOBILE_FULLSCREEN_SWIPE_OVERSHOOT = 60
const MOBILE_FULLSCREEN_SWIPE_MAX_OFFSET = MOBILE_SWIPE_COMMIT_DISTANCE + MOBILE_FULLSCREEN_SWIPE_OVERSHOOT
// How much the video grows toward fullscreen, or shrinks out of it, at the maximum offset.
const MOBILE_FULLSCREEN_SWIPE_MAX_SCALE = 0.05
// A tap on the mini-player bar restores the player despite this much finger drift.
const MOBILE_RESTORE_TAP_SLOP = 28
// The bar follows a downward drag to dismiss it, so once it has visibly moved
// with the finger further than this, releasing cancels the dismissal instead.
const MOBILE_DISMISS_TAP_SLOP = 16
// Matches the spring that returns a cancelled swipe in App.css.
const MOBILE_FULLSCREEN_SWIPE_SETTLE_MS = 400
// A run of double taps seeks once no further tap followed for this long.
const MOBILE_SEEK_COMMIT_DELAY = 600
// The surfaces that App.css moves with the swipe offset and scale.
const MOBILE_FULLSCREEN_SWIPE_SURFACES = ':scope > :is(.player, .countdownPoster, .musicAudioSurface)'

// Upward swipes grow the video toward fullscreen and downward swipes shrink it.
function getMobileFullscreenSwipeScale(offset) {
  return 1 - offset / MOBILE_FULLSCREEN_SWIPE_MAX_OFFSET * MOBILE_FULLSCREEN_SWIPE_MAX_SCALE
}

/**
 * Whether the player uses the phone apps' controls and gestures. E2E tests get
 * them in Electron by adding the apps' class.
 */
export function isMobilePlayer() {
  return usesMobilePlayer || document.querySelector('.app')?.classList.contains('capacitorTabs') === true
}

export function useMobileFullscreenGestures({
  getContainer,
  getControls,
  getSeekState,
  seekToTime,
  // Seeks to the target that seekOnDoubleTap() previewed.
  commitPendingSeek = () => {},
  showAllControls = () => {},
  isFullscreenActive,
  isFullscreenMetadataShown,
  isFullscreenSwipeEnabled,
  isSeekSwipeEnabled,
  isPlaybackEnded,
  isPlayerSurfaceTarget,
  isScrollMiniPlayerActive,
  isShortsPlayer,
  // Shorts keep their controls in view on touch screens, so a tap pauses or
  // resumes them instead. Elsewhere, a double tap in the center does.
  togglePlayback = () => {},
  seekOnDoubleTap,
  isDoubleTapSeekEnabled = () => true,
  isTwoFingerTapEnabled = () => false,
  onTwoFingerDoubleTap = () => false,
  getSwipeAction = () => 'disabled',
  getAnimationSpeedMultiplier = () => 1,
  // Marks a page gesture as running until the returned function is called (helpers/pageGestures.js).
  holdPageGesture = () => () => {},
  adjustments,
  miniPlayerDrag,
  setFullscreenMetadata,
  setShowUiOnPaused,
  showOverlayControls,
  togglePlayerFullScreen,
}) {
  const mobileFullscreenSwiping = ref(false)
  const mobileFullscreenSwipeSettling = ref(false)
  // The offsets change on every pointer move. They are written to the moving
  // elements directly, see writeMobileSwipeStyles, so that the player's
  // template doesn't render again and the custom properties don't restyle
  // the player's whole control tree.
  let mobileFullscreenSwipeOffset = 0
  /** @type {import('vue').Ref<{ time: number } | null>} */
  const mobileSeekPreview = ref(null)
  // For templates, which only show or hide parts while seeking.
  const mobileSeekPreviewActive = computed(() => mobileSeekPreview.value !== null)
  /** @type {number | null} */
  let mobileMiniPlayerDismissOffset = null
  const mobileMiniPlayerDismissSettling = ref(false)
  // A sideways swipe on the bar moves its video and title toward the video it
  // skips to, or resists where there is none.
  /** @type {number | null} */
  let mobileMiniPlayerSkipOffset = null
  let mobileMiniPlayerSkipDuration = 0
  let mobileSwipeStyleFramePending = false
  /** @type {(() => void) | null} */
  let releaseMobileSwipePageGesture = null

  /**
   * The custom properties that move the mini-player bar during a dismissal, or
   * the video during a fullscreen swipe.
   * @returns {Record<string, string> | undefined}
   */
  function getMobileSwipeStyle() {
    if (mobileMiniPlayerSkipOffset !== null) {
      return {
        '--mobile-mini-skip-offset': `${mobileMiniPlayerSkipOffset}px`,
        '--mobile-mini-skip-duration': `${mobileMiniPlayerSkipDuration}ms`,
      }
    }
    if (mobileMiniPlayerDismissOffset !== null) {
      return {
        '--mobile-mini-dismiss-offset': `${mobileMiniPlayerDismissOffset}px`,
        '--mobile-mini-dismiss-duration': mobileMiniPlayerDismissSettling.value ? '140ms' : '0ms',
      }
    }
    if (!mobileFullscreenSwiping.value && !mobileFullscreenSwipeSettling.value) return undefined
    return {
      '--mobile-fullscreen-swipe-offset': `${mobileFullscreenSwipeOffset}px`,
      '--mobile-fullscreen-swipe-scale': String(getMobileFullscreenSwipeScale(mobileFullscreenSwipeOffset)),
    }
  }

  /**
   * Applies the swipe and dismissal offsets now. Pointer moves batch them per
   * frame instead, see scheduleMobileSwipeStyles. A swipe or dismissal holds
   * off page work until the element is back at rest.
   */
  function writeMobileSwipeStyles() {
    mobileSwipeStyleFramePending = false
    const style = getMobileSwipeStyle()
    if (!style) {
      releaseMobileSwipePageGesture?.()
      releaseMobileSwipePageGesture = null
    }
    const container = getContainer()
    if (!container) return
    // The dismissal moves the bar itself, with properties that don't inherit
    // (themes.css). A swipe moves the video and the surfaces in its place,
    // which have few descendants to inherit its properties.
    const targets = [[container, ['--mobile-mini-dismiss-offset', '--mobile-mini-dismiss-duration']]]
    for (const surface of container.querySelectorAll(MOBILE_FULLSCREEN_SWIPE_SURFACES)) {
      targets.push([surface, [
        '--mobile-fullscreen-swipe-offset', '--mobile-fullscreen-swipe-scale',
        '--mobile-mini-skip-offset', '--mobile-mini-skip-duration',
      ]])
    }
    const details = container.querySelector('.mobileMiniBarDetails')
    if (details) targets.push([details, ['--mobile-mini-skip-offset', '--mobile-mini-skip-duration']])
    for (const [element, properties] of targets) {
      for (const property of properties) {
        const value = style?.[property]
        if (value === undefined) {
          element.style.removeProperty(property)
        } else {
          element.style.setProperty(property, value)
        }
      }
    }
  }

  function scheduleMobileSwipeStyles() {
    releaseMobileSwipePageGesture ??= holdPageGesture()
    if (mobileSwipeStyleFramePending) return
    mobileSwipeStyleFramePending = true
    requestAnimationFrame(() => {
      if (mobileSwipeStyleFramePending) writeMobileSwipeStyles()
    })
  }
  /** @type {number | null} */
  let mobileMiniPlayerDismissTimer = null
  let mobileMiniPlayerDismissSequence = 0
  /** @type {number | null} */
  let mobileMiniPlayerSkipSettling = false
  let mobileMiniPlayerSkipSequence = 0
  /** @type {{ pointerId: number, startX: number, startY: number, startTime: number, fullscreen: boolean, restoring: boolean, returnTarget: boolean, barTarget: boolean, minimizing?: boolean, dismissing?: boolean, skipping?: boolean, skipDirection?: number, pastCommit?: boolean, shorts: boolean, distance: number, tapDirection: number, controlsShownAtStart: boolean, fullscreenSwipeEnabled: boolean, surfaceTap: boolean, action: string, adjusting: boolean, height: number, width: number, seeking: boolean, seekState: { time: number, start: number, end: number } | null } | null} */
  let mobileFullscreenGesture = null
  /** @type {number | null} */
  let mobileFullscreenSettleTimer = null
  let mobileFullscreenSettleSequence = 0
  // A committed swipe keeps its preview until the player releases it.
  let mobileFullscreenSwipeHandoff = false

  /** @type {number | null} */
  let mobileSurfaceTapTimer = null
  // Whether the waiting side tap shows the controls
  let pendingMobileSurfaceTap = false
  /** @type {{ direction: number, time: number } | null} */
  let lastMobileSurfaceTap = null
  // Ends the window in which the center buttons let a second tap through.
  /** @type {number | null} */
  let mobileCenterTapTimer = null
  /** @type {HTMLElement | null} */
  let mobileSeekFeedback = null
  // Commits the current run of double-tap seeks.
  /** @type {number | null} */
  let mobileSeekCommitTimer = null
  // Where the current run of double-tap seeks started, in which direction, and how far it moved.
  let mobileSeekOrigin = 0
  let mobileSeekDirection = 0
  let mobileSeekSeconds = 0
  const doubleTapWindow = 350
  let mobilePlayerSuppressClickUntil = 0
  let mobileControlSuppressClickUntil = 0
  let mobileSurfaceSuppressTouchEndUntil = 0
  let mobileAdjustmentTouchEnd = false
  // Shaka stops its idle timer for a moving touch until its end restarts it
  let mobileShakaTouchMoved = false
  // A tap hid the controls, so its touchend must not show them again
  let mobileSurfaceTapHidControls = false
  // Whether the controls showed when the last touch started, `null` once its
  // click used it or another pointer followed
  /** @type {boolean | null} */
  let controlsShownAtTouchStart = null
  let mobileGestureTouchCancelled = false
  let mobileTitleSuppressClickUntil = 0
  /** @type {{ pointerId: number, startX: number, startY: number, startTime: number, blocked: boolean } | null} */
  let mobileFullscreenTitleGesture = null
  /** @type {{ x: number, y: number, time: number } | null} */
  let lastMobileFullscreenTitleTap = null

  function isFullscreenTitleTarget(target) {
    return target instanceof Element && target.closest('.playerFullscreenTitleOverlay') !== null
  }

  // The mini bar's buttons start its swipes too, so they work across the whole bar.
  const MINI_BAR_SWIPE_TARGETS = '.mobileMiniBarReturn, .mobileMiniBarPlayback, .mobileMiniBarDismiss'

  function isSwipeControlTarget(target) {
    return target instanceof Element && target.closest(`.shaka-controls-button-panel, .shaka-play-button, .scrollMiniPlayPause, .scrollMiniPointerLayer, ${MINI_BAR_SWIPE_TARGETS}`) !== null
  }

  // An open fullscreen dock narrows Shaka's controls to the video beside it.
  // The scroll mini player hides them, which leaves the player bounds.
  function getSurfaceBounds() {
    const bounds = getControls()?.getControlsContainer().getBoundingClientRect()
    return bounds?.width > 0 ? bounds : getContainer()?.getBoundingClientRect()
  }

  /** @returns {-1 | 0 | 1} The side of the video surface, or 0 for its center. */
  function getMobileTapDirection(clientX, bounds = getSurfaceBounds()) {
    const relativeX = bounds?.width > 0 ? (clientX - bounds.left) / bounds.width : 0.5
    return relativeX <= 0.35 ? -1 : relativeX >= 0.65 ? 1 : 0
  }

  function startMobileFullscreenGesture(event) {
    // Shaka shows the controls for the end of a touch, before its click
    controlsShownAtTouchStart = event.pointerType === 'touch' ? areControlsShown() : null
    if (mobileMiniPlayerDismissSettling.value || mobileMiniPlayerSkipSettling) return
    if (event.pointerType === 'touch' && !event.isPrimary) {
      cancelMobileFullscreenGesture()
      return
    }
    if (
      !isMobilePlayer() ||
      // The web app's mini player floats and handles its own drags.
      (isMobileWeb && isScrollMiniPlayerActive()) ||
      event.pointerType !== 'touch' ||
      event.button !== 0 ||
      !event.isPrimary
    ) {
      return
    }

    mobileGestureTouchCancelled = false
    // A canceled touch never reached the touchend that clears these
    mobileShakaTouchMoved = false
    mobileSurfaceTapHidControls = false

    const previousTitleTap = lastMobileFullscreenTitleTap
    const blocksPreviousTitleTap = previousTitleTap !== null &&
      performance.now() - previousTitleTap.time < 350 &&
      Math.hypot(event.clientX - previousTitleTap.x, event.clientY - previousTitleTap.y) <= 32
    if (isFullscreenTitleTarget(event.target) || blocksPreviousTitleTap) {
      mobileFullscreenTitleGesture = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startTime: performance.now(),
        blocked: blocksPreviousTitleTap,
      }
      return
    }

    const surfaceTap = isPlayerSurfaceTarget(event.target) ||
      (isScrollMiniPlayerActive() && event.target === getContainer())
    if (!surfaceTap) {
      clearTimeout(mobileSurfaceTapTimer)
      mobileSurfaceTapTimer = null
      lastMobileSurfaceTap = null
    }
    if (!surfaceTap && !isSwipeControlTarget(event.target)) return
    // A new touch supersedes a fullscreen swipe that is still settling.
    mobileFullscreenSettleSequence++
    releaseMobileFullscreenSwipe(true)
    mobileControlSuppressClickUntil = 0
    mobileSurfaceSuppressTouchEndUntil = 0
    mobileAdjustmentTouchEnd = false

    const bounds = getSurfaceBounds()
    const tapDirection = getMobileTapDirection(event.clientX, bounds)
    const side = tapDirection < 0 ? 'left' : tapDirection > 0 ? 'right' : null
    const restoring = isScrollMiniPlayerActive()
    const shorts = isShortsPlayer()
    const fullscreen = isFullscreenActive()
    // Side swipes adjust only in fullscreen, so the inline player keeps its
    // vertical swipes for entering fullscreen and docking across its width.
    const action = side && fullscreen && !restoring && !shorts ? getSwipeAction(side) : 'disabled'
    mobileFullscreenGesture = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startTime: event.timeStamp,
      surfaceTap,
      fullscreen,
      restoring,
      returnTarget: restoring && event.target instanceof Element && event.target.closest('.mobileMiniBarReturn:enabled') !== null,
      barTarget: restoring && event.target instanceof Element && event.target.closest(MINI_BAR_SWIPE_TARGETS) !== null,
      shorts,
      distance: 0,
      tapDirection,
      controlsShownAtStart: areControlsShown(),
      fullscreenSwipeEnabled: !shorts && isFullscreenSwipeEnabled(),
      action: ['brightness', 'volume', 'speed'].includes(action) ? action : 'disabled',
      adjusting: false,
      height: Math.max(1, bounds?.height ?? 1),
      width: Math.max(1, bounds?.width ?? 1),
      seeking: false,
      seekState: surfaceTap && isSeekSwipeEnabled() && fullscreen && !shorts && !restoring && !getControls()?.anySettingsMenusAreOpen()
        ? getSeekState()
        : null,
    }
  }

  function moveMobileFullscreenGesture(event) {
    if (event.pointerId === mobileFullscreenTitleGesture?.pointerId) {
      const distance = Math.hypot(
        event.clientX - mobileFullscreenTitleGesture.startX,
        event.clientY - mobileFullscreenTitleGesture.startY
      )
      if (distance > 12) mobileFullscreenTitleGesture = null
      return false
    }

    if (event.pointerId !== mobileFullscreenGesture?.pointerId) return false

    const deltaX = event.clientX - mobileFullscreenGesture.startX
    const deltaY = event.clientY - mobileFullscreenGesture.startY
    if (Math.max(Math.abs(deltaX), Math.abs(deltaY)) >= 12) {
      clearTimeout(mobileSurfaceTapTimer)
      mobileSurfaceTapTimer = null
      lastMobileSurfaceTap = null
    }
    // Lock the direction once: horizontal seeking must not turn into a
    // volume/brightness adjustment or fullscreen exit after sideways drift.
    if (mobileFullscreenGesture.seekState && !mobileFullscreenGesture.adjusting && !mobileFullscreenSwiping.value &&
      (mobileFullscreenGesture.seeking || (Math.abs(deltaX) >= 12 && Math.abs(deltaX) > Math.abs(deltaY) * 1.5))) {
      if (!mobileFullscreenGesture.seeking) {
        mobileFullscreenGesture.seeking = true
        finishMobileSeek()
        getContainer()?.setPointerCapture(event.pointerId)
      }
      const { time: startTime, start, end } = mobileFullscreenGesture.seekState
      // At most two minutes per player width keeps long videos controllable.
      const seconds = Math.round(deltaX / mobileFullscreenGesture.width * Math.min(120, end - start))
      const time = Math.max(start, Math.min(end, startTime + seconds))
      if (mobileSeekPreview.value?.time !== time) mobileSeekPreview.value = { time }
      event.preventDefault()
      event.stopPropagation()
      return true
    }
    const dragDistance = deltaY * (mobileFullscreenGesture.restoring ? -1 : 1)
    // Sideways swipes on the bar play the next video to the left and the previous one to the right.
    if (mobileFullscreenGesture.barTarget && !mobileFullscreenGesture.dismissing && !mobileFullscreenGesture.minimizing &&
      (mobileFullscreenGesture.skipping || (Math.abs(deltaX) >= 12 && Math.abs(deltaX) > Math.abs(deltaY) * 1.5))) {
      if (!mobileFullscreenGesture.skipping) {
        mobileFullscreenGesture.skipping = true
        getContainer()?.setPointerCapture(event.pointerId)
      }
      const direction = deltaX < 0 ? 1 : -1
      const canSkip = miniPlayerDrag?.canSkip(direction) === true
      mobileFullscreenGesture.skipDirection = direction
      mobileFullscreenGesture.distance = canSkip ? Math.abs(deltaX) : 0
      const pastCommit = mobileFullscreenGesture.distance >= MOBILE_SWIPE_COMMIT_DISTANCE
      if (pastCommit !== Boolean(mobileFullscreenGesture.pastCommit)) {
        mobileFullscreenGesture.pastCommit = pastCommit
        lightHaptic()
      }
      mobileMiniPlayerSkipDuration = 0
      mobileMiniPlayerSkipOffset = canSkip ? deltaX : deltaX / 4
      scheduleMobileSwipeStyles()
      event.preventDefault()
      event.stopPropagation()
      return true
    }
    if (!mobileFullscreenGesture.fullscreen && mobileFullscreenGesture.restoring && !mobileFullscreenGesture.minimizing &&
      (mobileFullscreenGesture.dismissing || (deltaY >= 8 && deltaY > Math.abs(deltaX) && miniPlayerDrag?.canDismiss()))) {
      if (!mobileFullscreenGesture.dismissing) {
        mobileFullscreenGesture.dismissing = true
        getContainer()?.setPointerCapture(event.pointerId)
      }
      mobileFullscreenGesture.distance = Math.max(0, deltaY)
      mobileMiniPlayerDismissOffset = mobileFullscreenGesture.distance
      scheduleMobileSwipeStyles()
      event.preventDefault()
      event.stopPropagation()
      return true
    }
    if (!mobileFullscreenGesture.fullscreen && !mobileFullscreenGesture.shorts && mobileFullscreenGesture.action === 'disabled' &&
      (mobileFullscreenGesture.minimizing || (dragDistance >= 8 && dragDistance > Math.abs(deltaX)))) {
      if (!mobileFullscreenGesture.minimizing) {
        if (!miniPlayerDrag?.begin(mobileFullscreenGesture.restoring, mobileFullscreenGesture.startTime)) return false
        mobileFullscreenGesture.minimizing = true
        getContainer()?.setPointerCapture(event.pointerId)
      }
      mobileFullscreenGesture.distance = Math.max(0, dragDistance)
      miniPlayerDrag.move(deltaX, mobileFullscreenGesture.restoring ? Math.min(0, deltaY) : Math.max(0, deltaY))
      event.preventDefault()
      event.stopPropagation()
      return true
    }
    if (mobileFullscreenGesture.action !== 'disabled') {
      if (!mobileFullscreenGesture.adjusting) {
        if (Math.max(Math.abs(deltaX), Math.abs(deltaY)) < 12) return false
        // Allow some sideways drift before locking a vertical swipe. A single
        // nearly diagonal sample should not discard the rest of the gesture.
        if (Math.abs(deltaX) > Math.abs(deltaY) * 1.5) {
          mobileFullscreenGesture = null
          return false
        }
        if (Math.abs(deltaY) < 12) return false
        mobileFullscreenGesture.adjusting = true
        clearTimeout(mobileSurfaceTapTimer)
        mobileSurfaceTapTimer = null
        getContainer()?.setPointerCapture(event.pointerId)
        adjustments.begin(mobileFullscreenGesture.action)
      }
      adjustments.update(-deltaY / mobileFullscreenGesture.height)
      event.preventDefault()
      event.stopPropagation()
      return true
    }
    // A bar that cannot be dismissed keeps a drifting tap until it leaves the
    // tap tolerance, so its release can still restore the player.
    if (mobileFullscreenGesture.returnTarget) {
      if (Math.hypot(deltaX, deltaY) >= MOBILE_RESTORE_TAP_SLOP) mobileFullscreenGesture = null
      return false
    }
    if (!mobileFullscreenGesture.fullscreenSwipeEnabled) {
      if (Math.max(Math.abs(deltaX), Math.abs(deltaY)) >= 12) {
        mobileFullscreenGesture = null
      }
      return false
    }
    const directionalDistance = mobileFullscreenGesture.fullscreen ? deltaY : -deltaY
    if (!mobileFullscreenSwiping.value) {
      if (Math.abs(deltaX) > Math.abs(deltaY) || directionalDistance <= 0) {
        if (Math.max(Math.abs(deltaX), Math.abs(deltaY)) >= 12) {
          mobileFullscreenGesture = null
        }
        return false
      }
      if (directionalDistance < 8) return false

      mobileFullscreenSwiping.value = true
      getContainer()?.setPointerCapture(event.pointerId)
    }

    mobileFullscreenGesture.distance = directionalDistance
    const pastCommit = directionalDistance >= MOBILE_SWIPE_COMMIT_DISTANCE
    if (pastCommit !== Boolean(mobileFullscreenGesture.pastCommit)) {
      // Tick whenever releasing would start, or no longer start, the toggle.
      mobileFullscreenGesture.pastCommit = pastCommit
      lightHaptic()
    }
    // Track the finger up to the commit distance, then resist without a hard stop.
    // Moving back past the start returns the video to rest instead of reversing it.
    const distance = Math.max(0, directionalDistance)
    const overshoot = Math.max(0, distance - MOBILE_SWIPE_COMMIT_DISTANCE)
    const offset = Math.min(distance, MOBILE_SWIPE_COMMIT_DISTANCE) +
      MOBILE_FULLSCREEN_SWIPE_OVERSHOOT * overshoot / (MOBILE_FULLSCREEN_SWIPE_OVERSHOOT + overshoot)
    mobileFullscreenSwipeOffset = (mobileFullscreenGesture.fullscreen ? 1 : -1) * offset
    scheduleMobileSwipeStyles()
    event.preventDefault()
    event.stopPropagation()
    return true
  }

  function finishMobileFullscreenGesture(event) {
    if (event.pointerId === mobileFullscreenTitleGesture?.pointerId) {
      const gesture = mobileFullscreenTitleGesture
      mobileFullscreenTitleGesture = null
      const elapsed = performance.now() - gesture.startTime
      const distance = Math.hypot(
        event.clientX - gesture.startX,
        event.clientY - gesture.startY
      )
      if (elapsed > 450 || distance > 12) return false

      event.preventDefault()
      event.stopImmediatePropagation()
      mobileSurfaceSuppressTouchEndUntil = performance.now() + 350
      mobileTitleSuppressClickUntil = performance.now() + 350
      if (gesture.blocked) {
        lastMobileFullscreenTitleTap = null
        return true
      }

      lastMobileFullscreenTitleTap = {
        x: event.clientX,
        y: event.clientY,
        time: performance.now(),
      }
      setFullscreenMetadata(!isFullscreenMetadataShown())
      // A side tap's hide can fire during this touch. The controls show again,
      // so its touchend has to restart Shaka's idle timer.
      mobileSurfaceTapHidControls = false
      showOverlayControls()
      return true
    }

    if (event.pointerId !== mobileFullscreenGesture?.pointerId) return false

    const gesture = mobileFullscreenGesture
    mobileFullscreenGesture = null
    if (gesture.seeking) {
      const preview = mobileSeekPreview.value
      mobileSeekPreview.value = null
      const container = getContainer()
      if (container?.hasPointerCapture(event.pointerId)) container.releasePointerCapture(event.pointerId)
      mobilePlayerSuppressClickUntil = performance.now() + 350
      mobileSurfaceSuppressTouchEndUntil = performance.now() + 350
      mobileControlSuppressClickUntil = performance.now() + 350
      event.preventDefault()
      event.stopImmediatePropagation()
      if (preview && isFullscreenActive() && isSeekSwipeEnabled()) seekToTime(preview.time)
      return true
    }
    // Event times keep a busy main thread from slowing a measured fling.
    const elapsed = Math.max(1, event.timeStamp - gesture.startTime)
    // A mini-player drag whose whole path is shorter, such as in a short
    // landscape window at a larger UI Scale, commits past its halfway point.
    const commitDistance = gesture.minimizing
      ? Math.min(MOBILE_SWIPE_COMMIT_DISTANCE, miniPlayerDrag.distance() / 2)
      : MOBILE_SWIPE_COMMIT_DISTANCE
    // A short swipe still commits when it is flung.
    const swipeCommitted = gesture.distance >= commitDistance || (gesture.distance >= 28 && gesture.distance / elapsed >= 0.55)
    // Restore taps on the bar here rather than through its click. A finger that
    // drifts a few pixels starts a drag, and a tap that stops a page fling
    // reaches the bar without Chromium dispatching a click at all.
    const restoreTap = gesture.returnTarget && !swipeCommitted && elapsed <= 450 &&
      Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) <
        (gesture.dismissing || gesture.skipping ? MOBILE_DISMISS_TAP_SLOP : MOBILE_RESTORE_TAP_SLOP)
    if (restoreTap) suppressNextClick()
    if (gesture.minimizing || gesture.dismissing || gesture.skipping) {
      const container = getContainer()
      if (container?.hasPointerCapture(event.pointerId)) container.releasePointerCapture(event.pointerId)
      mobilePlayerSuppressClickUntil = performance.now() + 350
      mobileSurfaceSuppressTouchEndUntil = performance.now() + 350
      mobileControlSuppressClickUntil = performance.now() + 350
      event.preventDefault()
      event.stopImmediatePropagation()
      if (restoreTap) {
        clearMobileMiniPlayerDismiss()
        clearMobileMiniPlayerSkip()
        miniPlayerDrag.restore()
      } else if (gesture.skipping) {
        settleMobileMiniPlayerSkip(swipeCommitted ? gesture.skipDirection : 0)
      } else if (gesture.dismissing) {
        settleMobileMiniPlayerDismiss(swipeCommitted, gesture.height)
      } else {
        miniPlayerDrag.finish(swipeCommitted)
      }
      return true
    }
    if (restoreTap) {
      event.preventDefault()
      event.stopImmediatePropagation()
      miniPlayerDrag.restore()
      return true
    }
    if (gesture.restoring) return false
    if (gesture.adjusting) {
      adjustments.finish()
      const container = getContainer()
      if (container?.hasPointerCapture(event.pointerId)) container.releasePointerCapture(event.pointerId)
      mobilePlayerSuppressClickUntil = performance.now() + 350
      mobileSurfaceSuppressTouchEndUntil = performance.now() + 350
      mobileAdjustmentTouchEnd = true
      mobileControlSuppressClickUntil = performance.now() + 350
      event.preventDefault()
      event.stopImmediatePropagation()
      return true
    }
    if (!mobileFullscreenSwiping.value) {
      if (!gesture.surfaceTap) return false
      const distance = Math.hypot(
        event.clientX - gesture.startX,
        event.clientY - gesture.startY
      )
      if (elapsed > 450 || distance > 12) return false

      mobilePlayerSuppressClickUntil = performance.now() + 350
      mobileSurfaceSuppressTouchEndUntil = performance.now() + 350
      event.preventDefault()
      event.stopImmediatePropagation()
      queueMobilePlayerSurfaceTap(!gesture.controlsShownAtStart, gesture.tapDirection, event.timeStamp)
      return true
    }

    const container = getContainer()
    if (container?.hasPointerCapture(event.pointerId)) {
      container.releasePointerCapture(event.pointerId)
    }
    event.preventDefault()
    event.stopPropagation()
    mobilePlayerSuppressClickUntil = performance.now() + 350
    mobileSurfaceSuppressTouchEndUntil = performance.now() + 350
    mobileControlSuppressClickUntil = performance.now() + 350

    // The commit tick already confirmed a swipe released past the commit distance.
    settleMobileFullscreenGesture(swipeCommitted, gesture.fullscreen, !gesture.pastCommit)
    return true
  }

  // The tap's click may still follow and would land on the restored Watch page.
  // A new touch means it never came, so that touch's click is left alone.
  function suppressNextClick() {
    const remove = () => {
      clearTimeout(timer)
      window.removeEventListener('click', block, true)
      window.removeEventListener('pointerdown', remove, true)
    }
    const block = event => {
      remove()
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    const timer = window.setTimeout(remove, 350)
    window.addEventListener('click', block, true)
    window.addEventListener('pointerdown', remove, true)
  }

  function settleMobileFullscreenGesture(shouldToggle, wasFullscreen, haptic = true) {
    const sequence = ++mobileFullscreenSettleSequence
    clearTimeout(mobileFullscreenSettleTimer)
    mobileFullscreenSettleTimer = null
    mobileFullscreenSwiping.value = false
    mobileFullscreenSwipeSettling.value = true
    mobileFullscreenSwipeHandoff = false
    writeMobileSwipeStyles()
    if (!shouldToggle) {
      springBackMobileFullscreenSwipe()
      return
    }
    if (isFullscreenActive() !== wasFullscreen) {
      releaseMobileFullscreenSwipe(true)
      return
    }
    // A committed swipe hands its preview to the fullscreen transition instead
    // of returning first. The player releases it once the next presentation
    // covers it: on Android, the rotation frame or the retained exit surface.
    mobileFullscreenSwipeHandoff = true
    ;(async () => {
      try {
        await togglePlayerFullScreen()
        if (sequence !== mobileFullscreenSettleSequence) return
        if (isFullscreenActive() === wasFullscreen) {
          springBackMobileFullscreenSwipe()
          return
        }
        // Restart Shaka's idle timer, which the moving touch stopped, with the
        // fullscreen delay.
        getControls()?.showUI()
        if (haptic) lightHaptic()
      } catch (error) {
        console.warn('Fullscreen gesture failed', error)
        if (sequence === mobileFullscreenSettleSequence) springBackMobileFullscreenSwipe()
      }
    })()
  }

  function springBackMobileFullscreenSwipe() {
    mobileFullscreenSwipeHandoff = false
    mobileFullscreenSwipeOffset = 0
    writeMobileSwipeStyles()
    const settleDuration = document.documentElement.dataset.reducedMotion === 'reduce'
      ? 0
      : MOBILE_FULLSCREEN_SWIPE_SETTLE_MS / getAnimationSpeedMultiplier()
    mobileFullscreenSettleTimer = window.setTimeout(() => {
      mobileFullscreenSettleTimer = null
      mobileFullscreenSwipeSettling.value = false
      writeMobileSwipeStyles()
    }, settleDuration)
  }

  /**
   * Removes a committed swipe's preview without animating it back.
   * @param {boolean} [force] also remove a preview that was not handed off
   * @returns {{ offset: number, scale: number } | null} the handed-off preview, if any
   */
  function releaseMobileFullscreenSwipe(force = false) {
    const offset = mobileFullscreenSwipeOffset
    const preview = mobileFullscreenSwipeHandoff ? { offset, scale: getMobileFullscreenSwipeScale(offset) } : null
    if (!force && !preview) return null
    mobileFullscreenSwipeHandoff = false
    clearTimeout(mobileFullscreenSettleTimer)
    mobileFullscreenSettleTimer = null
    mobileFullscreenSwipeSettling.value = false
    mobileFullscreenSwipeOffset = 0
    writeMobileSwipeStyles()
    return preview
  }

  function clearMobileMiniPlayerDismiss() {
    mobileMiniPlayerDismissSequence++
    clearTimeout(mobileMiniPlayerDismissTimer)
    mobileMiniPlayerDismissTimer = null
    mobileMiniPlayerDismissOffset = null
    mobileMiniPlayerDismissSettling.value = false
    writeMobileSwipeStyles()
  }

  function clearMobileMiniPlayerSkip() {
    mobileMiniPlayerSkipSequence++
    mobileMiniPlayerSkipSettling = false
    mobileMiniPlayerSkipOffset = null
    writeMobileSwipeStyles()
  }

  /**
   * Moves the bar's video and title out toward the video it skips to, then
   * skips, or returns them when the swipe did not commit.
   * @param {number} direction 1 for the next video, -1 for the previous one, 0 to return
   */
  function settleMobileMiniPlayerSkip(direction) {
    const sequence = ++mobileMiniPlayerSkipSequence
    const width = getContainer()?.getBoundingClientRect().width ?? 0
    const duration = miniPlayerDrag.dismissDuration?.() ??
      (document.documentElement.dataset.reducedMotion === 'reduce' ? 0 : 140)
    // The app scales CSS transitions by the animation speed itself, so the
    // scaled duration only tells whether the slide animates at all.
    mobileMiniPlayerSkipDuration = duration > 0 ? 140 : 0
    mobileMiniPlayerSkipOffset = -direction * width
    releaseMobileSwipePageGesture ??= holdPageGesture()
    writeMobileSwipeStyles()
    // Blocks new gestures until the content is back in place. Waits for the
    // slide's transitions themselves, which start at the next frame and follow
    // the animation speed, and for none without animations.
    mobileMiniPlayerSkipSettling = true
    const container = getContainer()
    const slides = container
      ? [...container.querySelectorAll(MOBILE_FULLSCREEN_SWIPE_SURFACES), container.querySelector('.mobileMiniBarDetails')]
          .filter(element => element !== null)
          .flatMap(element => element.getAnimations().filter(animation => animation.transitionProperty === 'translate'))
      : []
    Promise.allSettled(slides.map(animation => animation.finished)).then(() => {
      if (sequence !== mobileMiniPlayerSkipSequence) return
      clearMobileMiniPlayerSkip()
      if (direction !== 0 && isScrollMiniPlayerActive() && miniPlayerDrag.canSkip(direction)) miniPlayerDrag.skip(direction)
    })
  }

  function dismissMobileMiniPlayer() {
    if (mobileMiniPlayerDismissSettling.value || !isScrollMiniPlayerActive() || !miniPlayerDrag?.canDismiss()) return
    const container = getContainer()
    if (!container) return
    settleMobileMiniPlayerDismiss(true, container.getBoundingClientRect().height)
  }

  function settleMobileMiniPlayerDismiss(commit, height) {
    const sequence = ++mobileMiniPlayerDismissSequence
    mobileMiniPlayerDismissSettling.value = true
    mobileMiniPlayerDismissOffset = commit ? height + 96 : 0
    releaseMobileSwipePageGesture ??= holdPageGesture()
    writeMobileSwipeStyles()
    const duration = miniPlayerDrag.dismissDuration?.() ??
      (document.documentElement.dataset.reducedMotion === 'reduce' ? 0 : 140)
    nextTick(() => {
      if (sequence !== mobileMiniPlayerDismissSequence) return
      // Start the timeout after the browser starts the transform's
      // transition, including a close-button dismissal from rest.
      getContainer()?.getBoundingClientRect()
      mobileMiniPlayerDismissTimer = window.setTimeout(() => {
        clearMobileMiniPlayerDismiss()
        if (commit && isScrollMiniPlayerActive() && miniPlayerDrag.canDismiss()) miniPlayerDrag.dismiss()
      }, duration)
    })
  }

  function cancelMobileFullscreenGesture(event) {
    if (!event || event.pointerId === mobileFullscreenTitleGesture?.pointerId) {
      mobileFullscreenTitleGesture = null
    }
    if (event && event.pointerId !== mobileFullscreenGesture?.pointerId) return false

    mobileFullscreenSettleSequence++
    releaseMobileFullscreenSwipe(true)

    clearMobileMiniPlayerDismiss()
    clearMobileMiniPlayerSkip()

    clearTimeout(mobileSurfaceTapTimer)
    mobileSurfaceTapTimer = null
    lastMobileSurfaceTap = null
    const wasActive = mobileFullscreenGesture !== null || mobileFullscreenSwiping.value
    if (mobileFullscreenGesture?.minimizing) miniPlayerDrag.finish(false)
    if (mobileFullscreenGesture?.adjusting || mobileFullscreenGesture?.dismissing || mobileFullscreenGesture?.skipping || mobileFullscreenGesture?.seeking) {
      if (mobileFullscreenGesture.seeking || mobileFullscreenGesture.adjusting) mobileGestureTouchCancelled = true
      if (mobileFullscreenGesture.adjusting) {
        adjustments.cancel()
        mobileAdjustmentTouchEnd = true
      }
      mobilePlayerSuppressClickUntil = performance.now() + 350
      mobileSurfaceSuppressTouchEndUntil = performance.now() + 350
      mobileControlSuppressClickUntil = performance.now() + 350
    }
    const container = getContainer()
    const pointerId = mobileFullscreenGesture?.pointerId
    if (pointerId !== undefined && container?.hasPointerCapture(pointerId)) container.releasePointerCapture(pointerId)
    mobileFullscreenGesture = null
    mobileSeekPreview.value = null
    if (mobileFullscreenSwiping.value) settleMobileFullscreenGesture(false, false)
    return wasActive
  }

  // Controls that show only the seek bar after a seek count as shown, so a tap hides them.
  function areControlsShown() {
    return getControls()?.getControlsContainer().hasAttribute('shown') === true
  }

  function applyMobilePlayerSurfaceTap(showControls) {
    const controls = getControls()
    const controlsContainer = controls?.getControlsContainer()
    if (!controls || !controlsContainer) return

    if (isShortsPlayer()) {
      togglePlayback()
      return
    }

    if (showControls || isPlaybackEnded()) {
      setShowUiOnPaused(true)
      showAllControls()
      controls.showUI()
    } else {
      setShowUiOnPaused(false)
      const config = controls.getConfig()
      const fadeDelay = config.fadeDelay
      config.fadeDelay = 0
      controls.hideUI()
      config.fadeDelay = fadeDelay
      mobileSurfaceTapHidControls = true
    }
  }

  /**
   * @param {boolean} showControls
   * @param {number} direction
   * @param {number} [now] The input time at which the tap ended. Unlike the
   *   time it is handled at, a busy main thread doesn't delay it.
   */
  function queueMobilePlayerSurfaceTap(showControls, direction, now = performance.now()) {
    const controls = getControls()
    const pendingTap = mobileSurfaceTapTimer === null ? null : pendingMobileSurfaceTap
    clearTimeout(mobileSurfaceTapTimer)
    mobileSurfaceTapTimer = null
    // A tap that cannot pair with a waiting side tap applies that tap first,
    // so two taps on a Short pause and resume it.
    if (pendingTap !== null && (direction === 0 || lastMobileSurfaceTap?.direction !== direction)) {
      lastMobileSurfaceTap = null
      applyMobilePlayerSurfaceTap(pendingTap)
    }
    // Once a double tap seeks, each further tap on its side seeks further.
    const continuesSeek = direction !== 0 && mobileSeekCommitTimer !== null && mobileSeekDirection === direction
    // Any other tap ends the run first.
    if (!continuesSeek) finishMobileSeek()
    if (controls?.anySettingsMenusAreOpen()) {
      lastMobileSurfaceTap = null
      controls.hideSettingsMenus()
      return
    }

    if (!direction && !isShortsPlayer() && !isPlaybackEnded() && !isScrollMiniPlayerActive()) {
      // The first tap applies right away, so that it does not wait for a
      // second one. A second tap plays or pauses, without having to aim at the
      // play button that the first tap only revealed.
      if (lastMobileSurfaceTap?.direction === 0 && now - lastMobileSurfaceTap.time <= doubleTapWindow) {
        lastMobileSurfaceTap = null
        releaseMobileCenterTap()
        setShowUiOnPaused(true)
        showAllControls()
        controls?.showUI()
        togglePlayback()
        return
      }
      lastMobileSurfaceTap = { direction: 0, time: now }
      holdMobileCenterTap()
      applyMobilePlayerSurfaceTap(showControls)
      return
    }

    const seekDistance = controls?.getConfig().tapSeekDistance ?? 0
    if (!direction || seekDistance <= 0 || !isDoubleTapSeekEnabled()) {
      lastMobileSurfaceTap = null
      applyMobilePlayerSurfaceTap(showControls)
      return
    }

    // Own both taps: Shaka requires visible controls before it starts counting
    // side taps, which otherwise consumes the first tap just to show the UI.
    const doubleTap = continuesSeek || (lastMobileSurfaceTap?.direction === direction &&
      now - lastMobileSurfaceTap.time <= doubleTapWindow)
    lastMobileSurfaceTap = { direction, time: now }
    if (doubleTap) {
      const seekState = getSeekState()
      // Only previews the seek, until the run ends.
      const seconds = seekState ? seekOnDoubleTap(direction * seekDistance) : 0
      if (!seconds) return
      if (getSeekState()?.time !== seekState.time) lightHaptic()
      showMobileSeekFeedback(seconds, seekState)
      mobileSeekDirection = direction
      clearTimeout(mobileSeekCommitTimer)
      mobileSeekCommitTimer = window.setTimeout(finishMobileSeek, MOBILE_SEEK_COMMIT_DELAY)
      return
    }

    pendingMobileSurfaceTap = showControls
    mobileSurfaceTapTimer = window.setTimeout(() => {
      mobileSurfaceTapTimer = null
      lastMobileSurfaceTap = null
      applyMobilePlayerSurfaceTap(showControls)
    }, doubleTapWindow)
  }

  // Until a second tap can no longer follow, the center buttons that a tap
  // revealed, or that still fade out after a tap hid them, let it through to
  // the surface, see FtShakaVideoPlayer.css.
  function holdMobileCenterTap() {
    clearTimeout(mobileCenterTapTimer)
    getContainer()?.setAttribute('data-center-tap-pending', '')
    mobileCenterTapTimer = window.setTimeout(releaseMobileCenterTap, doubleTapWindow)
  }

  function releaseMobileCenterTap() {
    clearTimeout(mobileCenterTapTimer)
    mobileCenterTapTimer = null
    getContainer()?.removeAttribute('data-center-tap-pending')
  }

  // Seeks to where the current run of double taps got to.
  function finishMobileSeek() {
    if (mobileSeekCommitTimer === null) return
    clearMobileSeekFeedback()
    commitPendingSeek()
  }

  function clearMobileSeekFeedback() {
    clearTimeout(mobileSeekCommitTimer)
    mobileSeekCommitTimer = null
    mobileSeekDirection = 0
    const feedback = mobileSeekFeedback
    if (feedback) {
      feedback.style.opacity = '0'
      // Reading the style starts the fade, so that it can be awaited below.
      getComputedStyle(feedback).getPropertyValue('opacity')
      // Keep the total while the panel fades out. Shaka's own tap handling
      // seeks by a label other than 0s, so reset it once the panel is hidden.
      Promise.allSettled(feedback.getAnimations().map(animation => animation.finished)).then(() => {
        const label = feedback.querySelector('span')
        if (label && feedback.style.opacity === '0') label.textContent = '0s'
      })
    }
    mobileSeekFeedback = null
    mobileSeekSeconds = 0
  }

  /**
   * @param {number} seconds The distance the double tap seeks by
   * @param {{ time: number, start: number, end: number }} seekState The target and seek range before that tap
   */
  function showMobileSeekFeedback(seconds, { time, start, end }) {
    const feedback = getContainer()?.querySelector(seconds < 0 ? '.shaka-rewind-container' : '.shaka-fast-forward-container')
    if (!(feedback instanceof HTMLElement)) return
    if (mobileSeekFeedback !== feedback) {
      clearMobileSeekFeedback()
      mobileSeekOrigin = time
    }
    mobileSeekFeedback = feedback
    // Measure from where the run started, so that taps clamped at the start or
    // end of the video do not count.
    const target = Math.min(Math.max(mobileSeekOrigin + mobileSeekSeconds + seconds, start), end)
    mobileSeekSeconds = target - mobileSeekOrigin
    const displayedSeconds = +mobileSeekSeconds.toFixed(2)
    const label = feedback.querySelector('span')
    if (label) label.textContent = `${displayedSeconds}s`
    // A run that has not moved, such as at the very start, shows nothing.
    feedback.style.opacity = displayedSeconds ? '1' : '0'
  }

  /**
   * Whether a gesture already handled the touch that ends with this event.
   * Compares the input time, so that a busy main thread cannot let the end of
   * an already handled tap reach Shaka.
   * @param {PointerEvent | TouchEvent} event
   */
  function isTouchEndHandled(event) {
    return isMobilePlayer() && (mobileGestureTouchCancelled || event.timeStamp < mobileSurfaceSuppressTouchEndUntil)
  }

  /**
   * Shaka reveals its controls for any touch that moves over the player or
   * ends on it. A side swipe adjustment shows only its own indicator instead,
   * and taps toggle the controls themselves.
   * @param {PointerEvent} event the move or the end of a touch
   * @returns {boolean} whether Shaka must leave it alone
   */
  function ignoresMobilePointer(event) {
    if (event.type === 'pointermove') {
      if (mobileFullscreenGesture && mobileFullscreenGesture.action !== 'disabled' && !mobileFullscreenGesture.seeking) return true
      // This movement stops Shaka's idle timer, so its touch end must restart it.
      mobileAdjustmentTouchEnd = false
      mobileShakaTouchMoved = true
      return false
    }
    if (isTouchEndHandled(event)) return true
    mobileShakaTouchMoved = false
    return false
  }

  // Canceling the touchend cancels the click that would follow, which Shaka
  // takes for a tap.
  function handleMobilePlayerTouchEnd(event) {
    if (!isTouchEndHandled(event)) {
      handleStoppedPlayerTouchEnd()
      return
    }
    mobileShakaTouchMoved = false

    mobileSurfaceSuppressTouchEndUntil = 0
    const adjustmentTouchEnd = mobileAdjustmentTouchEnd
    const hidControls = mobileSurfaceTapHidControls
    mobileSurfaceTapHidControls = false
    if (mobileGestureTouchCancelled) {
      mobileGestureTouchCancelled = event.touches?.length > 0
      mobilePlayerSuppressClickUntil = performance.now() + 350
      mobileControlSuppressClickUntil = performance.now() + 350
    }
    // Fingers that remain after a canceled adjustment still end it.
    mobileAdjustmentTouchEnd = adjustmentTouchEnd && mobileGestureTouchCancelled
    event.preventDefault()
    event.stopImmediatePropagation()
    // An adjustment never let Shaka see its movement, so the idle timer is
    // still running and showUI() would reveal the controls. Hidden controls
    // need no idle timer, and showUI() would cancel their fade.
    if (adjustmentTouchEnd || hidControls) return
    getControls()?.showUI()
  }

  // Shaka keeps the controls shown when it saw a touch move, but not its end,
  // such as after a canceled playback speed hold.
  function handleStoppedPlayerTouchEnd() {
    const moved = mobileShakaTouchMoved
    mobileShakaTouchMoved = false
    mobileSurfaceSuppressTouchEndUntil = 0
    if (moved) getControls()?.showUI()
  }

  function handleMobilePlayerSurfaceClick(event) {
    const controlsShown = controlsShownAtTouchStart ?? areControlsShown()
    controlsShownAtTouchStart = null
    if (isMobilePlayer() && isSwipeControlTarget(event.target) && performance.now() < mobileControlSuppressClickUntil) {
      mobileControlSuppressClickUntil = 0
      event.preventDefault()
      event.stopImmediatePropagation()
      return true
    }
    if (!isMobilePlayer() || !isPlayerSurfaceTarget(event.target)) return false

    event.preventDefault()
    event.stopPropagation()
    if (performance.now() < mobilePlayerSuppressClickUntil) {
      mobilePlayerSuppressClickUntil = 0
      return true
    }
    mobilePlayerSuppressClickUntil = 0
    queueMobilePlayerSurfaceTap(!controlsShown, getMobileTapDirection(event.clientX), event.timeStamp)
    return true
  }

  function consumeMobileTitleClickSuppression() {
    if (!isMobilePlayer() || performance.now() >= mobileTitleSuppressClickUntil) {
      return false
    }

    mobileTitleSuppressClickUntil = 0
    return true
  }

  // #region two-finger taps

  /** @type {{ touches: Map<number, { startX: number, startY: number, maxDistance: number, lifted: boolean }>, startTime: number, valid: boolean, controlsShownAtStart: boolean } | null} */
  let mobileTwoFingerTap = null
  /** @type {{ direction: number, endTime: number } | null} */
  let lastMobileTwoFingerTap = null
  /** @type {number | null} */
  let mobileTwoFingerTapTimer = null

  // Whether the fingers on the player could still become a two-finger tap.
  function isMobileTwoFingerTapCandidate() {
    return mobileTwoFingerTap?.valid === true && mobileTwoFingerTap.touches.size === 2
  }

  function clearMobileTwoFingerTaps() {
    clearTimeout(mobileTwoFingerTapTimer)
    mobileTwoFingerTapTimer = null
    mobileTwoFingerTap = null
    lastMobileTwoFingerTap = null
  }

  // A pinch that starts zooming is never a tap.
  function invalidateMobileTwoFingerTap() {
    if (mobileTwoFingerTap) mobileTwoFingerTap.valid = false
  }

  /**
   * Follows every touch on the player, alongside the other gestures, to find
   * two-finger double taps on either side. Fingers that move past the tap
   * slop, as in a pinch, or a third finger never count.
   * @param {PointerEvent} event
   */
  function trackMobileTwoFingerTap(event) {
    if (event.pointerType !== 'touch') return
    if (event.type === 'pointerdown') {
      if (event.isPrimary) {
        clearTimeout(mobileTwoFingerTapTimer)
        mobileTwoFingerTapTimer = null
        if (!isMobilePlayer() || isScrollMiniPlayerActive() || isShortsPlayer() || !isTwoFingerTapEnabled()) {
          clearMobileTwoFingerTaps()
          return
        }
        mobileTwoFingerTap = {
          touches: new Map(),
          startTime: event.timeStamp,
          valid: true,
          controlsShownAtStart: areControlsShown(),
        }
      }
      if (!mobileTwoFingerTap) return
      if (mobileTwoFingerTap.touches.size >= 2 || !isPlayerSurfaceTarget(event.target)) {
        mobileTwoFingerTap.valid = false
      }
      mobileTwoFingerTap.touches.set(event.pointerId, { startX: event.clientX, startY: event.clientY, maxDistance: 0, lifted: false })
      return
    }

    const tap = mobileTwoFingerTap
    const touch = tap?.touches.get(event.pointerId)
    if (!touch || touch.lifted) return
    if (event.type === 'pointercancel') {
      clearMobileTwoFingerTaps()
      return
    }
    touch.maxDistance = Math.max(touch.maxDistance, Math.hypot(event.clientX - touch.startX, event.clientY - touch.startY))
    if (event.type !== 'pointerup') return

    touch.lifted = true
    const touches = [...tap.touches.values()]
    const point = tap.valid ? getTwoFingerTapPoint(touches, event.timeStamp - tap.startTime) : null
    // Shaka would show its controls for the end of each finger's touch.
    if (point) mobileSurfaceSuppressTouchEndUntil = performance.now() + 350
    if (touches.some(({ lifted }) => !lifted)) return

    mobileTwoFingerTap = null
    if (!point) {
      lastMobileTwoFingerTap = null
      return
    }
    const controls = getControls()
    if (controls?.anySettingsMenusAreOpen()) {
      lastMobileTwoFingerTap = null
      controls.hideSettingsMenus()
      return
    }
    const direction = getMobileTapDirection(point.x)
    if (isTwoFingerDoubleTap(lastMobileTwoFingerTap, { direction, startTime: tap.startTime })) {
      lastMobileTwoFingerTap = null
      if (onTwoFingerDoubleTap(direction)) lightHaptic()
      return
    }
    // A lone two-finger tap toggles the controls like a one-finger tap.
    if (!direction) {
      lastMobileTwoFingerTap = null
      applyMobilePlayerSurfaceTap(!tap.controlsShownAtStart)
      return
    }
    // Pair taps by their input times only: a busy main thread can run this
    // timer before it handles a second tap that came in time.
    lastMobileTwoFingerTap = { direction, endTime: event.timeStamp }
    mobileTwoFingerTapTimer = window.setTimeout(() => {
      mobileTwoFingerTapTimer = null
      applyMobilePlayerSurfaceTap(!tap.controlsShownAtStart)
    }, TWO_FINGER_DOUBLE_TAP_GAP)
  }

  // #endregion two-finger taps

  onUnmounted(() => {
    clearMobileTwoFingerTaps()
    mobileFullscreenSettleSequence++
    clearMobileMiniPlayerDismiss()
    clearMobileMiniPlayerSkip()
    clearMobileSeekFeedback()
    miniPlayerDrag?.cancel()
    adjustments?.cancel()
    clearTimeout(mobileFullscreenSettleTimer)
    clearTimeout(mobileSurfaceTapTimer)
    clearTimeout(mobileCenterTapTimer)
    mobileSwipeStyleFramePending = false
    releaseMobileSwipePageGesture?.()
    releaseMobileSwipePageGesture = null
    mobileFullscreenGesture = null
    mobileSeekPreview.value = null
    mobilePlayerSuppressClickUntil = 0
    mobileSurfaceSuppressTouchEndUntil = 0
    mobileAdjustmentTouchEnd = false
    mobileShakaTouchMoved = false
    mobileSurfaceTapHidControls = false
    mobileTitleSuppressClickUntil = 0
    mobileFullscreenTitleGesture = null
    lastMobileFullscreenTitleTap = null
  })

  return {
    cancelMobileFullscreenGesture,
    consumeMobileTitleClickSuppression,
    dismissMobileMiniPlayer,
    finishMobileFullscreenGesture,
    getMobileTapDirection,
    handleMobilePlayerSurfaceClick,
    handleMobilePlayerTouchEnd,
    handleStoppedPlayerTouchEnd,
    ignoresMobilePointer,
    invalidateMobileTwoFingerTap,
    isMobileTwoFingerTapCandidate,
    getMobileSwipeStyle,
    mobileFullscreenSwipeSettling,
    mobileFullscreenSwiping,
    mobileMiniPlayerDismissSettling,
    mobileSeekPreview,
    mobileSeekPreviewActive,
    moveMobileFullscreenGesture,
    releaseMobileFullscreenSwipe,
    startMobileFullscreenGesture,
    trackMobileTwoFingerTap,
  }
}
