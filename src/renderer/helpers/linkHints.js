// @ts-check
import { isTextField } from './focusWithRemote.js'
import { isInHiddenPage, isRendered } from './rendered.js'

// Vimium's default hint characters, mostly on the home row
export const LINK_HINT_CHARACTERS = 'sadfjklewcmpgh'

// Controls that a click activates or that take the focus
const HINT_TARGET_SELECTOR = [
  'a[href]',
  'button:not(:disabled)',
  'input:not([type="hidden"]):not(:disabled)',
  'select:not(:disabled)',
  'textarea:not(:disabled)',
  'summary',
  '[contenteditable]:not([contenteditable="false"])',
  '[role="button"]',
  '[role="link"]',
  '[role="tab"]',
  '[role="checkbox"]',
  '[role="switch"]',
  '[role="radio"]',
  '[role="option"]',
  '[role^="menuitem"]',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

/**
 * Labels of the same length for the hints, so none is the start of another.
 * Neighboring hints differ in their first character.
 * @param {number} count
 * @param {string} [characters]
 * @returns {string[]}
 */
export function createLinkHintLabels(count, characters = LINK_HINT_CHARACTERS) {
  let length = 1
  while (characters.length ** length < count) length++

  return Array.from({ length: count }, (_, index) => {
    let label = ''
    for (let digit = 0, rest = index; digit < length; digit++, rest = Math.floor(rest / characters.length)) {
      label += characters[rest % characters.length]
    }
    return label
  })
}

/**
 * The controls in the layer that can be seen in the window, with where their
 * hints go. Controls covered by others, such as by the header, get none.
 * @param {Document | Element} root
 * @returns {{ element: HTMLElement, x: number, y: number }[]}
 */
export function collectLinkHintTargets(root) {
  const width = window.innerWidth
  const height = window.innerHeight
  const scope = root instanceof Document ? root.body : root
  /** @type {{ element: HTMLElement, x: number, y: number }[]} */
  const targets = []

  for (const element of scope.querySelectorAll(HINT_TARGET_SELECTOR)) {
    if (!(element instanceof HTMLElement) || isInHiddenPage(element) ||
      element.closest('[inert], [aria-disabled="true"], [aria-hidden="true"]') !== null) {
      continue
    }

    // Links that wrap take the hint at their first line.
    const rect = element.getClientRects()[0]
    if (rect === undefined) continue
    const left = Math.max(rect.left, 0)
    const top = Math.max(rect.top, 0)
    const right = Math.min(rect.right, width)
    const bottom = Math.min(rect.bottom, height)
    if (right - left < 1 || bottom - top < 1 ||
      // Chromium before 121 only knows the older names of the options. Controls
      // that show on hover, such as the buttons on thumbnails, get no hints.
      !isRendered(element, { visibilityProperty: true, checkVisibilityCSS: true, opacityProperty: true, checkOpacity: true })) {
      continue
    }

    const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2)
    if (hit === null || !element.contains(hit)) continue

    targets.push({ element, x: left, y: top })
  }

  return targets
}

/**
 * Activates the control like a click, or focuses it when it takes text.
 * @param {HTMLElement} element
 * @param {boolean} inNewTab Opens links in a new tab, like Ctrl or Command with a click
 */
export function activateLinkHint(element, inNewTab) {
  if (!element.isConnected) return

  if (isTextField(element) || element instanceof HTMLSelectElement) {
    element.focus({ focusVisible: true })
    return
  }

  element.focus({ preventScroll: true, focusVisible: true })
  if (inNewTab && element instanceof HTMLAnchorElement) {
    const isMac = process.platform === 'darwin'
    element.dispatchEvent(new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      button: 0,
      ctrlKey: !isMac,
      metaKey: isMac,
    }))
    return
  }
  element.click()
}
