import { createAbortError } from './requestErrors.js'

/**
 * A pending request keeps these callbacks until it settles, so they reach the
 * caller only through `waiter`, which lets go of it once it stops waiting.
 * @template T
 * @param {Promise<T>} request
 * @param {{ resolve: ((response: T) => void) | null, reject: ((error: any) => void) | null }} waiter
 */
function settleWaiter(request, waiter) {
  request.then(response => waiter.resolve?.(response), error => waiter.reject?.(error))
}

/**
 * @template T
 * @param {Promise<T>} request
 * @param {AbortSignal | undefined} signal
 * @param {() => void} [abortNative]
 */
export function waitForRequest(request, signal, abortNative) {
  if (!signal) return request
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      waiter.resolve = null
      waiter.reject = null
      abortNative?.()
      reject(createAbortError())
    }
    const waiter = {
      resolve(response) {
        signal.removeEventListener('abort', onAbort)
        resolve(response)
      },
      reject(error) {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      }
    }
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })

    // Inlined, the callbacks would share this scope and keep the signal, whose
    // error keeps the caller through its stack trace
    /** @__NOINLINE__ */ settleWaiter(request, waiter)
  })
}
