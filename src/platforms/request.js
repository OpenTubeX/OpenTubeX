// @ts-check
import { withRequestTimeout } from '../sharedUtils.js'

/**
 * @typedef {import('./types.js').PlatformFetch} PlatformFetch
 */

export const PLATFORM_REQUEST_TIMEOUT_MS = 15_000

/**
 * Requests a platform without cookies or a referrer, unless `init` asks for
 * them, and gives up after the request timeout or with `signal`.
 * @param {PlatformFetch} fetch
 * @param {string} url
 * @param {RequestInit} [init]
 * @param {AbortSignal} [signal]
 * @returns {Promise<Response>}
 */
export function platformFetch(fetch, url, init = {}, signal) {
  const callerSignal = init.signal && signal ? AbortSignal.any([init.signal, signal]) : (init.signal ?? signal)
  return fetch(url, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    ...init,
    signal: withRequestTimeout(callerSignal ?? undefined, PLATFORM_REQUEST_TIMEOUT_MS)
  })
}

/**
 * Reads a platform's response, which must be successful, or a 404 that
 * returns null with `nullOn404`.
 * @param {Response} response
 * @param {string} platform the platform's name, for errors
 * @param {{ as?: 'json' | 'text', nullOn404?: boolean }} [options]
 * @returns {Promise<any>} the text, or the JSON object or array
 */
export async function readPlatformResponse(response, platform, { as = 'json', nullOn404 = true } = {}) {
  if (nullOn404 && response.status === 404) return null
  if (!response.ok) throw new Error(`${platform} returned HTTP ${response.status}`)
  if (as === 'text') return response.text()
  let data
  try {
    data = await response.json()
  } catch (error) {
    // A cancelled or timed out body read is not malformed data
    if (error?.name === 'AbortError' || error?.name === 'TimeoutError') throw error
    data = null
  }
  if (!data || typeof data !== 'object') throw new Error(`${platform} returned no data`)
  return data
}

/**
 * `platformFetch` and `readPlatformResponse` in one.
 * @param {PlatformFetch} fetch
 * @param {string} url
 * @param {{ platform: string, init?: RequestInit, signal?: AbortSignal, as?: 'json' | 'text', nullOn404?: boolean }} options
 * @returns {Promise<any>}
 */
export async function platformRequest(fetch, url, { platform, init, signal, as, nullOn404 }) {
  return readPlatformResponse(await platformFetch(fetch, url, init, signal), platform, { as, nullOn404 })
}
