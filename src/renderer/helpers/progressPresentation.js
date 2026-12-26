/**
 * Capacitor shows native progress while a subscription refresh runs in the
 * background and keeps the global bottom progress bar visible in the app.
 * @param {boolean} showAsNotification
 */
export function shouldUseProgressToast(showAsNotification) {
  return !process.env.IS_CAPACITOR && showAsNotification
}

/**
 * Desktop shows a short start toast when the persistent notification is turned
 * off. Capacitor keeps the view clear because it has native and in-app progress.
 * @param {boolean} showAsNotification
 */
export function shouldShowProgressStartToast(showAsNotification) {
  return !process.env.IS_CAPACITOR && !showAsNotification
}
