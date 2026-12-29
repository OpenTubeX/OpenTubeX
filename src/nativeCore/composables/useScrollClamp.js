// @ts-check
// Takes the place of the WebView interface's scroll correction in the native
// core, which draws nothing that could scroll. It would load its scrollbars.

/** @returns {() => void} */
export function useScrollClamp() {
  return () => {}
}
