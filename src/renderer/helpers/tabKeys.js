// @ts-check

import { nextTick } from 'vue'

import store from '../store/index'

/**
 * Selects the tab beside the focused one, as a click on it does, for the left
 * and right arrow keys, or the first and last one for Home and End.
 * @param {KeyboardEvent} event
 */
export function selectAdjacentTab(event) {
  // Alt+Left and Alt+Right navigate back and forward
  if (event.altKey) return
  event.preventDefault()
  const tab = /** @type {HTMLElement} */ (event.currentTarget)
  const tabs = /** @type {HTMLElement[]} */ (Array.from(tab.closest('[role="tablist"]')?.querySelectorAll('[role="tab"]') ?? []))
  const back = (event.key === 'ArrowLeft') !== (getComputedStyle(tab).direction === 'rtl')
  const index = event.key === 'Home'
    ? 0
    : event.key === 'End' ? tabs.length - 1 : (tabs.indexOf(tab) + (back ? tabs.length - 1 : 1)) % tabs.length
  tabs[index].click()
  // A group that doesn't fit onto the line only shows once it is selected.
  nextTick(() => tabs[index].focus())
  store.dispatch('showOutlines')
}
