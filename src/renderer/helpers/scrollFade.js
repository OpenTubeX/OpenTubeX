import { isRendered } from './rendered'

/** Offsets within a rounding error of either end count as that end. */
const TOLERANCE = 1

/**
 * Fades the rows that a list cuts off at its top and bottom edge, see
 * scrollFade.css. Call it when the list scrolls, and when the list or its
 * content resizes. It sets attributes because class bindings would render the
 * whole list again.
 *
 * @param {HTMLElement | null | undefined} scroller
 */
export function updateScrollFade(scroller) {
  if (!scroller || !isRendered(scroller)) return
  const { scrollTop, scrollHeight, clientHeight } = scroller
  scroller.toggleAttribute('data-scroll-fade-top', scrollTop > TOLERANCE)
  scroller.toggleAttribute('data-scroll-fade-bottom', scrollHeight - clientHeight - scrollTop > TOLERANCE)
}
