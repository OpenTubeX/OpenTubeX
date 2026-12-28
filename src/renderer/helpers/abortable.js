// @ts-check
import { waitForRequest } from './api/requestWait.js'

/**
 * Waits for a promise, but stops waiting once the signal aborts. The work
 * behind the promise keeps running.
 * @template T
 * @param {Promise<T>} promise
 * @param {AbortSignal} signal
 * @returns {Promise<T | undefined>} undefined when the signal aborted first
 */
export function waitUnlessAborted(promise, signal) {
  return waitForRequest(promise, signal).catch(error => {
    if (!signal.aborted) throw error
  })
}

/**
 * A signal for the requests of a watcher, which aborts once the watcher runs
 * again or its component unmounts. A request to an unreachable server waits for
 * it to answer, and would keep the component in memory all that time.
 * @param {(cleanup: () => void) => void} onCleanup
 * @returns {AbortSignal}
 */
export function createCleanupSignal(onCleanup) {
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  return controller.signal
}
