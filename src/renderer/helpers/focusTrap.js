// @ts-check

import { isRendered } from './rendered.js'

// Elements that can be in the Tab order. getTabStops drops the disabled,
// hidden and inert ones, and those taken out with tabindex="-1".
const FOCUSABLE_SELECTOR = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [tabindex]'

/**
 * A radio group is one stop: its checked radio, or its first one while none is checked.
 * @param {HTMLInputElement} radio
 * @param {Element} container
 */
function isRadioGroupStop(radio, container) {
  if (radio.checked || radio.name === '') return true
  const group = container.querySelectorAll(`input[type="radio"][name="${CSS.escape(radio.name)}"]`)
  return ![...group].some(other => other instanceof HTMLInputElement && other.checked) && group[0] === radio
}

/**
 * @param {Element} element One that matches FOCUSABLE_SELECTOR
 * @param {Element} container
 * @returns {element is HTMLElement}
 */
function isTabStop(element, container) {
  return element instanceof HTMLElement &&
    element.tabIndex >= 0 &&
    !element.matches(':disabled') &&
    element.closest('[inert]') === null &&
    (!(element instanceof HTMLInputElement) || element.type !== 'radio' || isRadioGroupStop(element, container)) &&
    isRendered(element, { visibilityProperty: true, checkVisibilityCSS: true })
}

/**
 * The elements in `container` that Tab moves through, in document order.
 * @param {Element | null | undefined} container
 * @returns {HTMLElement[]}
 */
function getTabStops(container) {
  if (!container) return []
  return [...container.querySelectorAll(FOCUSABLE_SELECTOR)].filter(/** @returns {element is HTMLElement} */ element => isTabStop(element, container))
}

/**
 * Keeps Tab and Shift+Tab inside a dialog: they wrap from its last stop to
 * its first and back. Focus on the dialog itself, or outside it, moves to
 * its first or last stop. Leaves keys that another handler took alone.
 * @param {KeyboardEvent} event
 * @param {Element | null | undefined} container
 */
export function trapTabKey(event, container) {
  if (event.key !== 'Tab' || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || !container) return

  const stops = getTabStops(container)
  if (stops.length === 0) {
    // Nothing to move to, so the focus stays.
    event.preventDefault()
    return
  }

  const first = stops[0]
  const last = stops[stops.length - 1]
  const active = document.activeElement
  const index = active instanceof HTMLElement ? stops.indexOf(active) : -1
  /** @type {HTMLElement | null} */
  let target = null
  if (index !== -1) {
    if (event.shiftKey && index === 0) target = last
    else if (!event.shiftKey && index === stops.length - 1) target = first
  } else if (active === null || active === container || !container.contains(active)) {
    target = event.shiftKey ? last : first
  } else if (event.shiftKey && first.compareDocumentPosition(active) & Node.DOCUMENT_POSITION_PRECEDING) {
    // An element outside the Tab order, such as a list item that arrow keys move to.
    target = last
  } else if (!event.shiftKey && last.compareDocumentPosition(active) & Node.DOCUMENT_POSITION_FOLLOWING) {
    target = first
  }

  if (target) {
    event.preventDefault()
    target.focus()
  }
}

/**
 * Moves Tab and Shift+Tab past the page that `cover` hides, from the cover to
 * the layers above it, such as toasts, and back. Within each of them, the
 * browser moves the focus. Leaves keys that another handler took alone.
 * @param {KeyboardEvent} event
 * @param {HTMLElement | null} cover
 * @param {(element: HTMLElement) => boolean} isCovered
 */
export function skipCoveredTabStops(event, cover, isCovered) {
  if (event.key !== 'Tab' || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return

  // Modal dialogs and fullscreen make everything outside them inert.
  const modal = [...document.querySelectorAll(':modal')].at(-1)
  if (modal && !modal.contains(cover)) return

  const container = modal ?? document.body
  const elements = [...container.querySelectorAll(FOCUSABLE_SELECTOR)]
  if (event.shiftKey) elements.reverse()
  const focused = document.activeElement === document.body ? null : document.activeElement
  const from = focused ?? cover ?? document.body
  const direction = event.shiftKey ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING
  const start = elements.findIndex(element => from.compareDocumentPosition(element) & direction)
  /** @returns {element is HTMLElement} */
  const isReachable = (/** @type {Element} */ element) => isTabStop(element, container) && !isCovered(element)
  const next = start === -1 ? undefined : elements.slice(start).find(isReachable)
  if (focused && next && cover?.contains(next) === cover?.contains(focused)) return

  event.preventDefault()
  const target = next ?? elements.find(isReachable)
  target?.focus()
}
