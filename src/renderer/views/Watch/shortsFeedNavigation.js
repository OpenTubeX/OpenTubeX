// @ts-check
import { markRaw, nextTick, reactive } from 'vue'
import { applyAnimationSpeed } from '../../helpers/animationSpeed.js'
import { isReducedMotionEnabled } from '../../helpers/reducedMotion.js'
import { isContainedBoundaryEvent } from '../../helpers/scrollSpeed.js'

const EXPANDED_PLAYER_SELECTOR = '.ftVideoPlayer:is(.fullWindow, :fullscreen)'
// The channel's settings scroll on their own. They only sit in the viewport in fullscreen.
const CHANNEL_SETTINGS_SELECTOR = '.profileDropdown'
const PANEL_SELECTOR = `.shortsCommentsPanel, .shortsAuxPanel, ${CHANNEL_SETTINGS_SELECTOR}`
// Unlike menus, the control bar passes on the wheel. Quick playback speeds that
// overflow keep it themselves.
const WHEEL_PANEL_SELECTOR = `${PANEL_SELECTOR}, ` +
  '.shaka-no-propagation:not(.shaka-bottom-controls, .shaka-controls-button-panel *)'

/**
 * Closed menus stay in the document without a layout box.
 * @param {HTMLElement} viewport
 */
function hasOpenMenu(viewport) {
  return Array.from(viewport.querySelectorAll('[role="menu"]')).some(menu => menu.getClientRects().length > 0)
}

/**
 * Moves through a feed of Shorts with swipes, the mouse wheel, the keyboard
 * and document scrolling, and previews the next Short while it loads. It owns
 * its gesture state and global listeners; the watch page decides which feed
 * and position apply and opens the chosen Short.
 * @param {object} options
 * @param {() => boolean} options.isActive Whether the page shows a Shorts feed
 * @param {() => { videoId: string }[]} options.getFeed
 * @param {() => number} options.getIndex The current Short's position in the feed, or -1
 * @param {() => boolean} options.isPresented Whether the page is visible in its tab
 * @param {() => boolean} options.isTabSelected Whether its logical tab is the selected one
 * @param {() => boolean} options.isPanelOpen Whether comments or another panel covers the Short
 * @param {(short: { videoId: string }) => string} options.getThumbnailUrl
 * @param {() => HTMLElement} options.getViewport The element that swipes move
 * @param {(short: { videoId: string }) => void} options.openShort Opens a neighboring Short
 * @param {() => () => void} options.holdGesture Marks a swipe as a running page
 *   gesture until its settling animation ends, see holdPageGesture()
 */
export function createShortsFeedNavigation({
  isActive,
  getFeed,
  getIndex,
  isPresented,
  isTabSelected,
  isPanelOpen,
  getThumbnailUrl,
  getViewport,
  openShort,
  holdGesture,
}) {
  /** Rendered by the watch page */
  const state = reactive({
    /** @type {{ id: number, x: number, y: number, dragging: boolean } | null} */
    pointer: null,
    /** An expanded player that the swipe moves instead of the page's viewport */
    /** @type {Element | null} */
    presentationTarget: null,
    height: 0,
    direction: 0,
    /** Thumbnail of the Short a swipe reveals */
    preview: '',
    settling: false,
    /** Thumbnail shown while the next Short loads, and the direction it came from */
    transitionPreview: '',
    transitionDirection: 0,
  })
  /** @type {Animation[]} */
  let animations = []
  /**
   * How far the swipe moved the Short. The surfaces follow it imperatively,
   * once per frame, so a swipe neither renders the watch page nor restyles the
   * player's subtree on each pointer event.
   */
  let offset = 0
  let offsetFrame = 0
  /** @type {Set<HTMLElement>} */
  const movedSurfaces = new Set()
  /** @type {(() => void) | null} */
  let releasePageGesture = null
  let suppressClick = false
  let lockedUntil = 0
  let lastWindowScrollY = window.scrollY
  let scrollResetPending = false

  /** @param {number} offset */
  const neighbor = offset => getFeed()[getIndex() + offset]

  /**
   * @param {number} offset 1 for the next Short, -1 for the previous one
   * @returns {boolean} whether the neighboring Short opens
   */
  function navigate(offset) {
    if (!isActive() || state.settling || Date.now() < lockedUntil) {
      return false
    }

    const target = neighbor(offset)
    if (!target) {
      return false
    }

    state.transitionDirection = Math.sign(offset)
    state.transitionPreview = getThumbnailUrl(target)
    lockedUntil = Date.now() + 300
    openShort(target)
    return true
  }

  /** The loading Short replaced the transition preview. */
  function finishTransition() {
    state.transitionPreview = ''
    state.transitionDirection = 0
  }

  function handleWindowScroll() {
    const scrollY = window.scrollY

    if (!isActive() || !isPresented() || !isTabSelected()) {
      lastWindowScrollY = scrollY
      return
    }

    if (scrollResetPending) {
      scrollResetPending = false
      // Another movement can arrive before the reset's own scroll event;
      // measure it from the top the reset moved to.
      lastWindowScrollY = 0
      if (scrollY === 0) {
        return
      }
    }

    // A fullscreen or full window player hides the page and its scrollbar,
    // so the document only scrolls when the browser brings a focused or
    // clicked control in the player's overlay into view. The browser does the
    // same for an item of an open menu, such as the player's overflow menu.
    // The wheel over the channel's settings scrolls the document at their end.
    const viewport = getViewport()
    if (viewport?.querySelector(EXPANDED_PLAYER_SELECTOR) || (viewport && hasOpenMenu(viewport)) ||
      document.querySelector(CHANNEL_SETTINGS_SELECTOR)) {
      lastWindowScrollY = scrollY
      resetDocumentScroll()
      return
    }

    if (Math.abs(scrollY - lastWindowScrollY) < 4) {
      lastWindowScrollY = scrollY
      return
    }

    const movedDown = scrollY > lastWindowScrollY
    lastWindowScrollY = scrollY

    // The document starts at its upper boundary, so native document
    // scrolling can only intentionally advance the feed. A decrease is our
    // own reset or tab scroll restoration; wheel, touch, and keyboard input
    // handle navigation to the previous Short directly.
    if (!movedDown) {
      return
    }

    navigate(1)

    // The short preview deliberately gives the document a small scroll range
    // so the page scrollbar and middle-button autoscroll can navigate. Reset
    // it after interpreting the movement; otherwise the next movement at the
    // end of the range cannot emit another scroll event.
    resetDocumentScroll()
  }

  function resetDocumentScroll() {
    if (window.scrollY !== 0) {
      scrollResetPending = true
      window.scrollTo({ top: 0 })
    }
  }

  /**
   * A scroll behind a full window player can report itself only after the
   * player left, when it would count as a movement.
   */
  function discardCoveredScroll() {
    if (isActive() && isPresented() && isTabSelected()) resetDocumentScroll()
  }

  /** Tab scroll restoration on activation must not count as a scroll. */
  function resumeScrollTracking() {
    if (!isActive()) return
    scrollResetPending = false
    lastWindowScrollY = window.scrollY
    requestAnimationFrame(() => {
      if (isPresented()) {
        lastWindowScrollY = window.scrollY
      }
    })
  }

  /** @param {Event} event */
  function isPanelEvent(event) {
    return Boolean(/** @type {Element | null} */ (event.target)?.closest?.(
      `${PANEL_SELECTOR}, .shaka-no-propagation`
    ))
  }

  /**
   * The compact action rail and long errors scroll on their own; they take the
   * wheel until they reach their end in its direction.
   * @param {WheelEvent} event
   */
  function isNestedScroll(event) {
    const scroller = /** @type {Element | null} */ (event.target)?.closest?.('.shortsActionRail, .errorContainer')
    if (!scroller) return false
    return event.deltaY > 0
      ? scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 1
      : scroller.scrollTop > 0
  }

  /** @param {WheelEvent} event */
  function handleWheel(event) {
    const target = /** @type {Element | null} */ (event.target)
    if (
      !isActive() ||
      // Something already used it, such as the player to change the playback speed.
      (event.defaultPrevented && !isContainedBoundaryEvent(event)) ||
      target?.closest?.(WHEEL_PANEL_SELECTOR) ||
      isNestedScroll(event) ||
      Math.abs(event.deltaY) < 20
    ) {
      return
    }

    event.preventDefault()
    navigate(event.deltaY > 0 ? 1 : -1)
  }

  /** @param {PointerEvent} event */
  function handlePointerDown(event) {
    suppressClick = false
    const target = /** @type {Element | null} */ (event.target)
    if (
      isActive() &&
      !state.settling &&
      Date.now() >= lockedUntil &&
      !isPanelOpen() &&
      !isPanelEvent(event) &&
      !target?.closest?.('button, a, input, [role="slider"]') &&
      event.pointerType === 'touch' &&
      event.isPrimary
    ) {
      const presentationTarget = target?.closest?.(EXPANDED_PLAYER_SELECTOR) ?? null
      state.presentationTarget = presentationTarget ? markRaw(presentationTarget) : null
      state.height = (presentationTarget ?? getViewport()).getBoundingClientRect().height
      state.pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, dragging: false }
    }
  }

  /** @param {PointerEvent} event */
  function handlePointerMove(event) {
    const pointer = state.pointer
    if (!pointer || pointer.id !== event.pointerId) return

    const distance = event.clientY - pointer.y
    if (!pointer.dragging) {
      if (Math.max(Math.abs(distance), Math.abs(event.clientX - pointer.x)) < 8) return
      if (Math.abs(event.clientX - pointer.x) > Math.abs(distance)) {
        resetSwipe()
        return
      }
      pointer.dragging = true
      releasePageGesture ??= holdGesture()
      const surface = /** @type {Element} */ (event.currentTarget)
      surface.setPointerCapture(event.pointerId)
    }

    event.preventDefault()
    suppressClick = true
    const direction = distance < 0 ? 1 : -1
    const target = neighbor(direction)
    if (direction !== state.direction) {
      state.direction = direction
      state.preview = target ? getThumbnailUrl(target) : ''
    }
    offset = target
      ? Math.max(-state.height, Math.min(state.height, distance))
      : distance / (1 + Math.abs(distance) / 60)
    // A new swipe preview renders before the frame, so it starts in place.
    offsetFrame ||= requestAnimationFrame(() => {
      offsetFrame = 0
      moveSurfaces(offset)
    })
  }

  /**
   * The Short and the swipe preview, or the contents of an expanded player
   * that the swipe moves instead.
   * @returns {HTMLElement[]}
   */
  function getSurfaces() {
    const presentationTarget = state.presentationTarget
    return /** @type {HTMLElement[]} */ (presentationTarget
      ? [...presentationTarget.children]
      : [...getViewport().querySelectorAll(':scope > .videoPlayer, :scope > .shortsSwipePreview')])
  }

  /** @param {Element} element */
  const surfaceOffset = element => element.classList.contains('shortsSwipePreview') ? state.direction * state.height : 0

  /** @param {number} position */
  function moveSurfaces(position) {
    for (const element of getSurfaces()) {
      element.style.translate = `0 ${position + surfaceOffset(element)}px`
      movedSurfaces.add(element)
    }
  }

  /**
   * Moves surfaces that a render added or replaced during a swipe, such as the
   * player replacing the loading skeleton, to the swipe's position.
   */
  function followSwipe() {
    if (!state.pointer?.dragging || animations.length > 0 || offsetFrame) return
    offsetFrame = requestAnimationFrame(() => {
      offsetFrame = 0
      if (state.pointer?.dragging && animations.length === 0) moveSurfaces(offset)
    })
  }

  /** @param {PointerEvent} event */
  function handlePointerUp(event) {
    const pointer = state.pointer
    if (!pointer || pointer.id !== event.pointerId) return
    if (!pointer.dragging) {
      resetSwipe()
      return
    }
    handlePointerMove(event)
    state.pointer = null
    event.preventDefault()
    event.stopPropagation()
    settleSwipe(Boolean(neighbor(state.direction)) && Math.abs(event.clientY - pointer.y) >= 50)
  }

  /** @param {PointerEvent} event */
  function handlePointerCancel(event) {
    // Claiming a touch releases its implicit capture on the player surface.
    if (event.type === 'lostpointercapture' && event.target !== event.currentTarget) return
    if (state.pointer?.id !== event.pointerId) return
    state.pointer = null
    settleSwipe(false)
  }

  /** @param {MouseEvent} event */
  function handleClick(event) {
    if (suppressClick && event.detail > 0) {
      event.preventDefault()
      event.stopPropagation()
      suppressClick = false
    }
  }

  /** @param {boolean} navigateAfterwards */
  async function settleSwipe(navigateAfterwards) {
    const direction = state.direction
    const from = offset
    const to = navigateAfterwards ? -direction * state.height : 0
    const reducedMotion = isReducedMotionEnabled()
    state.settling = true
    offset = to
    cancelAnimationFrame(offsetFrame)
    offsetFrame = 0
    /** @type {Animation[]} */
    const settling = []
    animations = settling
    // The last pointer event can reveal a new preview.
    await nextTick()
    if (animations !== settling) return
    // The surfaces keep the end position until the swipe resets.
    moveSurfaces(to)
    // An expanded player's contents move, keeping its container stationary,
    // including the browser's fullscreen top layer.
    settling.push(...getSurfaces().map(element => applyAnimationSpeed(element.animate([
      { translate: `0 ${from + surfaceOffset(element)}px` },
      { translate: `0 ${to + surfaceOffset(element)}px` }
    ], { duration: reducedMotion ? 0 : 220, easing: 'cubic-bezier(0.2, 0, 0, 1)' }))))
    try {
      await Promise.all(settling.map(animation => animation.finished))
    } catch {
      return // Resize, tab changes, and navigation cancel the old gesture.
    }
    if (animations !== settling) return
    resetSwipe()
    if (navigateAfterwards) {
      navigate(direction)
      state.transitionDirection = 0
    }
  }

  /** Cancels a swipe in progress, for example after a resize or navigation. */
  function resetSwipe() {
    animations.forEach(animation => animation.cancel())
    animations = []
    cancelAnimationFrame(offsetFrame)
    offsetFrame = 0
    movedSurfaces.forEach(element => { element.style.translate = '' })
    movedSurfaces.clear()
    releasePageGesture?.()
    releasePageGesture = null
    state.presentationTarget = null
    state.pointer = null
    offset = 0
    state.direction = 0
    state.preview = ''
    state.settling = false
  }

  /** @param {KeyboardEvent} event */
  function handleKeydown(event) {
    const target = /** @type {HTMLElement | null} */ (event.target)
    if (
      !isActive() ||
      !isPresented() ||
      isPanelOpen() ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      ['INPUT', 'SELECT', 'TEXTAREA'].includes(target?.tagName ?? '') ||
      target?.isContentEditable ||
      target?.closest?.(`[role="dialog"], [role="menu"], ${CHANNEL_SETTINGS_SELECTOR}`)
    ) {
      return
    }

    if (event.key === 'ArrowDown' || event.key === 'PageDown') {
      event.preventDefault()
      navigate(1)
    } else if (event.key === 'ArrowUp' || event.key === 'PageUp') {
      event.preventDefault()
      navigate(-1)
    }
  }

  function addListeners() {
    document.addEventListener('keydown', handleKeydown, true)
    window.addEventListener('scroll', handleWindowScroll, { passive: true })
  }

  function removeListeners() {
    document.removeEventListener('keydown', handleKeydown, true)
    window.removeEventListener('scroll', handleWindowScroll)
  }

  return markRaw({
    state,
    navigate,
    finishTransition,
    resetSwipe,
    followSwipe,
    discardCoveredScroll,
    resumeScrollTracking,
    addListeners,
    removeListeners,
    handleWheel,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handlePointerCancel,
    handleClick,
    /** How far the current swipe moved the Short */
    get offset() {
      return offset
    },
    /** Navigation waits until this time, so one gesture moves one Short */
    get lockedUntil() {
      return lockedUntil
    },
    set lockedUntil(value) {
      lockedUntil = value
    },
    /** Whether the next scroll event is the feed resetting the document */
    get scrollResetPending() {
      return scrollResetPending
    },
  })
}
