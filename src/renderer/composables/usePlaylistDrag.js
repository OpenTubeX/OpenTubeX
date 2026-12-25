import { onBeforeUnmount, ref } from 'vue'
import { handleDragAndDrop } from '../helpers/dragAndDrop'
import { getViewportHeight, getViewportWidth } from '../helpers/viewport'

const ROW_SELECTOR = '[data-playlist-drag-item]'
const HANDLE_SELECTOR = '.grabBar:not(.grabBarDisabled), .videoIndexArea'
const KEYBOARD_MOVES = {
  ArrowUp: 'move-video-up',
  ArrowDown: 'move-video-down',
  Home: 'move-video-to-the-top',
  End: 'move-video-to-the-bottom'
}

// Only the most recent keyboard move may restore focus, so an earlier one
// cannot pull focus back to another row.
let stopFocusRestore = null

/**
 * Moves a row with the arrow, Home and End keys on its drag handle.
 * @param {Function} emit
 * @param {KeyboardEvent} event
 * @param {{ videoId: string, playlistItemId?: string }} video
 */
export function moveRowWithKeyboard(emit, event, video) {
  const action = KEYBOARD_MOVES[event.key]
  const handle = event.target.closest(HANDLE_SELECTOR)
  if (!action || !handle || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  event.preventDefault()
  event.stopPropagation()
  // Reordering can reinsert the focused row, which drops focus. The list can
  // be patched more than once, e.g. again when the saved playlist arrives,
  // so restore focus after every patch for a while. Focusing also scrolls a
  // moved row into view.
  stopFocusRestore?.()
  const list = event.currentTarget.parentElement
  const observer = new MutationObserver(() => {
    // Leave focus alone if the user already moved it elsewhere.
    if (handle.isConnected && (document.activeElement === document.body || document.activeElement === null)) {
      handle.focus()
    }
  })
  const stopOnFocusElsewhere = focusEvent => {
    if (focusEvent.target !== handle) stop()
  }
  const timeout = setTimeout(stop, 2000)
  function stop() {
    observer.disconnect()
    clearTimeout(timeout)
    document.removeEventListener('focusin', stopOnFocusElsewhere)
    if (stopFocusRestore === stop) stopFocusRestore = null
  }
  stopFocusRestore = stop
  observer.observe(list, { childList: true })
  document.addEventListener('focusin', stopOnFocusElsewhere)
  emit(action, video.videoId, video.playlistItemId)
}

/** Share touch reordering between grid cards and numbered playlist rows. */
export function usePlaylistDrag(emit) {
  const nativeDrag = handleDragAndDrop(emit)
  const pointerDragging = ref(false)
  let session = null
  let scrollFrame = null
  let lastMoveTime = 0

  function startPointerDrag(event, video) {
    if (event.pointerType === 'mouse' || !event.isPrimary || event.button !== 0 || session ||
      !event.target.closest(HANDLE_SELECTOR)) return

    // Capture on the stable list, since reordering moves the source row in the DOM.
    const list = event.currentTarget.parentElement
    event.preventDefault()
    event.stopPropagation()
    let scroller = list
    while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) {
      scroller = scroller.parentElement
    }
    session = {
      pointerId: event.pointerId,
      list,
      scroller: scroller ?? document.scrollingElement,
      video: { ...video, pointerDragging: true },
      x: event.clientX,
      y: event.clientY,
      lastTarget: null
    }
    pointerDragging.value = true
    list.setPointerCapture(event.pointerId)
    list.addEventListener('pointermove', movePointerDrag)
    list.addEventListener('pointerup', endPointerDrag)
    list.addEventListener('pointercancel', endPointerDrag)
    list.addEventListener('lostpointercapture', endPointerDrag)
    emit('drag-video', session.video)
  }

  function updateTarget(flush = false) {
    // Wait for row transitions, but retry the latest target even when the
    // finger stops moving. Pointer release always honors the final destination.
    // Waiting before hit testing also keeps it from laying out the list again
    // right after the last move reordered it.
    const time = performance.now()
    if (!flush && time - lastMoveTime < 100) return true
    const row = document.elementFromPoint(session.x, session.y)?.closest(ROW_SELECTOR)
    if (!row || row.parentElement !== session.list) return
    const video = { videoId: row.dataset.videoId, playlistItemId: row.dataset.playlistItemId }
    if (video.videoId === session.video.videoId && video.playlistItemId === session.video.playlistItemId) {
      session.lastTarget = null
      return
    }
    if (row === session.lastTarget) return false
    session.lastTarget = row
    lastMoveTime = time
    nativeDrag.moveDraggedVideo(video, session.video)
  }

  function movePointerDrag(event) {
    if (event.pointerId !== session?.pointerId) return
    event.preventDefault()
    session.x = event.clientX
    session.y = event.clientY
    updateTarget()
    if (scrollFrame === null) scrollFrame = requestAnimationFrame(scrollNearEdge)
  }

  function scrollNearEdge() {
    scrollFrame = null
    if (!session) return
    const viewport = session.scroller === document.scrollingElement
      ? { top: 0, bottom: getViewportHeight(), left: 0, right: getViewportWidth() }
      : session.scroller.getBoundingClientRect()
    if (session.x < viewport.left || session.x > viewport.right) return
    const edge = 48
    const direction = session.y < viewport.top + edge ? -1 : session.y > viewport.bottom - edge ? 1 : 0
    if (direction) session.scroller.scrollBy({ top: direction * 8, behavior: 'instant' })
    const pendingTarget = updateTarget()
    if (direction || pendingTarget) scrollFrame = requestAnimationFrame(scrollNearEdge)
  }

  function endPointerDrag(event) {
    if (event.pointerId !== session?.pointerId) return
    if (event.type === 'pointerup') {
      session.x = event.clientX
      session.y = event.clientY
      updateTarget(true)
    }
    stopPointerDrag()
  }

  function stopPointerDrag() {
    if (!session) return
    const { list, pointerId } = session
    session = null
    pointerDragging.value = false
    lastMoveTime = 0
    if (scrollFrame !== null) cancelAnimationFrame(scrollFrame)
    scrollFrame = null
    list.removeEventListener('pointermove', movePointerDrag)
    list.removeEventListener('pointerup', endPointerDrag)
    list.removeEventListener('pointercancel', endPointerDrag)
    list.removeEventListener('lostpointercapture', endPointerDrag)
    if (list.hasPointerCapture(pointerId)) list.releasePointerCapture(pointerId)
    nativeDrag.afterDrag()
  }

  function dragVideo(event, video) {
    if (session) {
      event.preventDefault()
      return
    }
    nativeDrag.dragVideo(event, video)
  }

  function moveWithKeyboard(event, video) {
    if (!session) moveRowWithKeyboard(emit, event, video)
  }

  onBeforeUnmount(stopPointerDrag)
  return { ...nativeDrag, dragVideo, pointerDragging, startPointerDrag, moveWithKeyboard }
}
