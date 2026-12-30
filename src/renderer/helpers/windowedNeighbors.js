import store from '../store/index'

// Windowed rows far from the viewport keep only an empty shell. Focus can stay
// in a row after the page scrolls away from it, and Tab would then skip the
// shells next to it. The rows before and after the focused one, including
// across the sections of a feed, mount and stay mounted.

const REVEAL_EVENT = 'opentubex:reveal-windowed-row'
const ROW_ATTRIBUTE = 'data-windowed-row'
// Enough for the row above and below in a grid, where a remote moves up and down.
const REMOTE_NEIGHBORS = 8

/** @type {Element | null} */
let focusedRow = null
/** @type {WeakSet<Element> | null} The rows next to the focused one, or null when rows changed since */
let neighborRows = null

/**
 * The rows before and after `row` in document order within its page, which
 * crosses the sections of a feed.
 * @param {Element} row
 * @returns {Element[]}
 */
function findNeighbors(row) {
  const count = store.getters.getTelevision ? REMOTE_NEIGHBORS : 1
  const siblings = []
  for (const direction of ['previousElementSibling', 'nextElementSibling']) {
    let sibling = row[direction]
    for (let found = 0; found < count && sibling?.hasAttribute(ROW_ATTRIBUTE); found++) {
      siblings.push(sibling)
      sibling = sibling[direction]
    }
  }
  if (siblings.length === count * 2) return siblings

  // Only at the ends of a section, as this scans every row of the page.
  const page = row.closest('.tabContent') ?? document
  const rows = Array.from(page.querySelectorAll(`[${ROW_ATTRIBUTE}]`))
  const index = rows.indexOf(row)
  if (index === -1) return []
  return [...rows.slice(Math.max(0, index - count), index), ...rows.slice(index + 1, index + 1 + count)]
}

let refreshPending = false

/**
 * A row that joins or leaves can change the focused row's neighbors. Once the
 * rows of this update have registered, look them up again and mount them.
 */
function refreshNeighbors() {
  neighborRows = null
  if (refreshPending) return
  refreshPending = true
  queueMicrotask(() => {
    refreshPending = false
    if (focusedRow?.isConnected && focusedRow.contains(document.activeElement)) revealWindowedNeighbors(focusedRow)
  })
}

/**
 * Marks `element` as a windowed row and calls `mount` when a row next to it
 * gains focus.
 * @param {Element} element
 * @param {() => void} mount
 * @returns {() => void} stops it
 */
export function onWindowedNeighborFocus(element, mount) {
  element.setAttribute(ROW_ATTRIBUTE, '')
  element.addEventListener(REVEAL_EVENT, mount)
  refreshNeighbors()
  return () => {
    element.removeAttribute(ROW_ATTRIBUTE)
    element.removeEventListener(REVEAL_EVENT, mount)
    refreshNeighbors()
  }
}

/**
 * Mounts the rows before and after `element`, such as when focus enters it.
 * @param {Element | null | undefined} element
 */
export function revealWindowedNeighbors(element) {
  if (!element) return
  focusedRow = element
  const neighbors = findNeighbors(element)
  neighborRows = new WeakSet(neighbors)
  for (const row of neighbors) row.dispatchEvent(new Event(REVEAL_EVENT))
}

/**
 * Whether focus is in a row next to `element`, which keeps it mounted.
 * @param {Element} element
 * @returns {boolean}
 */
export function isNextToFocus(element) {
  if (focusedRow === null || !focusedRow.contains(document.activeElement)) return false
  if (element.previousElementSibling === focusedRow || element.nextElementSibling === focusedRow) return true
  // Rows changed since focus entered, so look up the neighbors again once.
  neighborRows ??= new WeakSet(findNeighbors(focusedRow))
  return neighborRows.has(element)
}
