/**
 * Whether a key belongs to text that an input method is still composing, such
 * as Enter confirming a conversion, so that it must not submit or select.
 *
 * Android keyboards confirm their text without key events and send a real
 * Enter (key code 13) for their action key. The Google TV keyboard sends it
 * while the typed word is still composing, and that Enter submits.
 * @param {KeyboardEvent} event
 * @returns {boolean}
 */
export function isComposingKey(event) {
  return event.isComposing &&
    !(process.env.IS_CAPACITOR && !process.env.IS_IOS && event.key === 'Enter' && event.keyCode === 13)
}
