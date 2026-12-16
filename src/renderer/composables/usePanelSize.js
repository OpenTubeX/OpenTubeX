// @ts-check
import { customRef } from 'vue'

/**
 * @typedef {object} PanelSize
 * @property {import('vue').Ref<number | null>} ref
 * @property {(value: number | null) => void} update Applies a size without storing it
 */

/** @type {Map<string, PanelSize>} */
const sizes = new Map()

/**
 * @param {string | null} stored
 * @returns {number | null}
 */
function parseSize(stored) {
  const size = Number.parseFloat(stored ?? '')
  return size > 0 ? size : null
}

// Other windows share local storage, so they follow its changes too.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === null) {
      for (const [key, size] of sizes) size.update(parseSize(localStorage.getItem(key)))
    } else {
      sizes.get(event.key)?.update(parseSize(event.newValue))
    }
  })
}

/**
 * The height a sidebar panel was resized to, or null while it keeps its
 * default. Every panel with the same key shares the size, so open tabs and
 * windows follow a resize, and it is kept in local storage for later panels.
 * @param {string} storageKey
 * @returns {import('vue').Ref<number | null>}
 */
export function usePanelSize(storageKey) {
  const existing = sizes.get(storageKey)
  if (existing) return existing.ref

  /** @type {number | null} */
  let value = parseSize(localStorage.getItem(storageKey))
  /** @type {() => void} */
  let notify = () => {}
  /** @param {number | null} next */
  const update = (next) => {
    if (next === value) return
    value = next
    notify()
  }
  const ref = customRef((track, trigger) => {
    notify = trigger
    return {
      get() {
        track()
        return value
      },
      set(next) {
        const normalized = next !== null && next > 0 ? Math.round(next) : null
        if (normalized === value) return
        try {
          if (normalized === null) {
            localStorage.removeItem(storageKey)
          } else {
            localStorage.setItem(storageKey, String(normalized))
          }
        } catch {
          // Without storage the size still applies until the app reloads.
        }
        update(normalized)
      }
    }
  })
  sizes.set(storageKey, { ref, update })
  return ref
}
