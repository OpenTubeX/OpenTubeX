import { inject, nextTick, onBeforeUnmount, onMounted, ref, toValue, watch } from 'vue'

import { isAppHidden } from '../helpers/appVisibility'
import { isRendered } from '../helpers/rendered'
import { clampOverlayScrollTop, restoreOverlayScrollTop, scrollOverlayToEnd } from '../helpers/overlayScrollbars'
import { tabPresentedKey } from '../tabs/TabContext'

/** Keep the live edge light while retaining a larger, bounded read-back window. */
export const MAX_LIVE_CHAT_ROWS = 150
const MAX_LIVE_CHAT_READBACK_ROWS = 500
/** Coalesce busy chat bursts into ~8 DOM updates/sec while keeping quiet chats next-frame instant. */
const LIVE_CHAT_BATCH_INTERVAL_MS = 120
/** Pace offscreen read-back updates more gently while the user reads older messages. */
const LIVE_CHAT_READBACK_BATCH_INTERVAL_MS = 500
/** Coalesce the repeated viewport resizes produced by stacked dock transitions. */
const VIEWPORT_RESIZE_SETTLE_MS = 50
/** Keys that scroll toward older messages, which leave the live edge */
const SCROLL_UP_KEYS = new Set(['ArrowUp', 'PageUp', 'Home'])

/**
 * @typedef {object} ReadbackTrimRestore
 * @property {HTMLElement} viewport
 * @property {HTMLElement} contentElement
 * @property {number} previousScrollTop
 * @property {HTMLElement|null} anchorElement
 * @property {number} anchorOffset
 */

/**
 * The list machinery of a live chat: it queues incoming messages and delivers
 * them in paced batches while the chat shows, follows the live edge until the
 * user scrolls toward older messages, and keeps the read-back position when old
 * rows are trimmed. The rows stay with the component, which delivers each batch
 * and trims to `limit`.
 *
 * @param {object} options
 * @param {import('vue').MaybeRefOrGetter<HTMLElement | null | undefined>} options.scroller the themed message scroller
 * @param {import('vue').MaybeRefOrGetter<HTMLElement | null | undefined>} options.content the list inside it, one child per message
 * @param {import('vue').MaybeRefOrGetter<HTMLElement | null | undefined>} [options.visibilityElement] pauses delivery
 *   while it isn't rendered; defaults to the scroller
 * @param {(batch: any[]) => void} options.deliver adds queued messages to the list
 * @param {() => void} [options.trimToLiveEdge] trims the list to `MAX_LIVE_CHAT_ROWS` once the user returns to
 *   the live edge with nothing queued, which would trim it otherwise
 * @param {() => void} [options.onUserScroll] runs on user input that scrolls toward older messages
 */
export function useLiveChatList({ scroller, content, visibilityElement = scroller, deliver, trimToLiveEdge, onUserScroll }) {
  const isTabPresented = inject(tabPresentedKey, null)
  const showScrollToBottom = ref(false)

  let stopped = false
  let stayAtEnd = true
  /** Whether the user is dragging the scrollbar thumb or panning by touch */
  let scrollHeld = false
  /** The scroll offset if the held viewport last stopped at the end, before newer messages extended the list */
  let heldEndTop = Infinity
  /** @type {number | null} */
  let releaseFrame = null
  /** @type {any[]} */
  let pending = []
  /** @type {number | null} */
  let flushFrame = null
  /** @type {ReturnType<typeof setTimeout> | null} */
  let flushTimer = null
  let lastFlushAt = 0
  /** @type {number | null} */
  let scrollSyncFrame = null
  /** @type {ReadbackTrimRestore | null} */
  let pendingTrimRestore = null

  /** Whether the chat itself is hidden, as in a background tab or app */
  function isChatHidden() {
    const element = toValue(visibilityElement)
    return element != null && (!isRendered(element) || isAppHidden())
  }

  function flush() {
    flushFrame = null
    if (stopped || pending.length === 0 || isChatHidden()) return
    lastFlushAt = performance.now()
    const batch = pending
    pending = []
    deliver(batch)
  }

  /**
   * @param {boolean} [immediate] skips the pacing, for the user's own messages and returning to the live edge
   */
  function scheduleFlush(immediate = false) {
    if (stopped || pending.length === 0 || isChatHidden()) return
    if (immediate && flushTimer !== null) {
      clearTimeout(flushTimer)
      flushTimer = null
    }
    if (flushFrame !== null || flushTimer !== null) return
    const interval = stayAtEnd ? LIVE_CHAT_BATCH_INTERVAL_MS : LIVE_CHAT_READBACK_BATCH_INTERVAL_MS
    const remaining = immediate ? 0 : interval - (performance.now() - lastFlushAt)
    if (remaining <= 0) {
      flushFrame = requestAnimationFrame(flush)
    } else {
      flushTimer = setTimeout(() => {
        flushTimer = null
        if (!stopped && flushFrame === null && pending.length > 0 && !isChatHidden()) {
          flushFrame = requestAnimationFrame(flush)
        }
      }, remaining)
    }
  }

  /**
   * @param {any} message
   * @param {boolean} [immediate]
   */
  function queue(message, immediate = false) {
    pending.push(message)
    // Frames stop while hidden, so drop what the list would drop.
    const cap = stayAtEnd ? MAX_LIVE_CHAT_ROWS : MAX_LIVE_CHAT_READBACK_ROWS
    if (pending.length > 2 * cap) pending = pending.slice(-cap)
    scheduleFlush(immediate)
  }

  /** Drops the queued messages, as when the list is cleared */
  function clear() {
    pending = []
    pendingTrimRestore = null
    if (flushFrame !== null) cancelAnimationFrame(flushFrame)
    if (flushTimer !== null) clearTimeout(flushTimer)
    flushFrame = null
    flushTimer = null
  }

  /**
   * Runs `update`, which removes `removeCount` rows from the start of the list.
   * While the user reads back, the first surviving row anchors the scroll
   * position, so removing its predecessors does not make the visible
   * conversation jump.
   * @param {number} removeCount
   * @param {() => void} update
   */
  function keepScrollAnchor(removeCount, update) {
    const viewport = toValue(scroller)
    const contentElement = toValue(content)
    const restore = !stayAtEnd && removeCount > 0 && viewport && contentElement &&
      captureTrimRestore(viewport, contentElement, removeCount)
    update()
    // After the update, so the restore waits for the render it queued.
    if (restore) nextTick(applyTrimRestore)
  }

  /**
   * Records the first surviving row's position before Vue removes the trimmed
   * nodes. Returns true when `applyTrimRestore` still needs to be scheduled.
   * @param {HTMLElement} viewport
   * @param {HTMLElement} contentElement
   * @param {number} removeCount
   * @returns {boolean}
   */
  function captureTrimRestore(viewport, contentElement, removeCount) {
    let restore = pendingTrimRestore
    if (restore === null || restore.viewport !== viewport) {
      const anchorElement = /** @type {HTMLElement | null} */ (contentElement.children[removeCount] ?? null)
      restore = {
        viewport,
        contentElement,
        previousScrollTop: viewport.scrollTop,
        anchorElement,
        anchorOffset: anchorElement?.offsetTop ?? 0
      }
      pendingTrimRestore = restore
      return true
    }

    // Trims before the next render shift the anchor along the old nodes.
    const currentIndex = restore.anchorElement
      ? Array.prototype.indexOf.call(contentElement.children, restore.anchorElement)
      : -1
    const nextAnchor = /** @type {HTMLElement | null} */ (
      currentIndex >= 0 ? contentElement.children[currentIndex + removeCount] ?? null : null
    )
    restore.previousScrollTop = viewport.scrollTop
    restore.anchorElement = nextAnchor
    restore.anchorOffset = nextAnchor?.offsetTop ?? 0
    return false
  }

  function applyTrimRestore() {
    const restore = pendingTrimRestore
    pendingTrimRestore = null
    if (restore === null || stopped || toValue(scroller) !== restore.viewport) return
    const nextScrollTop = restore.anchorElement === null || !restore.anchorElement.isConnected
      ? restore.previousScrollTop
      : restore.previousScrollTop + restore.anchorElement.offsetTop - restore.anchorOffset
    restoreOverlayScrollTop(restore.viewport, Math.max(0, nextScrollTop), restore.contentElement)
    // The trim moved the end that the user holds along with the rows.
    if (!hasLeftHeldEnd(restore.previousScrollTop)) heldEndTop = restore.viewport.scrollTop
  }

  /**
   * Follows new messages again, showing those that waited and trimming the
   * read-back window. The caller scrolls to the end.
   */
  function returnToLiveEdge() {
    const returning = !stayAtEnd
    stayAtEnd = true
    showScrollToBottom.value = false
    if (!returning) return
    if (pending.length > 0) scheduleFlush(true)
    else trimToLiveEdge?.()
  }

  /**
   * Cancels following before the browser moves the viewport, so a busy chat
   * does not snap it back to the live edge. Input at the end can leave it
   * without scrolling, so no scroll event would offer the way back.
   */
  function leaveLiveEdge() {
    onUserScroll?.()
    if (!stayAtEnd) return
    const viewport = toValue(scroller)
    // Without anything to scroll, the input can't move away from the newest messages.
    if (viewport && viewport.scrollHeight <= viewport.clientHeight) return
    stayAtEnd = false
    showScrollToBottom.value = true
  }

  function handleScroll() {
    const viewport = toValue(scroller)
    // A hidden chat has nothing to measure.
    if (!viewport || viewport.clientHeight === 0) return
    const atEnd = isAtEnd(viewport)
    if (scrollHeld) {
      if (atEnd) heldEndTop = viewport.scrollTop
      else if (hasLeftHeldEnd(viewport.scrollTop)) heldEndTop = Infinity
    }
    // A held thumb or finger can still move back up without new input that
    // would leave the live edge again, so its release decides.
    if (atEnd && !scrollHeld) {
      returnToLiveEdge()
    } else {
      // Scroll events also arrive while the list is replaced and while docks
      // reflow it. Only user input leaves the live edge, before its scroll event.
      showScrollToBottom.value = !stayAtEnd && !atEnd
    }
  }

  /** @param {HTMLElement} viewport */
  function isAtEnd(viewport) {
    return viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <= 1
  }

  /**
   * Whether the held viewport isn't at the end it reached, or hasn't reached one
   * @param {number} scrollTop
   */
  function hasLeftHeldEnd(scrollTop) {
    return scrollTop < heldEndTop - 1
  }

  /** Leaves the live edge until `releaseScroll`, however far the viewport moves. */
  function holdScroll() {
    if (releaseFrame !== null) cancelAnimationFrame(releaseFrame)
    releaseFrame = null
    leaveLiveEdge()
    heldEndTop = Infinity
    scrollHeld = true
    handleScroll()
  }

  /**
   * Ends the hold in the next frame, once the last move has scrolled the viewport.
   * Messages that arrived since the viewport reached the end don't count as
   * leaving it.
   */
  function releaseScroll() {
    releaseFrame = requestAnimationFrame(() => {
      releaseFrame = null
      scrollHeld = false
      const viewport = toValue(scroller)
      if (viewport && !hasLeftHeldEnd(viewport.scrollTop)) {
        returnToLiveEdge()
        scheduleScrollSync()
      } else {
        handleScroll()
      }
    })
  }

  /**
   * Scrolling down can't leave the live edge, and at the edge it moves nothing,
   * so no scroll event would show the Scroll to Bottom button.
   * @param {WheelEvent} event
   */
  function handleWheel(event) {
    if (event.deltaY < 0) leaveLiveEdge()
  }

  /**
   * Clicking links or selecting text in chat must not disable auto-follow. Pointer
   * input only expresses scroll intent when it pans the viewport or uses its
   * scrollbar.
   * @param {PointerEvent} event
   */
  function handlePointerDown(event) {
    if (event.button === 1) {
      leaveLiveEdge()
      return
    }
    const clickedScrollbar = event.target instanceof Element && event.target.closest('.os-scrollbar-vertical') !== null
    const pointerId = event.pointerId
    if (clickedScrollbar) {
      holdScroll()
      const released = new AbortController()
      const release = releaseEvent => {
        if (releaseEvent.pointerId !== pointerId) return
        released.abort()
        releaseScroll()
      }
      // The thumb keeps its pointer events from bubbling, and loses its capture
      // without a pointerup when the bars are replaced.
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
        window.addEventListener(type, release, { capture: true, signal: released.signal })
      }
      return
    }
    if (event.pointerType !== 'touch') return

    const element = /** @type {HTMLElement} */ (event.currentTarget)
    const target = /** @type {Element} */ (event.target)
    const startX = event.clientX
    const startY = event.clientY
    /** @type {number | undefined} */
    let touchId
    // The finger's touchstart directly follows its pointerdown.
    target.addEventListener('touchstart', touchEvent => {
      touchId = touchEvent.changedTouches[0].identifier
    }, { once: true, passive: true })
    const finish = finishEvent => {
      if (finishEvent.pointerId !== pointerId) return
      element.removeEventListener('pointermove', handlePointerMove)
      element.removeEventListener('pointerup', finish)
      element.removeEventListener('pointercancel', finish)
    }
    const handlePointerMove = moveEvent => {
      if (moveEvent.pointerId !== pointerId || Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 6) return
      holdPan(target, touchId, startY)
      finish(moveEvent)
    }
    element.addEventListener('pointermove', handlePointerMove, { passive: true })
    element.addEventListener('pointerup', finish, { passive: true })
    element.addEventListener('pointercancel', finish, { passive: true })
  }

  /**
   * Holds the scroll until the finger lifts. Touch events continue after the
   * browser takes over the pan and cancels the pointer, and reach the touched
   * element even once its row is trimmed.
   * @param {Element} target
   * @param {number | undefined} touchId
   * @param {number} startY
   */
  function holdPan(target, touchId, startY) {
    holdScroll()
    const released = new AbortController()
    const release = releaseEvent => {
      // Other fingers on the same element don't end the pan.
      const touch = Array.from(releaseEvent.changedTouches).find(({ identifier }) => identifier === touchId)
      if (!touch) return
      released.abort()
      // A flick toward older messages can lift before its first scroll event,
      // while the viewport is still at the end.
      if (touch.clientY > startY) {
        scrollHeld = false
        showScrollToBottom.value = !stayAtEnd
      } else {
        releaseScroll()
      }
    }
    for (const type of ['touchend', 'touchcancel']) {
      target.addEventListener(type, release, { passive: true, signal: released.signal })
    }
  }

  /**
   * Keyboard scrolling does not emit pointer or wheel events.
   * @param {KeyboardEvent} event
   */
  function handleScrollKeydown(event) {
    if (!SCROLL_UP_KEYS.has(event.key) && !(event.key === ' ' && event.shiftKey)) return
    leaveLiveEdge()
    // Player shortcuts, such as ArrowUp for the volume, take keys further up
    // the page, which then don't scroll the chat.
    requestAnimationFrame(() => {
      if (event.defaultPrevented) handleScroll()
    })
  }

  /** Keeps the live edge in view, or the read-back offset within the content. */
  function syncScrollPosition() {
    if (scrollSyncFrame !== null) {
      cancelAnimationFrame(scrollSyncFrame)
      scrollSyncFrame = null
    }
    const viewport = toValue(scroller)
    // A background tab keeps its layout without rendering it, and measuring it
    // would lay out the hidden tab. The messages report their new size once it
    // shows again.
    if (!viewport || !isRendered(viewport)) return
    const contentElement = toValue(content)
    if (stayAtEnd) {
      scrollOverlayToEnd(viewport, contentElement)
    } else {
      clampOverlayScrollTop(viewport, contentElement)
    }
  }

  /** Coalesces scroll corrections into one per frame, after Vue renders. */
  function scheduleScrollSync() {
    if (scrollSyncFrame !== null) return
    scrollSyncFrame = requestAnimationFrame(() => {
      scrollSyncFrame = null
      if (!stopped) syncScrollPosition()
    })
  }

  /**
   * Keep the live edge glued across dock open/close animations and height shares.
   * Content changes are synchronized immediately, while viewport changes settle
   * first so a dock transition does not force scrollbar layout on every frame.
   * A stale scrollTop past the content end would otherwise leave an empty view.
   */
  watch([() => toValue(scroller), () => toValue(content)], ([viewport, contentElement], _previous, onCleanup) => {
    if (!viewport) return
    let resizeTimer = null
    const viewportObserver = new ResizeObserver(() => {
      if (pending.length > 0 && isRendered(viewport) && !isAppHidden()) scheduleFlush()
      if (resizeTimer !== null) clearTimeout(resizeTimer)
      resizeTimer = setTimeout(() => {
        resizeTimer = null
        syncScrollPosition()
      }, VIEWPORT_RESIZE_SETTLE_MS)
    })
    const contentObserver = new ResizeObserver(syncScrollPosition)
    viewportObserver.observe(viewport)
    if (contentElement) contentObserver.observe(contentElement)
    onCleanup(() => {
      viewportObserver.disconnect()
      contentObserver.disconnect()
      if (resizeTimer !== null) clearTimeout(resizeTimer)
    })
  }, { flush: 'post' })

  // Switching back from a background tab or restoring a retained player keeps the
  // same box size under content-visibility:hidden, so ResizeObserver does not fire.
  if (isTabPresented !== null) {
    watch(isTabPresented, presented => {
      if (presented && pending.length > 0) scheduleFlush(true)
    }, { flush: 'post' })
  }

  function handleVisibilityChange() {
    if (!isAppHidden() && pending.length > 0) scheduleFlush()
  }

  onMounted(() => document.addEventListener('visibilitychange', handleVisibilityChange))
  onBeforeUnmount(() => {
    stopped = true
    document.removeEventListener('visibilitychange', handleVisibilityChange)
    clear()
    if (scrollSyncFrame !== null) cancelAnimationFrame(scrollSyncFrame)
    scrollSyncFrame = null
  })

  return {
    showScrollToBottom,
    /** Whether new messages scroll into view */
    get stayAtEnd() { return stayAtEnd },
    set stayAtEnd(value) { stayAtEnd = value },
    /** The messages that wait for the next batch, oldest first */
    get pending() { return pending },
    set pending(value) { pending = value },
    /** How many rows the list keeps */
    get limit() { return stayAtEnd ? MAX_LIVE_CHAT_ROWS : MAX_LIVE_CHAT_READBACK_ROWS },
    queue,
    scheduleFlush,
    clear,
    keepScrollAnchor,
    returnToLiveEdge,
    handleScroll,
    handleWheel,
    handlePointerDown,
    handleScrollKeydown,
    scheduleScrollSync
  }
}
