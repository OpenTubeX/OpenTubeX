/** @type {ResizeObserver | null} */
let observer = null
/** @type {WeakMap<Element, (entry: ResizeObserverEntry) => void>} */
const handlers = new WeakMap()

/**
 * Watches the elements of many cards with one observer. A handler set for
 * several elements runs once when they resize together.
 * @param {Element} element
 * @param {(entry: ResizeObserverEntry) => void} handler
 */
export function observeResize(element, handler) {
  observer ??= new ResizeObserver((entries) => {
    const calls = new Map(entries.map(entry => [handlers.get(entry.target), entry]))
    for (const [callback, entry] of calls) callback?.(entry)
  })
  handlers.set(element, handler)
  observer.observe(element)
}

/** @param {Element} element */
export function unobserveResize(element) {
  handlers.delete(element)
  observer?.unobserve(element)
}
