// @ts-check
import { findCaptionByLocale } from '../../../captionLanguages.js'
import { withoutNetworkRecovery } from '../networkRecovery.js'
import { avoidUnreachableGoogleVideoHost } from './googleVideoFallback.js'
import {
  getAdaptiveFormatDecodingConfig,
  getAdaptiveFormatsDecodingConfigs,
  getCachedDecodingInfoSync,
  prewarmDecodingInfo,
  queryDecodingInfoCached,
} from './decodingInfoCache.js'
import { ORIGINAL_AUDIO } from './defaultAudioTrack.js'
import { chooseStartVariant, loadBandwidthEstimate } from './startQuality.js'
import {
  chooseAutoVariants,
  getCodecCandidates,
  getCodecPrefixes,
  getFallbackCodecPrefixes,
  getHigherFallbackVariants,
  preferredVideoDecodingAttributes,
} from './videoCodecPreference.js'
import { getAutoQualityMaxPixels } from './networkQualityLimit.js'
import { DESKTOP_USER_AGENT } from '../api/capacitor-http.js'

const HTTP_IN_HEX = 0x68747470 // "http"
const YOUTUBE_POST_BODY = new Uint8Array([0x78, 0])
const CACHE_TTL_MS = 10 * 60 * 1000
const PREFETCH_TIMEOUT_MS = 8000
const MAX_CACHE_BYTES = process.env.IS_CAPACITOR ? 12 * 1024 * 1024 : 24 * 1024 * 1024
const MAX_CACHEABLE_SHAKA_SEGMENT_BYTES = 1_536_000
const MAX_CACHEABLE_SHAKA_OFFSET = 2_000_000
const MIN_OVERLAP_FOR_TAIL_STITCH = 64 * 1024
const MAX_REDIRECT_BODY_BYTES = 16_384

// Byte-budget caps for the combined init + index + Segment 0 prefix request.
// Sized from format bitrate so a single HTTP request covers the first media
// segment (~5s video / ~10s audio) without over-fetching.
const MIN_VIDEO_MEDIA_PREFIX_BYTES = 262_144
const MAX_VIDEO_MEDIA_PREFIX_BYTES = 1_600_000
const MIN_AUDIO_MEDIA_PREFIX_BYTES = 196_608
const MAX_AUDIO_MEDIA_PREFIX_BYTES = 262_144
const VIDEO_PREFIX_SECONDS = 6.8
const AUDIO_PREFIX_SECONDS = 11
const RESUME_SEGMENT_MAX_BYTES = 1_536_000

/**
 * @typedef {object} CachedRange
 * @property {number} start inclusive byte offset
 * @property {number} requestedEnd inclusive byte offset originally requested
 * @property {Uint8Array[]} chunks accumulated chunks while streaming
 * @property {Uint8Array | null} flat compacted buffer once complete
 * @property {number} receivedBytes total bytes received from `start`
 * @property {boolean} done true once the stream finished
 * @property {boolean} failed true if the request errored or returned non-2xx
 * @property {number} status HTTP status code
 * @property {Record<string, string>} headers response headers
 * @property {string} uri final response URI
 * @property {string} host server the player itself would request the range from
 * @property {Array<{ needBytes: number, resolve: () => void, reject: (error: any) => void }>} waiters
 * @property {AbortController | null} controller active abort controller while streaming
 * @property {number} cachedAt timestamp for TTL/LRU
 */

/**
 * @typedef {object} StreamCacheEntry
 * @property {string} key
 * @property {string | null} redirectedBaseUrl
 * @property {CachedRange[]} ranges
 * @property {number} lastUsedAt
 */

/** @type {Map<string, StreamCacheEntry>} */
const streamCache = new Map()
let totalCachedBytes = 0

/** @type {{ videoId: string, startTime: number, controllers: AbortController[] } | null} */
let activeIntentPrefetch = null
/** @type {{ videoId: string, startTime: number, controllers: AbortController[] } | null} */
let activeUpcomingPrefetch = null
// A newer prefetch of the same kind, or a cleared cache, supersedes one still picking its formats
const prefetchGenerations = { intent: 0, upcoming: 0 }
// A response requested before the cache was cleared must not fill it again
let cacheGeneration = 0

/**
 * Aborts the prefetch of a video the viewer has left, as soon as they open
 * another one, even when that one never prefetches its own media.
 * @param {string} videoId the video the viewer opens now
 */
export function setMediaIntentVideo(videoId) {
  if (activeIntentPrefetch?.videoId === videoId) return
  abortPrefetchGroup(activeIntentPrefetch)
  activeIntentPrefetch = null
  prefetchGenerations.intent++
  adoptUpcomingPrefetch(videoId)
}

/**
 * Makes the prefetch of the upcoming video the one of the opened video when
 * they match, so opening another one later aborts its requests too.
 * @param {string} videoId
 */
function adoptUpcomingPrefetch(videoId) {
  if (activeUpcomingPrefetch?.videoId !== videoId) return
  activeIntentPrefetch = activeUpcomingPrefetch
  activeUpcomingPrefetch = null
}

/** @type {any} */
let cachedSabrHttpPlugin = null

/**
 * Lazily loads the Capacitor SabrHttp plugin on iOS without pulling Capacitor
 * into Electron or unit-test environments that do not need it.
 */
async function getIosSabrPlugin() {
  if (!process.env.IS_IOS) return null
  if (cachedSabrHttpPlugin) return cachedSabrHttpPlugin
  const { registerPluginOnce } = await import('../capacitorPlugins.js')
  cachedSabrHttpPlugin = registerPluginOnce('SabrHttp')
  return cachedSabrHttpPlugin
}

/**
 * Extracts a stable byte-identity key for a googlevideo `/videoplayback` URL.
 * Two URLs with the same `(id, itag, lmt, clen)` serve identical bytes even
 * across CDN mirror redirects or refreshed `expire` parameters.
 * @param {string | URL} input
 * @returns {string | null}
 */
export function getGoogleVideoStreamKey(input) {
  let url
  try {
    url = input instanceof URL ? input : new URL(input)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.googlevideo.com') || url.pathname !== '/videoplayback') {
    return null
  }
  const id = url.searchParams.get('id')
  const itag = url.searchParams.get('itag')
  const lmt = url.searchParams.get('lmt')
  if (!id || !itag || !lmt) return null
  const clen = url.searchParams.get('clen') ?? ''
  return `gv:${id}:${itag}:${lmt}:${clen}`
}

/**
 * Parses a byte range from either YouTube's `range` query param or a `Range`
 * HTTP header.
 * @param {string | URL} input
 * @param {Record<string, string> | undefined} [headers]
 * @returns {{ start: number, end: number | null } | null}
 */
export function parseByteRange(input, headers) {
  /** @type {string | null} */
  let rangeText = null
  try {
    const url = input instanceof URL ? input : new URL(input)
    rangeText = url.searchParams.get('range')
  } catch {}
  if (!rangeText && headers) {
    const key = Object.keys(headers).find(name => name.toLowerCase() === 'range')
    if (key) {
      const match = /^bytes=(\d+)-(\d*)$/i.exec(headers[key].trim())
      if (match) rangeText = `${match[1]}-${match[2]}`
    }
  }
  if (!rangeText) return null
  const match = /^(\d+)-(\d*)$/.exec(rangeText.trim())
  if (!match) return null
  const start = Number(match[1])
  const end = match[2] === '' ? null : Number(match[2])
  if (!Number.isFinite(start) || start < 0 || (end !== null && (!Number.isFinite(end) || end < start))) {
    return null
  }
  return { start, end }
}

/**
 * Strips `range` and `alr` from a redirected googlevideo URL so it can serve
 * as the base URL for subsequent range requests.
 * @param {string} redirectUrl
 * @returns {string | null}
 */
function normalizeRedirectBaseUrl(redirectUrl) {
  try {
    const parsed = new URL(redirectUrl.trim())
    if (parsed.protocol !== 'https:' || !parsed.hostname.endsWith('.googlevideo.com')) return null
    parsed.searchParams.delete('range')
    parsed.searchParams.delete('alr')
    return parsed.toString()
  } catch {
    return null
  }
}

/**
 * @param {string} url
 * @returns {string}
 */
function getHost(url) {
  try {
    return new URL(url).hostname
  } catch {
    return ''
  }
}

/**
 * @param {CachedRange} range
 * @returns {Uint8Array}
 */
function flattenRange(range) {
  if (range.flat) return range.flat
  if (range.chunks.length === 0) return new Uint8Array(0)
  if (range.chunks.length === 1) {
    if (range.done) {
      range.flat = range.chunks[0]
      range.chunks = []
      return range.flat
    }
    return range.chunks[0]
  }
  const out = new Uint8Array(range.receivedBytes)
  let offset = 0
  for (const chunk of range.chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  if (range.done) {
    range.flat = out
    range.chunks = []
  }
  return out
}

/**
 * Slices `[start, end]` (inclusive) out of a `CachedRange` into a standalone
 * `ArrayBuffer` (safe for Shaka/MSE to transfer or mutate).
 * @param {CachedRange} range
 * @param {number} start
 * @param {number | null} end
 * @returns {ArrayBuffer}
 */
function sliceRangeBytes(range, start, end) {
  const relStart = start - range.start
  const availableEnd = range.receivedBytes
  const relEndExclusive = end === null ? availableEnd : Math.min(end - range.start + 1, availableEnd)
  const length = Math.max(0, relEndExclusive - relStart)
  const out = new Uint8Array(length)
  if (length === 0) return out.buffer

  if (range.flat) {
    out.set(range.flat.subarray(relStart, relStart + length))
    return out.buffer
  }

  let chunkOffset = 0
  let written = 0
  for (const chunk of range.chunks) {
    const chunkEnd = chunkOffset + chunk.byteLength
    if (chunkEnd > relStart && chunkOffset < relStart + length) {
      const copyStart = Math.max(0, relStart - chunkOffset)
      const copyEnd = Math.min(chunk.byteLength, relStart + length - chunkOffset)
      out.set(chunk.subarray(copyStart, copyEnd), written)
      written += copyEnd - copyStart
      if (written >= length) break
    }
    chunkOffset = chunkEnd
  }
  return out.buffer
}

/**
 * @param {string} key
 * @returns {StreamCacheEntry}
 */
function getOrCreateEntry(key) {
  let entry = streamCache.get(key)
  const now = Date.now()
  if (entry) {
    streamCache.delete(key)
    entry.lastUsedAt = now
    streamCache.set(key, entry)
    return entry
  }
  entry = { key, redirectedBaseUrl: null, ranges: [], lastUsedAt: now }
  streamCache.set(key, entry)
  return entry
}

/**
 * @param {StreamCacheEntry} entry
 */
function removeEntry(entry) {
  for (const range of entry.ranges) {
    // Detach the range first, so its aborted reader neither adds bytes nor releases them again
    range.failed = true
    range.controller?.abort()
    range.controller = null
    totalCachedBytes -= range.receivedBytes
    range.receivedBytes = 0
    range.chunks = []
    range.flat = null
    for (const waiter of range.waiters) waiter.reject(new Error('Cache evicted'))
    range.waiters = []
  }
  entry.ranges = []
  streamCache.delete(entry.key)
  if (totalCachedBytes < 0) totalCachedBytes = 0
}

/** @param {string | null} [protectedKey] */
function evictCacheIfNeeded(protectedKey = null) {
  const now = Date.now()
  for (const entry of [...streamCache.values()]) {
    if (now - entry.lastUsedAt > CACHE_TTL_MS && entry.key !== protectedKey) {
      removeEntry(entry)
    }
  }
  for (const entry of [...streamCache.values()]) {
    if (totalCachedBytes <= MAX_CACHE_BYTES) break
    if (entry.key === protectedKey) continue
    // Prefer not evicting an entry that is actively streaming right now
    if (entry.ranges.some(r => !r.done && !r.failed)) continue
    removeEntry(entry)
  }
  for (const entry of [...streamCache.values()]) {
    if (totalCachedBytes <= MAX_CACHE_BYTES) break
    if (entry.key === protectedKey) continue
    removeEntry(entry)
  }
}

/** Clears all cached media bytes and aborts in-flight prefetches. */
export function clearMediaPrefixCache() {
  cacheGeneration++
  prefetchGenerations.intent++
  prefetchGenerations.upcoming++
  abortPrefetchGroup(activeIntentPrefetch)
  activeIntentPrefetch = null
  abortPrefetchGroup(activeUpcomingPrefetch)
  activeUpcomingPrefetch = null
  for (const entry of [...streamCache.values()]) {
    removeEntry(entry)
  }
  totalCachedBytes = 0
}

/**
 * @param {{ videoId: string, controllers: AbortController[] } | null} group
 */
function abortPrefetchGroup(group) {
  if (!group) return
  for (const controller of group.controllers) {
    controller.abort()
  }
}

/**
 * @param {CachedRange} range
 */
function notifyRangeWaiters(range) {
  if (range.waiters.length === 0) return
  const remaining = []
  for (const waiter of range.waiters) {
    if (range.failed) {
      waiter.reject(new Error('Prefetch failed'))
    } else if (range.done || range.receivedBytes >= waiter.needBytes) {
      waiter.resolve()
    } else {
      remaining.push(waiter)
    }
  }
  range.waiters = remaining
}

/**
 * Waits until `range` has at least `needBytes` received, finishes, fails, or
 * `signal` aborts.
 * @param {CachedRange} range
 * @param {number} needBytes
 * @param {AbortSignal | undefined} signal
 * @returns {Promise<void>}
 */
function waitForRangeBytes(range, needBytes, signal) {
  if (range.failed) return Promise.reject(new Error('Prefetch failed'))
  if (range.done || range.receivedBytes >= needBytes) return Promise.resolve()
  if (signal?.aborted) return Promise.reject(new Error('Aborted'))

  return new Promise((resolve, reject) => {
    const waiter = {
      needBytes,
      resolve: () => {
        signal?.removeEventListener('abort', onAbort)
        resolve()
      },
      reject: (/** @type {any} */ error) => {
        signal?.removeEventListener('abort', onAbort)
        reject(error)
      }
    }
    const onAbort = () => {
      const idx = range.waiters.indexOf(waiter)
      if (idx !== -1) range.waiters.splice(idx, 1)
      reject(new Error('Aborted'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    range.waiters.push(waiter)
  })
}

/**
 * Checks whether the first 4 bytes of a buffer are ASCII `"http"`, which
 * YouTube's `alr=yes` uses to return an application-level redirect URL.
 * @param {Uint8Array} bytes
 */
function startsWithHttp(bytes) {
  if (bytes.byteLength <= 4) return false
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0) === HTTP_IN_HEX
}

/**
 * Parses an MP4 `sidx` box (starting at `sidxOffset` in the file) to locate
 * the byte range of the segment containing `targetTimeSeconds`.
 * Returns `null` if the box is not a valid `sidx` or doesn't cover `targetTimeSeconds`.
 * @param {Uint8Array} sidxBytes
 * @param {number} sidxOffset
 * @param {number} targetTimeSeconds
 * @returns {{ start: number, end: number } | null}
 */
export function findMp4SegmentRangeAtTime(sidxBytes, sidxOffset, targetTimeSeconds) {
  if (sidxBytes.byteLength < 32 || targetTimeSeconds < 0) return null
  const view = new DataView(sidxBytes.buffer, sidxBytes.byteOffset, sidxBytes.byteLength)
  let boxSize = view.getUint32(0)
  const boxType = view.getUint32(4)
  let offset = 8
  if (boxSize === 1) {
    if (sidxBytes.byteLength < 40) return null
    boxSize = view.getUint32(8) * 2 ** 32 + view.getUint32(12)
    offset = 16
  }
  if (boxType !== 0x73696478 /* 'sidx' */ || boxSize < 32) return null

  const version = view.getUint8(offset)
  offset += 4 // version + flags
  offset += 4 // reference_ID
  const timescale = view.getUint32(offset)
  offset += 4
  if (!timescale) return null

  let currentTime
  let firstOffset
  if (version === 0) {
    currentTime = view.getUint32(offset)
    firstOffset = view.getUint32(offset + 4)
    offset += 8
  } else {
    currentTime = view.getUint32(offset) * 2 ** 32 + view.getUint32(offset + 4)
    firstOffset = view.getUint32(offset + 8) * 2 ** 32 + view.getUint32(offset + 12)
    offset += 16
  }
  offset += 2 // reserved
  const referenceCount = view.getUint16(offset)
  offset += 2

  const targetTicks = targetTimeSeconds * timescale
  let byteOffset = sidxOffset + boxSize + firstOffset
  for (let i = 0; i < referenceCount && offset + 12 <= sidxBytes.byteLength; i++) {
    const firstWord = view.getUint32(offset)
    const refType = (firstWord >>> 31) & 1
    const refSize = firstWord & 0x7fffffff
    const subsegDuration = view.getUint32(offset + 4)
    offset += 12
    if (refType !== 0 || refSize <= 0) return null
    const segStart = byteOffset
    const segEnd = byteOffset + refSize - 1
    const nextTime = currentTime + subsegDuration
    if (targetTicks < nextTime || i === referenceCount - 1) {
      return { start: segStart, end: segEnd }
    }
    byteOffset += refSize
    currentTime = nextTime
  }
  return null
}

/**
 * Fetches a single byte range from `googlevideo.com` using the platform's
 * exact media transport (Electron POST+alr, Android GET via OkHttp WebView
 * interception, iOS GET via SabrHttp+WKURLSchemeHandler), streaming chunks
 * progressively into `range`.
 * @param {StreamCacheEntry} entry
 * @param {string} baseUrl
 * @param {number} start
 * @param {number} end
 * @param {AbortController} controller
 * @returns {CachedRange}
 */
function startRangeFetch(entry, baseUrl, start, end, controller) {
  /** @type {CachedRange} */
  const range = {
    start,
    requestedEnd: end,
    chunks: [],
    flat: null,
    receivedBytes: 0,
    done: false,
    failed: false,
    status: 200,
    headers: {},
    uri: baseUrl,
    host: getHost(avoidUnreachableGoogleVideoHost(baseUrl)),
    waiters: [],
    controller,
    cachedAt: Date.now(),
  }
  entry.ranges.push(range)

  const wantedBytes = end - start + 1
  // The length the current response declares, NaN without one
  let declaredLength = NaN
  /**
   * Keeps at most the requested bytes, as a server that ignored the range
   * would send the whole file.
   * @param {Uint8Array} chunk
   * @returns {boolean} whether the range is complete
   */
  const append = chunk => {
    // A server that ignored the range sends more than asked for. That only
    // misplaces bytes for a range that doesn't start the file, which
    // therefore needs a length that proves it before any byte is kept.
    if (range.receivedBytes === 0 && (declaredLength > wantedBytes || (start > 0 && !(declaredLength > 0)))) {
      throw new Error('Range ignored')
    }
    // A copy, as a view would keep the rest of an oversized chunk in memory
    const kept = chunk.byteLength > wantedBytes - range.receivedBytes
      ? chunk.slice(0, wantedBytes - range.receivedBytes)
      : chunk
    if (kept.byteLength > 0) {
      range.chunks.push(kept)
      range.receivedBytes += kept.byteLength
      totalCachedBytes += kept.byteLength
    }
    return range.receivedBytes >= wantedBytes
  }

  const run = async () => {
    const timeoutSignal = AbortSignal.timeout(PREFETCH_TIMEOUT_MS)
    const combinedSignal = AbortSignal.any([controller.signal, timeoutSignal])
    let targetBase = avoidUnreachableGoogleVideoHost(entry.redirectedBaseUrl ?? baseUrl)

    for (let redirectHop = 0; redirectHop < 3; redirectHop++) {
      const requestUrl = new URL(targetBase)
      requestUrl.searchParams.set('range', `${start}-${end}`)
      let response
      /** @type {string | null} */
      let iosRequestId = null
      /** @type {any} */
      let iosPlugin = null

      try {
        if (process.env.IS_IOS) {
          iosPlugin = await getIosSabrPlugin()
          const prepared = await iosPlugin.prepare({
            url: requestUrl.href,
            method: 'GET',
            headers: { 'User-Agent': DESKTOP_USER_AGENT }
          })
          iosRequestId = String(prepared.requestId)
          const activeRequestId = iosRequestId
          if (combinedSignal.aborted) {
            iosPlugin.abort({ requestId: activeRequestId }).catch(() => {})
            throw new Error('Aborted')
          }
          const onAbort = () => { iosPlugin.abort({ requestId: activeRequestId }).catch(() => {}) }
          combinedSignal.addEventListener('abort', onAbort, { once: true })
          try {
            response = await withoutNetworkRecovery(() => window.fetch(
              `/_opentubex_sabr/${encodeURIComponent(activeRequestId)}`,
              { method: 'GET', cache: 'no-store', signal: combinedSignal }
            ))
          } finally {
            combinedSignal.removeEventListener('abort', onAbort)
          }
        } else if (!process.env.IS_CAPACITOR) {
          requestUrl.searchParams.set('alr', 'yes')
          response = await withoutNetworkRecovery(() => window.fetch(requestUrl.href, {
            method: 'POST',
            body: YOUTUBE_POST_BODY,
            cache: 'no-store',
            signal: combinedSignal,
          }))
        } else {
          response = await withoutNetworkRecovery(() => window.fetch(requestUrl.href, {
            method: 'GET',
            cache: 'no-store',
            signal: combinedSignal,
          }))
        }
      } catch (error) {
        if (iosPlugin && iosRequestId) iosPlugin.abort({ requestId: iosRequestId }).catch(() => {})
        throw error
      }

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`)
      }
      // A server that ignored the range sends more than asked for, starting
      // elsewhere. A redirect body can be larger than a small range, so on the
      // redirecting POST path only bodies too large for one count.
      const contentLength = Number(response.headers.get('content-length') ?? NaN)
      declaredLength = contentLength
      if (contentLength > wantedBytes && (process.env.IS_CAPACITOR || contentLength > MAX_REDIRECT_BODY_BYTES)) {
        throw new Error('Range ignored')
      }

      /** @type {Record<string, string>} */
      const headers = {}
      response.headers.forEach((value, key) => { headers[key.toLowerCase()] = value })
      const finalUri = headers['x-opentubex-media-url'] || response.url || requestUrl.href
      delete headers['x-opentubex-media-url']
      range.status = response.status
      range.headers = headers
      range.uri = finalUri

      if (response.body && typeof response.body.getReader === 'function') {
        const reader = response.body.getReader()
        /** @type {Uint8Array[]} */
        let alrProbeChunks = []
        let alrProbeBytes = 0
        let alrResolved = process.env.IS_CAPACITOR || false
        let isRedirectBody = false

        for (;;) {
          const { done, value } = await reader.read()
          if (range.failed) throw new Error('Cache evicted')
          if (done) break
          if (!value || value.byteLength === 0) continue

          if (!alrResolved) {
            alrProbeChunks.push(value)
            alrProbeBytes += value.byteLength
            if (alrProbeBytes < 5) continue
            const firstFive = new Uint8Array(Math.min(alrProbeBytes, 8))
            let off = 0
            for (const c of alrProbeChunks) {
              const take = Math.min(c.byteLength, firstFive.byteLength - off)
              firstFive.set(c.subarray(0, take), off)
              off += take
              if (off >= firstFive.byteLength) break
            }
            alrResolved = true
            if (startsWithHttp(firstFive)) {
              isRedirectBody = true
              if (alrProbeBytes > MAX_REDIRECT_BODY_BYTES) throw new Error('Oversized redirect body')
              continue
            }
            let complete = false
            for (const c of alrProbeChunks) complete = append(c)
            alrProbeChunks = []
            notifyRangeWaiters(range)
            if (complete) break
          } else if (isRedirectBody) {
            alrProbeChunks.push(value)
            alrProbeBytes += value.byteLength
            if (alrProbeBytes > MAX_REDIRECT_BODY_BYTES) throw new Error('Oversized redirect body')
          } else {
            const complete = append(value)
            notifyRangeWaiters(range)
            if (complete) break
          }
        }
        // Stops a server that keeps sending past the range
        if (!isRedirectBody) reader.cancel().catch(() => {})

        if (isRedirectBody) {
          const redirectBytes = new Uint8Array(alrProbeBytes)
          let off = 0
          for (const c of alrProbeChunks) {
            redirectBytes.set(c, off)
            off += c.byteLength
          }
          const redirectText = new TextDecoder().decode(redirectBytes)
          const normalized = normalizeRedirectBaseUrl(redirectText)
          if (!normalized) throw new Error('Invalid ALR redirect')
          entry.redirectedBaseUrl = normalized
          targetBase = normalized
          continue
        }

        // Handle tiny responses (<5 bytes) that finished before alrResolved flipped
        if (!alrResolved && alrProbeChunks.length > 0) {
          for (const c of alrProbeChunks) append(c)
        }
      } else {
        const buf = new Uint8Array(await response.arrayBuffer())
        if (range.failed) throw new Error('Cache evicted')
        if (!process.env.IS_CAPACITOR && startsWithHttp(buf)) {
          if (buf.byteLength > MAX_REDIRECT_BODY_BYTES) throw new Error('Oversized redirect body')
          const redirectText = new TextDecoder().decode(buf)
          const normalized = normalizeRedirectBaseUrl(redirectText)
          if (!normalized) throw new Error('Invalid ALR redirect')
          entry.redirectedBaseUrl = normalized
          targetBase = normalized
          continue
        }
        if (buf.byteLength > wantedBytes) throw new Error('Range ignored')
        append(buf)
      }

      if (range.failed) throw new Error('Cache evicted')
      range.done = true
      range.controller = null
      flattenRange(range)
      notifyRangeWaiters(range)
      evictCacheIfNeeded(entry.key)
      return
    }
    throw new Error('Too many ALR redirects')
  }

  run().catch(() => {
    if (range.failed) return
    range.failed = true
    range.controller = null
    totalCachedBytes -= range.receivedBytes
    if (totalCachedBytes < 0) totalCachedBytes = 0
    range.chunks = []
    range.flat = null
    range.receivedBytes = 0
    const idx = entry.ranges.indexOf(range)
    if (idx !== -1) entry.ranges.splice(idx, 1)
    notifyRangeWaiters(range)
  })

  return range
}

/**
 * Extracts the codec parameter from a MIME string like `video/mp4; codecs="av01.0.08M.08"`.
 * @param {string | undefined} mimeType
 */
function extractCodecs(mimeType) {
  if (!mimeType) return ''
  return /codecs\s*=\s*"?([^";]+)"?/i.exec(mimeType)?.[1]?.trim() ?? ''
}

/**
 * Returns whether a raw YouTube adaptive audio format is DRC (loudness-boosted),
 * checking both parsed `xtags` properties and the URL's `xtags` query parameter
 * (raw `/player` JSON only carries `xtags` inside `format.url`).
 * @param {any} format
 */
function isDrcAudioFormat(format) {
  if (format?.isDrc || format?.is_drc) return true
  if (typeof format?.xtags === 'string' && format.xtags.includes('drc=1')) return true
  if (typeof format?.url === 'string' && format.url.includes('drc')) {
    try {
      const xtags = new URL(format.url).searchParams.get('xtags')
      if (xtags?.includes('drc=1')) return true
    } catch {}
  }
  return false
}

/**
 * The parts of a `shaka.extern.Variant` that choosing one needs
 * @param {any} format
 * @param {any} audio
 * @param {MediaCapabilitiesDecodingInfo | null} info
 * @returns {any}
 */
function createPseudoVariant(format, audio, info) {
  const bandwidth = Number(format.bitrate) || 0
  const audioBandwidth = Number(audio?.bitrate) || 0
  return {
    format,
    video: {
      codecs: extractCodecs(format.mimeType),
      width: Number(format.width) || 0,
      height: Number(format.height) || 0,
      frameRate: Number(format.fps) || 0,
      bandwidth,
    },
    audio: { bandwidth: audioBandwidth },
    bandwidth: bandwidth + audioBandwidth,
    decodingInfos: [info],
  }
}

/**
 * The original audio or dub in a language, as the player chooses it for a channel.
 * @param {any[]} audioFormats
 * @param {string | null} language
 * @returns {any[]}
 */
function getAudioInLanguage(audioFormats, language) {
  if (!language || language === ORIGINAL_AUDIO) return []
  const tracks = audioFormats.flatMap(format => {
    // YouTube's track IDs end in 4 for the original audio, and in 3 or 10 for dubs
    const trackLanguage = /^(.+)\.(?:3|4|10)$/.exec(format.audioTrack?.id ?? '')?.[1]
    return trackLanguage ? [{ format, language: trackLanguage }] : []
  })
  const track = findCaptionByLocale(tracks, language)
  return track ? tracks.filter(other => other.language === track.language).map(({ format }) => format) : []
}

/**
 * @param {any[]} adaptiveFormats
 * @param {string} defaultVideoFormat
 * @param {string | null} [audioLanguage] see `selectPrefetchFormats`
 */
function preparePrefetchCandidates(adaptiveFormats, defaultVideoFormat, audioLanguage = null) {
  const audioFormats = adaptiveFormats.filter(f =>
    typeof f?.url === 'string' && typeof f?.mimeType === 'string' && f.mimeType.startsWith('audio/')
  )
  const videoFormats = defaultVideoFormat === 'audio'
    ? []
    : adaptiveFormats.filter(f =>
        typeof f?.url === 'string' && typeof f?.mimeType === 'string' && f.mimeType.startsWith('video/')
      )

  // Pick the original audio, or the channel's language, without DRC, preferring Opus (like Shaka's
  // codec efficiency ranking) and highest bitrate within the chosen codec family.
  const nonDrcAudio = audioFormats.filter(f => !isDrcAudioFormat(f))
  const audioPool = nonDrcAudio.length > 0 ? nonDrcAudio : audioFormats
  const defaultTrackAudio = audioPool.filter(f => f.audioTrack?.audioIsDefault === true)
  const channelTrackAudio = getAudioInLanguage(audioPool, audioLanguage)
  const mainAudio = channelTrackAudio.length > 0
    ? channelTrackAudio
    : defaultTrackAudio.length > 0 ? defaultTrackAudio : audioPool

  const opusAudio = mainAudio.filter(f => extractCodecs(f.mimeType).toLowerCase() === 'opus')
  const orderedAudio = opusAudio.length > 0
    ? [
        ...opusAudio.sort((a, b) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0)),
        ...mainAudio
          .filter(f => extractCodecs(f.mimeType).toLowerCase() !== 'opus')
          .sort((a, b) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0)),
      ]
    : [...mainAudio].sort((a, b) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0))

  return { orderedAudio, videoFormats }
}

/** What a format that wasn't asked about yet is taken for, so that the best one is asked about first */
const ASSUMED_DECODING_INFO = { supported: true, smooth: true, powerEfficient: true, keySystemAccess: null }

/**
 * Chooses the video format like the player, assuming that every format without
 * an answer from MediaCapabilities decodes well. That way only the few formats
 * that decide the choice need a query, not all ~22 of a cold video.
 * @param {any[]} formats
 * @param {Map<any, MediaCapabilitiesDecodingInfo | null>} decodingInfos the answers so far
 * @param {any} selectedAudio
 * @param {object} prefs see `selectPrefetchFormats`
 * @param {string} prefs.defaultQuality
 * @param {string} prefs.preferredVideoCodec
 * @param {string} prefs.fallbackVideoCodec
 * @param {string} prefs.networkQualityLimit
 * @param {string | null} [prefs.audioLanguage] the language saved for the channel, or `original`
 * @returns {{ video: any | null, unanswered: any[] }} the choice, which is final once
 *   no format that it depends on is `unanswered`
 */
function chooseVideoFormat(formats, decodingInfos, selectedAudio, prefs) {
  const preferredPrefixes = getCodecPrefixes(prefs.preferredVideoCodec)
  const fallbackPrefixes = getFallbackCodecPrefixes(prefs.preferredVideoCodec, prefs.fallbackVideoCodec)
  const numericQuality = Number(prefs.defaultQuality)
  const isFixedQuality = Number.isFinite(numericQuality) && numericQuality > 0
  const maxPixels = isFixedQuality ? Infinity : getAutoQualityMaxPixels(prefs.networkQualityLimit)
  const pixelsOf = (/** @type {any} */ variant) => variant.video.width * variant.video.height

  const variants = formats
    .map(format => createPseudoVariant(format, selectedAudio,
      decodingInfos.has(format) ? decodingInfos.get(format) ?? null : ASSUMED_DECODING_INFO))
    .filter(variant => variant.decodingInfos[0]?.supported !== false)

  const candidates = getCodecCandidates(variants, preferredPrefixes, fallbackPrefixes)
  let allowedCandidates = candidates.filter(variant => pixelsOf(variant) <= maxPixels)
  if (allowedCandidates.length === 0) {
    // Like Shaka, which plays the lowest bandwidth when no variant meets the ABR restrictions
    const lowestPixels = Math.min(...candidates.map(pixelsOf))
    allowedCandidates = candidates.filter(variant => pixelsOf(variant) === lowestPixels)
  }
  const chosenVariants = [
    ...chooseAutoVariants(allowedCandidates, [], preferredVideoDecodingAttributes),
    ...getHigherFallbackVariants(candidates, variants, fallbackPrefixes, preferredVideoDecodingAttributes)
      .filter(variant => pixelsOf(variant) <= maxPixels),
  ]

  // The widths whose codec decides the choice, which depends on how the device decodes each of them
  const decidingWidths = new Set()
  let chosen
  if (isFixedQuality) {
    chosen = chooseStartVariant(chosenVariants, numericQuality)
  } else {
    // Auto quality: mirror Shaka SimpleAbrManager's bandwidth estimate pick (85% of estimate)
    const budget = (loadBandwidthEstimate() ?? 1_000_000) * 0.85
    const byBandwidth = chosenVariants.sort((a, b) => a.bandwidth - b.bandwidth)
    chosen = byBandwidth.findLast(variant => variant.bandwidth <= budget) ?? byBandwidth[0]
    // Another codec of a different resolution could make better use of the bandwidth
    for (const variant of allowedCandidates) {
      if (variant.bandwidth > chosen.bandwidth && variant.bandwidth <= budget) decidingWidths.add(variant.video.width)
    }
  }
  if (!chosen) return { video: null, unanswered: [] }

  decidingWidths.add(chosen.video.width)
  // The fallback codec only plays resolutions above the highest candidate
  if (fallbackPrefixes.length > 0) decidingWidths.add(Math.max(...candidates.map(variant => variant.video.width)))
  const rivals = candidates.filter(variant => decidingWidths.has(variant.video.width))
  return {
    video: chosen.format,
    unanswered: [...new Set([chosen, ...rivals].map(variant => variant.format))]
      .filter(format => !decodingInfos.has(format)),
  }
}

/**
 * Synchronous zero-await fast-path for `selectPrefetchFormats` when every format
 * that decides the choice already has a resolved entry in `decodingInfoCache`.
 * Returns `null` if one still needs an async MediaCapabilities query.
 * @param {any[]} adaptiveFormats
 * @param {object} prefs
 * @param {string} prefs.defaultQuality
 * @param {string} prefs.defaultVideoFormat
 * @param {string} prefs.preferredVideoCodec
 * @param {string} prefs.fallbackVideoCodec
 * @param {string} prefs.networkQualityLimit
 * @param {string | null} [prefs.audioLanguage] the language saved for the channel, or `original`
 * @returns {{ video: any | null, audio: any | null } | null}
 */
function selectPrefetchFormatsSync(adaptiveFormats, prefs) {
  if (!Array.isArray(adaptiveFormats) || adaptiveFormats.length === 0) {
    return { video: null, audio: null }
  }
  const { orderedAudio, videoFormats } = preparePrefetchCandidates(adaptiveFormats, prefs.defaultVideoFormat, prefs.audioLanguage)

  /** @type {any} */
  let selectedAudio = null
  for (const candidate of orderedAudio) {
    const cfg = getAdaptiveFormatDecodingConfig(candidate)
    if (!cfg) {
      selectedAudio = candidate
      break
    }
    const info = getCachedDecodingInfoSync(cfg)
    if (!info) return null
    if (info.supported) {
      selectedAudio = candidate
      break
    }
  }

  /** @type {Map<any, MediaCapabilitiesDecodingInfo | null>} */
  const decodingInfos = new Map()
  for (;;) {
    const { video, unanswered } = chooseVideoFormat(videoFormats, decodingInfos, selectedAudio, prefs)
    if (unanswered.length === 0) return { video, audio: selectedAudio }
    for (const format of unanswered) {
      const cfg = getAdaptiveFormatDecodingConfig(format)
      const info = cfg ? getCachedDecodingInfoSync(cfg) : null
      if (info === undefined) return null
      decodingInfos.set(format, info)
    }
  }
}

/**
 * Predicts the exact starting video & audio formats that Shaka + AutoQualityAbrManager
 * will select from a visionOS `/player` response's `adaptiveFormats`.
 * @param {any[]} adaptiveFormats
 * @param {object} prefs
 * @param {string} prefs.defaultQuality e.g. `'1080'`, `'720'`, `'auto'`
 * @param {string} prefs.defaultVideoFormat `'dash'` | `'audio'` | `'legacy'`
 * @param {string} prefs.preferredVideoCodec `'auto'` | `'av1'` | `'vp9'` | `'h264'`
 * @param {string} prefs.fallbackVideoCodec the same values
 * @param {string} prefs.networkQualityLimit
 * @param {string | null} [prefs.audioLanguage] the language saved for the channel, or `original`
 * @returns {Promise<{ video: any | null, audio: any | null }>}
 */
export async function selectPrefetchFormats(adaptiveFormats, prefs) {
  if (!Array.isArray(adaptiveFormats) || adaptiveFormats.length === 0) {
    return { video: null, audio: null }
  }
  const syncResult = selectPrefetchFormatsSync(adaptiveFormats, prefs)
  if (syncResult) return syncResult

  const { orderedAudio, videoFormats } = preparePrefetchCandidates(adaptiveFormats, prefs.defaultVideoFormat, prefs.audioLanguage)

  /** @type {any} */
  let selectedAudio = null
  for (const candidate of orderedAudio) {
    const cfg = getAdaptiveFormatDecodingConfig(candidate)
    const info = cfg ? await queryDecodingInfoCached(cfg) : null
    if (!info || info.supported) {
      selectedAudio = candidate
      break
    }
  }

  /** @type {Map<any, MediaCapabilitiesDecodingInfo | null>} */
  const decodingInfos = new Map()
  for (;;) {
    const { video, unanswered } = chooseVideoFormat(videoFormats, decodingInfos, selectedAudio, prefs)
    if (unanswered.length === 0) return { video, audio: selectedAudio }
    await Promise.all(unanswered.map(async format => {
      const cfg = getAdaptiveFormatDecodingConfig(format)
      decodingInfos.set(format, cfg ? await queryDecodingInfoCached(cfg) : null)
    }))
  }
}

/**
 * Computes the inclusive byte end for a prefix fetch (`init + index + Segment 0`,
 * or `init + index` only when `indexOnly` is true).
 * @param {any} format
 * @param {boolean} isAudio
 * @param {boolean} indexOnly
 * @returns {number | null}
 */
function computePrefixEnd(format, isAudio, indexOnly) {
  const indexEnd = Number(format?.indexRange?.end)
  if (!Number.isFinite(indexEnd) || indexEnd <= 0) return null
  const contentLength = Number(format?.contentLength)
  const maxEnd = Number.isFinite(contentLength) && contentLength > 1 ? contentLength - 1 : Infinity
  if (indexOnly) {
    return Math.min(maxEnd, indexEnd)
  }
  const bitrate = Number(format?.bitrate) || (isAudio ? 128_000 : 1_500_000)
  const mediaBytes = isAudio
    ? Math.min(MAX_AUDIO_MEDIA_PREFIX_BYTES, Math.max(MIN_AUDIO_MEDIA_PREFIX_BYTES, Math.ceil(bitrate * AUDIO_PREFIX_SECONDS / 8)))
    : Math.min(MAX_VIDEO_MEDIA_PREFIX_BYTES, Math.max(MIN_VIDEO_MEDIA_PREFIX_BYTES, Math.ceil(bitrate * VIDEO_PREFIX_SECONDS / 8)))
  return Math.min(maxEnd, indexEnd + mediaBytes)
}

/**
 * Immediately starts streaming `init + index + Segment 0` (or `init + index` +
 * resumed segment for `startTime > 2`) for the predicted video & audio tracks
 * of a visionOS `/player` response, and prewarms `MediaCapabilities.decodingInfo`
 * for all tracks of the video in parallel with Watch/Shaka mounting.
 *
 * @param {string} videoId
 * @param {any} data raw visionOS `/player` response
 * @param {object} options
 * @param {'intent' | 'upcoming'} [options.kind] `'intent'` cancels any earlier video's in-flight intent prefetch
 * @param {number} [options.startTime] resumed playback time in seconds
 * @param {boolean} [options.indexOnly] only fetch `init + index` (e.g. data saver)
 * @param {boolean} [options.exactStart] whether `startTime` is where playback starts,
 *   rather than a fallback, so a start at 0 replaces a resumed-position prefetch
 * @param {string} options.defaultQuality
 * @param {string} options.defaultVideoFormat
 * @param {string} options.preferredVideoCodec
 * @param {string} options.fallbackVideoCodec
 * @param {string} options.networkQualityLimit
 * @param {string | null} [options.audioLanguage] the language saved for the channel, or `original`
 */
export async function prefetchVisionOsMedia(videoId, data, options) {
  const formats = data?.streamingData?.adaptiveFormats
  if (!Array.isArray(formats) || formats.length === 0) return

  const kind = options.kind ?? 'intent'
  const startTime = Number(options.startTime) > 2 ? Number(options.startTime) : 0
  if (kind === 'intent' && activeIntentPrefetch) {
    if (activeIntentPrefetch.videoId !== videoId) {
      abortPrefetchGroup(activeIntentPrefetch)
      activeIntentPrefetch = null
    } else if (activeIntentPrefetch.startTime > 0 && startTime === 0 && !options.exactStart) {
      // Navigation already started an exact resumed-timestamp prefetch for this
      // video; do not overwrite it with a Segment 0 fetch from getLocalVideoInfo.
      return
    }
  } else if (kind === 'upcoming' && activeUpcomingPrefetch && activeUpcomingPrefetch.videoId !== videoId) {
    abortPrefetchGroup(activeUpcomingPrefetch)
    activeUpcomingPrefetch = null
  }
  // The group owns every request of this video, including the resumed
  // segment requested later, so opening another video can abort them all.
  // It is registered before the formats are picked, so a later call for the
  // same video sees the resume position of one still picking them.
  if (kind === 'intent') adoptUpcomingPrefetch(videoId)
  const activeGroup = kind === 'intent' ? activeIntentPrefetch : activeUpcomingPrefetch
  const group = activeGroup?.videoId === videoId ? activeGroup : { videoId, startTime, controllers: [] }
  if (startTime > 0 || options.exactStart) group.startTime = startTime
  if (kind === 'intent') activeIntentPrefetch = group
  else activeUpcomingPrefetch = group
  const { controllers } = group
  const generation = ++prefetchGenerations[kind]

  // Pick the target formats FIRST, which takes 1-3 queries. Use the zero-await sync fast-path
  // whenever MediaCapabilities answers are already cached (the normal case after
  // startup idle prewarm), so our range fetches go onto the wire BEFORE YT.VideoInfo,
  // toDash(), Vue mount, and Shaka mount run synchronously on this tick!
  const { video, audio } = selectPrefetchFormatsSync(formats, options) ?? await selectPrefetchFormats(formats, options)
  // The video may have been left meanwhile, also after it was opened as the upcoming one
  if (generation !== prefetchGenerations[kind] ||
    (activeIntentPrefetch !== group && activeUpcomingPrefetch !== group)) return
  const indexOnly = Boolean(options.indexOnly) || startTime > 0

  /** @type {Array<{ format: any, isAudio: boolean }>} */
  const targets = []
  if (video) targets.push({ format: video, isAudio: false })
  if (audio) targets.push({ format: audio, isAudio: true })

  for (const { format, isAudio } of targets) {
    const key = getGoogleVideoStreamKey(format.url)
    const prefixEnd = computePrefixEnd(format, isAudio, indexOnly)
    if (!key || prefixEnd === null) continue

    const entry = getOrCreateEntry(key)
    const existing = entry.ranges.find(r => !r.failed && r.start === 0 && r.requestedEnd >= prefixEnd)
    let prefixRange = existing
    if (!prefixRange) {
      const controller = new AbortController()
      controllers.push(controller)
      prefixRange = startRangeFetch(entry, format.url, 0, prefixEnd, controller)
    }

    // For resumed MP4 streams (`startTime > 2`), parse `sidx` as soon as the
    // tiny `0..indexEnd` packet arrives and prefetch the exact resumed segment!
    if (startTime > 0 && !options.indexOnly && typeof format.mimeType === 'string' && format.mimeType.includes('/mp4')) {
      const indexStart = Number(format.indexRange?.start)
      const indexEnd = Number(format.indexRange?.end)
      if (Number.isFinite(indexStart) && Number.isFinite(indexEnd) && indexEnd > indexStart) {
        const activeRange = prefixRange
        waitForRangeBytes(activeRange, indexEnd + 1, activeRange.controller?.signal).then(() => {
          // The prefix can belong to another group that outlives this one
          if (activeRange.failed || (kind === 'intent' ? activeIntentPrefetch : activeUpcomingPrefetch) !== group) return
          const sidxBuf = new Uint8Array(sliceRangeBytes(activeRange, indexStart, indexEnd))
          const seg = findMp4SegmentRangeAtTime(sidxBuf, indexStart, startTime)
          if (!seg || seg.end - seg.start + 1 > RESUME_SEGMENT_MAX_BYTES) return
          const hasSeg = entry.ranges.some(r => !r.failed && r.start <= seg.start && r.requestedEnd >= seg.end)
          if (hasSeg) return
          const segController = new AbortController()
          controllers.push(segController)
          startRangeFetch(entry, format.url, seg.start, seg.end, segController)
        }).catch(() => {})
      }
    }
  }

  // Now that the media prefix fetches are already in flight on the network,
  // pre-warm MediaCapabilities for the remaining formats in parallel so Shaka's
  // manifest variant filtering hits the cache in 0ms.
  prewarmDecodingInfo(getAdaptiveFormatsDecodingConfigs(formats))
}

/**
 * Stores a completed small/initial Shaka response in the cache so duplicate
 * `init` fetches and video reopens resolve in 0ms without hitting the network.
 * @param {string} uri
 * @param {Record<string, string> | undefined} requestHeaders
 * @param {{ data: ArrayBuffer, status?: number, headers?: Record<string, string>, uri?: string }} response
 */
function rememberShakaSegmentResponse(uri, requestHeaders, response) {
  const key = getGoogleVideoStreamKey(uri)
  if (!key || !response.data) return
  const byteRange = parseByteRange(uri, requestHeaders)
  if (!byteRange || byteRange.start > MAX_CACHEABLE_SHAKA_OFFSET) return
  if (response.data.byteLength === 0 || response.data.byteLength > MAX_CACHEABLE_SHAKA_SEGMENT_BYTES) return
  // Never cache an application-level redirect body string ("https://...")
  if (startsWithHttp(new Uint8Array(response.data))) return

  const end = byteRange.start + response.data.byteLength - 1
  const entry = getOrCreateEntry(key)
  if (entry.ranges.some(r => !r.failed && r.start <= byteRange.start && (r.requestedEnd >= end || (r.done && r.start + r.receivedBytes > end)))) {
    return
  }
  const copy = new Uint8Array(response.data.slice(0))
  entry.ranges.push({
    start: byteRange.start,
    requestedEnd: end,
    chunks: [],
    flat: copy,
    receivedBytes: copy.byteLength,
    done: true,
    failed: false,
    status: response.status ?? 200,
    headers: { ...(response.headers ?? {}) },
    uri: response.uri ?? uri,
    host: getHost(uri),
    waiters: [],
    controller: null,
    cachedAt: Date.now(),
  })
  totalCachedBytes += copy.byteLength
  evictCacheIfNeeded(key)
}

/**
 * Wraps a Shaka networking scheme plugin (`http`/`https`) so `googlevideo.com`
 * segment requests are fulfilled from our streaming prefix cache whenever
 * covered (progressively as TCP chunks arrive!), stitched seamlessly when a
 * requested segment extends past the prefetched prefix, and cached on miss for
 * small initial segments.
 *
 * Sets `fromCache: true` on cached responses so Shaka's `AbrManager` does not
 * mistake instant RAM reads for infinite network bandwidth.
 *
 * @param {any} shaka
 * @param {Function} basePlugin
 */
export function createCachedMediaTransport(shaka, basePlugin) {
  return (/** @type {string} */ uri, /** @type {any} */ request, .../** @type {any[]} */ rest) => {
    const key = getGoogleVideoStreamKey(uri)
    const byteRange = key ? parseByteRange(uri, request?.headers) : null
    if (!key || !byteRange || byteRange.end === null) {
      return basePlugin(uri, request, ...rest)
    }

    const entry = streamCache.get(key)
    const now = Date.now()
    if (entry && now - entry.lastUsedAt <= CACHE_TTL_MS) {
      entry.lastUsedAt = now
      const { start, end } = byteRange
      // A retry on another server, such as the backup one after a timeout,
      // must not wait for the stalled request of the first.
      const requestHost = getHost(uri)
      const usable = (/** @type {CachedRange} */ r) => !r.failed && (r.done || r.host === requestHost)

      // 1. Full hit (complete or actively streaming!)
      const covering = entry.ranges.find(r =>
        usable(r) && r.start <= start && (r.requestedEnd >= end || (r.done && r.start + r.receivedBytes > end))
      )
      if (covering) {
        const abortController = new AbortController()
        /** @type {any} */
        let fallbackOp = null
        const needBytes = end - covering.start + 1
        const promise = (async () => {
          try {
            await waitForRangeBytes(covering, needBytes, abortController.signal)
            // A response shorter than requested falls back to the player's own request
            if (covering.failed || covering.receivedBytes < needBytes) throw new Error('Prefetch failed')
            const data = sliceRangeBytes(covering, start, end)
            return {
              uri: covering.uri || uri,
              originalUri: uri,
              data,
              status: covering.status || 200,
              headers: { ...covering.headers },
              fromCache: true,
              originalRequest: request,
            }
          } catch {
            if (abortController.signal.aborted) {
              throw new shaka.util.Error(
                shaka.util.Error.Severity.RECOVERABLE,
                shaka.util.Error.Category.NETWORK,
                shaka.util.Error.Code.OPERATION_ABORTED
              )
            }
            // Prefetch failed (e.g. 403 or timeout): transparently fall back to Shaka's normal request
            fallbackOp = basePlugin(uri, request, ...rest)
            return await fallbackOp.promise
          }
        })()
        return new shaka.util.AbortableOperation(promise, async () => {
          abortController.abort()
          await fallbackOp?.abort()
        })
      }

      // 2. Partial overlap (Segment 0 extends past our prefetched prefix):
      // wait for the prefetched head and fetch ONLY the missing tail in parallel!
      const overlapping = entry.ranges.find(r =>
        usable(r) &&
        r.start <= start &&
        r.requestedEnd >= start &&
        r.requestedEnd < end &&
        (r.requestedEnd - start + 1) >= MIN_OVERLAP_FOR_TAIL_STITCH
      )
      if (overlapping) {
        const abortController = new AbortController()
        const tailStart = overlapping.requestedEnd + 1
        const tailUrl = new URL(uri)
        tailUrl.searchParams.set('range', `${tailStart}-${end}`)
        /** @type {Record<string, string>} */
        const tailHeaders = { ...(request.headers ?? {}) }
        // The tail's range is in its URL, so a Range header must not ask for the whole segment
        for (const name of Object.keys(tailHeaders)) {
          if (name.toLowerCase() === 'range') delete tailHeaders[name]
        }
        const tailRequest = {
          ...request,
          uris: [tailUrl.toString()],
          headers: tailHeaders,
        }
        const tailOp = basePlugin(tailUrl.toString(), tailRequest, ...rest)
        /** @type {any} */
        let fallbackOp = null

        const promise = (async () => {
          try {
            const [, tailResp] = await Promise.all([
              waitForRangeBytes(overlapping, overlapping.requestedEnd - overlapping.start + 1, abortController.signal),
              tailOp.promise,
            ])
            if (overlapping.failed || !tailResp?.data ||
              overlapping.receivedBytes < overlapping.requestedEnd - overlapping.start + 1) {
              throw new Error('Overlap stitch failed')
            }
            const headBuf = new Uint8Array(sliceRangeBytes(overlapping, start, overlapping.requestedEnd))
            const tailBuf = new Uint8Array(tailResp.data)
            // If tail returned an ALR redirect body, let Shaka's responseFilter handle a clean full fetch
            // So does a tail with a gap or extra bytes
            if ((!process.env.IS_CAPACITOR && startsWithHttp(tailBuf)) || tailBuf.byteLength !== end - tailStart + 1) {
              fallbackOp = basePlugin(uri, request, ...rest)
              return await fallbackOp.promise
            }
            const merged = new Uint8Array(headBuf.byteLength + tailBuf.byteLength)
            merged.set(headBuf, 0)
            merged.set(tailBuf, headBuf.byteLength)
            return {
              uri: tailResp.uri || uri,
              originalUri: uri,
              data: merged.buffer,
              status: tailResp.status || 200,
              headers: { ...(tailResp.headers ?? {}) },
              fromCache: true,
              originalRequest: request,
            }
          } catch (error) {
            if (abortController.signal.aborted) {
              throw new shaka.util.Error(
                shaka.util.Error.Severity.RECOVERABLE,
                shaka.util.Error.Category.NETWORK,
                shaka.util.Error.Code.OPERATION_ABORTED
              )
            }
            // The full request already ran, and Shaka retries it itself
            if (fallbackOp) throw error
            fallbackOp = basePlugin(uri, request, ...rest)
            return await fallbackOp.promise
          }
        })()
        return new shaka.util.AbortableOperation(promise, async () => {
          abortController.abort()
          await Promise.all([tailOp.abort(), fallbackOp?.abort()])
        })
      }
    }

    // 3. Cache miss: delegate to base transport and cache small/initial responses
    const requestedInGeneration = cacheGeneration
    const op = basePlugin(uri, request, ...rest)
    const wrappedPromise = op.promise.then((/** @type {any} */ response) => {
      if (response && requestedInGeneration === cacheGeneration) rememberShakaSegmentResponse(uri, request?.headers, response)
      return response
    })
    return new shaka.util.AbortableOperation(wrappedPromise, () => op.abort())
  }
}
