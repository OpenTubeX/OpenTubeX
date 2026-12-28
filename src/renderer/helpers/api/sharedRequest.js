// @ts-check
import { connectionEvents, getWaitingOrigins } from '../networkRecovery.js'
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
  const origin = URL.parse(url)?.origin
  let callers = 0
  const abortIfAbandoned = () => {
    if (callers > 0 || !getWaitingOrigins().includes(origin)) return
    forget()
    controller.abort()
  }
  const request = start(controller.signal)
  // The server can also turn out to be unreachable after the last caller left
  connectionEvents.addEventListener('waiting', abortIfAbandoned)
  const settled = () => connectionEvents.removeEventListener('waiting', abortIfAbandoned)
  request.then(settled, settled)
  return signal => {
    callers++
    return waitForRequest(request, signal, () => {
      callers--
      abortIfAbandoned()
    })
  }
}
