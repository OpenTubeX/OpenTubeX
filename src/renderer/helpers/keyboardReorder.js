// @ts-check

import { nextTick } from 'vue'

/** @type {Record<string, (index: number, lastIndex: number) => number>} */
const MOVES = {
  ArrowUp: index => index - 1,
  ArrowDown: index => index + 1,
  Home: () => 0,
  End: (_index, lastIndex) => lastIndex,
}

/**
 * Moves an item one place with the up and down arrow keys on its grip.
 * @param {KeyboardEvent} event
 * @param {string} id
 * @param {string[]} order the IDs of the items as they show
 * @param {(id: string, order: string[]) => void} commit must render the new order on the next tick
 * @param {object} [options]
 * @param {boolean} [options.alt] whether the keys need Alt, for items that are links themselves
 * @param {boolean} [options.toEnds] whether Home and End move the item to either end
 */
export async function reorderWithKeyboard(event, id, order, commit, { alt = false, toEnds = false } = {}) {
  const move = toEnds || event.key.startsWith('Arrow') ? MOVES[event.key] : undefined
  if (!move || event.altKey !== alt || event.ctrlKey || event.metaKey || event.shiftKey) return
  event.preventDefault()
  const index = order.indexOf(id)
  const target = move(index, order.length - 1)
  if (index === -1 || target === index || target < 0 || target >= order.length) return
  const grip = /** @type {HTMLElement} */ (event.currentTarget)
  commit(id, order.toSpliced(index, 1).toSpliced(target, 0, id))
  // Moving the row in the document drops its focus
  await nextTick()
  if (grip.isConnected && document.activeElement !== grip) grip.focus()
}
