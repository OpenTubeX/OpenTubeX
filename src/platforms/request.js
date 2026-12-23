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

/** Thrown for responses larger than their reader takes */
export class ResponseTooLargeError extends Error {
  constructor() {
    super('The response is too large')
    this.name = 'ResponseTooLargeError'
  }
}

/**
 * Reads the text of a response, up to a size. Responses that declare or turn
 * out to be larger are cancelled.
 * @param {Response} response
 * @param {number} maxBytes
 * @returns {Promise<string>}
 * @throws {ResponseTooLargeError} once the response is larger
 */
export async function readLimitedText(response, maxBytes) {
  if (Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel()
    throw new ResponseTooLargeError()
  }
  const { text, complete } = await readUpTo(response, maxBytes)
  if (!complete) throw new ResponseTooLargeError()
  return text
}

/**
 * Reads the start of a response's text, and cancels the rest.
 * @param {Response} response
 * @param {number} maxBytes about how much it reads, rounded up to whole chunks of the body
 * @returns {Promise<string>}
 */
export async function readTextPrefix(response, maxBytes) {
  return (await readUpTo(response, maxBytes)).text
}

/**
 * @param {Response} response
 * @param {number} maxBytes
 * @returns {Promise<{ text: string, complete: boolean }>} `complete` is false once
 *   the body turned out larger, which is then cancelled
 */
async function readUpTo(response, maxBytes) {
  if (response.body === null) return { text: '', complete: true }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let text = ''
  let bytes = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return { text: text + decoder.decode(), complete: true }
      bytes += value.byteLength
      text += decoder.decode(value, { stream: true })
      if (bytes > maxBytes) {
        await reader.cancel()
        return { text, complete: false }
      }
    }
  } finally {
    reader.releaseLock()
  }
}
