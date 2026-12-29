// @ts-check

import { isRendered } from '../rendered.js'
import { findAdjacentTileIndex } from '../tileNavigation.js'

const MENU_SELECTOR = '.shaka-overflow-menu, .shaka-settings-menu, .shaka-sub-menu, .shaka-context-menu'

/** @param {EventTarget | null} target */
export function isMenuTarget(target) {
  return target instanceof Element && target.closest(MENU_SELECTOR) !== null
}

/**
 * Moves the focus to the neighbor in the direction of an arrow key within a
 * player menu, whose entries can lie in a list or a grid. Up and down wrap
 * around at the ends.
 * @param {KeyboardEvent} event
 * @returns {boolean} false when Shaka should handle the key: left and right
 *   without a neighbor close and open submenus, or change a slider
 */
export function moveMenuFocus(event) {
  const { key, target } = event
  if (!(target instanceof HTMLElement)) return false
  // Number fields step their value and move their caret themselves
  if (target instanceof HTMLInputElement && target.type !== 'range') return true
  const vertical = key === 'ArrowUp' || key === 'ArrowDown'
  if (!vertical && ((key !== 'ArrowLeft' && key !== 'ArrowRight') || target instanceof HTMLInputElement)) return false

  const menu = target.closest(MENU_SELECTOR)
  if (menu === null) return false
  // A menu contains its submenus, which have the focus for themselves
  const items = /** @type {HTMLElement[]} */ ([...menu.querySelectorAll('button:not(:disabled), input:not(:disabled)')])
    .filter(item => item.closest(MENU_SELECTOR) === menu && isRendered(item))
  const index = items.indexOf(target)
  if (index === -1) return false

  const rects = items.map(item => item.getBoundingClientRect())
  const neighbor = vertical
    ? items[findAdjacentTileIndex(rects, index, key === 'ArrowUp' ? 'up' : 'down')] ?? items.at(key === 'ArrowUp' ? -1 : 0)
    : items[findRowNeighbor(rects, index, key === 'ArrowLeft' ? -1 : 1)]
  if (neighbor === undefined) return false
  event.preventDefault()
  neighbor.focus()
  return true
}

/**
 * @param {DOMRect[]} rects
 * @param {number} index
 * @param {-1 | 1} side
 * @returns {number} the closest entry on that side in the same row, or -1
 */
function findRowNeighbor(rects, index, side) {
  const current = rects[index]
  const centerY = (current.top + current.bottom) / 2
  let closest = -1
  let closestDistance = Infinity
  rects.forEach((rect, i) => {
    const distance = (rect.left + rect.right - current.left - current.right) * side
    if (distance > 0 && distance < closestDistance && rect.top < centerY && rect.bottom > centerY) {
      closest = i
      closestDistance = distance
    }
  })
  return closest
}
