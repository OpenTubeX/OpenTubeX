/**
 * Defines globals for the rest of a test and restores the previous ones afterwards. Hooks run in
 * the order they were added, so cleanup that uses these globals has to be added before this call.
 * @param {import('node:test').TestContext} t
 * @param {Record<string, unknown>} values
 */
export function stubGlobals(t, values) {
  for (const [name, value] of Object.entries(values)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous)
      else delete globalThis[name]
    })
  }
}

/**
 * A `localStorage` or `sessionStorage` whose contents the test can read and change in `values`.
 * @param {Map<string, string>} [values]
 */
export const memoryStorage = (values = new Map()) => ({
  get length() { return values.size },
  key: index => [...values.keys()][index] ?? null,
  getItem: key => values.get(key) ?? null,
  setItem(key, value) { values.set(key, String(value)) },
  removeItem(key) { values.delete(key) },
  clear() { values.clear() },
})
