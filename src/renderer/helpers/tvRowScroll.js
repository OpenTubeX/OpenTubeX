// The TV layout's rows scroll instantly so that the remote's spatial
// navigation measures where they ended up. Their content then glides from
// where it was, which the compositor animates.
const GLIDE_DURATION = 200
// For the arrows that a pointer uses
const PAGE_FRACTION = 0.8
/**
 * The running glides, which finishTvRowGlides() ends. Listing the document's
 * animations instead would update the style of the whole page on every press.
 * @type {Set<Animation>}
 */
const glides = new Set()

/**
 * Spatial navigation measures where items are, which a running glide would
 * move. The next press therefore ends it first.
 */
export function finishTvRowGlides() {
  for (const animation of glides) animation.finish()
}

/**
 * @param {HTMLElement} viewport the row that scrolls, with `overflow: hidden`
 * @param {(ends: { start: boolean, end: boolean }) => void} [onEnds] whether the row shows its start and its end
 * @returns {{ page: (direction: -1 | 1) => void, refresh: () => void, dispose: () => void }}
 */
export function attachTvRowScroll(viewport, onEnds) {
  let lastScrollLeft = viewport.scrollLeft
  /** @type {{ start: boolean, end: boolean } | null} */
  let ends = null

  // Scrolling reports only changes, as every press scrolls the row and its
  // owner would render all of its items again. New items and sizes report
  // even unchanged ends, as the owner may have more items to show at the end.
  function reportEnds(always = false) {
    // A hidden row has no size to tell.
    if (viewport.clientWidth === 0) return
    // Right-to-left rows scroll to negative offsets.
    const offset = Math.abs(viewport.scrollLeft)
    const start = offset < 1
    const end = offset >= viewport.scrollWidth - viewport.clientWidth - 1
    const changed = ends?.start !== start || ends.end !== end
    if (!changed && !always) return
    if (changed) ends = { start, end }
    onEnds?.(ends)
  }

  function glide() {
    reportEnds(false)
    const delta = viewport.scrollLeft - lastScrollLeft
    lastScrollLeft = viewport.scrollLeft
    if (delta === 0 || document.documentElement.dataset.reducedMotion === 'reduce') return
    for (const child of viewport.children) {
      const animation = child.animate([{ translate: `${delta}px 0` }, { translate: '0 0' }], {
        duration: GLIDE_DURATION,
        easing: 'cubic-bezier(0.2, 0, 0, 1)',
        // Presses in quick succession add up instead of jumping.
        composite: 'add',
      })
      glides.add(animation)
      const forget = () => glides.delete(animation)
      animation.addEventListener('finish', forget)
      animation.addEventListener('cancel', forget)
    }
  }

  /**
   * A touchpad, or a mouse wheel with Shift, scrolls sideways.
   * @param {WheelEvent} event
   */
  function wheel(event) {
    const delta = event.deltaX !== 0 ? event.deltaX : (event.shiftKey ? event.deltaY : 0)
    if (delta === 0) return
    const before = viewport.scrollLeft
    viewport.scrollLeft += delta
    if (viewport.scrollLeft !== before) event.preventDefault()
  }

  viewport.addEventListener('scroll', glide, { passive: true })
  viewport.addEventListener('wheel', wheel, { passive: false })
  const resizeObserver = new ResizeObserver(() => reportEnds(true))
  resizeObserver.observe(viewport)
  return {
    page(direction) {
      const rtl = getComputedStyle(viewport).direction === 'rtl'
      viewport.scrollLeft += direction * (rtl ? -1 : 1) * viewport.clientWidth * PAGE_FRACTION
    },
    // New items can widen the row without resizing it.
    refresh: () => reportEnds(true),
    dispose() {
      resizeObserver.disconnect()
      viewport.removeEventListener('scroll', glide)
      viewport.removeEventListener('wheel', wheel)
    },
  }
}
