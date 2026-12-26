// @ts-check

/**
 * Tells the app about a change.
 * @param {string} name
 * @param {unknown} data
 */
export function emit(name, data) {
  // @ts-ignore set in core.js
  globalThis.OpenTubeXCore.emit(name, JSON.stringify(data))
}
