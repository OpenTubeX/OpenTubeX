/**
 * Whether the user agent belongs to a phone or tablet, by the rules of Shaka's
 * `UI#isMobile()`, which picks the compact control bar and its menu.
 * @param {{ userAgent?: string, vendor?: string, maxTouchPoints?: number, userAgentData?: { mobile?: boolean } } | undefined} [navigator]
 */
export function isMobileUserAgent(navigator = globalThis.navigator) {
  const userAgent = navigator?.userAgent ?? ''
  if (/oculus|quest|smart[ _]?tv|android ?tv/i.test(userAgent)) return false
  if (/iphone|ipad|ipod|android/i.test(userAgent)) return true
  // iPads send the user agent of a Mac, which has no touch screen.
  if (navigator?.vendor?.includes('Apple')) return (navigator.maxTouchPoints ?? 0) > 1
  return navigator?.userAgentData?.mobile === true
}

/** Whether this is the web app in a phone's or tablet's browser. */
export const isMobileWeb = !process.env.IS_ELECTRON && !process.env.IS_CAPACITOR && isMobileUserAgent()

/**
 * Whether the player uses the phone apps' controls, gestures, and styles. The
 * styles select `.appMobilePlayer` on <html>, see rootClasses.js.
 */
export const usesMobilePlayer = !!process.env.IS_CAPACITOR || isMobileWeb

/**
 * Like {@link usesMobilePlayer}, but E2E tests also get the phone apps'
 * controls in Electron, by adding the apps' class.
 */
export function isMobilePlayer() {
  return usesMobilePlayer || document.querySelector('.app')?.classList.contains('capacitorTabs') === true
}
