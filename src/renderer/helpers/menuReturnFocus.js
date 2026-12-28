/**
 * Where bottom sheet menus return the focus to, by the sheet.
 * @type {WeakMap<Element, HTMLElement>}
 */
const returnTargets = new WeakMap()

/**
 * @param {Element} sheet
 * @param {HTMLElement} target
 */
export function setMenuReturnFocus(sheet, target) {
  returnTargets.set(sheet, target)
}

/**
 * The element that a dialog opening now returns the focus to when it closes.
 * A menu whose command opened the dialog still holds the focus while it slides
 * out, but is gone by then, so the element that opened the menu takes its place.
 * @returns {Element | null}
 */
export function getReturnFocus() {
  const focused = document.activeElement
  return returnTargets.get(focused?.closest('[data-bottom-sheet]')) ?? focused
}
