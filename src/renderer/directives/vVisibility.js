// @ts-check

/**
 * @typedef {object} VisibilityOptions
 * @property {(isVisible: boolean) => void} callback called with the first
 *   result and then whenever it changes
 * @property {IntersectionObserverInit} [intersection]
 */

/** @type {WeakMap<Element, { observer: IntersectionObserver, options: VisibilityOptions }>} */
const states = new WeakMap()

/**
 * @param {VisibilityOptions | undefined} a
 * @param {VisibilityOptions | undefined} b
 */
function sameOptions(a, b) {
  return a?.callback === b?.callback &&
    a?.intersection?.root === b?.intersection?.root &&
    a?.intersection?.rootMargin === b?.intersection?.rootMargin &&
    a?.intersection?.threshold === b?.intersection?.threshold
}

/** @param {Element} element */
function stop(element) {
  states.get(element)?.observer.disconnect()
  states.delete(element)
}

/**
 * @param {Element} element
 * @param {VisibilityOptions | false | null | undefined} options
 */
function update(element, options) {
  const state = states.get(element)
  if (state && options && sameOptions(state.options, options)) {
    state.options = options
    return
  }
  stop(element)
  if (!options) return

  /** @type {boolean | undefined} */
  let wasVisible
  const observer = new IntersectionObserver((entries) => {
    const isVisible = entries.some((entry) => entry.isIntersecting)
    if (isVisible === wasVisible) return
    wasVisible = isVisible
    newState.options.callback(isVisible)
  }, options.intersection)
  const newState = { observer, options }
  states.set(element, newState)
  observer.observe(element)
}

/**
 * Calls `callback` with whether a single sentinel element intersects its root,
 * first when it mounts and then on each change, for example to load the next
 * page once the end of a list scrolls into view. Changing the callback or
 * intersection options starts over with a new first result. Bind `false` to
 * stop observing. Use `vFirstVisible` for list rows.
 * @type {import('vue').ObjectDirective<Element, VisibilityOptions | false | null | undefined>}
 */
export const vVisibility = {
  mounted: (element, { value }) => update(element, value),
  updated: (element, { value }) => update(element, value),
  unmounted: stop
}
