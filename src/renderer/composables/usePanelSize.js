// @ts-check
import { customRef } from 'vue'

/** @type {Map<string, import('vue').Ref<number | null>>} */
const sizes = new Map()

/**
 * The height a sidebar panel was resized to, or null while it keeps its
 * default. Every panel with the same key shares the size, so open tabs follow
 * a resize, and it is kept in local storage for later panels.
 * @param {string} storageKey
 * @returns {import('vue').Ref<number | null>}
 */
export function usePanelSize(storageKey) {
  let size = sizes.get(storageKey)
  if (size) return size

  const stored = Number.parseFloat(localStorage.getItem(storageKey) ?? '')
  /** @type {number | null} */
  let value = stored > 0 ? stored : null
  size = customRef((track, trigger) => ({
    get() {
      track()
      return value
    },
    set(next) {
      const normalized = next !== null && next > 0 ? Math.round(next) : null
      if (normalized === value) return
      value = normalized
      if (value === null) {
        localStorage.removeItem(storageKey)
      } else {
        localStorage.setItem(storageKey, String(value))
      }
      trigger()
    }
  }))
  sizes.set(storageKey, size)
  return size
}
