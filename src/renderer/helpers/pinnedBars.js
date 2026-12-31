// @ts-check
import { getViewportHeight } from './viewport.js'

// The header, a top tab bar, a page toolbar and a pinned player can stack.
const MAX_STACKED_BARS = 4

/**
 * How far the sticky or fixed bars stacked at the top or bottom of the window
 * reach over the content in the given column.
 * @param {Element} content
 * @param {number} x
 * @param {'top' | 'bottom'} [side]
 * @returns {number} the position of the last bar's inner edge
 */
export function getPinnedBarsEdge(content, x, side = 'top') {
  const atTop = side === 'top'
  let edge = atTop ? 0 : getViewportHeight()
  for (let depth = 0; depth < MAX_STACKED_BARS; depth++) {
    // Fractional UI Scale values can end a bar inside a pixel.
    const element = document.elementFromPoint(x, atTop ? edge + 1 : edge - 1)
    const bar = element === null ? null : getPinnedBar(element, content)
    if (bar === null) break
    const rect = bar.getBoundingClientRect()
    edge = atTop ? rect.bottom : rect.top
  }
  return edge
}

/**
 * @param {Element} element
 * @param {Element} content
 * @returns {Element | null}
 */
function getPinnedBar(element, content) {
  /** @type {Element | null} */
  let current = element
  while (current !== null && !current.contains(content)) {
    const position = getComputedStyle(current).position
    if (position === 'sticky' || position === 'fixed') {
      return current
    }
    current = current.parentElement
  }
  return null
}
