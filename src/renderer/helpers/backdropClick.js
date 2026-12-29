/** @type {EventTarget | null} */
let pressTarget = null
/** @type {EventTarget | null} */
let releaseTarget = null

window.addEventListener('pointerdown', event => {
  pressTarget = event.target
  releaseTarget = null
}, { capture: true, passive: true })
window.addEventListener('pointerup', event => {
  releaseTarget = event.target
}, { capture: true, passive: true })

/**
 * Whether a click is on the element itself, such as the backdrop around a
 * dialog, and not on its content. When a drag starts or ends in the content,
 * for example to select text, the browser also sends the click to the element
 * around both ends, so the press and the release count too. Clicks without a
 * pointer, such as from a gamepad or a screen reader, have no detail.
 * @param {MouseEvent} event
 */
export function isBackdropClick(event) {
  const backdrop = event.currentTarget
  return event.target === backdrop &&
    (event.detail === 0 || (pressTarget === backdrop && releaseTarget === backdrop))
}
