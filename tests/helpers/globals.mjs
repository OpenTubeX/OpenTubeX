/**
 * Defines globals for the rest of a test and restores the previous ones afterwards.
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
