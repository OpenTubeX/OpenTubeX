// @ts-check

// YouTube publishes new player scripts several times a week
export const PLAYER_SCRIPT_REFRESH_INTERVAL_MS = 6 * 60 * 60 * 1000

/**
 * Keeps YouTube's current player script cached while the app runs, so the
 * first video after YouTube updates it does not wait for it to download and
 * be parsed. Each refresh waits until the app is idle.
 * @param {object} options
 * @param {() => boolean} options.shouldRefresh
 * @param {() => Promise<void>} options.refresh
 * @param {number} [options.intervalMs]
 * @returns {() => void} stops refreshing
 */
export function startPlayerScriptRefresh({ shouldRefresh, refresh, intervalMs = PLAYER_SCRIPT_REFRESH_INTERVAL_MS }) {
  const useIdleCallback = typeof globalThis.requestIdleCallback === 'function'
  /** @type {number | ReturnType<typeof setTimeout> | null} */
  let pending = null

  const run = () => {
    pending = null
    if (!shouldRefresh()) return
    refresh().catch(error => console.warn('Could not prepare YouTube\'s player script', error))
  }
  const schedule = () => {
    if (pending !== null) return
    pending = useIdleCallback ? globalThis.requestIdleCallback(run, { timeout: 10_000 }) : setTimeout(run, 1000)
  }

  schedule()
  const interval = setInterval(schedule, intervalMs)
  return () => {
    clearInterval(interval)
    if (pending === null) return
    if (useIdleCallback) globalThis.cancelIdleCallback(/** @type {number} */ (pending))
    else clearTimeout(pending)
    pending = null
  }
}
