// Windowed rows far from the viewport keep only an empty shell. Focus can stay
// in a row after the page scrolls away from it, and Tab would then skip the
// shells next to it. The rows before and after the focused one, including
// across the sections of a feed, mount and stay mounted.

const REVEAL_EVENT = 'opentubex:reveal-windowed-row'
const ROW_ATTRIBUTE = 'data-windowed-row'

/** @type {Element | null} */
let focusedRow = null
/** @type {WeakSet<Element>} */
let neighborRows = new WeakSet()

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
  return () => {
    element.removeAttribute(ROW_ATTRIBUTE)
    element.removeEventListener(REVEAL_EVENT, mount)
  }
}

/**
 * Mounts the rows before and after `element`, such as when focus enters it.
 * Runs once per focus change, so it can look up the rows of the page.
 * @param {Element | null | undefined} element
 */
export function revealWindowedNeighbors(element) {
  if (!element) return
  const page = element.closest('.tabContent') ?? document
  const rows = Array.from(page.querySelectorAll(`[${ROW_ATTRIBUTE}]`))
  const index = rows.indexOf(element)
  const neighbors = index === -1 ? [] : [rows[index - 1], rows[index + 1]].filter(row => row !== undefined)
  focusedRow = element
  neighborRows = new WeakSet(neighbors)
  for (const row of neighbors) row.dispatchEvent(new Event(REVEAL_EVENT))
}

/**
 * Whether focus is in a row next to `element`, which keeps it mounted.
 * @param {Element} element
 * @returns {boolean}
 */
export function isNextToFocus(element) {
  return neighborRows.has(element) && focusedRow !== null && focusedRow.contains(document.activeElement)
}
