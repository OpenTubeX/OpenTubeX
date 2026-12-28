// @ts-check
import { getWaitingOrigins } from '../networkRecovery.js'
import { waitForRequest } from './requestWait.js'

/**
 * Starts a request whose result is cached for several callers, such as the
 * video cards that need the same data. Callers pass a signal to stop waiting.
 * The request goes on without them, except while its server is unreachable:
 * it would then wait in the network recovery queue for nobody, so it is
 * aborted with its last caller.
 * @template T
 * @param {string} url
 * @param {(signal: AbortSignal) => Promise<T>} start
 * @param {() => void} forget removes the request from the caller's cache, before it is aborted
 * @returns {(signal?: AbortSignal) => Promise<T>} waits for the request
 */
export function createSharedRequest(url, start, forget) {
  const controller = new AbortController()
  const request = start(controller.signal)
  let callers = 0
  return signal => {
    callers++
    return waitForRequest(request, signal, () => {
      if (--callers > 0 || !getWaitingOrigins().some(origin => url.startsWith(origin))) return
      forget()
      controller.abort()
    })
  }
}
