// @ts-check

/**
 * Small helpers that the main process, the preload scripts and the renderer
 * share. This module has no dependencies, so any of them can import it.
 */

/** A YouTube video ID, without anything around it */
const VIDEO_ID_REGEX = /^[\w-]{11}$/

/**
 * @param {unknown} value
 * @returns {value is string}
 */
export function isVideoId(value) {
  return typeof value === 'string' && VIDEO_ID_REGEX.test(value)
}

/**
 * Addresses from feeds and other sites can point anywhere. Only plain web URLs
 * without embedded credentials are accepted.
 * @param {unknown} value
 * @param {string} [base]
 * @returns {string | null}
 */
export function normalizeHttpUrl(value, base) {
  if (typeof value !== 'string' || value.trim() === '') return null
  const url = URL.parse(value.trim(), base)
  if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) return null
  return url.href
}

/**
 * The comment a YouTube post link highlights, as the post page's query.
 * @param {URL} url
 * @returns {{ commentId?: string }}
 */
export function getLinkedCommentQuery(url) {
  const commentId = url.searchParams.get('lc')
  return commentId && /^[\w.-]+$/.test(commentId) ? { commentId } : {}
}

/**
 * An object that isn't an array, such as parsed JSON.
 * @param {unknown} value
 * @returns {value is Record<string, any>}
 */
export function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * An object literal or an object without a prototype, unlike class instances
 * such as dates and maps.
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
export function isPlainObject(value) {
  return isRecord(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
}

/**
 * @template T
 * @param {Promise<T> | T} promise
 * @param {number} ms
 * @param {() => void} onTimeout settles the returned promise
 * @param {(value: T) => void} resolve
 * @param {(reason: unknown) => void} reject
 */
function race(promise, ms, onTimeout, resolve, reject) {
  const timer = setTimeout(onTimeout, ms)
  Promise.resolve(promise).then(resolve, reject).finally(() => clearTimeout(timer))
}

/**
 * Settles like `promise`, or rejects when it takes longer than `ms`.
 * @template T
 * @param {Promise<T>} promise
 * @param {number} ms
 * @param {string} [message]
 * @returns {Promise<T>}
 */
export function withTimeout(promise, ms, message = 'Timed out') {
  return new Promise((resolve, reject) => {
    race(promise, ms, () => reject(new Error(message)), resolve, reject)
  })
}

/**
 * Settles like `promise`, or resolves with `fallback` when it takes longer than `ms`.
 * @template T, F
 * @param {Promise<T>} promise
 * @param {number} ms
 * @param {F} [fallback]
 * @returns {Promise<T | F>}
 */
export function withTimeoutFallback(promise, ms, fallback) {
  return new Promise((resolve, reject) => {
    race(promise, ms, () => resolve(/** @type {F} */ (fallback)), resolve, reject)
  })
}

/**
 * Waits `ms`, or rejects with the signal's reason when it aborts first.
 * @param {number} ms
 * @param {AbortSignal} [signal]
 * @returns {Promise<void>}
 */
export function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason)
      return
    }
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal?.reason)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * A signal for a request that aborts with the caller's signal, or when the
 * request takes longer than `ms`.
 * @param {AbortSignal | null | undefined} signal
 * @param {number} ms
 * @returns {AbortSignal}
 */
export function withRequestTimeout(signal, ms) {
  const timeout = AbortSignal.timeout(ms)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

/** How often a long wait compares its deadline with the clock */
const DEADLINE_CHECK_MS = 60_000

/**
 * Runs `callback` once the clock reaches a time. Timers don't count the time
 * that the device sleeps, so a single long one would run late by that much.
 * @param {() => void} callback
 * @param {number} timestamp in ms since the epoch
 * @returns {() => void} cancels it
 */
export function runAt(callback, timestamp) {
  /** @type {ReturnType<typeof setTimeout>} */
  let timer
  const wait = () => {
    const remaining = timestamp - Date.now()
    timer = remaining > DEADLINE_CHECK_MS
      ? setTimeout(wait, DEADLINE_CHECK_MS)
      : setTimeout(callback, Math.max(0, remaining))
  }
  wait()
  return () => clearTimeout(timer)
}
