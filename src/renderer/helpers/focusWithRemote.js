const NON_TEXT_INPUT_TYPES = new Set(['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit'])
/** @type {WeakMap<HTMLElement, { inputMode: string | null, count: number }>} */
const keyboardlessFocusVisits = new WeakMap()

/**
 * Whether the element takes text from the on-screen keyboard.
 * @param {Element} element
 */
export function isTextField(element) {
  return element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLInputElement && !NON_TEXT_INPUT_TYPES.has(element.type)) ||
    (element instanceof HTMLElement && element.isContentEditable)
}

/**
 * TVs show their keyboard as soon as a text field gets focus, which would cover
 * the page while a remote only moves past it. Once the focus has been reported
 * without it, the center of the D-pad opens the keyboard as usual.
 * @param {HTMLElement} element
 */
function focusWithoutKeyboard(element) {
  // The focus can come back before the previous visit restored the original mode.
  const visit = keyboardlessFocusVisits.get(element) ?? { inputMode: element.getAttribute('inputmode'), count: 0 }
  visit.count++
  keyboardlessFocusVisits.set(element, visit)
  element.setAttribute('inputmode', 'none')
  element.focus({ preventScroll: true, focusVisible: true })
  // The focus is reported with the frame after it.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (--visit.count > 0) return
    keyboardlessFocusVisits.delete(element)
    if (visit.inputMode === null) {
      element.removeAttribute('inputmode')
    } else {
      element.setAttribute('inputmode', visit.inputMode)
    }
  }))
}

/**
 * Moves a TV remote's focus, which opens no keyboard on a text field.
 * @param {HTMLElement} element
 */
export function focusWithRemote(element) {
  if (isTextField(element)) {
    focusWithoutKeyboard(element)
  } else {
    element.focus({ preventScroll: true, focusVisible: true })
  }
}
