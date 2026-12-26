import { computed, ref, watch } from 'vue'
import { isReducedMotionEnabled } from '../helpers/reducedMotion'

/** A remaining range up to this size is rounding at fractional UI scales. */
const SCROLL_RANGE_TOLERANCE = 1

/** The sync button's inset from the list's bottom, also kept above it. */
const SYNC_BUTTON_INSET = 12

/**
 * Lets a list that follows playback, such as the chapters or the transcript,
 * stop following when it is scrolled by hand, until `WatchPanelSyncButton` or
 * the component brings it back by setting `following`.
 *
 * Bind the handlers to the scroller with the same events and modifiers as
 * `WatchVideoChapters` does, put `syncSpace` below its content, and pass
 * `syncButtonBlockSize` to the button as `v-model:block-size`.
 *
 * @param {import('vue').Ref<HTMLElement | null>} scroller
 * @param {() => boolean} [canFollow] Whether the list follows playback at all,
 *   for example not while it shows search results.
 */
export function usePlaybackFollow(scroller, canFollow = () => true) {
  const following = ref(true)
  const syncButtonBlockSize = ref(0)

  // Lets the last row scroll up past the sync button. The button's height
  // follows the Font Size setting and wrapped translations, so it is measured.
  const syncSpace = computed(() => {
    if (following.value) return 0
    // Its minimum height, until the first measurement.
    return (syncButtonBlockSize.value || 40) + SYNC_BUTTON_INSET * 2
  })

  function canScroll() {
    const container = scroller.value
    // The room left below the last row for the sync button is not a range
    // worth syncing.
    return !!container && container.scrollHeight - container.clientHeight - syncSpace.value > SCROLL_RANGE_TOLERANCE
  }

  /**
   * Whether the list can scroll further down (positive) or up (negative).
   *
   * @param {number} direction
   */
  function canScrollToward(direction) {
    const container = scroller.value
    if (!container || direction === 0) return false
    return direction < 0
      ? container.scrollTop > SCROLL_RANGE_TOLERANCE
      : container.scrollHeight - container.clientHeight - container.scrollTop > SCROLL_RANGE_TOLERANCE
  }

  function stopFollowing() {
    if (following.value && canFollow() && canScroll()) following.value = false
  }

  // The browser can apply a wheel against the list's range before the sync
  // button's room that the wheel's listener adds, so a wheel that reaches the
  // end stops short of the room. A downward wheel that settles in the room
  // continues to the end, also when the button's measured height replaces its
  // minimum, so the last row clears the button. Its distance is not estimated
  // here, because the scroll speed setting and wheel units change it. Any other
  // input releases the end.
  let keepAtEnd = false

  function continueToEnd() {
    const container = scroller.value
    if (!keepAtEnd || !container) return
    const remaining = container.scrollHeight - container.clientHeight - container.scrollTop
    if (remaining <= SCROLL_RANGE_TOLERANCE || remaining > syncSpace.value + SCROLL_RANGE_TOLERANCE) return
    if (isReducedMotionEnabled()) {
      container.scrollTop = container.scrollHeight
    } else {
      container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' })
    }
  }

  watch(syncSpace, space => {
    if (space === 0) keepAtEnd = false
    else continueToEnd()
  }, { flush: 'post' })

  /** @param {WheelEvent} event */
  function handleWheel(event) {
    // A sideways trackpad swipe cannot scroll the list.
    if (event.deltaY === 0) {
      keepAtEnd = false
      return
    }
    // Every event of a downward gesture keeps the end, not only the first.
    keepAtEnd = event.deltaY > 0
    if (following.value && canFollow() && canScroll()) following.value = false
  }

  // A swipe the list cannot scroll toward chains to the page, so it must not
  // add the sync button's room to the list's range and keep the swipe in the
  // list. Like the browser, which picks the scroller a swipe moves from its
  // first movement, only that movement decides; the list has barely moved by
  // then. Wheels skip this check: they can scroll before their passive
  // listeners run, and the list contains them anyway unless the primary
  // pointer is coarse.
  let touchStartY = null

  /** @param {TouchEvent} event */
  function handleTouchStart(event) {
    keepAtEnd = false
    touchStartY = event.touches.length === 1 ? event.touches[0].clientY : null
  }

  /** @param {TouchEvent} event */
  function handleTouchMove(event) {
    if (touchStartY === null || event.touches.length !== 1) return
    // A finger moving up scrolls the list down.
    const direction = touchStartY - event.touches[0].clientY
    if (direction === 0) return
    touchStartY = null
    if (following.value && canFollow() && canScrollToward(direction)) following.value = false
  }

  /** @param {PointerEvent} event */
  function handlePointerDown(event) {
    keepAtEnd = false
    if (event.button === 1 || event.target.closest('.os-scrollbar')) {
      stopFollowing()
    }
  }

  /** @param {KeyboardEvent} event */
  function handleKeydown(event) {
    keepAtEnd = false
    if (!['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key)) return
    // The player's shortcuts (volume, seeking) and remote navigation take some
    // of these keys from a focused row and prevent its scrolling, so decide
    // once every listener has seen the key.
    setTimeout(() => {
      if (!event.defaultPrevented) stopFollowing()
    })
  }

  return {
    following,
    syncSpace,
    syncButtonBlockSize,
    canScroll,
    stopFollowing,
    continueToEnd,
    handleWheel,
    handleTouchStart,
    handleTouchMove,
    handlePointerDown,
    handleKeydown,
  }
}
