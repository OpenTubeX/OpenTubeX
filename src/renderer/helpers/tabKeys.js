// @ts-check

/**
 * Selects the tab beside the focused one, as a click on it does, for the left
 * and right arrow keys.
 * @param {KeyboardEvent} event
 */
export function selectAdjacentTab(event) {
  // Alt+Left and Alt+Right navigate back and forward
  if (event.altKey) return
  event.preventDefault()
  const tab = /** @type {HTMLElement} */ (event.currentTarget)
  const tabs = /** @type {HTMLElement[]} */ (Array.from(tab.closest('[role="tablist"]')?.querySelectorAll('[role="tab"]') ?? []))
  const back = (event.key === 'ArrowLeft') !== (getComputedStyle(tab).direction === 'rtl')
  const next = tabs[(tabs.indexOf(tab) + (back ? tabs.length - 1 : 1)) % tabs.length]
  next.click()
  next.focus()
}
