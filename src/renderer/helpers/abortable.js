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
