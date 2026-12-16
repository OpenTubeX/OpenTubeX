// @ts-check
import { getApiOrder } from '../../../apiBackends'
import { showInvidiousFallbackToast } from '../utils'
import { createFailOverSignal } from '../networkRecovery'

/**
 * Requests data from the preferred API and, if the user allows it, retries a
 * failed request once on the other one. Before falling back from an
 * Invidious instance or Yattee server to the local API, which contacts
 * YouTube directly, it warns on all tabs.
 *
 * Each request gets the signal to send its requests with. With a fallback,
 * the preferred API's signal fails a request to an unreachable server at once,
 * instead of waiting for it, so the other API can answer.
 * @template T
 * @param {Record<import('../../../apiBackends').Api, (signal: AbortSignal | undefined) => Promise<T>>} requests
 * @param {object} options
 * @param {string} options.backend the backendPreference setting
 * @param {boolean} options.fallback the backendFallback setting
 * @param {AbortSignal} [options.signal] a cancelled request does not fall back
 * @param {(error: unknown) => boolean} [options.canFallBack] false for errors the other API would repeat
 * @returns {Promise<{ api: import('../../../apiBackends').Api, result: T }>}
 */
export async function requestWithFallback(requests, { backend, fallback, signal, canFallBack = () => true }) {
  const [preferred, alternative] = getApiOrder(backend, fallback, !!process.env.SUPPORTS_LOCAL_API)
  if (!alternative) return { api: preferred, result: await requests[preferred](signal) }
  const attempt = createFailOverSignal(signal)
  try {
    return { api: preferred, result: await requests[preferred](attempt.signal) }
  } catch (error) {
    if (signal?.aborted || !canFallBack(error)) throw error
    if (alternative === 'local') showInvidiousFallbackToast(backend)
    return { api: alternative, result: await requests[alternative](signal) }
  } finally {
    attempt.release()
  }
}
