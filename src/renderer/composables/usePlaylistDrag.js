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
