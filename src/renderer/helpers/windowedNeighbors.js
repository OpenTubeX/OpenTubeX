// Windowed rows far from the viewport keep only an empty shell. Focus can stay
// in a row after the page scrolls away from it, and Tab would then skip the
// shells next to it. Rows next to the focused one mount and stay mounted.

const REVEAL_EVENT = 'opentubex:reveal-windowed-row'

/**
 * Mounts the rows next to `element`, such as when focus enters it.
 * @param {Element | null | undefined} element
 */
export function revealWindowedNeighbors(element) {
  element?.previousElementSibling?.dispatchEvent(new Event(REVEAL_EVENT))
  element?.nextElementSibling?.dispatchEvent(new Event(REVEAL_EVENT))
}

/**
 * Calls `mount` when a neighboring row gains focus.
 * @param {Element} element
 * @param {() => void} mount
 * @returns {() => void} stops listening
 */
export function onWindowedNeighborFocus(element, mount) {
  element.addEventListener(REVEAL_EVENT, mount)
  return () => element.removeEventListener(REVEAL_EVENT, mount)
}

/**
 * Whether focus is in a row next to `element`, which keeps it mounted.
 * @param {Element} element
 * @returns {boolean}
 */
export function isNextToFocus(element) {
  const active = document.activeElement
  return active !== null && active !== document.body &&
    !!(element.previousElementSibling?.contains(active) || element.nextElementSibling?.contains(active))
}
