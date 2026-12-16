// @ts-check
import { getApiOrder, usesInvidiousApi } from '../../../apiBackends'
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

/**
 * The signal for a request to the preferred API by code that retries on the
 * other API itself when it fails, like {@link requestWithFallback}. With a
 * fallback, requests sent with it fail at once when only their server is
 * unreachable; otherwise it is the given signal.
 * @param {{ backend: string, fallback: boolean }} options the backendPreference and backendFallback settings
 * @param {AbortSignal} [signal] the caller's signal, which also aborts it
 * @returns {AbortSignal | undefined}
 */
export function preferredApiSignal({ backend, fallback }, signal) {
  if (getApiOrder(backend, fallback, !!process.env.SUPPORTS_LOCAL_API).length < 2) return signal
  // Released with the caller's signal, or when no request holds it anymore
  return createFailOverSignal(signal).signal
}

/**
 * The signal for a request to the Invidious-compatible API by code that falls
 * back to the local API when it fails, see {@link preferredApiSignal}. When
 * that API is the fallback, it is the given signal.
 * @param {{ backend: string, fallback: boolean }} options the backendPreference and backendFallback settings
 * @param {AbortSignal} [signal]
 * @returns {AbortSignal | undefined}
 */
export function invidiousFallbackSignal({ backend, fallback }, signal = undefined) {
  return usesInvidiousApi(backend) ? preferredApiSignal({ backend, fallback }, signal) : signal
}
