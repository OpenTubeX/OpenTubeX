import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

import store from '../../../store/index'
import { applyAnimationSpeed, getAnimationSpeedMultiplier } from '../../../helpers/animationSpeed'
import {
  hasVisibleCrossTabMiniPlayer,
  isCrossTabMiniPlayerOwner,
  markCrossTabMiniPlayerActive,
  markCrossTabMiniPlayerInactive,
  refreshCrossTabMiniPlayer,
  releaseCrossTabMiniPlayerOwnership,
  unregisterCrossTabMiniPlayer,
} from '../../../helpers/crossTabMiniPlayer'
import { isReducedMotionEnabled } from '../../../helpers/reducedMotion'
import { lightHaptic } from '../../../helpers/mobileHaptics.js'
import { holdPageGesture } from '../../../helpers/pageGestures'
import { phoneMiniPlayerFitsOneRow } from '../../../helpers/miniPlayerControls'
// The window's size as of its last resize, which reads no layout.
import { getViewportHeight, getViewportWidth as getWindowInnerWidth } from '../../../helpers/viewport'
import { watchNavigationKey } from '../../../tabs/TabContext'
import { getPreviousBrowsingRoute } from '../../../tabs/playerDockDestination'
import { registerAndroidBackPlayer } from '../../../helpers/androidBackGesture'
import {
  BOUNCE_MS,
  easeOutBack,
  clampScrollMiniPlayerRect,
  DEFAULT_ASPECT_RATIO,
  getAnchorVisibleRatio,
  getDefaultScrollMiniPlayerRect,
  getResizeHandleCorner,
  getSavedScrollMiniPlayerRect,
  getViewportInsets,
  getViewportWidth,
  MARGIN,
  getScrollMiniInlineLayoutHeight,
  getScrollMiniPlayerStashSide,
  getStashedScrollMiniPlayerRect,
  getScrollMiniVerticalAnchor,
  parseScrollMiniPlayerSavedRect,
  pickScrollMiniVerticalAnchor,
  reanchorScrollMiniPlayerRect,
  resizeScrollMiniPlayerFromCorner,
  resolveScrollMiniDragHandleOnLightBg,
  sampleScrollMiniDragHandleLuminance,
  sampleScrollMiniHandleLuminance,
  scrollMiniPlayerRectToStyle,
  serializeScrollMiniPlayerSavedRect,
  setSavedScrollMiniPlayerRect,
  shouldBounceScrollMiniPlayerToEdge,
  snapScrollMiniPlayerToEdge,
  updateScrollMiniPlayerVolumeBarFill,
  ENTER_MINI_RATIO,
  EXIT_MINI_RATIO,
  PINNED_PLAYER_MAX_VIEWPORT_RATIO,
  SCROLL_MINI_MIN_INLINE_LAYOUT_HEIGHT,
} from '../../../helpers/scrollMiniPlayer'
import { createMobileMiniMorph } from './scrollMiniPlayerMorph'
import { COLLAPSE_SPRING, createSpring, createVelocityTracker, EXPAND_SPRING } from './spring'
import { useScrollMiniPlayerControls } from './useScrollMiniPlayerControls'
import { isRendered } from '../../../helpers/rendered'

const SCROLL_MINI_DRAG_HANDLE_CONTRAST_MS = 400
// --mobile-nav-float-gap and --mobile-mini-bar-float-gap in App.css
const FLOATING_MINI_BAR_INSET = 12
const FLOATING_MINI_BAR_GAP = 8
// Room for the bar's buttons, which also widens a narrower navigation pill (see SideNav.css).
const FLOATING_MINI_BAR_MIN_WIDTH = 320
const SCROLL_MINI_LAYOUT_ANIMATION_DURATION_MS = 300
// A restore scroll that has not moved for this long was stopped by a touch.
const SCROLL_MINI_RESTORE_SCROLL_STALL_MS = 300
// Tabs each run this, so only the player that offset the page scrollbar resets it.
let pageScrollbarStartOwner = null
let pageScrollbarBlockEnd = 0
/** @type {WeakMap<Element, Set<object>>} the players pinned in each watch layout */
const pinnedLayoutPlayers = new WeakMap()

/**
 * Marks a watch layout while one of its players is pinned, which turns it into
 * a column (`_watch-layout.scss`). Matching the player with `:has()` instead
 * would restyle much of the page whenever the player's controls change
 * (`controlStateAttributes.js`).
 *
 * @param {Element} layout
 * @param {object} player
 * @param {boolean} pinned
 */
function markPinnedLayout(layout, player, pinned) {
  const players = pinnedLayoutPlayers.get(layout) ?? new Set()
  if (pinned) players.add(player)
  else players.delete(player)
  pinnedLayoutPlayers.set(layout, players)
  layout.toggleAttribute('data-pinned-player', players.size > 0)
}

/**
 * OpenTubeX's scroll mini-player integration. Keeping this composable outside the
 * upstream-derived player limits FreeTube merge conflicts to the call site.
 *
 * @param {{
 *   container: import('vue').Ref<HTMLDivElement | null>,
 *   fullWindowEnabled: import('vue').Ref<boolean>,
 *   isFullscreenOrFullWindow: () => boolean,
 *   inlineSixteenByNine: import('vue').ComputedRef<boolean>,
 *   getUi: () => import('shaka-player').ui.Overlay | null,
 *   getSeekRange: () => { start: number, end: number } | null | undefined,
 *   isActiveTab: import('vue').ComputedRef<boolean>,
 *   isPlayerSuspended?: import('vue').Ref<boolean> | null,
 *   miniPlayerStartPending?: import('vue').Ref<boolean> | null,
 *   pictureInPictureActive: import('vue').Ref<boolean>,
 *   props: { format: string, videoId: string, miniPlayerStartHeight?: number },
 *   tabId?: string | null,
 *   video: import('vue').Ref<HTMLVideoElement | null>
 * }} options
 */
export function useScrollMiniPlayer({ container, fullWindowEnabled, isFullscreenOrFullWindow, inlineSixteenByNine, getUi, getSeekRange, isActiveTab, isPlayerSuspended = null, miniPlayerStartPending = null, pictureInPictureActive, props, tabId = null, video }) {
  const watchNavigation = inject(watchNavigationKey, null)
  const playerSuspended = computed(() => isPlayerSuspended?.value === true)
  const scrollMiniVideoAspectRatio = ref(DEFAULT_ASPECT_RATIO)
  const phoneMiniPlayerControls = computed(() => store.getters.getPhoneMiniPlayerControls)
  const mobileMiniBarSingleRow = computed(() => phoneMiniPlayerFitsOneRow(phoneMiniPlayerControls.value))
  const mobileMiniBarHeight = computed(() => mobileMiniBarSingleRow.value ? 64 : 108)
  const keepPlayerVisibleOnScroll = computed(() => store.getters.getKeepPlayerVisibleOnScroll)
  const scrollMiniPlayerOnAllTabs = computed(() => watchNavigation?.minimized?.value || store.getters.getKeepPlayingOnNavigation)
  const autoPictureInPictureOnTabChange = computed(
    () => !store.getters.getKeepPlayingOnNavigation &&
      !(watchNavigation?.detached.value && watchNavigation.tabPresented.value) &&
      store.getters.getAutoPictureInPictureTriggers.includes('tab')
  )
  const scrollMiniPlayerActive = ref(false)
  const scrollMiniPlayerAnimating = ref(false)
  // Whether the inline player is short enough to stay pinned above the page.
  const scrollPinnedPlayerFits = ref(false)
  const scrollMiniPlaceholderHeight = ref(0)
  /** @type {import('vue').Ref<import('../../../helpers/scrollMiniPlayer').ScrollMiniPlayerRect>} */
  const scrollMiniPlayerRect = ref(getDefaultScrollMiniPlayerRect())
  const scrollMiniIsPaused = ref(true)
  const mobileMiniBarProgress = ref(0)
  const mobileMiniBarHasSeekRange = ref(false)
  const scrollMiniVolume = ref(1)
  const scrollMiniDragHandleOnLightBg = ref(false)
  const scrollMiniResizeHandleOnLightBg = ref(false)
  const scrollMiniResizeCorner = ref('bottom-right')
  const scrollMiniAnchor = ref(null)
  const scrollMiniPlaceholder = ref(null)
  /** @type {import('vue').Ref<HTMLDivElement | null>} */
  const mobileMiniBarOverlay = ref(null)
  const scrollMiniVolumeTrack = ref(null)
  const scrollMiniPlayerDismissed = ref(false)
  const scrollMiniPlayerStashedSide = ref(null)
  const scrollMiniPlayerStashed = computed(() => scrollMiniPlayerStashedSide.value !== null)

  const {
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
  } = useScrollMiniPlayerControls({
    scrollMiniPlayerActive,
    video,
    getPlayingInterfaceHideDelay: () => store.getters.getPlayingInterfaceHideDelay,
  })

  const crossTabMiniPlayerCandidate = {
    canShow: () => canShowCrossTabMiniPlayer(),
    hide: () => deactivateScrollMiniPlayer(),
    isDismissed: () => scrollMiniPlayerDismissed.value,
    show: () => {
      if (!inlineDrag) dockFromOrigin()
      return scrollMiniPlayerActive.value
    },
  }

  const scrollMiniPlayerStyle = computed(() => scrollMiniPlayerRectToStyle(scrollMiniPlayerRect.value))

  function usesMobileMiniBar() {
    return Boolean(process.env.IS_CAPACITOR || document.querySelector('.app.capacitorTabs'))
  }

  function getFloatingNavigationPill() {
    return getWindowInnerWidth() <= 680 && store.getters.getFloatingNavigationBar
      ? document.querySelector('.app.capacitorPhoneLayout > .sideNav.floating > .inner')
      : null
  }

  function getMobileMiniBarRect(revealSideNav = false) {
    const insets = getViewportInsets({ includeSideNav: true, revealSideNav })
    const height = mobileMiniBarHeight.value
    // Above a floating navigation bar, the bar floats too (see App.css), as
    // wide as the navigation pill and centered on it.
    const pill = getFloatingNavigationPill()
    const floating = Boolean(pill)
    let left = Math.max(floating ? FLOATING_MINI_BAR_INSET : 0, insets.left - MARGIN)
    let end = getViewportWidth() - Math.max(floating ? FLOATING_MINI_BAR_INSET : 0, insets.right - MARGIN)
    let width = Math.max(0, end - left)
    const pillBounds = pill?.getBoundingClientRect()
    // A hidden pill measures 0 wide, so the bar keeps the whole width.
    if (pillBounds?.width > 0) {
      // Stay within the navigation bar's padding, which keeps the pill clear
      // of the safe areas, so the pill can always widen to the bar.
      const nav = pill.parentElement
      const navBounds = nav.getBoundingClientRect()
      const navStyle = getComputedStyle(nav)
      left = Math.max(left, navBounds.left + parseFloat(navStyle.paddingLeft))
      end = Math.min(end, navBounds.right - parseFloat(navStyle.paddingRight))
      width = Math.min(Math.max(0, end - left), Math.max(FLOATING_MINI_BAR_MIN_WIDTH, pillBounds.width))
      left = Math.min(Math.max(left, pillBounds.left + (pillBounds.width - width) / 2), end - width)
    }
    return {
      left,
      top: getViewportHeight() - height - Math.max(0, insets.bottom - MARGIN) - (floating ? FLOATING_MINI_BAR_GAP : 0),
      width,
      height,
      dock: 'left',
    }
  }

  const { measureMobileMiniBar, measureInlinePlayer, renderMobileMiniMorph, clearMobileMiniMorph } = createMobileMiniMorph({
    container, video, mobileMiniBarOverlay, scrollMiniPlaceholder, inlineSixteenByNine, getMobileMiniBarRect
  })

  const scrollMiniPlayerDetached = computed(() => {
    return scrollMiniPlayerActive.value &&
      !isActiveTab.value &&
      isCrossTabMiniPlayerOwner(crossTabMiniPlayerCandidate)
  })
  const scrollMiniVolumePercent = computed(() => Math.round(scrollMiniVolume.value * 100))
  const scrollMiniVolumeIcon = computed(() => {
    if (scrollMiniVolume.value === 0) {
      return ['fas', 'volume-xmark']
    }
    if (scrollMiniVolume.value < 0.5) {
      return ['fas', 'volume-low']
    }
    return ['fas', 'volume-high']
  })

  /** @type {IntersectionObserver | null} */
  let scrollMiniIntersectionObserver = null
  let miniPlayerLayoutObserver = null
  /** @type {(() => void) | null} */
  let scrollMiniBounceCancel = null
  /** @type {Animation | null} */
  let scrollMiniLayoutAnimation = null
  let scrollMiniLayoutAnimationSequence = 0
  let scrollMiniDragHandleContrastLastUpdate = 0

  /**
   * A drag measures the view's insets once, keeps the player's aspect ratio
   * until it ends, and keeps the rect it moved to.
   * @type {{
   *   type: 'drag' | 'resize' | 'volume',
   *   corner?: string,
   *   startX: number,
   *   startY: number,
   *   startRect: import('../../../helpers/scrollMiniPlayer').ScrollMiniPlayerRect,
   *   insets?: { top: number, left: number, right: number, bottom: number },
   *   aspectRatio?: number,
   *   pointerX?: number,
   *   pointerY?: number,
   *   rect?: import('../../../helpers/scrollMiniPlayer').ScrollMiniPlayerRect,
   * } | null}
   */
  let scrollMiniPointerSession = null
  // Drags and resizes of the mini player hold off page work.
  /** @type {(() => void) | null} */
  let releaseScrollMiniPageGesture = null
  /** @type {number | null} */
  let scrollMiniDragFrame = null
  let scrollMiniDragAspectRatioChanged = false
  let scrollMiniPlayerRestoreRect = null
  // The first click of a double-click on the video can reveal controls under
  // the pointer, so the second click lands on one of them.
  let scrollMiniClickStartedOnVideo = false
  let lastKnownInlinePlayerHeight = props.miniPlayerStartHeight ?? 0
  /** @type {number | null} */
  let scrollMiniScrollFrame = null

  // Cache geometry once. Pointer moves only write a compositor transform, at
  // most once per frame.
  const scrollMiniPlayerDragStyle = ref(null)
  const mobileMiniBarOverlayStyle = ref(null)
  const mobileMiniBar = computed(() => Boolean(process.env.IS_CAPACITOR ||
    ((scrollMiniPlayerActive.value || scrollMiniPlayerAnimating.value || scrollMiniPlayerDragStyle.value) && usesMobileMiniBar())))
  // The Watch layout keeps a pinned player in view, so it never scrolls far
  // enough to dock. Where the layout cannot pin it, the player docks instead.
  const scrollPinnedPlayer = computed(() => keepPlayerVisibleOnScroll.value &&
    scrollPinnedPlayerFits.value &&
    isActiveTab.value &&
    !playerSuspended.value &&
    !fullWindowEnabled.value &&
    !scrollMiniPlayerActive.value &&
    !scrollMiniPlayerAnimating.value &&
    !scrollMiniPlayerDragStyle.value)
  const mobileMiniBarCanDismiss = computed(() => Boolean(scrollMiniPlayerDragStyle.value) ||
    (scrollMiniPlayerActive.value && (scrollMiniPlayerDetached.value || Boolean(watchNavigation?.detached.value))))
  let inlineDrag = null
  let inlineDragFrame = null
  // A drag between the inline and the mini player, and its settling, hold off page work.
  /** @type {(() => void) | null} */
  let releaseInlineDragPageGesture = null
  let scrollRestoreDrag = false
  let scrollMiniInlineHold = false
  /** @type {DOMRect | null} */
  let dockOrigin = null

  function positionMobileMiniBarOverlay(bar) {
    mobileMiniBarOverlayStyle.value = {
      left: `${bar.left}px`,
      top: `${bar.top}px`,
      width: `${bar.width}px`,
      height: `${bar.height}px`
    }
  }

  /**
   * @param {boolean} [restoring]
   * @param {number} [startTime] when the finger went down, where the drag's progress starts
   */
  function beginScrollMiniPlayerDrag(restoring = false, startTime = performance.now()) {
    const element = container.value
    if (inlineDrag || scrollRestoreDrag || !element || !watchNavigation?.beginMinimizePreview ||
      scrollMiniPlayerActive.value !== restoring || !canUseScrollMiniPlayerBase(true)) return false
    if (restoring && !watchNavigation.detached.value) {
      // The current Watch page restores by scrolling, without a navigation preview.
      scrollRestoreDrag = true
      return true
    }
    cancelScrollMiniPlayerLayoutAnimation()
    updateScrollMiniVideoAspectRatio()
    const from = element.getBoundingClientRect()
    const saved = getSavedScrollMiniPlayerRect('tab')
    const videoRect = video.value.getBoundingClientRect()
    const mobileBar = usesMobileMiniBar() && !restoring ? measureMobileMiniBar() : null
    if (usesMobileMiniBar() && !restoring && !mobileBar) return false
    const to = usesMobileMiniBar()
      ? (mobileBar?.rect ?? getMobileMiniBarRect())
      : clampScrollMiniPlayerRect(saved
          ? reanchorScrollMiniPlayerRect(saved, scrollMiniVideoAspectRatio.value)
          : getDefaultScrollMiniPlayerRect(scrollMiniVideoAspectRatio.value), scrollMiniVideoAspectRatio.value)
    inlineDrag = {
      from,
      to,
      y: 0,
      progress: 0,
      restoring,
      // Start from where the finger went down, so a flick that is recognized
      // and released within one move still has a velocity.
      velocity: createVelocityTracker(0, startTime),
      videoTo: mobileBar?.video,
      videoFrom: {
        left: videoRect.left - from.left,
        top: videoRect.top - from.top,
        width: videoRect.width,
        height: videoRect.height
      }
    }
    if (usesMobileMiniBar()) {
      positionMobileMiniBarOverlay(restoring ? from : to)
    }
    if (!restoring) scrollMiniPlaceholderHeight.value = from.height
    scrollMiniPlayerDragStyle.value = {
      position: 'fixed',
      left: `${from.left}px`,
      top: `${from.top}px`,
      width: `${from.width}px`,
      height: `${from.height}px`,
      margin: '0',
      zIndex: '150'
    }
    if (restoring) {
      if (!watchNavigation.beginRestorePreview()) {
        inlineDrag = null
        scrollMiniPlayerDragStyle.value = null
        mobileMiniBarOverlayStyle.value = null
        return false
      }
      const drag = inlineDrag
      // The retained Watch page becomes measurable after its overlay is shown.
      drag.ready = nextTick(() => {
        if (inlineDrag !== drag) return
        const bounds = scrollMiniPlaceholder.value.getBoundingClientRect()
        const layout = usesMobileMiniBar() ? measureInlinePlayer() : null
        drag.to = layout?.rect ?? { left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.height }
        if (layout) {
          drag.videoTo = {
            left: layout.videoRect.left - drag.to.left,
            top: layout.videoRect.top - drag.to.top,
            width: layout.videoRect.width,
            height: layout.videoRect.height
          }
        }
        renderScrollMiniPlayerDrag()
      })
    } else {
      inlineDrag.ready = watchNavigation.beginMinimizePreview()
    }
    element.style.transformOrigin = 'top left'
    element.style.willChange = 'transform'
    element.setAttribute('data-inline-mini-drag', '')
    if (usesMobileMiniBar() && !restoring) renderInlineDragProgress(0)
    releaseInlineDragPageGesture ??= holdPageGesture()
    return true
  }

  function releaseMobileMiniBarTransition(element) {
    requestAnimationFrame(() => element.style.removeProperty('transition'))
  }

  function getInlineDragDistance(drag) {
    return Math.max(1, Math.abs(drag.to.top - drag.from.y))
  }

  /** The length of the current drag's path between the inline player and the mini player. */
  function getScrollMiniPlayerDragDistance() {
    return inlineDrag ? getInlineDragDistance(inlineDrag) : Infinity
  }

  function renderInlineDragProgress(progress) {
    const { from, to, restoring } = inlineDrag
    inlineDrag.progress = progress
    const fade = Math.min(1, progress * getInlineDragDistance(inlineDrag) / 96)
    watchNavigation.updateMinimizePreview(restoring ? 1 - progress : fade)
    if (usesMobileMiniBar()) {
      const videoTo = inlineDrag.videoTo ?? { left: 0, top: 0, width: to.width, height: to.height }
      renderMobileMiniMorph(from, to, inlineDrag.videoFrom, videoTo, progress, restoring)
    } else {
      const x = (to.left - from.x) * progress
      const y = (to.top - from.y) * progress
      const scaleX = 1 + (to.width / from.width - 1) * progress
      const scaleY = 1 + (to.height / from.height - 1) * progress
      const docked = restoring ? 1 - progress : progress
      const radius = `(var(--inline-player-radius) * ${1 - docked} + var(--scroll-mini-player-radius) * ${docked})`
      const style = container.value.style
      style.transform = `translate(${x}px, ${y}px) scale(${scaleX}, ${scaleY})`
      // The scale also scales the corners. Divide it out, so they keep their
      // on-screen size and land exactly on the inline or mini player's radius.
      style.borderRadius = `calc(${radius} / ${scaleX}) / calc(${radius} / ${scaleY})`
    }
  }

  function renderScrollMiniPlayerDrag() {
    inlineDragFrame = null
    if (!inlineDrag || inlineDrag.settling) return
    renderInlineDragProgress(Math.min(1, Math.abs(inlineDrag.y) / getInlineDragDistance(inlineDrag)))
  }

  function moveScrollMiniPlayerDrag(_x, y) {
    if (!inlineDrag || inlineDrag.finishing) return
    inlineDrag.y = y
    // Track pixels: a restore measures its distance only after the first move.
    inlineDrag.velocity.add(Math.abs(y), performance.now())
    if (inlineDragFrame === null) inlineDragFrame = requestAnimationFrame(renderScrollMiniPlayerDrag)
  }

  function updateScrollMiniPlayerBackProgress(progress) {
    if (!inlineDrag || inlineDrag.finishing) return
    moveScrollMiniPlayerDrag(0, progress * getInlineDragDistance(inlineDrag))
  }

  function settleScrollMiniPlayerDrag(commit, velocity) {
    const drag = inlineDrag
    const target = commit ? 1 : 0
    if (isReducedMotionEnabled() || drag.progress === target) {
      renderInlineDragProgress(target)
      return Promise.resolve()
    }
    drag.settling = true
    const speed = getAnimationSpeedMultiplier(store.getters.getAnimationSpeed)
    // Continue at the finger's speed, so a fling carries into the settle. Docking
    // glides slower than the return to Watch.
    const docking = commit !== drag.restoring
    const spring = createSpring(drag.progress, target, velocity / speed, docking ? COLLAPSE_SPRING : EXPAND_SPRING)
    const started = performance.now()
    return new Promise(resolve => {
      drag.resolveSettle = resolve
      let done = false
      const frame = now => {
        inlineDragFrame = null
        // The navigation that follows can block the page for a second. Wait until
        // the last frame is drawn, or the video stays slightly too small meanwhile.
        if (done || inlineDrag !== drag) return resolve()
        const elapsed = (now - started) * speed
        done = spring.done(elapsed)
        renderInlineDragProgress(done ? target : Math.min(1, Math.max(0, spring.at(elapsed))))
        inlineDragFrame = requestAnimationFrame(frame)
      }
      inlineDragFrame = requestAnimationFrame(frame)
    })
  }

  function cancelScrollMiniPlayerDrag() {
    scrollRestoreDrag = false
    releaseInlineDragPageGesture?.()
    releaseInlineDragPageGesture = null
    if (inlineDragFrame !== null) cancelAnimationFrame(inlineDragFrame)
    inlineDragFrame = null
    inlineDrag?.resolveSettle?.()
    inlineDrag = null
    scrollMiniPlayerDragStyle.value = null
    mobileMiniBarOverlayStyle.value = null
    watchNavigation?.clearMinimizePreview()
    if (!scrollMiniPlayerActive.value) scrollMiniPlaceholderHeight.value = 0
    const element = container.value
    if (!element) return
    element.style.removeProperty('transform')
    element.style.removeProperty('transform-origin')
    element.style.removeProperty('will-change')
    element.style.removeProperty('border-radius')
    element.removeAttribute('data-inline-mini-drag')
    clearMobileMiniMorph()
  }

  async function finishScrollMiniPlayerDrag(commit) {
    if (scrollRestoreDrag) {
      scrollRestoreDrag = false
      if (commit && scrollMiniPlayerActive.value && isActiveTab.value && !playerSuspended.value) restoreInlinePlayer()
      return
    }
    if (!inlineDrag || inlineDrag.finishing) return
    const drag = inlineDrag
    let restored = false
    drag.finishing = true
    // Read the release speed before waiting, which would age the last sample.
    const pixelsPerMs = drag.velocity.velocity(performance.now())
    await drag.ready
    if (inlineDrag !== drag || !container.value) return
    if (inlineDragFrame !== null) cancelAnimationFrame(inlineDragFrame)
    renderScrollMiniPlayerDrag()
    try {
      await settleScrollMiniPlayerDrag(commit, pixelsPerMs / getInlineDragDistance(drag))
      if (inlineDrag !== drag || !container.value) return
      // Navigation and layout changes happen behind the completed preview, after
      // the video has reached the same endpoint as the normal mini-player motion.
      // Keep the bar active until navigation succeeds. The drag holds the video
      // in its top-level layer while the Watch route changes behind it.
      await watchNavigation.finishMinimizePreview(commit)
      restored = drag.restoring && commit && !watchNavigation.detached.value
      if (inlineDrag !== drag || !container.value) return
      if (restored) deactivateScrollMiniPlayer()
      if (drag.restoring && commit) {
        if (!scrollMiniPlayerActive.value) lightHaptic()
      } else if (commit && watchNavigation.detached.value) {
        activateScrollMiniPlayer(false)
        scrollMiniPlayerStashedSide.value = null
        scrollMiniPlayerRestoreRect = null
        if (usesMobileMiniBar()) {
          scrollMiniPlayerRect.value = getMobileMiniBarRect()
        } else {
          applyScrollMiniPlayerRect(drag.to, false, true)
        }
        if (scrollMiniPlayerActive.value) lightHaptic()
      }
    } finally {
      if (inlineDrag === drag) {
        if (commit && !drag.restoring && scrollMiniPlayerActive.value && usesMobileMiniBar()) {
          const element = container.value
          element.style.setProperty('transition', 'none', 'important')
          releaseMobileMiniBarTransition(element)
        }
        cancelScrollMiniPlayerDrag()
        // Watch is already inline after a committed restore. Its retained
        // layout briefly reports the old anchor position during navigation;
        // probing it here would dock the video again for one frame.
        if (!restored) updateScrollMiniPlayer({ animateActivation: false })
      }
    }
  }

  function updateScrollMiniVideoAspectRatio() {
    const videoElement = video.value
    if (!videoElement?.videoWidth || !videoElement.videoHeight) {
      return
    }

    scrollMiniVideoAspectRatio.value = videoElement.videoWidth / videoElement.videoHeight

    // A drag translates the player from where it started. Moving that start
    // would make it jump, so the drag's end applies the new aspect ratio.
    if (scrollMiniPointerSession?.type === 'drag') {
      scrollMiniDragAspectRatioChanged = true
      return
    }

    if (scrollMiniPlayerActive.value && !process.env.IS_CAPACITOR) {
      // Resizing to the video's aspect ratio is not the user moving the player,
      // so it must not turn a temporarily clamped position into its anchor.
      if (scrollMiniPlayerStashed.value) {
        handleScrollMiniWindowResize()
      } else {
        applyScrollMiniPlayerRect(scrollMiniPlayerRect.value, false, true)
      }
    }
  }

  function rememberInlinePlayerLayoutHeight() {
    if (scrollMiniPlayerActive.value) {
      return
    }

    // Follow the current size rather than the largest one. A wider layout, such
    // as the landscape viewport while leaving fullscreen, would otherwise delay
    // docking until the page scrolled that much further.
    const layoutHeight = getScrollMiniInlineLayoutHeight(container.value)
    if (layoutHeight >= SCROLL_MINI_MIN_INLINE_LAYOUT_HEIGHT) {
      lastKnownInlinePlayerHeight = layoutHeight
    }
  }

  function getScrollMiniPlaceholderLayoutHeight() {
    // Navigation hides the retained Watch view before it teleports the player.
    // The drag's original measurement remains valid during that handoff.
    if (inlineDrag) return Math.max(inlineDrag.from.height, inlineDrag.from.width * 9 / 16)
    // A Watch view hidden behind browsing pages cannot measure its player when
    // it docks again after Picture-in-Picture, and neither can a player that
    // replaces the mini player of the previous video. Both keep its last
    // inline size. Hidden tabs still cannot dock. Background tabs keep their
    // layout without rendering it, so their players count as hidden.
    const hidden = (container.value && !isRendered(container.value)) || !container.value?.offsetWidth
    if (hidden && (watchNavigation?.detached.value || miniPlayerStartPending?.value)) {
      return lastKnownInlinePlayerHeight
    }
    if (!scrollMiniPlayerActive.value) {
      const layoutHeight = getScrollMiniInlineLayoutHeight(container.value)
      if (layoutHeight >= SCROLL_MINI_MIN_INLINE_LAYOUT_HEIGHT) return layoutHeight
    }
    return getScrollMiniInlineLayoutHeight(container.value, lastKnownInlinePlayerHeight)
  }

  function canActivateScrollMiniPlayer() {
    if (!canUseScrollMiniPlayer()) {
      return false
    }

    return getScrollMiniPlaceholderLayoutHeight() >= SCROLL_MINI_MIN_INLINE_LAYOUT_HEIGHT
  }

  function repairScrollMiniPlaceholderHeight() {
    if (!scrollMiniPlayerActive.value) {
      return
    }

    if (scrollMiniPlaceholderHeight.value >= SCROLL_MINI_MIN_INLINE_LAYOUT_HEIGHT) {
      return
    }

    const layoutHeight = getScrollMiniPlaceholderLayoutHeight()
    if (layoutHeight < SCROLL_MINI_MIN_INLINE_LAYOUT_HEIGHT) {
      return
    }

    scrollMiniPlaceholderHeight.value = layoutHeight
  }

  function isNativePipActive() {
    return pictureInPictureActive.value || isAndroidPipLayoutActive()
  }

  let androidPipLayoutRestored = false
  function isAndroidPipLayoutActive() {
    return process.env.IS_ANDROID &&
      (document.body.classList.contains('androidPictureInPicture') ||
        (document.body.classList.contains('androidPictureInPictureRestoring') && !androidPipLayoutRestored))
  }

  function handleAndroidPictureInPictureChange(event) {
    androidPipLayoutRestored = false
    if (!event.active) return
    cancelScrollMiniPlayerLayoutAnimation()
    cancelPendingScrollMiniScrollFrame()
    cancelScrollMiniPlayerBounce()
    cancelScrollMiniPlayerDrag()
  }

  function handleAndroidPictureInPictureRestored() {
    androidPipLayoutRestored = true
    resnapScrollMiniPlayerToEdge()
    updateScrollMiniPlayer({ animateActivation: false, animateDeactivation: false })
  }

  function restoreScrollMiniPlayerBeforeFullscreen() {
    if (!scrollMiniPlayerActive.value) {
      return
    }

    deactivateScrollMiniPlayer()
    container.value?.scrollIntoView({ block: 'center', behavior: 'auto' })
  }

  function togglePlayerFullScreen() {
    const ui = getUi()
    if (!ui) {
      return
    }

    const controls = ui.getControls()

    if (controls.isFullScreenEnabled()) {
      controls.toggleFullScreen()
      return
    }

    if (scrollMiniPlayerActive.value) {
      restoreScrollMiniPlayerBeforeFullscreen()
      nextTick(() => {
        controls.toggleFullScreen()
      })
      return
    }

    controls.toggleFullScreen()
  }

  /** @param {MouseEvent} event */
  function handleFullscreenButtonClick(event) {
    if (!scrollMiniPlayerActive.value) {
      return
    }

    event.preventDefault()
    event.stopImmediatePropagation()
    togglePlayerFullScreen()
  }

  function canUseScrollMiniPlayerBase(explicitGesture = false) {
    if (playerSuspended.value) return false
    // An explicit swipe can minimize through panels and after playback ends.
    if (!explicitGesture && container.value?.hasAttribute('data-phone-panel-video')) return false
    if (props.format === 'audio' && !usesMobileMiniBar()) return false
    if (isFullscreenOrFullWindow()) return false
    if (isNativePipActive()) return false
    const videoElement = video.value
    if (!videoElement) return false
    if (videoElement.ended &&
      !(usesMobileMiniBar() && (explicitGesture || watchNavigation?.minimized?.value)) &&
      !(scrollMiniPlayerDetached.value && store.getters.getKeepPlayingOnNavigation && watchNavigation?.detached.value)) return false
    return true
  }

  function canShowCrossTabMiniPlayer() {
    const videoElement = video.value
    return !isActiveTab.value &&
      !autoPictureInPictureOnTabChange.value &&
      scrollMiniPlayerOnAllTabs.value &&
      canUseScrollMiniPlayerBase() &&
      ((store.getters.getKeepPlayingOnNavigation && watchNavigation?.detached.value) || watchNavigation?.minimized?.value ||
        isCrossTabMiniPlayerOwner(crossTabMiniPlayerCandidate) || !videoElement.paused || miniPlayerStartPending?.value === true)
  }

  function canUseScrollMiniPlayer() {
    if (!canUseScrollMiniPlayerBase()) return false

    if (isActiveTab.value) {
      return keepPlayerVisibleOnScroll.value && !hasVisibleCrossTabMiniPlayer()
    }

    return !autoPictureInPictureOnTabChange.value &&
      scrollMiniPlayerOnAllTabs.value &&
      isCrossTabMiniPlayerOwner(crossTabMiniPlayerCandidate)
  }

  function getScrollMiniAnchor() {
    return scrollMiniAnchor.value
  }

  /**
   * @param {import('../../../helpers/scrollMiniPlayer').ScrollMiniPlayerRect} rect
   * @param {boolean} [persist]
   * @param {boolean} [keepAnchor] trust the rect's own anchor over its geometry
   * @param {ReturnType<typeof getViewportInsets>} [insets]
   */
  function applyScrollMiniPlayerRect(rect, persist = false, keepAnchor = false, insets = getViewportInsets()) {
    const clamped = clampScrollMiniPlayerRect(rect, scrollMiniVideoAspectRatio.value, insets)
    // Remember the edge the player is parked at, so a later resize can put it
    // back against that edge instead of leaving it where the old viewport was.
    // Dragging makes the geometry authoritative, but a re-anchored rect brings
    // the distance it is meant to keep: a viewport too short to honour it clamps
    // the rect, and re-deriving from that would forget the distance for good.
    Object.assign(clamped, (keepAnchor && pickScrollMiniVerticalAnchor(rect)) ||
      getScrollMiniVerticalAnchor(clamped, insets))
    scrollMiniPlayerRect.value = clamped
    scrollMiniResizeCorner.value = getResizeHandleCorner(clamped, insets)

    if (persist) {
      persistScrollMiniPlayerPosition(clamped)
    }
  }

  /** @param {import('../../../helpers/scrollMiniPlayer').ScrollMiniPlayerRect} rect */
  function persistScrollMiniPlayerPosition(rect) {
    // Save the visible restore position, never the offscreen tucked coordinates.
    const savedRect = { ...rect, stashedSide: scrollMiniPlayerStashedSide.value ?? undefined }
    setSavedScrollMiniPlayerRect(savedRect, isActiveTab.value ? 'scroll' : 'tab')
    store.dispatch(
      isActiveTab.value ? 'updateScrollMiniPlayerSavedRect' : 'updateCrossTabMiniPlayerSavedRect',
      serializeScrollMiniPlayerSavedRect(savedRect)
    )
  }

  function cancelScrollMiniPlayerBounce() {
    if (!scrollMiniBounceCancel) return

    scrollMiniBounceCancel()
    scrollMiniBounceCancel = null
  }

  /** Stops a bounce where it is drawn, for a gesture that starts from there. */
  function stopScrollMiniPlayerBounceInPlace() {
    if (!scrollMiniBounceCancel) return

    const drawn = container.value?.getBoundingClientRect()
    cancelScrollMiniPlayerBounce()
    if (drawn) applyScrollMiniPlayerRect({ ...scrollMiniPlayerRect.value, left: drawn.left, top: drawn.top })
  }

  function cancelScrollMiniPlayerLayoutAnimation() {
    scrollMiniLayoutAnimationSequence++
    scrollMiniLayoutAnimation?.cancel()
    scrollMiniLayoutAnimation = null
    scrollMiniInlineHold = false
    scrollMiniPlayerAnimating.value = false
    mobileMiniBarOverlayStyle.value = null
  }

  /**
   * Animate the player from its bounds before a layout switch to its new ones.
   *
   * @param {DOMRect} previousRect
   * @param {boolean} expectedActive
   * @param {number} sequence
   * @param {DOMRect | null} [previousVideoRect]
   */
  async function animateScrollMiniPlayerLayout(previousRect, expectedActive, sequence, previousVideoRect = null) {
    const playerContainer = container.value
    if (!playerContainer) return

    await nextTick()
    if (
      scrollMiniLayoutAnimationSequence !== sequence ||
      scrollMiniPlayerActive.value !== expectedActive
    ) return

    const inlineLayout = usesMobileMiniBar() && !expectedActive ? measureInlinePlayer() : null
    let inlineSlotWidth = inlineLayout?.slotWidth
    let nextRect = inlineLayout?.rect ?? playerContainer.getBoundingClientRect()
    if (nextRect.width === 0 || nextRect.height === 0) {
      scrollMiniPlayerAnimating.value = false
      mobileMiniBarOverlayStyle.value = null
      return
    }

    if (usesMobileMiniBar() && previousVideoRect && video.value) {
      positionMobileMiniBarOverlay(expectedActive ? nextRect : previousRect)
      const nextVideoRect = inlineLayout?.videoRect ?? video.value.getBoundingClientRect()
      const videoFrom = {
        left: previousVideoRect.left - previousRect.left,
        top: previousVideoRect.top - previousRect.top,
        width: previousVideoRect.width,
        height: previousVideoRect.height
      }
      const videoTo = {
        left: nextVideoRect.left - nextRect.left,
        top: nextVideoRect.top - nextRect.top,
        width: nextVideoRect.width,
        height: nextVideoRect.height
      }
      const speed = getAnimationSpeedMultiplier(store.getters.getAnimationSpeed)
      // Share the drag release's springs, so tapping and scrolling move alike.
      const spring = createSpring(0, 1, 0, expectedActive ? COLLAPSE_SPRING : EXPAND_SPRING)
      const started = performance.now()
      let frameId = null
      let holdScrollY = null
      let holdScrollMovedAt = started
      const animation = {
        cancel() {
          if (frameId !== null) cancelAnimationFrame(frameId)
          clearMobileMiniMorph()
          playerContainer.style.removeProperty('transition')
        }
      }
      const frame = now => {
        if (scrollMiniLayoutAnimation !== animation) return
        if (!expectedActive && scrollMiniInlineHold) {
          // Release the hold once the restore scroll reaches the top or a touch
          // stops it. Older WebKit dispatches no scrollend.
          if (window.scrollY !== holdScrollY) {
            holdScrollY = window.scrollY
            holdScrollMovedAt = now
          }
          // Safari reports a negative offset while overscrolling the top.
          if (holdScrollY <= 0 || now - holdScrollMovedAt > SCROLL_MINI_RESTORE_SCROLL_STALL_MS) {
            scrollMiniInlineHold = false
            updateScrollMiniPlayer()
            if (scrollMiniLayoutAnimation !== animation) return
          }
        }
        const elapsed = (now - started) * speed
        const settled = spring.done(elapsed)
        const progress = settled ? 1 : Math.min(1, spring.at(elapsed))
        // Read the stable inline slot before writing the transform. Its bounds
        // follow touch/smooth scrolling and browser scroll anchoring while the
        // video remains in the viewport layer.
        const slot = !expectedActive ? scrollMiniPlaceholder.value?.getBoundingClientRect() : null
        if (slot && slot.width !== inlineSlotWidth) {
          const layout = measureInlinePlayer()
          if (layout) {
            inlineSlotWidth = layout.slotWidth
            nextRect = layout.rect
            Object.assign(videoTo, {
              left: layout.videoRect.left - nextRect.left,
              top: layout.videoRect.top - nextRect.top,
              width: layout.videoRect.width,
              height: layout.videoRect.height
            })
          }
        }
        // While a tap scrolls the page up, aim for where the slot lands and wait
        // there, so the video does not chase a slot that is still offscreen.
        const scrollToSlot = !expectedActive && scrollMiniInlineHold ? Math.max(0, window.scrollY) : 0
        const target = expectedActive
          ? nextRect
          : {
              left: slot?.left ?? nextRect.left,
              top: (slot?.top ?? nextRect.top) + scrollToSlot,
              width: nextRect.width,
              height: nextRect.height
            }
        renderMobileMiniMorph(previousRect, target, videoFrom, videoTo, progress, !expectedActive)
        if (!settled || scrollToSlot > 0) {
          frameId = requestAnimationFrame(frame)
        } else {
          scrollMiniLayoutAnimation = null
          clearMobileMiniMorph()
          scrollMiniPlayerAnimating.value = false
          if (!expectedActive) scrollMiniPlaceholderHeight.value = 0
          mobileMiniBarOverlayStyle.value = null
          releaseMobileMiniBarTransition(playerContainer)
        }
      }
      scrollMiniLayoutAnimation = animation
      renderMobileMiniMorph(previousRect, nextRect, videoFrom, videoTo, 0, !expectedActive)
      frameId = requestAnimationFrame(frame)
      return
    }

    const animation = applyAnimationSpeed(playerContainer.animate([
      {
        transform: `translate(${previousRect.left - nextRect.left}px, ${previousRect.top - nextRect.top}px) scale(${previousRect.width / nextRect.width}, ${previousRect.height / nextRect.height})`,
        transformOrigin: 'top left'
      },
      {
        transform: 'none',
        transformOrigin: 'top left'
      }
    ], {
      duration: SCROLL_MINI_LAYOUT_ANIMATION_DURATION_MS,
      easing: 'cubic-bezier(0.4, 0, 0.2, 1)'
    }))

    scrollMiniLayoutAnimation = animation
    animation.addEventListener('finish', () => {
      if (scrollMiniLayoutAnimation === animation) {
        scrollMiniLayoutAnimation = null
        scrollMiniPlayerAnimating.value = false
        nextTick(() => updateScrollMiniDragHandleContrast(true))
      }
    })
  }

  function animateScrollMiniPlayerRectChange(update) {
    const previousRect = container.value?.getBoundingClientRect()
    cancelScrollMiniPlayerLayoutAnimation()
    update()

    if (!previousRect || isReducedMotionEnabled()) return

    const sequence = ++scrollMiniLayoutAnimationSequence
    scrollMiniPlayerAnimating.value = true
    animateScrollMiniPlayerLayout(previousRect, true, sequence)
  }

  function syncScrollMiniPlayerState() {
    const videoElement = video.value
    if (!videoElement) return

    scrollMiniVolume.value = videoElement.muted ? 0 : videoElement.volume
    scrollMiniIsPaused.value = videoElement.paused
    updateMobileMiniBarProgress()
    updateScrollMiniVolumeBarFill()
  }

  function updateMobileMiniBarProgress() {
    const videoElement = video.value
    // The controls' cast proxy can outlive its sender during async teardown.
    // Read the range from the component's loaded player instead.
    const seekRange = getSeekRange()
    const start = seekRange?.start ?? 0
    const end = seekRange?.end ?? videoElement?.duration
    const duration = end - start
    const currentTime = videoElement?.currentTime
    mobileMiniBarHasSeekRange.value = Number.isFinite(duration) && duration > 0
    mobileMiniBarProgress.value = mobileMiniBarHasSeekRange.value && Number.isFinite(currentTime)
      ? Math.min(1, Math.max(0, (currentTime - start) / duration))
      : 0
  }

  function updateScrollMiniVolumeBarFill() {
    updateScrollMiniPlayerVolumeBarFill(
      scrollMiniVolumeTrack.value,
      scrollMiniVolumePercent.value
    )
  }

  /** @param {boolean} [force] */
  function updateScrollMiniDragHandleContrast(force = false) {
    // Reading pixels from a hardware-decoded video can synchronously stall the
    // renderer. Keep it out of the first frame and the rest of the transition.
    if (!scrollMiniPlayerActive.value || scrollMiniPlayerAnimating.value || inlineDrag) return
    // The handles fade out with the play/pause button. Their contrast only
    // matters once they reappear, which forces a fresh sample.
    if (!scrollMiniPlayPauseVisible.value || scrollMiniPlayerStashed.value) return

    const now = performance.now()
    if (!force && now - scrollMiniDragHandleContrastLastUpdate < SCROLL_MINI_DRAG_HANDLE_CONTRAST_MS) {
      return
    }

    scrollMiniDragHandleContrastLastUpdate = now

    const rect = scrollMiniPlayerRect.value
    const luminance = sampleScrollMiniDragHandleLuminance(
      video.value,
      rect.width,
      rect.height
    )
    if (luminance == null) return

    scrollMiniDragHandleOnLightBg.value = resolveScrollMiniDragHandleOnLightBg(
      luminance,
      scrollMiniDragHandleOnLightBg.value
    )

    const resizeLuminance = sampleScrollMiniHandleLuminance(
      video.value,
      rect.width,
      rect.height,
      getScrollMiniResizeHandleSampleRect(rect, scrollMiniResizeCorner.value)
    )
    if (resizeLuminance == null) return

    scrollMiniResizeHandleOnLightBg.value = resolveScrollMiniDragHandleOnLightBg(
      resizeLuminance,
      scrollMiniResizeHandleOnLightBg.value
    )
  }

  /**
   * @param {import('../../../helpers/scrollMiniPlayer').ScrollMiniPlayerRect} rect
   * @param {string} corner
   * @returns {{ left: number, top: number, width: number, height: number }}
   */
  function getScrollMiniResizeHandleSampleRect(rect, corner) {
    const size = 18
    return {
      left: corner.endsWith('right') ? rect.width - size : 0,
      top: corner.startsWith('bottom') ? rect.height - size : 0,
      width: size,
      height: size,
    }
  }

  function setupScrollMiniIntersectionObserver() {
    if (scrollMiniIntersectionObserver) {
      scrollMiniIntersectionObserver.disconnect()
      scrollMiniIntersectionObserver = null
    }

    if ((props.format === 'audio' && !usesMobileMiniBar()) || typeof IntersectionObserver === 'undefined') {
      return
    }

    const anchor = getScrollMiniAnchor()
    if (!anchor) return

    scrollMiniIntersectionObserver = new IntersectionObserver(() => {
      updateScrollMiniPlayer()
    }, { threshold: [0, ENTER_MINI_RATIO, EXIT_MINI_RATIO, 1] })

    scrollMiniIntersectionObserver.observe(anchor)
  }

  /**
   * @param {boolean} [animate]
   * @param {DOMRect | null} [origin] where the player was before its view was hidden
   */
  function activateScrollMiniPlayer(animate = true, origin = null) {
    if (scrollMiniPlayerActive.value) return

    const playerContainer = container.value
    if (!playerContainer) return
    const shouldAnimate = animate && !isReducedMotionEnabled()
    const previousRect = shouldAnimate ? (origin ?? playerContainer.getBoundingClientRect()) : null
    const previousVideoRect = previousRect && !origin ? video.value?.getBoundingClientRect() : null

    const layoutHeight = getScrollMiniPlaceholderLayoutHeight()
    if (layoutHeight < SCROLL_MINI_MIN_INLINE_LAYOUT_HEIGHT) {
      return
    }

    // Size the placeholder to the container's actual in-flow height so switching
    // the player to fixed positioning does not change the document height. The
    // max-based layout height can overshoot the real rendered height (e.g. for
    // non-16:9 videos), which would shift content below and jump the scroll up.
    const measuredHeight = playerContainer.offsetHeight
    const placeholderHeight = measuredHeight >= SCROLL_MINI_MIN_INLINE_LAYOUT_HEIGHT
      ? measuredHeight
      : layoutHeight

    lastKnownInlinePlayerHeight = layoutHeight
    scrollMiniPlaceholderHeight.value = placeholderHeight

    cancelScrollMiniPlayerLayoutAnimation()
    const animationSequence = scrollMiniLayoutAnimationSequence
    scrollMiniPlayerAnimating.value = previousRect !== null

    if (usesMobileMiniBar()) playerContainer.style.setProperty('transition', 'none', 'important')

    scrollMiniPlayerActive.value = true
    updateScrollMiniVideoAspectRatio()
    restoreScrollMiniPlayerPosition()
    syncScrollMiniPlayerState()

    restoreScrollMiniPlayPause()

    nextTick(() => {
      updateScrollMiniVolumeBarFill()
      updateScrollMiniDragHandleContrast(true)
      if (usesMobileMiniBar() && !previousRect && !inlineDrag) {
        releaseMobileMiniBarTransition(playerContainer)
      }
    })

    if (previousRect) {
      animateScrollMiniPlayerLayout(previousRect, true, animationSequence, previousVideoRect)
    }
  }

  function restoreScrollMiniPlayerPosition() {
    if (usesMobileMiniBar()) {
      scrollMiniPlayerRect.value = getMobileMiniBarRect()
      return
    }
    const savedRect = getSavedScrollMiniPlayerRect(isActiveTab.value ? 'scroll' : 'tab')
    applyScrollMiniPlayerRect(
      savedRect
        // Restore against the saved edges, since the viewport may have resized.
        ? reanchorScrollMiniPlayerRect(savedRect, scrollMiniVideoAspectRatio.value)
        : getDefaultScrollMiniPlayerRect(scrollMiniVideoAspectRatio.value),
      false,
      true
    )
    if (savedRect?.stashedSide) {
      scrollMiniPlayerStashedSide.value = savedRect.stashedSide
      scrollMiniPlayerRestoreRect = scrollMiniPlayerRect.value
      scrollMiniPlayerRect.value = getStashedScrollMiniPlayerRect(
        scrollMiniPlayerRestoreRect, savedRect.stashedSide, getWindowInnerWidth(), getViewportInsets()
      )
    }
  }

  /** @param {boolean} [animate] */
  function deactivateScrollMiniPlayer(animate = false) {
    releaseCrossTabMiniPlayerOwnership(crossTabMiniPlayerCandidate)

    const playerContainer = container.value
    const shouldAnimate = animate && playerContainer !== null && !isReducedMotionEnabled()
    const previousRect = shouldAnimate ? playerContainer.getBoundingClientRect() : null
    const previousVideoRect = previousRect ? video.value?.getBoundingClientRect() : null

    cancelScrollMiniPlayerLayoutAnimation()
    const animationSequence = scrollMiniLayoutAnimationSequence
    if (previousRect && usesMobileMiniBar()) positionMobileMiniBarOverlay(previousRect)
    scrollMiniPlayerAnimating.value = previousRect !== null

    scrollMiniPlayerActive.value = false
    scrollMiniPlayerStashedSide.value = null
    scrollMiniPlayerRestoreRect = null
    if (!previousRect || !usesMobileMiniBar()) scrollMiniPlaceholderHeight.value = 0
    scrollMiniDragHandleOnLightBg.value = false
    scrollMiniResizeHandleOnLightBg.value = false
    clearScrollMiniPlayPauseHideTimeout()

    cancelScrollMiniPlayerBounce()
    endScrollMiniPointerSession()
    clearScrollMiniVolumeHideTimeout()
    scrollMiniVolumeExpanded.value = false

    if (previousRect) {
      animateScrollMiniPlayerLayout(previousRect, false, animationSequence, previousVideoRect)
    }
  }

  let scheduledUpdateFrame = null

  /**
   * Updates the mini player in the next frame. Media events arrive while the
   * Watch page is still rendering, where each synchronous update forced a
   * layout of the page, and several of them arrive in the same frame.
   */
  function scheduleScrollMiniPlayerUpdate() {
    scheduledUpdateFrame ??= requestAnimationFrame(() => {
      scheduledUpdateFrame = null
      updateScrollMiniPlayer()
    })
  }

  /** @param {{ animateActivation?: boolean, animateDeactivation?: boolean }} [options] */
  function updateScrollMiniPlayer({ animateActivation = true, animateDeactivation = true } = {}) {
    if (scheduledUpdateFrame !== null) {
      cancelAnimationFrame(scheduledUpdateFrame)
      scheduledUpdateFrame = null
    }
    // The native PiP viewport makes the inline anchor appear offscreen. Keep
    // its existing layout so returning cannot start a dock/restore animation.
    if (isAndroidPipLayoutActive()) return
    if (inlineDrag) return
    updateScrollPinnedPlayerFit()
    if (!isActiveTab.value) {
      refreshCrossTabMiniPlayer(crossTabMiniPlayerCandidate)
    }

    // Check first: everything below reads layout, which forces a synchronous
    // reflow. Measuring before knowing whether the mini player can run at all
    // would do that on every scroll event even with the feature turned off.
    if (!canUseScrollMiniPlayer()) {
      dockOrigin = null
      if (scrollMiniPlayerActive.value) {
        deactivateScrollMiniPlayer()
      }
      return
    }

    rememberInlinePlayerLayoutHeight()

    repairScrollMiniPlaceholderHeight()

    if (!isActiveTab.value) {
      if (scrollMiniPlayerActive.value) {
        syncScrollMiniPlayerState()
        updateScrollMiniDragHandleContrast()
      } else if (canActivateScrollMiniPlayer()) {
        dockFromOrigin()
      }
      // The origin only applies to the first docking after its view is hidden.
      dockOrigin = null
      return
    }

    const anchor = getScrollMiniAnchor()
    if (!anchor) return

    const ratio = getAnchorVisibleRatio(anchor, getScrollMiniPlaceholderLayoutHeight())

    if (scrollMiniPlayerActive.value) {
      if (ratio >= EXIT_MINI_RATIO) {
        deactivateScrollMiniPlayer(animateDeactivation)
      } else {
        syncScrollMiniPlayerState()
        updateScrollMiniDragHandleContrast()
      }
    } else if (ratio < ENTER_MINI_RATIO && !scrollMiniInlineHold && canActivateScrollMiniPlayer()) {
      activateScrollMiniPlayer(animateActivation)
    }
  }

  function updateScrollPinnedPlayerFit() {
    // The docked player's size says nothing about the inline one, and leaving
    // the old value keeps the page from pinning a player it just docked.
    if (!keepPlayerVisibleOnScroll.value || !isActiveTab.value || scrollMiniPlayerActive.value) return
    // The rendered height, since a wider than 16:9 player can fit when the estimate doesn't.
    const height = container.value?.offsetHeight ?? 0
    scrollPinnedPlayerFits.value = height >= SCROLL_MINI_MIN_INLINE_LAYOUT_HEIGHT &&
      height <= getViewportHeight() * PINNED_PLAYER_MAX_VIEWPORT_RATIO
  }

  /**
   * Remembers where the inline player is while its Watch view is still shown.
   * Docking after navigation or a tab switch then morphs from there, like
   * scrolling past the player does.
   */
  function rememberDockOrigin() {
    dockOrigin = null
    const element = container.value
    if (!element || scrollMiniPlayerActive.value || inlineDrag || usesMobileMiniBar() ||
      isFullscreenOrFullWindow() || isReducedMotionEnabled()) return
    const rect = element.getBoundingClientRect()
    if (rect.width > 0 && rect.bottom > 0 && rect.top < getViewportHeight()) dockOrigin = rect
  }

  // Dock a player whose view was hidden, morphing from its remembered place.
  function dockFromOrigin() {
    const origin = dockOrigin
    dockOrigin = null
    activateScrollMiniPlayer(origin !== null, origin)
  }

  function handleScrollMiniWindowScroll() {
    suppressScrollMiniPlayPausePointerReveal()

    // Scroll fires far more often than the screen refreshes, so coalesce the
    // layout-reading update into the next frame instead of running it per event.
    if (scrollMiniScrollFrame !== null) {
      return
    }

    scrollMiniScrollFrame = requestAnimationFrame(() => {
      scrollMiniScrollFrame = null
      updateScrollMiniPlayer()
    })
  }

  function cancelPendingScrollMiniScrollFrame() {
    if (scrollMiniScrollFrame !== null) {
      cancelAnimationFrame(scrollMiniScrollFrame)
      scrollMiniScrollFrame = null
    }
  }

  /**
   * Re-dock to the current insets, horizontally and vertically. Needed whenever
   * the usable area changes (window resize, or the vertical tab bar being
   * toggled/resized), otherwise the player is stranded mid-screen at its old edge.
   */
  function resnapScrollMiniPlayerToEdge() {
    if (!scrollMiniPlayerActive.value) return
    if (usesMobileMiniBar()) {
      scrollMiniPlayerRect.value = getMobileMiniBarRect()
      return
    }
    // Only a drag/resize is positioning the player; a volume session must not
    // block re-docking, since its pointer-up path never snaps.
    if (scrollMiniPointerSession?.type === 'drag') {
      refreshScrollMiniDragBounds()
      return
    }
    if (scrollMiniPointerSession?.type === 'resize') return

    if (scrollMiniPlayerStashed.value) {
      handleScrollMiniWindowResize()
      return
    }

    cancelScrollMiniPlayerBounce()
    applyScrollMiniPlayerRect(
      reanchorScrollMiniPlayerRect(scrollMiniPlayerRect.value, scrollMiniVideoAspectRatio.value),
      true,
      true
    )
  }

  function handleScrollMiniWindowResize() {
    if (isAndroidPipLayoutActive()) return
    const stashedSide = scrollMiniPlayerStashedSide.value
    if (stashedSide) {
      const insets = getViewportInsets()
      const restoreRect = reanchorScrollMiniPlayerRect(
        scrollMiniPlayerRestoreRect ?? scrollMiniPlayerRect.value,
        scrollMiniVideoAspectRatio.value
      )
      scrollMiniPlayerRestoreRect = restoreRect
      scrollMiniPlayerRect.value = getStashedScrollMiniPlayerRect(
        restoreRect,
        stashedSide,
        getWindowInnerWidth(),
        insets
      )
      updateScrollMiniPlayer()
      return
    }

    resnapScrollMiniPlayerToEdge()
    updateScrollMiniPlayer()
  }

  // Expand the bar right away instead of after the scroll reveals the inline
  // slot, while the page scrolls up underneath it.
  function restoreInlinePlayer() {
    const scrolled = window.scrollY > 0
    if (scrollMiniPlayerActive.value && (usesMobileMiniBar() || !scrolled)) {
      deactivateScrollMiniPlayer(true)
      if (!scrolled) return
      // Reduced motion skips the morph, which is what releases the hold.
      if (isReducedMotionEnabled()) {
        window.scrollTo({ top: 0, behavior: 'instant' })
        return
      }
      // Keep the player inline until the scroll settles, since its slot stays
      // offscreen for most of the way up. Deactivation cancels any older hold.
      scrollMiniInlineHold = true
      // The compositor scrolls on its own. Start it with the morph's first frame,
      // so a slow layout switch cannot reveal the empty slot ahead of the video.
      requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'smooth' }))
      return
    }
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function scrollMiniScrollToTop(event) {
    event?.preventDefault()
    event?.stopPropagation()

    if (scrollMiniPlayerDetached.value && tabId) {
      if (watchNavigation?.detached.value) {
        if (watchNavigation.tabPresented.value && beginScrollMiniPlayerDrag(true)) {
          finishScrollMiniPlayerDrag(true)
          return
        }
        watchNavigation.returnToVideo()
      }
      store.dispatch('activateTab', tabId)
      return
    }

    restoreInlinePlayer()
  }

  // A tap whose drift already started a restore drag completes that drag.
  function restoreScrollMiniPlayerFromTap() {
    if (inlineDrag?.restoring) {
      finishScrollMiniPlayerDrag(true)
      return
    }
    scrollRestoreDrag = false
    scrollMiniScrollToTop()
  }

  /**
   * Remembers whether a click gesture started on the video rather than a control.
   * @param {MouseEvent} event
   */
  function trackScrollMiniClick(event) {
    if (event.detail !== 1) return
    scrollMiniClickStartedOnVideo = event.target instanceof Element &&
      event.target.classList.contains('scrollMiniPointerLayer')
  }

  /**
   * Returns to the full player when a double-click started on the video.
   * @param {MouseEvent} event
   */
  function handleScrollMiniDoubleClick(event) {
    if (scrollMiniClickStartedOnVideo) scrollMiniScrollToTop(event)
  }

  /**
   * Whether a control click is the second click of a double-click on the video,
   * which returns to the full player instead.
   * @param {MouseEvent} [event]
   */
  function isScrollMiniVideoDoubleClick(event) {
    return event?.detail > 1 && scrollMiniClickStartedOnVideo
  }

  function dismissCrossTabMiniPlayer(event) {
    event?.preventDefault()
    event?.stopPropagation()

    if (!scrollMiniPlayerDetached.value && !(usesMobileMiniBar() && watchNavigation?.detached.value)) return

    // Disposal awaits playback cleanup; keep the player hidden while it runs.
    scrollMiniPlayerDismissed.value = true
    if (watchNavigation?.detached.value) {
      watchNavigation.dismiss()
    }
  }

  /**
   * Toggles playback, except for the second click of a double-click on the video.
   * @param {MouseEvent} [event]
   */
  async function scrollMiniTogglePlayPause(event) {
    event?.preventDefault()
    event?.stopPropagation()

    if (isScrollMiniVideoDoubleClick(event)) return

    const videoElement = video.value
    if (!videoElement) return

    if (videoElement.ended || videoElement.paused) {
      if (videoElement.ended) videoElement.currentTime = 0
      try {
        await videoElement.play()
      } catch (error) {
        console.warn('Unable to resume mini player playback:', error)
      }
    } else {
      videoElement.pause()
    }

    syncScrollMiniPlayerState()
    showScrollMiniPlayPause(true)
  }

  /** @param {Event} event */
  function updateScrollMiniVolume(event) {
    const target = event.target
    if (!(target instanceof HTMLInputElement)) return

    showScrollMiniVolume()

    const nextVolume = Number.parseFloat(target.value) / 100
    const videoElement = video.value
    if (!videoElement || Number.isNaN(nextVolume)) return

    videoElement.volume = nextVolume
    videoElement.muted = nextVolume === 0
    scrollMiniVolume.value = nextVolume
    updateScrollMiniVolumeBarFill()
  }

  function toggleScrollMiniMuted() {
    const videoElement = video.value
    if (!videoElement) return

    showScrollMiniVolume()

    if (videoElement.muted || videoElement.volume === 0) {
      // Dragging the slider to 0 also mutes, so unmuting needs an audible volume.
      if (videoElement.volume === 0) videoElement.volume = 1
      videoElement.muted = false
    } else {
      videoElement.muted = true
    }

    syncScrollMiniPlayerState()
  }

  function handleScrollMiniVolumeMouseEnter() {
    if (!scrollMiniPlayerActive.value) return

    showScrollMiniVolume()
    handleScrollMiniPlayPauseMouseEnter()
  }

  function handleScrollMiniVolumeMouseLeave() {
    if (!scrollMiniPlayerActive.value) return
    if (scrollMiniPointerSession?.type === 'volume') return

    scheduleScrollMiniVolumeHide()
  }

  /** @param {PointerEvent} event */
  function handleScrollMiniVolumePointerDown(event) {
    if (!scrollMiniPlayerActive.value) return

    showScrollMiniVolume()
    scrollMiniPointerSession = {
      type: 'volume',
      startX: event.clientX,
      startY: event.clientY,
      startRect: { ...scrollMiniPlayerRect.value },
    }

    window.addEventListener('pointerup', handleScrollMiniVolumePointerUpWindow)
    window.addEventListener('pointercancel', handleScrollMiniVolumePointerUpWindow)
  }

  function handleScrollMiniVolumePointerUpWindow() {
    if (scrollMiniPointerSession?.type === 'volume') {
      scrollMiniPointerSession = null
    }

    window.removeEventListener('pointerup', handleScrollMiniVolumePointerUpWindow)
    window.removeEventListener('pointercancel', handleScrollMiniVolumePointerUpWindow)
    scheduleScrollMiniVolumeHide()
  }

  function endScrollMiniPointerSession() {
    if (scrollMiniPointerSession?.type === 'volume') scheduleScrollMiniVolumeHide()
    if (scrollMiniPointerSession?.type === 'drag') clearScrollMiniPlayerDragOffset()
    if (scrollMiniPointerSession?.type === 'resize') clearScrollMiniPlayerResizePreview()
    scrollMiniPointerSession = null
    releaseScrollMiniPageGesture?.()
    releaseScrollMiniPageGesture = null
    if (scrollMiniDragAspectRatioChanged) {
      scrollMiniDragAspectRatioChanged = false
      updateScrollMiniVideoAspectRatio()
    }
    document.body.classList.remove('scroll-mini-player-grabbing')
    window.removeEventListener('pointerup', handleScrollMiniVolumePointerUpWindow)
    window.removeEventListener('pointercancel', handleScrollMiniVolumePointerUpWindow)
    window.removeEventListener('pointermove', handleScrollMiniPointerMoveWindow)
    window.removeEventListener('pointerup', handleScrollMiniPointerUpWindow)
    window.removeEventListener('pointercancel', handleScrollMiniPointerUpWindow)
  }

  /**
   * Moves the player by the drag with `translate` once per frame. Its `left`
   * and `top` stay where the drag started until it ends: updating them
   * re-rendered the whole player and laid it out, and measuring the view's
   * insets forced another layout, on every pointer move.
   */
  function renderScrollMiniPlayerMove() {
    scrollMiniDragFrame = null
    const session = scrollMiniPointerSession
    if (session?.type !== 'drag' || !session.rect || !container.value) return

    // The resize handle sits in the corner facing the middle of the view. The
    // insets carry the view's width, so this reads no layout.
    const corner = getResizeHandleCorner(session.rect, session.insets)
    if (corner !== scrollMiniResizeCorner.value) scrollMiniResizeCorner.value = corner
    container.value.style.translate = `${session.rect.left - session.startRect.left}px ${session.rect.top - session.startRect.top}px`
  }

  /**
   * Keeps a drag inside the view when the usable area changes during it. The
   * player takes the clamped position and size at once, including a size the
   * smaller view forces, and the drag continues from there.
   */
  function refreshScrollMiniDragBounds() {
    const session = scrollMiniPointerSession
    if (session?.type !== 'drag') return
    session.insets = getViewportInsets()
    const rect = clampScrollMiniPlayerRect(session.rect ?? session.startRect, session.aspectRatio, session.insets)
    clearScrollMiniPlayerDragOffset()
    applyScrollMiniPlayerRect(rect)
    // That also applied any aspect ratio the drag was holding back.
    scrollMiniDragAspectRatioChanged = false
    session.aspectRatio = scrollMiniVideoAspectRatio.value
    session.startRect = { ...scrollMiniPlayerRect.value }
    session.startX = session.pointerX ?? session.startX
    session.startY = session.pointerY ?? session.startY
    session.rect = undefined
  }

  function clearScrollMiniPlayerDragOffset() {
    if (scrollMiniDragFrame !== null) cancelAnimationFrame(scrollMiniDragFrame)
    scrollMiniDragFrame = null
    container.value?.style.removeProperty('translate')
  }

  /** Gives the player the position it was dragged to. */
  function commitScrollMiniPlayerDrag() {
    const session = scrollMiniPointerSession
    if (session?.type !== 'drag') return
    clearScrollMiniPlayerDragOffset()
    if (!session.rect) return
    applyScrollMiniPlayerRect(session.rect)
    // Vue applies the new position on its next update. Write it now as well, so
    // the snap below measures the player where it is drawn.
    const element = container.value
    if (element) {
      element.style.left = `${scrollMiniPlayerRect.value.left}px`
      element.style.top = `${scrollMiniPlayerRect.value.top}px`
    }
  }

  /** @type {number | null} */
  let scrollMiniResizeFrame = null

  /**
   * Previews the resized player with a transform once per frame, from where
   * the resize started. Its rect only changes when the resize ends: updating
   * it re-rendered the whole player and laid it out on every frame.
   */
  function renderScrollMiniPlayerResize() {
    scrollMiniResizeFrame = null
    const session = scrollMiniPointerSession
    if (session?.type !== 'resize' || !session.rect || !container.value) return
    const { rect, startRect } = session
    const scaleX = rect.width / startRect.width
    const scaleY = rect.height / startRect.height
    const style = container.value.style
    style.transformOrigin = 'left top'
    style.transform = `translate(${rect.left - startRect.left}px, ${rect.top - startRect.top}px) scale(${scaleX}, ${scaleY})`
    // The scale also scales the corners. Divide it out, so they keep their size.
    style.borderRadius = `calc(var(--scroll-mini-player-radius) / ${scaleX}) / calc(var(--scroll-mini-player-radius) / ${scaleY})`
  }

  function clearScrollMiniPlayerResizePreview() {
    if (scrollMiniResizeFrame !== null) cancelAnimationFrame(scrollMiniResizeFrame)
    scrollMiniResizeFrame = null
    container.value?.removeAttribute('data-scroll-mini-resizing')
    const style = container.value?.style
    if (!style) return
    style.removeProperty('transform')
    style.removeProperty('transform-origin')
    style.removeProperty('border-radius')
  }

  /** @param {PointerEvent} event */
  function handleScrollMiniPointerMoveWindow(event) {
    if (!scrollMiniPointerSession || !scrollMiniPlayerActive.value) return

    if (scrollMiniPointerSession.type === 'drag') {
      const { startRect, insets, aspectRatio } = scrollMiniPointerSession
      const dx = event.clientX - scrollMiniPointerSession.startX
      const dy = event.clientY - scrollMiniPointerSession.startY
      scrollMiniPointerSession.pointerX = event.clientX
      scrollMiniPointerSession.pointerY = event.clientY

      // The drawn player keeps its size until the drag ends, so clamp with the
      // aspect ratio it had when the drag started.
      scrollMiniPointerSession.rect = clampScrollMiniPlayerRect({
        ...startRect,
        left: startRect.left + dx,
        top: startRect.top + dy,
      }, aspectRatio, insets)
      scrollMiniDragFrame ??= requestAnimationFrame(renderScrollMiniPlayerMove)
      // The handles move with the player, so the video below them stays the same.
      return
    }

    if (scrollMiniPointerSession.type === 'resize' && scrollMiniPointerSession.corner) {
      const { startRect, startX, corner, insets } = scrollMiniPointerSession
      const edgeX = startRect.left + (corner.endsWith('right') ? startRect.width : 0)
      // Preserve the grab offset, including presses inside the larger touch target.
      scrollMiniPointerSession.rect = resizeScrollMiniPlayerFromCorner(
        startRect,
        /** @type {'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'} */ (corner),
        edgeX + event.clientX - startX,
        event.clientY,
        insets,
        scrollMiniVideoAspectRatio.value
      )
      scrollMiniResizeFrame ??= requestAnimationFrame(renderScrollMiniPlayerResize)
    }
  }

  /** @param {PointerEvent} event */
  function handleScrollMiniPointerUpWindow(event) {
    if (!scrollMiniPointerSession) return

    if (scrollMiniPointerSession.type === 'drag') {
      commitScrollMiniPlayerDrag()
      const insets = getViewportInsets()
      const currentRect = scrollMiniPlayerRect.value
      const stashSide = window.matchMedia('(max-width: 767px)').matches
        ? getScrollMiniPlayerStashSide(
            scrollMiniPointerSession.startRect,
            event.clientX - scrollMiniPointerSession.startX,
            getWindowInnerWidth(),
            insets
          )
        : null
      if (stashSide) {
        scrollMiniPlayerRestoreRect = {
          ...snapScrollMiniPlayerToEdge({ ...currentRect, dock: stashSide }, insets),
          ...getScrollMiniVerticalAnchor(currentRect, insets)
        }
        animateScrollMiniPlayerRectChange(() => {
          scrollMiniPlayerStashedSide.value = stashSide
          persistScrollMiniPlayerPosition(scrollMiniPlayerRestoreRect)
          scrollMiniPlayerRect.value = getStashedScrollMiniPlayerRect(
            currentRect,
            stashSide,
            getWindowInnerWidth(),
            insets
          )
        })
        endScrollMiniPointerSession()
        event.preventDefault()
        return
      }

      if (shouldBounceScrollMiniPlayerToEdge(currentRect, insets)) {
        const targetRect = snapScrollMiniPlayerToEdge(currentRect, insets)
        const fromRect = { ...currentRect }

        cancelScrollMiniPlayerBounce()
        const clampedTarget = clampScrollMiniPlayerRect(targetRect, scrollMiniVideoAspectRatio.value)
        applyScrollMiniPlayerRect(clampedTarget, true)
        // The player takes its new position at once and bounces there with
        // `translate`. Moving its `left` and `top` on every frame instead
        // would lay out and render the page, and measure it, each frame.
        const playerContainer = container.value
        if (playerContainer && !isReducedMotionEnabled()) {
          // Samples the clamped path the player used to take frame by frame,
          // so it overshoots only where the viewport leaves room.
          const steps = 30
          const bounce = applyAnimationSpeed(playerContainer.animate(
            Array.from({ length: steps + 1 }, (_, step) => {
              const eased = easeOutBack(step / steps)
              const rect = clampScrollMiniPlayerRect({
                ...fromRect,
                left: fromRect.left + (clampedTarget.left - fromRect.left) * eased,
                top: fromRect.top + (clampedTarget.top - fromRect.top) * eased,
                dock: clampedTarget.dock,
              }, scrollMiniVideoAspectRatio.value)
              return { translate: `${rect.left - clampedTarget.left}px ${rect.top - clampedTarget.top}px` }
            }),
            { duration: BOUNCE_MS }
          ))
          scrollMiniBounceCancel = () => bounce.cancel()
          bounce.finished.then(() => {
            if (scrollMiniBounceCancel !== null) scrollMiniBounceCancel = null
          }, () => {})
        }
      } else {
        applyScrollMiniPlayerRect(snapScrollMiniPlayerToEdge(currentRect, insets), true)
      }
    } else {
      clearScrollMiniPlayerResizePreview()
      const resizedRect = scrollMiniPointerSession.rect ?? scrollMiniPlayerRect.value
      applyScrollMiniPlayerRect(clampScrollMiniPlayerRect(resizedRect, scrollMiniVideoAspectRatio.value), true)
      // Vue applies the new size on its next update. Write it now as well, so
      // the frame without the preview transform already shows it, and the
      // contrast check below samples the player where it is drawn.
      const element = container.value
      if (element) {
        const { left, top, width, height } = scrollMiniPlayerRect.value
        Object.assign(element.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` })
      }
      updateScrollMiniDragHandleContrast()
    }

    endScrollMiniPointerSession()
    event.preventDefault()
  }

  function revealScrollMiniPlayerControls(event) {
    if (!scrollMiniPlayerActive.value) return
    if (!scrollMiniPlayerStashed.value) {
      // Reveal after the tap ends so its click cannot hit the newly visible
      // play/pause button underneath the finger.
      if (event?.type === 'pointerdown') return
      showScrollMiniPlayPause(true)
      return
    }

    event?.preventDefault()
    event?.stopPropagation()
    const restoreRect = scrollMiniPlayerRestoreRect ?? getDefaultScrollMiniPlayerRect()
    animateScrollMiniPlayerRectChange(() => {
      scrollMiniPlayerStashedSide.value = null
      scrollMiniPlayerRestoreRect = null
      applyScrollMiniPlayerRect(restoreRect, true)
    })
    showScrollMiniPlayPause(true)
  }

  /**
   * Keeps the handle's cursor and stops hover effects below the pointer while
   * it leaves the handle, without restyling the whole page, as a cursor rule
   * for every element would at the start and end of each gesture.
   * @param {PointerEvent} event
   */
  function captureScrollMiniPointer(event) {
    try {
      /** @type {Element} */ (event.currentTarget).setPointerCapture(event.pointerId)
    } catch {
      // A pointer that is no longer active cannot be captured.
    }
  }

  /** @param {PointerEvent} event */
  function handleScrollMiniDragPointerDown(event) {
    if (!scrollMiniPlayerActive.value) return

    event.preventDefault()
    event.stopPropagation()
    stopScrollMiniPlayerBounceInPlace()
    // A second pointer replaces a resize or drag, which must not leave its preview behind.
    endScrollMiniPointerSession()

    scrollMiniPointerSession = {
      type: 'drag',
      startX: event.clientX,
      startY: event.clientY,
      startRect: { ...scrollMiniPlayerRect.value },
      insets: getViewportInsets(),
      aspectRatio: scrollMiniVideoAspectRatio.value,
    }

    captureScrollMiniPointer(event)
    releaseScrollMiniPageGesture ??= holdPageGesture()
    document.body.classList.add('scroll-mini-player-grabbing')
    window.addEventListener('pointermove', handleScrollMiniPointerMoveWindow)
    window.addEventListener('pointerup', handleScrollMiniPointerUpWindow)
    window.addEventListener('pointercancel', handleScrollMiniPointerUpWindow)
  }

  /** @param {PointerEvent} event */
  function handleScrollMiniResizePointerDown(event) {
    if (!scrollMiniPlayerActive.value) return

    event.preventDefault()
    event.stopPropagation()
    stopScrollMiniPlayerBounceInPlace()
    endScrollMiniPointerSession()

    const insets = getViewportInsets()
    scrollMiniPointerSession = {
      type: 'resize',
      corner: getResizeHandleCorner(scrollMiniPlayerRect.value, insets),
      insets,
      startX: event.clientX,
      startY: event.clientY,
      startRect: { ...scrollMiniPlayerRect.value },
    }

    captureScrollMiniPointer(event)
    // The preview scales the player, which would scale its controls too.
    container.value?.setAttribute('data-scroll-mini-resizing', '')
    releaseScrollMiniPageGesture ??= holdPageGesture()
    document.body.classList.add('scroll-mini-player-grabbing')
    window.addEventListener('pointermove', handleScrollMiniPointerMoveWindow)
    window.addEventListener('pointerup', handleScrollMiniPointerUpWindow)
    window.addEventListener('pointercancel', handleScrollMiniPointerUpWindow)
  }

  function teardownScrollMiniPlayer() {
    unregisterCrossTabMiniPlayer(crossTabMiniPlayerCandidate)
    miniPlayerLayoutObserver?.disconnect()
    miniPlayerLayoutObserver = null

    if (scrollMiniIntersectionObserver) {
      scrollMiniIntersectionObserver.disconnect()
      scrollMiniIntersectionObserver = null
    }

    clearScrollMiniPlayPauseHideTimeout()

    cancelScrollMiniPlayerBounce()
    cancelScrollMiniPlayerLayoutAnimation()
    cancelPendingScrollMiniScrollFrame()
    cancelScrollMiniPlayerDrag()

    endScrollMiniPointerSession()
    clearScrollMiniVolumeHideTimeout()
    window.removeEventListener('pointerup', handleScrollMiniVolumePointerUpWindow)
    window.removeEventListener('pointercancel', handleScrollMiniVolumePointerUpWindow)
    window.removeEventListener('scroll', handleScrollMiniWindowScroll)
    window.removeEventListener('resize', handleScrollMiniWindowResize)

    if (scrollMiniPlayerActive.value) {
      scrollMiniPlayerActive.value = false
    }
  }

  let unregisterAndroidBackPlayer = null
  onMounted(() => {
    // Take over the mini player of the player this one replaces.
    if (miniPlayerStartPending?.value && !isActiveTab.value) markCrossTabMiniPlayerInactive(crossTabMiniPlayerCandidate)
    const sideNav = document.querySelector('.sideNav')
    const tabBar = document.querySelector('.tabBar')
    if (sideNav || tabBar) {
      miniPlayerLayoutObserver = new ResizeObserver(entries => {
        const target = usesMobileMiniBar() ? sideNav : tabBar
        if (scrollMiniPlayerActive.value && entries.some(entry => entry.target === target)) {
          handleScrollMiniWindowResize()
        }
      })
      if (sideNav) miniPlayerLayoutObserver.observe(sideNav)
      if (tabBar) miniPlayerLayoutObserver.observe(tabBar)
    }
    if (!process.env.IS_ANDROID) return
    window.addEventListener('opentubex:android-pip', handleAndroidPictureInPictureChange)
    window.addEventListener('opentubex:android-pip-restored', handleAndroidPictureInPictureRestored)
    if (!tabId) return
    unregisterAndroidBackPlayer = registerAndroidBackPlayer(tabId, {
      begin: () => {
        // Match normal Back's retention policy and destination. A previous
        // Watch entry, fullscreen, or PiP cannot dock here. Paused and loading
        // players use the same retained component as playing videos.
        const tab = store.getters.getTabById(tabId)
        return isActiveTab.value && !watchNavigation?.detached.value &&
          store.getters.getKeepPlayingOnNavigation &&
          Boolean(getPreviousBrowsingRoute(tab)) &&
          !isReducedMotionEnabled() && beginScrollMiniPlayerDrag()
      },
      update: updateScrollMiniPlayerBackProgress,
      finish: commit => {
        if (!isActiveTab.value || playerSuspended.value ||
          !store.getters.getKeepPlayingOnNavigation || watchNavigation?.detached.value) {
          cancelScrollMiniPlayerDrag()
          return Promise.resolve()
        }
        return finishScrollMiniPlayerDrag(commit)
      },
      cancel: cancelScrollMiniPlayerDrag,
    })
  })
  onBeforeUnmount(() => {
    if (scheduledUpdateFrame !== null) cancelAnimationFrame(scheduledUpdateFrame)
    unregisterAndroidBackPlayer?.()
    window.removeEventListener('opentubex:android-pip', handleAndroidPictureInPictureChange)
    window.removeEventListener('opentubex:android-pip-restored', handleAndroidPictureInPictureRestored)
  })

  watch(scrollMiniVolumePercent, updateScrollMiniVolumeBarFill)
  watch([scrollMiniPlayPauseVisible, scrollMiniPlayerStashed], ([visible, stashed]) => {
    if (visible && !stashed) nextTick(() => updateScrollMiniDragHandleContrast())
  })

  watch(() => props.videoId, () => {
    lastKnownInlinePlayerHeight = 0
    mobileMiniBarProgress.value = 0
    mobileMiniBarHasSeekRange.value = false

    if (scrollMiniPlayerActive.value) {
      deactivateScrollMiniPlayer()
    }
  })

  watch([isActiveTab, playerSuspended], ([active, suspended]) => {
    if (active || suspended) dockOrigin = null
    if (inlineDrag && !inlineDrag.finishing && (!active || suspended)) cancelScrollMiniPlayerDrag()
    if (suspended) {
      unregisterCrossTabMiniPlayer(crossTabMiniPlayerCandidate)
      deactivateScrollMiniPlayer()
      return
    }
    if (scrollMiniPlayerActive.value && !inlineDrag) {
      // A tab switch can change modes without deactivating the mini player.
      // Cancel unfinished gestures so they cannot overwrite the new mode's position.
      cancelScrollMiniPlayerBounce()
      cancelScrollMiniPlayerLayoutAnimation()
      endScrollMiniPointerSession()
      scrollMiniPlayerStashedSide.value = null
      scrollMiniPlayerRestoreRect = null
      restoreScrollMiniPlayerPosition()
    }

    if (active) {
      scrollMiniPlayerDismissed.value = false
      markCrossTabMiniPlayerActive(crossTabMiniPlayerCandidate)
    } else {
      markCrossTabMiniPlayerInactive(crossTabMiniPlayerCandidate)
    }

    nextTick(() => updateScrollMiniPlayer({ animateActivation: false }))
  }, { flush: 'sync' })

  watch(
    () => store.getters.getScrollMiniPlayerSavedRect,
    value => setSavedScrollMiniPlayerRect(parseScrollMiniPlayerSavedRect(value), 'scroll'),
    { immediate: true }
  )
  watch(
    () => store.getters.getCrossTabMiniPlayerSavedRect,
    value => setSavedScrollMiniPlayerRect(parseScrollMiniPlayerSavedRect(value), 'tab'),
    { immediate: true }
  )

  watch(mobileMiniBarHeight, () => nextTick(handleScrollMiniWindowResize))
  watch(keepPlayerVisibleOnScroll, () => updateScrollMiniPlayer())

  // The pinned player covers the top of the page, so the page scrollbar starts below it.
  let pinnedAreaObservers = []
  /** @type {(() => void) | null} */
  let updatePinnedArea = null
  /** @type {Element | null} */
  let pinnedLayout = null
  function releasePinnedArea() {
    for (const observer of pinnedAreaObservers) observer.disconnect()
    pinnedAreaObservers = []
    updatePinnedArea = null
    if (pinnedLayout) markPinnedLayout(pinnedLayout, container, false)
    pinnedLayout = null
    if (pageScrollbarStartOwner !== container) return
    pageScrollbarStartOwner = null
    setPageScrollbarStart(0)
  }
  function setPageScrollbarStart(blockEnd) {
    if (blockEnd === pageScrollbarBlockEnd) return
    pageScrollbarBlockEnd = blockEnd
    if (blockEnd === 0) {
      document.documentElement.style.removeProperty('--pinned-player-block-end')
    } else {
      document.documentElement.style.setProperty('--pinned-player-block-end', `${blockEnd}px`)
    }
  }
  watch(scrollPinnedPlayer, pinned => {
    releasePinnedArea()
    const area = pinned ? container.value?.closest('.videoArea') : null
    if (!area) return
    pageScrollbarStartOwner = container
    pinnedLayout = area.closest('.videoLayout')
    if (pinnedLayout) markPinnedLayout(pinnedLayout, container, true)
    const update = () => {
      // Wide layouts keep the player in the page and dock it instead.
      const style = getComputedStyle(area)
      setPageScrollbarStart(style.position === 'sticky'
        ? parseFloat(style.insetBlockStart) + area.getBoundingClientRect().height
        : 0)
    }
    const resizeObserver = new ResizeObserver(update)
    resizeObserver.observe(area)
    // Opening a sidebar panel in theatre mode stops the pinning without resizing the player.
    const layoutObserver = new MutationObserver(update)
    if (pinnedLayout) layoutObserver.observe(pinnedLayout, { attributes: true, attributeFilter: ['class'] })
    pinnedAreaObservers = [resizeObserver, layoutObserver]
    updatePinnedArea = update
  }, { flush: 'post' })
  onBeforeUnmount(releasePinnedArea)
  watch(() => watchNavigation?.detached.value, detached => {
    if (detached) fullWindowEnabled.value = false
  }, { flush: 'sync' })
  watch(scrollMiniPlayerOnAllTabs, () => updateScrollMiniPlayer())
  // The presented tab yields to another tab's floating player, and may dock
  // again once that player is released or hidden.
  watch(hasVisibleCrossTabMiniPlayer, () => {
    if (isActiveTab.value) updateScrollMiniPlayer()
  })
  watch(autoPictureInPictureOnTabChange, () => updateScrollMiniPlayer())
  // Measure the player once it has left or entered full window. Leaving
  // rotation fullscreen closes its popover first, and the still fixed full
  // window player would measure as tall as the whole page.
  watch(fullWindowEnabled, () => {
    refreshCrossTabMiniPlayer(crossTabMiniPlayerCandidate)
    updateScrollMiniPlayer()
  }, { flush: 'post' })

  // Toggling or resizing the vertical tab bar changes the usable area without
  // firing a window resize, so re-dock explicitly (after the DOM updates, so the
  // rail's new bounds are measurable).
  // Turning the floating navigation bar on or off moves the bar too, and the
  // TV screen margin changes the insets the player keeps clear of.
  watch(
    () => [store.getters.getShownTabBarPosition, store.getters.getVerticalTabBarWidth, store.getters.getFloatingNavigationBar, store.getters.getTvScreenMargin],
    () => {
      nextTick(() => {
        resnapScrollMiniPlayerToEdge()
        // The pinned player moves with the tab bar without changing its size
        updatePinnedArea?.()
      })
    }
  )

  // The bar is as wide as the floating navigation pill, which changes width
  // with its destinations.
  let floatingPillObserver = null
  function stopObservingFloatingPill() {
    floatingPillObserver?.disconnect()
    floatingPillObserver = null
  }
  const observeFloatingPill = computed(() => scrollMiniPlayerActive.value && mobileMiniBar.value &&
    store.getters.getFloatingNavigationBar)
  watch(observeFloatingPill, (observe) => {
    stopObservingFloatingPill()
    if (!observe) return
    // Observe the navigation's list in any layout, so it is watched after a
    // rotation into the phone layout too. That rotation resizes the window,
    // which re-docks the bar already.
    nextTick(() => {
      const pill = observeFloatingPill.value && !floatingPillObserver && document.querySelector('.app > .sideNav > .inner')
      if (!pill) return
      let pillWidth = null
      floatingPillObserver = new ResizeObserver(([entry]) => {
        const width = entry.contentRect.width
        // The first call reports the width the bar was placed with, and a
        // hidden pill measures 0 wide.
        if (width === 0 || width === pillWidth) return
        const previous = pillWidth
        pillWidth = width
        if (previous !== null) resnapScrollMiniPlayerToEdge()
      })
      floatingPillObserver.observe(pill)
    })
  })
  onBeforeUnmount(stopObservingFloatingPill)

  return {
    scrollMiniPlayerDragStyle,
    mobileMiniBar,
    phoneMiniPlayerControls,
    mobileMiniBarSingleRow,
    mobileMiniBarCanDismiss,
    mobileMiniBarOverlay,
    mobileMiniBarOverlayStyle,
    mobileMiniBarProgress,
    mobileMiniBarHasSeekRange,
    updateMobileMiniBarProgress,
    beginScrollMiniPlayerDrag,
    moveScrollMiniPlayerDrag,
    getScrollMiniPlayerDragDistance,
    finishScrollMiniPlayerDrag,
    cancelScrollMiniPlayerDrag,
    deactivateScrollMiniPlayer,
    dismissCrossTabMiniPlayer,
    handleFullscreenButtonClick,
    handleScrollMiniControlsPointerMove,
    handleScrollMiniDragPointerDown,
    handleScrollMiniPlayerEnter,
    handleScrollMiniPlayerLeave,
    handleScrollMiniPlayPauseMouseEnter,
    handleScrollMiniResizePointerDown,
    handleScrollMiniVolumeMouseEnter,
    handleScrollMiniVolumeMouseLeave,
    handleScrollMiniVolumePointerDown,
    handleScrollMiniWindowResize,
    handleScrollMiniWindowScroll,
    rememberDockOrigin,
    rememberInlinePlayerLayoutHeight,
    scheduleScrollMiniPlayerUpdate,
    repairScrollMiniPlaceholderHeight,
    scrollMiniAnchor,
    scrollMiniDragHandleOnLightBg,
    scrollMiniIsPaused,
    scrollMiniPlaceholder,
    scrollMiniPlaceholderHeight,
    scrollMiniPlayerActive,
    scrollMiniPlayerAnimating,
    scrollMiniPlayerDetached,
    scrollMiniPlayerDismissed,
    scrollMiniPlayerStyle,
    scrollMiniPlayerStashed,
    scrollMiniPlayerStashedSide,
    scrollPinnedPlayer,
    scrollMiniPlayPauseVisible,
    scrollMiniResizeCorner,
    scrollMiniResizeHandleOnLightBg,
    scrollMiniScrollToTop,
    restoreInlinePlayer,
    restoreScrollMiniPlayerFromTap,
    scrollMiniTogglePlayPause,
    trackScrollMiniClick,
    isScrollMiniVideoDoubleClick,
    handleScrollMiniDoubleClick,
    revealScrollMiniPlayerControls,
    scrollMiniVolume,
    scrollMiniVolumeExpanded,
    scrollMiniVolumeIcon,
    scrollMiniVolumePercent,
    scrollMiniVolumeTrack,
    setupScrollMiniIntersectionObserver,
    showScrollMiniPlayPause,
    suppressScrollMiniPlayPausePointerReveal,
    teardownScrollMiniPlayer,
    togglePlayerFullScreen,
    updateScrollMiniDragHandleContrast,
    updateScrollMiniPlayer,
    updateScrollMiniVideoAspectRatio,
    toggleScrollMiniMuted,
    updateScrollMiniVolume,
  }
}
