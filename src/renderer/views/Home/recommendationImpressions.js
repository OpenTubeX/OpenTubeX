// A recommendation counts as seen once most of its card stays in view for a
// moment, so scrolling past it does not count.
const IMPRESSION_THRESHOLD = 0.6
const IMPRESSION_DWELL_MS = 1000

/**
 * @typedef {object} ImpressionState
 * @property {(entry: IntersectionObserverEntry) => void} callback
 * @property {boolean | undefined} visible
 * @property {ReturnType<typeof setTimeout> | null} timer
 */

/** @type {WeakMap<Element, ImpressionState>} */
const states = new WeakMap()
/** @type {IntersectionObserver | null} */
let observer = null
let observedCount = 0

/** @param {IntersectionObserverEntry[]} entries */
function handleEntries(entries) {
  for (const entry of entries) {
    const state = states.get(entry.target)
    if (!state) continue
    // Browsers can report a target that slowly enters as intersecting with a ratio of 0.
    const visible = entry.isIntersecting && entry.intersectionRatio >= IMPRESSION_THRESHOLD
    if (visible === state.visible) continue
    state.visible = visible
    clearTimeout(state.timer)
    state.timer = null
    if (!visible) continue
    state.timer = setTimeout(() => {
      state.timer = null
      state.callback(entry)
    }, IMPRESSION_DWELL_MS)
  }
}

/**
 * Calls the function each time most of the element stays in view for a
 * moment. Every card shares one observer.
 * @param {Element} element
 * @param {(entry: IntersectionObserverEntry) => void} callback
 * @returns {() => void} stops observing
 */
export function observeRecommendationImpressions(element, callback) {
  observer ??= new IntersectionObserver(handleEntries, { threshold: IMPRESSION_THRESHOLD })
  states.set(element, { callback, visible: undefined, timer: null })
  observer.observe(element)
  observedCount++

  return () => {
    const state = states.get(element)
    if (!state || state.callback !== callback) return
    clearTimeout(state.timer)
    states.delete(element)
    observer.unobserve(element)
    // Release the observer while no card waits to be seen.
    if (--observedCount === 0) {
      observer.disconnect()
      observer = null
    }
  }
}
