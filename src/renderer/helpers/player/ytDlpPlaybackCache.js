const DEFAULT_EXPIRY_MARGIN_MS = 2 * 60 * 1000
const DEFAULT_MAX_ENTRIES = 50

/**
 * @param {import('./ytDlpPlayback').YtDlpPlaybackSource} source
 * @param {number} [now]
 * @param {number} [expiryMarginMs]
 */
export function isYtDlpPlaybackSourceCacheable(
  source,
  now = Date.now(),
  expiryMarginMs = DEFAULT_EXPIRY_MARGIN_MS
) {
  const expiryTime = source.expiryDate instanceof Date ? source.expiryDate.getTime() : NaN
  return !source.isLive && !source.incomplete && Number.isFinite(expiryTime) && now < expiryTime - expiryMarginMs
}

/**
 * @param {{ url: string }[]} formats
 * @returns {Date | null}
 */
export function getEarliestYtDlpFormatExpiry(formats) {
  let earliestExpiry = Infinity

  for (const format of formats) {
    const expire = getYtDlpUrlExpiry(format.url)

    if (Number.isFinite(expire)) {
      earliestExpiry = Math.min(earliestExpiry, expire)
    }
  }

  return Number.isFinite(earliestExpiry) ? new Date(earliestExpiry * 1000) : null
}

/**
 * @param {string} value
 * @returns {number} the expiry in seconds since the epoch, or NaN when the URL has none
 */
function getYtDlpUrlExpiry(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    return NaN
  }
  const queryExpiry = parseInt(url.searchParams.get('expire'))
  if (Number.isFinite(queryExpiry)) return queryExpiry
  const pathExpiry = parseInt(url.pathname.match(/\/expire\/(\d+)(?:\/|$)/)?.[1])
  if (Number.isFinite(pathExpiry)) return pathExpiry
  // Signed CloudFront links, such as Acast's podcast episodes, and Megaphone's `<expiry>_<signature>`
  const signedExpiry = parseInt(url.searchParams.get('Expires') ?? url.searchParams.get('timetoken')?.match(/^(\d+)_/)?.[1])
  if (Number.isFinite(signedExpiry)) return signedExpiry

  // Twitch's playlists carry a JSON access token
  const token = url.searchParams.get('token') ?? url.searchParams.get('nauth')
  if (token === null) return NaN
  try {
    const expires = JSON.parse(token)?.expires
    return typeof expires === 'number' ? expires : NaN
  } catch {
    return NaN
  }
}

/**
 * How long yt-dlp's metadata of a feed's media file, such as a podcast
 * episode, stays reusable when its URLs don't tell. Podcast hosts can link to
 * a session of their own that stops working after a few hours, and playback
 * runs yt-dlp again when the cached URLs fail.
 */
export const MEDIA_FILE_CACHE_LIFETIME_MS = 2 * 60 * 60 * 1000

/**
 * When yt-dlp's playback metadata of external media stops being safely reusable
 * @param {import('./ytDlpPlayback').YtDlpPlaybackInfo} info
 * @param {{ mediaFile?: boolean, now?: number }} [options] `mediaFile` reuses metadata
 *   whose URLs don't expire for {@link MEDIA_FILE_CACHE_LIFETIME_MS}
 * @returns {Date | null}
 */
export function getExternalYtDlpPlaybackInfoExpiry(info, { mediaFile = false, now = Date.now() } = {}) {
  const expiry = getEarliestYtDlpFormatExpiry([
    info.hlsManifestUrl,
    ...info.formats.flatMap(format => [format.url, format.manifestUrl]),
    ...[...info.captions ?? [], ...info.captionTranslations ?? []].map(caption => caption.url),
    // Also the storyboard's sprite sheets, which are no format
    ...(info.streamRequests ?? []).flatMap(request => (request.fragments ?? []).map(fragment => fragment.url))
  ].filter(url => typeof url === 'string')
    .map(url => ({ url })))
  return expiry ?? (mediaFile ? new Date(now + MEDIA_FILE_CACHE_LIFETIME_MS) : null)
}

export class YtDlpPlaybackSourceCache {
  /**
   * @param {{ expiryMarginMs?: number, maxEntries?: number, now?: () => number }} [options]
   */
  constructor({
    expiryMarginMs = DEFAULT_EXPIRY_MARGIN_MS,
    maxEntries = DEFAULT_MAX_ENTRIES,
    now = Date.now
  } = {}) {
    this.expiryMarginMs = expiryMarginMs
    this.maxEntries = maxEntries
    this.now = now
    /** @type {Map<string, { cacheKey: string, source: import('./ytDlpPlayback').YtDlpPlaybackSource }>} */
    this.sources = new Map()
    // When the earliest cached source stops being usable. Removing entries
    // can leave it early, which only causes an extra sweep.
    this.nextExpiry = Infinity
    // Counts the clears, so an extraction can tell whether one happened since it started
    this.generation = 0
  }

  /**
   * @param {string} videoId
   * @param {string} cacheKey
   * @returns {import('./ytDlpPlayback').YtDlpPlaybackSource | null}
   */
  get(videoId, cacheKey) {
    const entry = this.getUsableEntry(videoId, cacheKey)
    if (entry === null) return null

    // Refresh insertion order so the size limit evicts the least recently used source.
    this.sources.delete(videoId)
    this.sources.set(videoId, entry)
    return entry.source
  }

  /**
   * @param {string} videoId
   * @param {string} cacheKey
   * @param {import('./ytDlpPlayback').YtDlpPlaybackSource} source
   * @returns {boolean} whether the source was cached
   */
  set(videoId, cacheKey, source) {
    if (!isYtDlpPlaybackSourceCacheable(source, this.now(), this.expiryMarginMs)) {
      return false
    }

    this.sources.delete(videoId)
    // Reading a source drops it once expired, but a large playlist preload
    // would otherwise keep every unread one in memory for the session. Sweep
    // only once a source may have expired, so writes stay cheap.
    const now = this.now()
    if (now >= this.nextExpiry) {
      this.nextExpiry = Infinity
      for (const [cachedVideoId, entry] of this.sources) {
        if (isYtDlpPlaybackSourceCacheable(entry.source, now, this.expiryMarginMs)) {
          this.nextExpiry = Math.min(this.nextExpiry, entry.source.expiryDate.getTime() - this.expiryMarginMs)
        } else {
          this.sources.delete(cachedVideoId)
        }
      }
    }
    while (this.sources.size >= this.maxEntries) {
      this.sources.delete(this.sources.keys().next().value)
    }
    this.sources.set(videoId, { cacheKey, source })
    this.nextExpiry = Math.min(this.nextExpiry, source.expiryDate.getTime() - this.expiryMarginMs)
    return true
  }

  /**
   * Returns when a cached source stops being safely reusable without changing
   * its LRU position.
   * @param {string} videoId
   * @param {string} cacheKey
   * @param {boolean} [requireSubtitles]
   * @returns {number | null}
   */
  getUsableUntil(videoId, cacheKey, requireSubtitles = false) {
    const entry = this.getUsableEntry(videoId, cacheKey)
    if (entry === null || (requireSubtitles && !entry.source.subtitlesIncluded)) return null

    return entry.source.expiryDate.getTime() - this.expiryMarginMs
  }

  /**
   * Returns the entry while it can still be reused, without changing its LRU
   * position, and drops it otherwise.
   * @param {string} videoId
   * @param {string} cacheKey
   * @returns {{ cacheKey: string, source: import('./ytDlpPlayback').YtDlpPlaybackSource } | null}
   */
  getUsableEntry(videoId, cacheKey) {
    const entry = this.sources.get(videoId)
    const expiryTime = entry?.source.expiryDate instanceof Date
      ? entry.source.expiryDate.getTime()
      : NaN

    if (
      entry === undefined ||
      entry.cacheKey !== cacheKey ||
      entry.source.incomplete ||
      !Number.isFinite(expiryTime) ||
      this.now() >= expiryTime - this.expiryMarginMs
    ) {
      this.sources.delete(videoId)
      return null
    }

    return entry
  }

  /**
   * Expands the session cache for an explicit playlist preload. Automatic
   * preloading remains within the normal entry limit.
   * @param {number} entries
   */
  ensureCapacity(entries) {
    if (Number.isInteger(entries) && entries > this.maxEntries) {
      this.maxEntries = entries
    }
  }

  /**
   * @param {string} videoId
   * @returns {boolean} whether a source was removed
   */
  delete(videoId) {
    return this.sources.delete(videoId)
  }

  /**
   * Also keeps extractions that started before from being cached, see {@link generation}
   * @returns {boolean} whether any sources were removed
   */
  clear() {
    const changed = this.sources.size > 0
    this.sources.clear()
    this.generation++
    return changed
  }
}
