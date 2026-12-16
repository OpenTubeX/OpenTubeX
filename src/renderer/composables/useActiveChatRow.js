import { shallowRef } from 'vue'

/**
 * The chat message that is hovered, tapped or holds the focus, which the
 * chat's one Translate button moves into. A button in every message would
 * add elements to each of the hundreds a busy chat renders.
 * Messages that can be translated carry `data-translatable`.
 */
export function useActiveChatRow() {
  /** @type {import('vue').ShallowRef<HTMLElement | null>} */
  const activeRow = shallowRef(null)

  /** @param {Event} event */
  function activateRow(event) {
    const row = event.target instanceof Element ? event.target.closest('[data-translatable]') : null
    if (row instanceof HTMLElement && row !== activeRow.value) activeRow.value = row
  }

  /** @param {PointerEvent} event */
  function leaveRows(event) {
    // The button stays for keyboard users while it or its message has the focus.
    if (event.pointerType !== 'touch' && !activeRow.value?.contains(document.activeElement)) activeRow.value = null
  }

  /** @param {FocusEvent} event */
  function blurRows(event) {
    const list = /** @type {HTMLElement} */ (event.currentTarget)
    if (!(event.relatedTarget instanceof Node && list.contains(event.relatedTarget)) && !list.matches(':hover')) activeRow.value = null
  }

  return { activeRow, activateRow, leaveRows, blurRows }
}
