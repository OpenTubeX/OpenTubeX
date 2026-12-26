import { registerIOSMedia, ytDlp } from '../ytDlp'
import { FormatUtils, Misc } from 'youtubei.js'

import { MANIFEST_TYPE_DASH, MANIFEST_TYPE_HLS } from './manifestTypes'
import { fetchGoogleVideo } from './googleVideoFallback'
import { probeStreamByteRanges } from './streamByteRanges'
import { getCompatibleAdaptiveFormats } from './compatibleAdaptiveFormats'
import { getLiveHeadSegment, hasLimitedLiveDvrWindow, toLiveDashManifest } from './liveManifest'
import { generateAudioTrackField } from '../api/local'
import { waitForYtDlpFormatAvailability } from './ytDlpFormatAvailability'
import { getEarliestYtDlpFormatExpiry, getExternalYtDlpPlaybackInfoExpiry, YtDlpPlaybackSourceCache } from './ytDlpPlaybackCache'
import { capacitorHttpFetch } from '../api/capacitor-http'
import { fetchTwitchLiveVod, fetchTwitchSubOnlyVod, fetchTwitchVodDetails, fetchTwitchVodManifestUrl } from '../../../twitchSubOnlyVod'
import { fetchTwitchAdFreeLivePlaylist } from '../../../twitchLiveAds'
import { parseTwitchChannelLogin, parseTwitchVodId } from '../../../twitchUrls'
import { getTwitchAccessToken } from '../twitchAccount'
import { appFetch } from '../appFetch'
import { mapExternalPlaybackMetadata } from '../../../ytDlpMetadata'
import { probeHlsManifest as probeYtDlpHlsManifest, probeVrHlsManifest } from './hlsManifest'

/** @typedef {import('../../../main/ytDlpPlayback').YtDlpPlaybackFormat} YtDlpPlaybackFormat */
/** @typedef {import('../../../main/ytDlpPlayback').YtDlpPlaybackInfo} YtDlpPlaybackInfo */

/**
 * @typedef {object} YtDlpPlaybackSource
 * @property {string | null} manifestSrc
 * @property {MANIFEST_TYPE_DASH | MANIFEST_TYPE_HLS} manifestMimeType
 * @property {any[]} legacyFormats
 * @property {Date | null} expiryDate
 * @property {boolean} incomplete whether a timeout may have omitted formats
 * @property {string | null} title
 * @property {boolean} isLive
 * @property {boolean} [isLiveDvrEnabled] whether the live source can be rewound, regardless of YouTube's metadata
 * @property {'EQUIRECTANGULAR' | null} [vrProjection]
 * @property {boolean} [audioOnly] whether an external manifest or the legacy formats have no video
 * @property {boolean} [twitchSubOnlyVod]
 * @property {{ manifestSrc: string, startedAt: number } | null} [twitchLiveRecording] the recording of an ongoing
 *   Twitch broadcast, which the player switches to when seeking behind the live playlist
 * @property {string | null} [twitchLiveLogin] the channel of a Twitch livestream, whose ad-free playlists replace ad breaks
 * @property {string | null} [twitchLiveFallbackSrc] yt-dlp's playlist of a Twitch livestream that starts on an ad-free
 *   playlist, which plays if that fails to load
 * @property {string | null} [twitchVodRegistrationId]
 * @property {string | null} [separateAudioUrl] audio supplied separately from an external video file
 * @property {number | null} duration
 * @property {string | null} storyboardSrc
 * @property {import('../../../main/ytDlpPlayback').YtDlpPlaybackCaption[]} captions
 * @property {import('../../../main/ytDlpPlayback').YtDlpPlaybackCaption[]} captionTranslations
 * @property {boolean} subtitlesIncluded whether yt-dlp checked for automatic subtitles
 * @property {string | null} version the yt-dlp version that extracted the streams
 * @property {boolean} [rateLimitFallback] whether YouTube rate-limited yt-dlp's default clients, so fallback clients with lower quality provided the streams
 * @property {YtDlpPlaybackInfo['mediaRequests']} [mediaRequests] on iOS, the requests behind the source's native media URLs
 */

// yt-dlp appends the audio track or a suffix like "-drc" to the itag for some formats
const ITAG_REGEX = /^\d+/
const URL_PROBE_TIMEOUT = 10_000
const REJECTED_PLAYBACK_URL_STATUSES = new Set([401, 403, 404, 410])
const playbackSourceCache = new YtDlpPlaybackSourceCache()
// External media caches yt-dlp's metadata instead of a playback source, whose
// Twitch playlists, registrations and probed URLs each load gets anew. Its
// entries are `{ info, expiryDate }`.
const externalPlaybackInfoCache = new YtDlpPlaybackSourceCache()
const pendingPlaybackSourceLoads = new Map()
const playbackSourceCacheChangeListeners = new Set()

function notifyPlaybackSourceCacheChanged() {
  for (const listener of playbackSourceCacheChangeListeners) listener()
}

function effectivePlaybackSourceCacheKey(cacheKey, useAuthentication, preferVrHls = false, vr180 = false) {
  return JSON.stringify(preferVrHls
    ? [cacheKey, useAuthentication, 'vr-hls']
    : vr180
      ? [cacheKey, useAuthentication, 'vr180']
      : [cacheKey, useAuthentication])
}

/**
 * @param {() => void} listener
 * @returns {() => void}
 */
export function onYtDlpPlaybackSourceCacheChange(listener) {
  playbackSourceCacheChangeListeners.add(listener)
  return () => playbackSourceCacheChangeListeners.delete(listener)
}

/**
 * Returns the earliest time at which any requested source stops being safely
 * reusable, or null when at least one source is not cached.
 * @param {string[]} videoIds
 * @param {string} cacheKey
 * @param {boolean} useAuthentication
 * @param {boolean} [requireSubtitles]
 * @returns {number | null}
 */
export function getYtDlpPlaybackSourcesUsableUntil(
  videoIds,
  cacheKey,
  useAuthentication,
  requireSubtitles = true
) {
  const uniqueVideoIds = [...new Set(videoIds)]
  if (uniqueVideoIds.length === 0) return null

  const effectiveCacheKey = effectivePlaybackSourceCacheKey(cacheKey, useAuthentication)
  let usableUntil = Infinity

  for (const videoId of uniqueVideoIds) {
    const sourceUsableUntil = playbackSourceCache.getUsableUntil(
      videoId,
      effectiveCacheKey,
      requireSubtitles
    )
    if (sourceUsableUntil === null) return null

    usableUntil = Math.min(usableUntil, sourceUsableUntil)
  }

  return usableUntil
}

/**
 * Like getYtDlpPlaybackSourcesUsableUntil, but also counts the sources an
 * earlier app session stored, which are only read from disk when played.
 * @param {string[]} videoIds
 * @param {string} cacheKey
 * @param {boolean} useAuthentication
 * @param {boolean} [requireSubtitles]
 * @returns {Promise<number | null>}
 */
export async function getStoredYtDlpPlaybackSourcesUsableUntil(
  videoIds,
  cacheKey,
  useAuthentication,
  requireSubtitles = true
) {
  const uniqueVideoIds = [...new Set(videoIds)]
  if (uniqueVideoIds.length === 0) return null

  const effectiveCacheKey = effectivePlaybackSourceCacheKey(cacheKey, useAuthentication)
  let usableUntil = Infinity
  const storedVideoIds = []

  for (const videoId of uniqueVideoIds) {
    const sourceUsableUntil = playbackSourceCache.getUsableUntil(
      videoId,
      effectiveCacheKey,
      requireSubtitles
    )
    if (sourceUsableUntil === null) {
      storedVideoIds.push(videoId)
    } else {
      usableUntil = Math.min(usableUntil, sourceUsableUntil)
    }
  }
  if (storedVideoIds.length === 0) return usableUntil

  try {
    const storedUsableUntil = await ytDlp.ytDlpPlaybackCacheUsableUntil(
      storedVideoIds,
      effectiveCacheKey,
      requireSubtitles
    )
    return Number.isFinite(storedUsableUntil) ? Math.min(usableUntil, storedUsableUntil) : null
  } catch (error) {
    console.warn('Could not read the persistent yt-dlp playback cache', error)
    return null
  }
}

/**
 * Keeps every source requested by an explicit playlist preload available for
 * the rest of the app session, even when the playlist exceeds the normal LRU
 * limit.
 * @param {number} entries
 */
export function reserveYtDlpPlaybackSourceCache(entries) {
  playbackSourceCache.ensureCapacity(entries)
}

/**
 * @param {string} videoId
 * @param {string} cacheKey
 * @param {YtDlpPlaybackSource} source
 * @param {boolean} persist
 * @param {{ generation: number, startedAt: number }} extraction
 */
async function cacheYtDlpPlaybackSource(videoId, cacheKey, source, persist, extraction) {
  // The cache was cleared since the extraction started
  if (source.isLive || extraction.generation !== playbackSourceCache.generation) return

  if (playbackSourceCache.set(videoId, cacheKey, source)) {
    notifyPlaybackSourceCacheChanged()
  }
  if (source.expiryDate === null || !persist) return

  // Playback does not wait for the main process to serialize and write the
  // cache file. The in-memory cache above already serves this source.
  Promise.resolve()
    .then(() => ytDlp.ytDlpPlaybackCacheSet(
      videoId,
      cacheKey,
      source.expiryDate.getTime(),
      source,
      // The main process refuses it if the stored sources were cleared since
      extraction.startedAt
    ))
    .catch(error => {
      console.warn('Could not save the persistent yt-dlp playback cache', error)
    })
}

/**
 * Ensures playback-error recovery extracts fresh signed stream URLs.
 * @param {string} videoId
 */
export function invalidateYtDlpPlaybackSource(videoId) {
  if (playbackSourceCache.delete(videoId)) {
    notifyPlaybackSourceCacheChanged()
  }
  // Listeners also check the stored sources, so they check again once it is removed.
  ytDlp.ytDlpPlaybackCacheDelete(videoId)
    .then(notifyPlaybackSourceCacheChanged, error => {
      console.warn('Could not remove an entry from the persistent yt-dlp playback cache', error)
    })
}

/**
 * Forgets the sources in memory and the extractions still running, after the
 * main process removed the stored sources of an IP address that changed.
 */
export function forgetYtDlpPlaybackSourcesOfPreviousIpAddress() {
  pendingPlaybackSourceLoads.clear()
  playbackSourceCache.clear()
  externalPlaybackInfoCache.clear()
  // Listeners also check the stored sources
  notifyPlaybackSourceCacheChanged()
}

export function invalidateAllYtDlpPlaybackSources() {
  externalPlaybackInfoCache.clear()
  if (playbackSourceCache.clear()) {
    notifyPlaybackSourceCacheChanged()
  }
  return ytDlp.ytDlpPlaybackCacheClear()
    .catch(error => {
      console.warn('Could not clear the persistent yt-dlp playback cache', error)
      return false
    })
    .finally(notifyPlaybackSourceCacheChanged)
}

/**
 * @typedef {object} ExternalYtDlpPlaybackCacheOptions
 * @property {string} cacheKey identifies the yt-dlp executable and its configuration, see buildYtDlpPlaybackCacheKey
 * @property {boolean} persist whether a later app session may reuse the metadata, which incognito tabs leave alone
 * @property {boolean} [refresh] runs yt-dlp again instead of reusing cached metadata, such as after playback failed
 * @property {boolean} [mediaFile] whether the media is a feed's media file, such as a podcast episode, whose
 *   metadata is reused for a while even when its URLs don't expire, see MEDIA_FILE_CACHE_LIFETIME_MS
 */

/**
 * External media has no video ID, so its metadata is stored under the hash of its URL.
 * @param {string} url
 */
async function getExternalMediaCacheId(url) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * @param {string} id
 * @param {string} cacheKey
 * @returns {Promise<{ info: YtDlpPlaybackInfo, expiryDate: Date } | null>}
 */
async function getCachedExternalPlaybackInfoEntry(id, cacheKey) {
  let entry = externalPlaybackInfoCache.get(id, cacheKey)
  if (entry === null) {
    const generation = externalPlaybackInfoCache.generation
    const invalidation = externalPlaybackInfoInvalidations.get(id) ?? 0
    try {
      const stored = await ytDlp.ytDlpPlaybackCacheGet(id, cacheKey)
      // An IP block recovery may have removed the stored metadata meanwhile, or it failed to play
      if (stored !== null && generation === externalPlaybackInfoCache.generation &&
        invalidation === (externalPlaybackInfoInvalidations.get(id) ?? 0)) {
        const storedEntry = { info: stored.source, expiryDate: new Date(stored.expiryTime) }
        if (externalPlaybackInfoCache.set(id, cacheKey, storedEntry)) entry = storedEntry
      }
    } catch (error) {
      console.warn('Could not read the persistent yt-dlp playback cache', error)
    }
    // An extraction, such as a preload's, may have finished during the read
    entry ??= externalPlaybackInfoCache.get(id, cacheKey)
  }
  return entry
}

/**
 * @param {string} id
 * @param {string} cacheKey
 * @returns {Promise<YtDlpPlaybackInfo | null>}
 */
async function getCachedExternalPlaybackInfo(id, cacheKey) {
  const entry = await getCachedExternalPlaybackInfoEntry(id, cacheKey)
  if (entry === null) return null

  // The player's requests need the headers yt-dlp used, which an earlier app
  // session or a newer extraction of other media registered.
  await ytDlp.ytDlpRegisterStreamRequests(entry.info.streamRequests)
  return entry.info
}

/**
 * @param {string} id
 * @param {string} cacheKey
 * @param {YtDlpPlaybackInfo} info
 * @param {ExternalYtDlpPlaybackCacheOptions} cache
 * @param {{ generation: number, invalidation: number, startedAt: number }} extraction
 */
function cacheExternalPlaybackInfo(id, cacheKey, info, { persist, mediaFile }, extraction) {
  // Streams that need cookies have no stream requests, as do iOS's, which it registers for the session.
  // The cache was cleared since the extraction started, or the media's metadata failed to play.
  if (info.incomplete || !Array.isArray(info.streamRequests) || extraction.generation !== externalPlaybackInfoCache.generation ||
    extraction.invalidation !== (externalPlaybackInfoInvalidations.get(id) ?? 0)) return

  const expiryDate = getExternalYtDlpPlaybackInfoExpiry(info, { mediaFile, now: extraction.startedAt })
  if (expiryDate === null || !externalPlaybackInfoCache.set(id, cacheKey, { info, expiryDate }) || !persist) return

  ytDlp.ytDlpPlaybackCacheSet(id, cacheKey, expiryDate.getTime(), info, extraction.startedAt)
    .catch(error => {
      console.warn('Could not save the persistent yt-dlp playback cache', error)
    })
}

/**
 * How often the metadata of external media was invalidated, by the hash of its
 * URL, so that extractions that started before, such as a preload's, don't
 * cache metadata that may have stopped working.
 * @type {Map<string, number>}
 */
const externalPlaybackInfoInvalidations = new Map()

/**
 * @param {string} id
 */
async function invalidateExternalPlaybackInfo(id) {
  externalPlaybackInfoInvalidations.set(id, (externalPlaybackInfoInvalidations.get(id) ?? 0) + 1)
  externalPlaybackInfoCache.delete(id)
  try {
    await ytDlp.ytDlpPlaybackCacheDelete(id)
  } catch (error) {
    console.warn('Could not remove an entry from the persistent yt-dlp playback cache', error)
  }
}

/**
 * Extracts one media URL without applying YouTube's client retries.
 * The caller keeps the original URL as the stable identity for its tab.
 * @param {string} url
 * @param {boolean} useAuthentication
 * @param {Promise<string | null> | null} liveManifestRequest a manifest that replaces yt-dlp's streams of a livestream
 * @param {Promise<string | null> | null} vodManifestRequest an HLS playlist to try before yt-dlp's for a recording
 * @param {ExternalYtDlpPlaybackCacheOptions | null} cache
 * @returns {Promise<{ info: YtDlpPlaybackInfo, source: YtDlpPlaybackSource | null, cached?: true }>} `cached` when
 *   the metadata came from the cache
 */
async function getExternalYtDlpPlaybackSourceFromYtDlp(url, useAuthentication, liveManifestRequest = null, vodManifestRequest = null, cache = null) {
  const id = cache === null ? null : await getExternalMediaCacheId(url)
  const cacheKey = cache === null ? null : effectivePlaybackSourceCacheKey(cache.cacheKey, useAuthentication)
  if (cache?.refresh) {
    await invalidateExternalPlaybackInfo(id)
  } else if (cache !== null) {
    const pendingKey = getPendingExternalExtractionKey(id, cacheKey)
    try {
      // Media that a preload or another tab extracts opens from its metadata instead of running yt-dlp a
      // second time, also when the extraction started while the persistent cache was read
      let pending = pendingExternalExtractions.get(pendingKey)
      let cachedInfo
      do {
        await pending?.catch(() => {})
        cachedInfo = await getCachedExternalPlaybackInfo(id, cacheKey)
        pending = cachedInfo === null ? pendingExternalExtractions.get(pendingKey) : undefined
      } while (pending)
      if (cachedInfo !== null) {
        return { ...await getExternalYtDlpPlaybackSourceFromInfo(cachedInfo, liveManifestRequest, vodManifestRequest), cached: true }
      }
    } catch (error) {
      console.warn('Could not play the cached yt-dlp metadata, running yt-dlp again', error)
      await invalidateExternalPlaybackInfo(id)
    }
  }

  return await extractExternalPlaybackSource(url, useAuthentication, liveManifestRequest, vodManifestRequest, cache && { id, cacheKey, options: cache })
}

/**
 * Extractions of external media whose metadata is cached, by getPendingExternalExtractionKey
 * @type {Map<string, Promise<{ info: YtDlpPlaybackInfo, source: YtDlpPlaybackSource | null }>>}
 */
const pendingExternalExtractions = new Map()

/**
 * Extractions are shared only under the cache key they store their metadata under
 * @param {string} id the hash of the media's URL
 * @param {string} cacheKey
 */
function getPendingExternalExtractionKey(id, cacheKey) {
  return `${id}\n${cacheKey}`
}

/**
 * @param {string} url
 * @param {boolean} useAuthentication
 * @param {Promise<string | null> | null} liveManifestRequest
 * @param {Promise<string | null> | null} vodManifestRequest
 * @param {{ id: string, cacheKey: string, options: ExternalYtDlpPlaybackCacheOptions } | null} cache where the metadata is cached
 * @returns {Promise<{ info: YtDlpPlaybackInfo, source: YtDlpPlaybackSource | null }>}
 */
function extractExternalPlaybackSource(url, useAuthentication, liveManifestRequest, vodManifestRequest, cache) {
  const extraction = runExternalPlaybackExtraction(url, useAuthentication, liveManifestRequest, vodManifestRequest, cache)
  if (cache !== null) {
    const pendingKey = getPendingExternalExtractionKey(cache.id, cache.cacheKey)
    pendingExternalExtractions.set(pendingKey, extraction)
    const forget = () => {
      if (pendingExternalExtractions.get(pendingKey) === extraction) pendingExternalExtractions.delete(pendingKey)
    }
    extraction.then(forget, forget)
  }
  return extraction
}

/**
 * @param {string} url
 * @param {boolean} useAuthentication
 * @param {Promise<string | null> | null} liveManifestRequest
 * @param {Promise<string | null> | null} vodManifestRequest
 * @param {{ id: string, cacheKey: string, options: ExternalYtDlpPlaybackCacheOptions } | null} cache
 * @returns {Promise<{ info: YtDlpPlaybackInfo, source: YtDlpPlaybackSource | null }>}
 */
async function runExternalPlaybackExtraction(url, useAuthentication, liveManifestRequest, vodManifestRequest, cache) {
  const extraction = cache === null
    ? null
    : { generation: externalPlaybackInfoCache.generation, invalidation: externalPlaybackInfoInvalidations.get(cache.id) ?? 0, startedAt: Date.now() }
  const info = await ytDlp.ytDlpGetPlaybackInfo(url, useAuthentication)
  if (info === null) throw new Error('yt-dlp is not available')
  if ('error' in info) throw new Error(info.error === 'ENOENT' ? 'yt-dlp could not be found' : info.error)

  const result = await getExternalYtDlpPlaybackSourceFromInfo(info, liveManifestRequest, vodManifestRequest)
  if (extraction !== null && result.source !== null) cacheExternalPlaybackInfo(cache.id, cache.cacheKey, info, cache.options, extraction)
  return result
}

/**
 * Caches yt-dlp's metadata of external media that can play next, such as a
 * queued podcast episode, so it opens without waiting for yt-dlp.
 * @param {string} url
 * @param {boolean} useAuthentication like opening the media uses
 * @param {ExternalYtDlpPlaybackCacheOptions} cache
 * @param {() => boolean} canExtract whether yt-dlp may still run once the cache was read
 * @returns {Promise<{ expiryDate: Date | null, isLive: boolean, incomplete: boolean } | null>} what
 *   preloadYtDlpPlaybackSources needs to tell whether the metadata was cached, null without extracting
 */
export async function preloadExternalYtDlpPlaybackInfo(url, useAuthentication, cache, canExtract) {
  const id = await getExternalMediaCacheId(url)
  const cacheKey = effectivePlaybackSourceCacheKey(cache.cacheKey, useAuthentication)
  const pendingKey = getPendingExternalExtractionKey(id, cacheKey)
  // Media that opens or preloads meanwhile shares its extraction
  let extraction = pendingExternalExtractions.get(pendingKey)
  if (!extraction) {
    const cached = await getCachedExternalPlaybackInfoEntry(id, cacheKey)
    if (cached !== null) return { expiryDate: cached.expiryDate, isLive: false, incomplete: false }
    // Another extraction may have started while the persistent cache was read
    extraction = pendingExternalExtractions.get(pendingKey)
    if (!extraction) {
      if (!canExtract()) return null
      extraction = extractExternalPlaybackSource(url, useAuthentication, null, null, { id, cacheKey, options: cache })
    }
  }
  const { info, source } = await extraction
  return {
    expiryDate: externalPlaybackInfoCache.get(id, cacheKey)?.expiryDate ?? null,
    isLive: source?.isLive ?? false,
    incomplete: info.incomplete
  }
}

/**
 * @param {YtDlpPlaybackInfo} info
 * @param {Promise<string | null> | null} liveManifestRequest
 * @param {Promise<string | null> | null} vodManifestRequest
 * @returns {Promise<{ info: YtDlpPlaybackInfo, source: YtDlpPlaybackSource | null }>}
 */
async function getExternalYtDlpPlaybackSourceFromInfo(info, liveManifestRequest, vodManifestRequest) {
  const isLive = info.isLive || info.liveStatus === 'is_live'
  const storyboardSrc = isLive || !info.storyboardVtt
    ? null
    : `data:text/vtt;charset=utf-8,${encodeURIComponent(info.storyboardVtt)}`
  /** @param {Partial<YtDlpPlaybackSource>} fields */
  const makeSource = fields => ({
    info,
    source: /** @type {YtDlpPlaybackSource} */ ({
      captions: info.captions ?? [],
      captionTranslations: info.captionTranslations ?? [],
      storyboardSrc,
      isLive,
      ...fields
    })
  })
  if (info.liveStatus === 'is_upcoming' && info.formats.length === 0) {
    return { info, source: null }
  }
  // iOS drops yt-dlp's HLS formats of other sites, which it cannot load
  const liveManifest = isLive ? await liveManifestRequest : null
  if (liveManifest) {
    const hlsFormat = info.formats.find(format => ['m3u8', 'm3u8_native'].includes(format.protocol))
    return makeSource({
      manifestSrc: liveManifest,
      manifestMimeType: MANIFEST_TYPE_HLS,
      twitchLiveFallbackSrc: process.env.IS_IOS ? null : info.hlsManifestUrl ?? hlsFormat?.manifestUrl ?? hlsFormat?.url ?? null,
      legacyFormats: [],
      storyboardSrc: null
    })
  }
  const audioOnly = info.formats.length > 0 && info.formats.every(format =>
    hasNoVideo(format) && (isAudioFormat(format) || isExternalProgressiveAudioFormat(format))
  )
  const httpFormats = info.formats.filter(format =>
    ['http', 'https'].includes(format.protocol) &&
    format.url !== null &&
    ['mp4', 'm4a', 'webm', 'mp3', 'aac', 'ogg', 'opus'].includes(format.ext)
  )
  const hasVideoFormats = httpFormats.some(format =>
    isVideoFormat(format) || isExternalProgressiveVideoFormat(format)
  )
  // H.265 may be unavailable in Chromium, so try other codecs first.
  const preferredHttpFormats = httpFormats.filter(format => format.vcodec !== 'h265')
  const h265Formats = httpFormats.filter(format => format.vcodec === 'h265')
  /** @type {Set<string>} */
  const endlessUrls = new Set()
  let legacyFormats = await convertLegacyFormats(preferredHttpFormats.filter(format =>
    (isAudioFormat(format) && (!hasVideoFormats || isVideoFormat(format))) ||
    isExternalProgressiveVideoFormat(format) ||
    (!hasVideoFormats && isExternalProgressiveAudioFormat(format))
  ), undefined, endlessUrls)
  // yt-dlp marks internet radio neither live nor gives it a length, so it
  // plays as live once all of its streams turn out to be endless.
  const isEndlessAudio = audioOnly && !isLive && info.duration === null &&
    legacyFormats.length > 0 && legacyFormats.every(format => endlessUrls.has(format.url))

  const hlsFormats = info.formats.filter(format =>
    ['m3u8', 'm3u8_native'].includes(format.protocol)
  )
  const hlsUrls = new Set([
    isLive ? null : await vodManifestRequest,
    info.hlsManifestUrl,
    ...hlsFormats.map(format => format.manifestUrl),
    ...hlsFormats.toSorted((a, b) => (b.height ?? 0) - (a.height ?? 0)).map(format => format.url)
  ].filter(url => url !== null))
  let hlsUrl = null
  for (const candidate of hlsUrls) {
    if (await probeYtDlpHlsManifest(candidate)) {
      hlsUrl = candidate
      break
    }
  }

  if (hlsUrl !== null) {
    return makeSource({
      manifestSrc: hlsUrl,
      manifestMimeType: MANIFEST_TYPE_HLS,
      legacyFormats,
      audioOnly
    })
  }

  const dashUrl = info.formats.find(format =>
    ['http_dash_segments', 'dash'].includes(format.protocol) &&
    format.manifestUrl !== null
  )?.manifestUrl ?? null
  if (dashUrl !== null && await probeYtDlpUrl(dashUrl)) {
    return makeSource({
      manifestSrc: dashUrl,
      manifestMimeType: MANIFEST_TYPE_DASH,
      legacyFormats,
      audioOnly
    })
  }

  const adaptiveFormats = preferredHttpFormats.filter(format => isVideoFormat(format) !== isAudioFormat(format))
  const localFormats = getCompatibleAdaptiveFormats(await convertAdaptiveFormats(adaptiveFormats, info.duration))
  if (localFormats.some(format => format.has_video) && localFormats.some(format => format.has_audio)) {
    const manifest = await createDashManifest({ adaptive_formats: localFormats })
    return makeSource({
      manifestSrc: `data:${MANIFEST_TYPE_DASH};charset=UTF-8,${encodeURIComponent(manifest)}`,
      manifestMimeType: MANIFEST_TYPE_DASH,
      legacyFormats
    })
  }

  if (legacyFormats.length === 0) {
    legacyFormats = await convertLegacyFormats(h265Formats.filter(format => isAudioFormat(format)))
  }
  if (legacyFormats.length === 0) {
    legacyFormats = await convertLegacyFormats(preferredHttpFormats.filter(format =>
      isVideoFormat(format) && !isAudioFormat(format)
    ))
  }
  if (legacyFormats.length > 0) {
    const videoOnlyUrls = new Set(preferredHttpFormats.filter(format =>
      format.acodec === 'none' && (isVideoFormat(format) || isExternalProgressiveVideoFormat(format))
    ).map(format => format.url))
    let separateAudioUrl = null
    if (legacyFormats.some(format => videoOnlyUrls.has(format.url))) {
      const audioFormats = preferredHttpFormats.filter(format =>
        hasNoVideo(format) && isAudioFormat(format)
      ).toSorted((a, b) => (b.bitrate ?? 0) - (a.bitrate ?? 0))
      for (const format of audioFormats) {
        if (await waitForYtDlpFormatAvailability(format) && await probeYtDlpUrl(format.url)) {
          separateAudioUrl = format.url
          break
        }
      }
    }
    return makeSource({
      manifestSrc: null,
      manifestMimeType: MANIFEST_TYPE_DASH,
      legacyFormats,
      separateAudioUrl,
      audioOnly,
      ...(isEndlessAudio ? { isLive: true } : {})
    })
  }

  throw new Error(info.formats.length > 0
    ? 'yt-dlp returned formats, but their stream URLs could not be accessed by the player'
    : info.noFormatsReason ?? 'yt-dlp did not return any playable formats')
}

/**
 * @param {string} playlist
 * @returns {Promise<string | null>}
 */
async function registerTwitchVod(playlist) {
  if (!process.env.IS_ANDROID) return null
  const registration = await ytDlp.ytDlpRegisterTwitchVod(playlist.split('\n').filter(line => line.startsWith('https://')))
  return registration.id
}

/**
 * @param {string} login
 * @returns {Promise<{ playlist: string, startedAt: number } | null>}
 */
async function getTwitchLiveVod(login) {
  try {
    return process.env.IS_CAPACITOR
      ? await fetchTwitchLiveVod(login, capacitorHttpFetch)
      : await window.ftElectron.twitchLiveVod(login)
  } catch (error) {
    console.warn('Could not load the Twitch broadcast recording, seeking stays unavailable', error)
    return null
  }
}

/**
 * The playlists of yt-dlp's Twitch livestreams include Twitch's ads.
 * @param {string} login
 * @param {boolean} allowAds whether a playlist with ads may replace a missing ad-free one
 * @returns {Promise<string | null>} the `data:` URL of a master playlist
 */
export async function getTwitchAdFreeLiveManifest(login, allowAds = false) {
  const accessToken = getTwitchAccessToken()
  try {
    const playlist = process.env.IS_CAPACITOR
      ? await fetchTwitchAdFreeLivePlaylist(login, capacitorHttpFetch, allowAds, accessToken)
      : await window.ftElectron.twitchAdFreeLivePlaylist(login, allowAds, accessToken)
    return playlist ? `data:${MANIFEST_TYPE_HLS};charset=UTF-8,${encodeURIComponent(playlist)}` : null
  } catch (error) {
    console.warn('Could not load an ad-free Twitch playlist, ads stay in the stream', error)
    return null
  }
}

/**
 * yt-dlp loads Twitch VODs without the Twitch account, which leaves out what
 * only the account may watch, such as 1440p.
 * @param {string} videoId
 * @returns {Promise<string | null>} the URL of a master playlist
 */
async function getSignedInTwitchVodManifest(videoId) {
  const accessToken = getTwitchAccessToken()
  if (accessToken === null) return null
  try {
    return await fetchTwitchVodManifestUrl(videoId, appFetch, accessToken)
  } catch (error) {
    console.warn('Could not load the Twitch VOD with the Twitch account', error)
    return null
  }
}

/**
 * yt-dlp titles a Twitch channel's stream after the channel and puts the
 * title the streamer gave it into the description.
 * @param {YtDlpPlaybackInfo} info
 * @returns {YtDlpPlaybackInfo}
 */
function withTwitchStreamTitle(info) {
  return info.description ? { ...info, title: info.description, description: null } : info
}

/**
 * @param {string} url
 * @param {boolean} [useAuthentication]
 * @param {ExternalYtDlpPlaybackCacheOptions | null} [cache] reuses yt-dlp's metadata of the media while its stream URLs last
 */
export async function getExternalYtDlpPlaybackSource(url, useAuthentication = false, cache = null) {
  const twitchLogin = parseTwitchChannelLogin(url)
  const twitchVodId = parseTwitchVodId(url)
  // Requested alongside yt-dlp, whose live playlist only covers the last few seconds
  const liveVodRequest = twitchLogin === null ? null : getTwitchLiveVod(twitchLogin)
  // iOS cannot play yt-dlp's playlists, which other platforms keep when every session has ads
  const adFreeRequest = twitchLogin === null ? null : getTwitchAdFreeLiveManifest(twitchLogin, !!process.env.IS_IOS)
  // iOS drops the HLS playlists of other sites, which it cannot load
  const signedInVodRequest = twitchVodId === null || process.env.IS_IOS ? null : getSignedInTwitchVodManifest(twitchVodId)
  try {
    const ytDlpResult = await getExternalYtDlpPlaybackSourceFromYtDlp(url, useAuthentication, adFreeRequest, signedInVodRequest, cache)
    const result = twitchLogin === null ? ytDlpResult : { ...ytDlpResult, info: withTwitchStreamTitle(ytDlpResult.info) }
    if (twitchLogin === null || !result.source?.isLive || result.source.manifestMimeType !== MANIFEST_TYPE_HLS) return result

    const source = { ...result.source, twitchLiveLogin: twitchLogin }
    const liveVod = await liveVodRequest
    if (!liveVod) return { ...result, source }

    try {
      source.twitchVodRegistrationId = await registerTwitchVod(liveVod.playlist)
    } catch (error) {
      console.warn('Could not register the Twitch broadcast recording, seeking stays unavailable', error)
      return { ...result, source }
    }
    source.twitchLiveRecording = {
      manifestSrc: `data:${MANIFEST_TYPE_HLS};charset=UTF-8,${encodeURIComponent(liveVod.playlist)}`,
      startedAt: liveVod.startedAt
    }
    return { ...result, source }
  } catch (error) {
    if (twitchVodId === null) throw error

    try {
      // The account's own playlist has every quality it may watch, unlike the one built from previews.
      const signedInManifest = await signedInVodRequest
      const useSignedIn = signedInManifest !== null && await probeYtDlpHlsManifest(signedInManifest)
      const result = await (process.env.IS_CAPACITOR
        ? fetchTwitchSubOnlyVod(twitchVodId, capacitorHttpFetch)
        : window.ftElectron.twitchSubOnlyVod(twitchVodId)
      ).catch(previewError => {
        if (useSignedIn) return null
        throw previewError
      })
      // Without previews, the signed-in playlist plays with the VOD's details alone.
      const video = result?.video ?? (useSignedIn ? await fetchTwitchVodDetails(twitchVodId, appFetch) : null)
      if (!video) throw error

      const twitchVodRegistrationId = useSignedIn ? undefined : await registerTwitchVod(result.playlist)
      const owner = video.owner
      return {
        info: {
          title: video.title,
          description: video.description,
          uploader: owner?.displayName ?? owner?.login ?? null,
          uploaderUrl: owner?.login ? `https://www.twitch.tv/${owner.login}` : null,
          uploaderThumbnail: owner?.profileImageURL ?? null,
          channel: null,
          channelUrl: null,
          channelThumbnail: null,
          thumbnail: video.previewThumbnailURL,
          webpageUrl: url,
          viewCount: video.viewCount,
          uploadDate: null,
          isLive: false,
          liveStatus: 'was_live',
          duration: video.lengthSeconds,
          externalMetadata: mapExternalPlaybackMetadata({ timestamp: video.createdAt ? Date.parse(video.createdAt) / 1000 : null }),
          captions: [],
          captionTranslations: [],
          formats: []
        },
        source: {
          manifestSrc: useSignedIn ? signedInManifest : `data:${MANIFEST_TYPE_HLS};charset=UTF-8,${encodeURIComponent(result.playlist)}`,
          manifestMimeType: MANIFEST_TYPE_HLS,
          legacyFormats: [],
          captions: [],
          captionTranslations: [],
          storyboardSrc: result?.storyboardVtt ? `data:text/vtt;charset=utf-8,${encodeURIComponent(result.storyboardVtt)}` : null,
          isLive: false,
          ...(useSignedIn ? {} : { twitchSubOnlyVod: true, twitchVodRegistrationId })
        }
      }
    } catch {
      throw error
    }
  }
}

export function releaseTwitchVodRegistration(source) {
  if (!source?.twitchVodRegistrationId) return
  ytDlp.ytDlpUnregisterTwitchVod(source.twitchVodRegistrationId).catch(error => {
    console.warn('Could not unregister Twitch VOD playback', error)
  })
}

/**
 * @param {YtDlpPlaybackFormat} format
 */
function isVideoFormat(format) {
  return format.vcodec !== null && format.vcodec !== 'none'
}

/**
 * @param {YtDlpPlaybackFormat} format
 */
function isMeshFormat(format) {
  return isVideoFormat(format) && /\bmesh\b/i.test(format.formatNote ?? '')
}

/**
 * @param {YtDlpPlaybackFormat} format
 */
function isAudioFormat(format) {
  return format.acodec !== null && format.acodec !== 'none'
}

/** Some extractors, such as Spreaker's, leave the video codec of audio files unset. */
function hasNoVideo(format) {
  return format.vcodec === 'none' || (format.vcodec === null && ['m4a', 'mp3', 'aac', 'opus'].includes(format.ext))
}

/** Direct audio files, such as podcast episodes in M4A or Ogg and radio streams in AAC, have no codec names. */
function isExternalProgressiveAudioFormat(format) {
  return hasNoVideo(format) && format.acodec === null && ['m4a', 'mp3', 'aac', 'ogg', 'opus'].includes(format.ext)
}

/** Some extractors omit codec names for otherwise playable progressive video. */
function isExternalProgressiveVideoFormat(format) {
  return format.vcodec === null && (format.acodec === null || format.acodec === 'none') &&
    ['mp4', 'webm'].includes(format.ext)
}

/**
 * @param {YtDlpPlaybackFormat} format
 * @returns {string} e.g. `video/mp4; codecs="av01.0.12M.08"`
 */
function buildMimeType(format) {
  if (format.ext === 'mp3') return 'audio/mpeg'
  if (format.ext === 'aac') return 'audio/aac'
  if (['ogg', 'opus'].includes(format.ext)) return 'audio/ogg'
  const container = format.ext === 'webm' ? 'webm' : 'mp4'

  if (isExternalProgressiveVideoFormat(format)) return `video/${container}`
  if (isExternalProgressiveAudioFormat(format)) return `audio/${container}`

  if (isVideoFormat(format)) {
    const codecs = isAudioFormat(format) ? `${format.vcodec}, ${format.acodec}` : format.vcodec
    return `video/${container}; codecs="${codecs}"`
  }

  return `audio/${container}; codecs="${format.acodec}"`
}

/**
 * @param {YtDlpPlaybackFormat} format
 */
function buildQualityLabel(format) {
  if (format.height === null) {
    return format.formatNote ?? 'unknown'
  }

  return format.fps !== null && format.fps > 30 ? `${format.height}p${Math.round(format.fps)}` : `${format.height}p`
}

/** yt-dlp format IDs outside YouTube are often strings such as `hls-720p`. */
function getFormatItag(formatId) {
  const numericId = ITAG_REGEX.exec(formatId)?.[0]
  if (numericId !== undefined) return parseInt(numericId, 10)

  let hash = 2166136261
  for (let index = 0; index < formatId.length; index++) {
    hash = Math.imul(hash ^ formatId.charCodeAt(index), 16777619)
  }
  return 1_000_000 + (hash >>> 0)
}

/**
 * @param {YtDlpPlaybackFormat} format
 */
function buildColorInfo(format) {
  switch (format.dynamicRange) {
    case 'HDR10':
      return {
        primaries: 'COLOR_PRIMARIES_BT2020',
        transferCharacteristics: 'COLOR_TRANSFER_CHARACTERISTICS_SMPTEST2084',
        matrixCoefficients: 'COLOR_MATRIX_COEFFICIENTS_BT2020_NCL'
      }
    case 'HLG':
      return {
        primaries: 'COLOR_PRIMARIES_BT2020',
        transferCharacteristics: 'COLOR_TRANSFER_CHARACTERISTICS_ARIB_STD_B67',
        matrixCoefficients: 'COLOR_MATRIX_COEFFICIENTS_BT2020_NCL'
      }
    case 'SDR':
    case null:
      // Players compare the colour information to tell otherwise identical resolutions
      // apart, so it has to be stated for SDR streams too rather than left out,
      // which is also what YouTube's own API reports for them
      return {
        primaries: 'COLOR_PRIMARIES_BT709',
        transferCharacteristics: 'COLOR_TRANSFER_CHARACTERISTICS_BT709',
        matrixCoefficients: 'COLOR_MATRIX_COEFFICIENTS_BT709'
      }
    default:
      // Claiming the wrong colour space is worse than not stating one at all,
      // so anything we don't recognise (e.g. Dolby Vision) is left to the player
      return undefined
  }
}

/**
 * @param {URL} url
 * @returns {number | undefined} the stream duration in milliseconds
 */
function getApproxDurationMs(url) {
  const duration = parseFloat(url.searchParams.get('dur'))

  return Number.isFinite(duration) ? Math.round(duration * 1000) : undefined
}

/**
 * @param {YtDlpPlaybackFormat} format
 * @param {import('./streamByteRanges').StreamByteRanges | null} byteRanges null for segmented Post-Live-DVR formats
 * @param {number | null} fallbackDuration the video duration in seconds
 * @returns {import('youtubei.js').Misc.Format}
 */
function convertYtDlpToLocalFormat(format, byteRanges, fallbackDuration) {
  const url = new URL(format.url)
  const isVideo = isVideoFormat(format)

  const localFormat = new Misc.Format({
    itag: getFormatItag(format.formatId),
    mimeType: buildMimeType(format),
    bitrate: format.bitrate ?? 0,
    ...(format.width !== null && format.height !== null ? { width: format.width, height: format.height } : {}),
    ...(byteRanges === null
      ? { targetDurationSec: format.targetDuration }
      : { initRange: byteRanges.initRange, indexRange: byteRanges.indexRange }),
    url: format.url,
    approxDurationMs: getApproxDurationMs(url) ??
      (fallbackDuration === null ? undefined : Math.round(fallbackDuration * 1000)),
    ...(isVideo
      ? {
          fps: format.fps ?? undefined,
          qualityLabel: buildQualityLabel(format),
          colorInfo: buildColorInfo(format)
        }
      : {
          audioQuality: 'AUDIO_QUALITY_MEDIUM',
          audioSampleRate: format.audioSampleRate ?? undefined,
          audioChannels: format.audioChannels ?? undefined
        })
  })

  if (localFormat.has_audio) {
    // googlevideo puts the audio track details into the URL rather than into yt-dlp's output
    const xtags = (url.searchParams.get('xtags') ?? '').split(':')

    localFormat.language = xtags.find(tag => tag.startsWith('lang='))?.split('=')[1] || format.language
    localFormat.is_drc = xtags.includes('drc=1')

    const audioContent = xtags.find(tag => tag.startsWith('acont='))?.split('=')[1]
    localFormat.is_dubbed = audioContent === 'dubbed'
    localFormat.is_descriptive = audioContent === 'descriptive'
    localFormat.is_secondary = audioContent === 'secondary'
    localFormat.is_auto_dubbed = audioContent === 'dubbed-auto'
    localFormat.is_original = audioContent === 'original' ||
      (
        !localFormat.is_dubbed &&
        !localFormat.is_descriptive &&
        !localFormat.is_secondary &&
        !localFormat.is_auto_dubbed &&
        !localFormat.is_drc
      )
  }

  return localFormat
}

/**
 * Whether a format is requested as one self-initializing segment per `sq` number.
 * @param {YtDlpPlaybackFormat} format
 */
function isSequencedFormat(format) {
  return format.url !== null &&
    isVideoFormat(format) !== isAudioFormat(format) &&
    format.targetDuration !== null &&
    Number.isFinite(format.targetDuration) &&
    format.targetDuration > 0
}

/**
 * The formats yt-dlp lists for an ongoing stream with `--live-from-start`.
 * @param {YtDlpPlaybackFormat} format
 */
function isLiveSegmentedFormat(format) {
  return format.protocol === 'http_dash_segments_generator' && isSequencedFormat(format)
}

/**
 * @param {YtDlpPlaybackFormat} format
 */
function isPostLiveDvrSegmentedFormat(format) {
  return format.protocol === 'http_dash_segments' &&
    isSequencedFormat(format) &&
    format.fragmentCount !== null &&
    Number.isInteger(format.fragmentCount) &&
    format.fragmentCount > 0
}

/**
 * @param {YtDlpPlaybackFormat} format
 */
function mapYtDlpLegacyFormat(format) {
  return {
    itag: getFormatItag(format.formatId),
    qualityLabel: buildQualityLabel(format),
    fps: format.fps,
    bitrate: format.bitrate,
    // yt-dlp's short "h264" name is not an RFC 6381 codec string. Let the
    // browser inspect the MP4 rather than handing Shaka an invalid codec hint.
    mimeType: ['h264', 'h265'].includes(format.vcodec) ? 'video/mp4' : buildMimeType(format),
    height: format.height,
    width: format.width,
    url: format.url,
    requiresSeparateAudio: format.acodec === 'none',
    availableAt: format.availableAt
  }
}

/**
 * Whether a response streams endlessly, like internet radio. Icecast and
 * Shoutcast servers add `icy-` or `ice-` headers, and some state the largest
 * 32-bit length. A missing length proves nothing, since recordings sent in
 * chunks omit it too.
 * @param {Headers} headers
 */
function isEndlessStream(headers) {
  return Number(headers.get('content-length')) >= 2 ** 31 - 1 ||
    [...headers.keys()].some(name => name.startsWith('icy-') || name.startsWith('ice-'))
}

/**
 * Checks that a stream or manifest URL is accepted before exposing it to the player.
 * @param {string} url
 * @param {() => void} [onTimeout]
 * @param {Set<string>} [endlessUrls] collects the accepted URLs that serve an endless stream
 */
async function probeYtDlpUrl(url, onTimeout, endlessUrls) {
  try {
    const response = await fetchGoogleVideo(url, { signal: AbortSignal.timeout(URL_PROBE_TIMEOUT) })
    await response.body?.cancel()
    if (endlessUrls && response.status === 200 && response.headers && isEndlessStream(response.headers)) endlessUrls.add(url)
    return response.ok
  } catch (error) {
    if (error.name === 'TimeoutError') onTimeout?.()
    return false
  }
}

/**
 * Checks whether the exact URL that timed out is still serving stream data.
 * @param {unknown} url
 * @returns {Promise<'accepted' | 'rejected' | 'inconclusive'>}
 */
export async function checkYtDlpPlaybackUrl(url) {
  if (typeof url !== 'string' || url.length === 0) return 'inconclusive'

  try {
    const response = await fetchGoogleVideo(url, { signal: AbortSignal.timeout(URL_PROBE_TIMEOUT) })

    if (REJECTED_PLAYBACK_URL_STATUSES.has(response.status)) {
      await response.body?.cancel().catch(() => {})
      return 'rejected'
    }

    if (!response.ok || response.body === null) {
      await response.body?.cancel().catch(() => {})
      return 'inconclusive'
    }

    const reader = response.body.getReader()
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (value !== undefined && value.byteLength > 0) return 'accepted'
        if (done) return 'inconclusive'
      }
    } finally {
      await reader.cancel().catch(() => {})
    }
  } catch {
    return 'inconclusive'
  }
}

/**
 * @param {YtDlpPlaybackFormat[]} formats
 * @param {() => void} [onTimeout]
 * @param {Set<string>} [endlessUrls] see probeYtDlpUrl
 */
async function convertLegacyFormats(formats, onTimeout, endlessUrls) {
  const results = await Promise.all(formats.map(async format => {
    if (
      !await waitForYtDlpFormatAvailability(format) ||
      !await probeYtDlpUrl(format.url, onTimeout, endlessUrls)
    ) {
      return null
    }

    return mapYtDlpLegacyFormat(format)
  }))

  return results.filter(format => format !== null)
}

/**
 * Reads the byte ranges of every adaptive format in parallel and drops the ones
 * that the byte ranges couldn't be determined for.
 * @param {YtDlpPlaybackFormat[]} formats
 * @param {number | null} duration
 * @param {() => void} [onTimeout]
 */
async function convertAdaptiveFormats(formats, duration, onTimeout) {
  const results = await Promise.all(formats.map(async (format) => {
    try {
      if (!await waitForYtDlpFormatAvailability(format)) {
        return null
      }

      const byteRanges = await probeStreamByteRanges(format.url, format.ext === 'webm')

      return byteRanges === null ? null : convertYtDlpToLocalFormat(format, byteRanges, duration)
    } catch (error) {
      if (error.name === 'TimeoutError') onTimeout?.()
      console.error(`Failed to read the byte ranges of yt-dlp format ${format.formatId}`, error)
      return null
    }
  }))

  return addAudioTrackFields(results.filter(format => format !== null))
}

/**
 * Converts live and Post-Live-DVR formats without probing byte ranges. Each `sq`
 * fragment is a self-initializing segment, and yt-dlp provides its duration.
 * @param {YtDlpPlaybackFormat[]} formats
 * @param {number} duration
 */
async function convertSequencedFormats(formats, duration) {
  const results = await Promise.all(formats.map(async format => {
    return await waitForYtDlpFormatAvailability(format)
      ? convertYtDlpToLocalFormat(format, null, duration)
      : null
  }))

  return addAudioTrackFields(results.filter(format => format !== null))
}

/**
 * @param {import('youtubei.js').Misc.Format[]} localFormats
 */
function addAudioTrackFields(localFormats) {
  const audioFormats = localFormats.filter(format => format.has_audio)

  // YouTube only labels the audio tracks when there is more than one to choose from
  if (new Set(audioFormats.map(format => `${format.language}-${format.is_original}`)).size > 1) {
    // match YouTube's local API response with English
    const languageNames = new Intl.DisplayNames('en-US', { type: 'language', languageDisplay: 'standard' })

    for (const format of audioFormats) {
      generateAudioTrackField(format, languageNames)
    }
  }

  return localFormats
}

/**
 * Supplies the metadata youtubei.js normally reads from a HEAD request when it
 * generates a Post-Live-DVR DASH timeline.
 * @param {number} duration seconds
 * @param {number} fragmentCount
 */
function createPostLiveDvrActions(duration, fragmentCount) {
  const headers = new Headers({
    'X-Head-Time-Millis': String(Math.round(duration * 1000)),
    'X-Head-Seqnum': String(fragmentCount - 1)
  })

  return {
    session: {
      http: {
        fetch_function: async () => ({ headers })
      }
    }
  }
}

/**
 * Asks googlevideo for the newest segment of an ongoing stream.
 * @param {string} url
 */
async function probeLiveHeadSegment(url) {
  try {
    const response = await fetchGoogleVideo(url, { method: 'HEAD', signal: AbortSignal.timeout(URL_PROBE_TIMEOUT) })
    return response.ok ? getLiveHeadSegment(response.headers, Date.now()) : null
  } catch {
    return null
  }
}

/**
 * Builds a live DASH manifest from yt-dlp's `--live-from-start` formats, which,
 * unlike YouTube's live HLS manifests, include resolutions above 1080p.
 * @param {YtDlpPlaybackFormat[]} formats
 * @returns {Promise<{ manifestSrc: string, localFormats: import('youtubei.js').Misc.Format[] } | null>}
 *   null when the formats cannot be played
 */
async function createLiveDashManifestSrc(formats) {
  const liveFormats = formats.filter(isLiveSegmentedFormat)
  const segmentDuration = liveFormats[0]?.targetDuration
  if (
    segmentDuration == null ||
    liveFormats.some(format => format.targetDuration !== segmentDuration) ||
    !liveFormats.some(isVideoFormat) ||
    !liveFormats.some(isAudioFormat)
  ) {
    return null
  }

  // The formats share one sequence of segments, as with YouTube's own live manifests
  const head = await probeLiveHeadSegment(liveFormats.find(isAudioFormat).url)
  if (head === null) return null

  const duration = head.mediaTimeMs / 1000 + segmentDuration
  const localFormats = await convertSequencedFormats(liveFormats, duration)
  if (!localFormats.some(format => format.has_video) || !localFormats.some(format => format.has_audio)) {
    return null
  }

  const manifest = toLiveDashManifest(
    await createDashManifest(
      { adaptive_formats: localFormats },
      true,
      undefined,
      undefined,
      undefined,
      undefined,
      createPostLiveDvrActions(duration, head.sequenceNumber + 1)
    ),
    head,
    segmentDuration
  )
  return manifest === null
    ? null
    : { manifestSrc: `data:${MANIFEST_TYPE_DASH};charset=UTF-8,${encodeURIComponent(manifest)}`, localFormats }
}

/**
 * Uses yt-dlp to get the stream URLs for a video, which avoids YouTube's error prone
 * SABR streaming protocol. Live streams use the segmented formats that also back
 * YouTube's live DASH manifests, falling back to its HLS manifests, which are
 * limited to 1080p. Both keep the DVR window available, so they can be rewound.
 * @param {string} videoId
 * @param {string} cacheKey identifies the yt-dlp executable and proxy configuration
 * @param {boolean} [useAuthentication] whether to use the explicitly configured cookie source
 * @param {boolean} [cachedOnly] prevents a cache miss from starting a new extraction
 * @param {boolean} [includeSubtitles] whether yt-dlp should request automatic subtitles
 * @param {boolean} [preferVrHls] whether the backend identified a mesh video
 * @param {boolean} [vr180] whether the backend identified a VR180 video. yt-dlp's
 *   mesh formats of those pack both eyes and mix with flat ones, so only the flat
 *   view is used.
 * @param {boolean} [persist] whether a new extraction may be saved to the disk
 *   cache, which incognito tabs leave alone
 * @returns {Promise<YtDlpPlaybackSource | null>}
 */
export function getYtDlpPlaybackSource(
  videoId,
  cacheKey = '',
  useAuthentication = false,
  cachedOnly = false,
  includeSubtitles = true,
  preferVrHls = false,
  vr180 = false,
  persist = true
) {
  if (cachedOnly) {
    return loadYtDlpPlaybackSource(videoId, cacheKey, useAuthentication, true, includeSubtitles, preferVrHls, vr180, persist)
  }

  const requestKey = JSON.stringify([videoId, cacheKey, useAuthentication, includeSubtitles, preferVrHls, vr180])
  const pendingLoad = pendingPlaybackSourceLoads.get(requestKey)
  if (pendingLoad !== undefined) return pendingLoad

  const promise = loadYtDlpPlaybackSource(videoId, cacheKey, useAuthentication, false, includeSubtitles, preferVrHls, vr180, persist)
    .finally(() => {
      if (pendingPlaybackSourceLoads.get(requestKey) === promise) {
        pendingPlaybackSourceLoads.delete(requestKey)
      }
    })
  pendingPlaybackSourceLoads.set(requestKey, promise)
  return promise
}

async function loadYtDlpPlaybackSource(
  videoId,
  cacheKey,
  useAuthentication,
  cachedOnly,
  includeSubtitles,
  preferVrHls,
  vr180,
  persist
) {
  preferVrHls &&= !vr180
  const extraction = { generation: playbackSourceCache.generation, startedAt: Date.now() }
  const effectiveCacheKey = effectivePlaybackSourceCacheKey(cacheKey, useAuthentication, preferVrHls, vr180)
  let cachedSource = playbackSourceCache.get(videoId, effectiveCacheKey)

  if (cachedSource === null) {
    try {
      const entry = await ytDlp.ytDlpPlaybackCacheGet(videoId, effectiveCacheKey)
      // An IP block recovery may have removed the stored source meanwhile
      if (entry !== null && extraction.generation === playbackSourceCache.generation) {
        const source = {
          ...entry.source,
          captions: entry.source.captions ?? [],
          captionTranslations: entry.source.captionTranslations ?? [],
          subtitlesIncluded: entry.source.subtitlesIncluded ?? false,
          expiryDate: new Date(entry.expiryTime)
        }
        if (playbackSourceCache.set(videoId, effectiveCacheKey, source)) {
          notifyPlaybackSourceCacheChanged()
        }
        cachedSource = playbackSourceCache.get(videoId, effectiveCacheKey)

        if (cachedSource === null) {
          await ytDlp.ytDlpPlaybackCacheDelete(videoId)
        }
      }
    } catch (error) {
      console.warn('Could not read the persistent yt-dlp playback cache', error)
    }
  }
  if (cachedSource !== null && !await registerCachedSourceMedia(cachedSource)) {
    invalidateYtDlpPlaybackSource(videoId)
    cachedSource = null
  }

  // A mesh video's HLS rendition is its best source, also when it is the flat view of a VR180 video
  const hasPreferredVrSource = source => source?.vrProjection === 'EQUIRECTANGULAR' ||
    (source?.manifestMimeType === MANIFEST_TYPE_HLS && !source.vrProjection)
  if (cachedSource !== null && (!includeSubtitles || cachedSource.subtitlesIncluded) &&
    (!preferVrHls || hasPreferredVrSource(cachedSource))) {
    return cachedSource
  }

  if (cachedOnly) {
    return !preferVrHls || hasPreferredVrSource(cachedSource) ? cachedSource : null
  }

  let extractionError = null
  let limitedLiveSource = null
  let incompleteSource = null
  let incompleteSourceHeight = -1
  let flatVrSource = null
  let rateLimitFallback = false

  // iOS only proxies progressive googlevideo URLs, not live segments
  let liveFromStart = !process.env.IS_IOS
  // A fresh extraction can return working URLs after an immediately preceding
  // extraction returned URLs that respond with 403. Give yt-dlp one bounded
  // retry before falling back to the built-in source.
  for (let attemptIndex = 0; attemptIndex < 2; attemptIndex++) {
    // The fallback clients already ran because YouTube rate-limited the
    // default ones. Another attempt would only add to the rate limit.
    if (rateLimitFallback) break
    let info = await ytDlp.ytDlpGetPlaybackInfo(
      videoId,
      // Retry a public DVR stream whose authenticated extraction only exposed a
      // limited window without cookies. Keep the limited source if that fails.
      useAuthentication && (attemptIndex === 0 || limitedLiveSource === null),
      includeSubtitles,
      liveFromStart,
      // Includes mesh formats found by the first attempt
      preferVrHls
    )

    if (info === null) {
      extractionError = new Error('yt-dlp is not available')
      break
    }

    rateLimitFallback = info.rateLimitFallback === true
    if ('error' in info) {
      if (info.error === 'ENOENT') {
        extractionError = new Error('yt-dlp could not be found')
        break
      }

      extractionError = new Error(info.error)
      continue
    }

    // VR180's mesh formats hold a half sphere, while the others are a flat view
    if (vr180) info = { ...info, formats: info.formats.filter(format => !isMeshFormat(format)) }

    // A renderer probe can omit formats even when yt-dlp's metadata is complete.
    // Keep those sources out of the cache and eligible for playlist recovery.
    let adaptiveProbeTimedOut = false
    let legacyProbeTimedOut = false
    const deferIncompleteSource = (source, playableFormats) => {
      if (!source.incomplete) return false
      const height = playableFormats.reduce((max, format) => Math.max(max, format.height ?? 0), 0)
      const panorama = source.vrProjection === 'EQUIRECTANGULAR'
      const previousPanorama = incompleteSource?.vrProjection === 'EQUIRECTANGULAR'
      if ((panorama && !previousPanorama) || (panorama === previousPanorama && height > incompleteSourceHeight)) {
        incompleteSource = source
        incompleteSourceHeight = height
      }
      return true
    }

    const isLive = info.isLive || info.liveStatus === 'is_live'

    if (liveFromStart && isLive) {
      const live = await createLiveDashManifestSrc(info.formats)
      if (live !== null) {
        const source = {
          manifestSrc: live.manifestSrc,
          manifestMimeType: MANIFEST_TYPE_DASH,
          legacyFormats: [],
          expiryDate: getSourceExpiry(info, info.formats.filter(isLiveSegmentedFormat)),
          incomplete: info.incomplete === true,
          title: info.title,
          isLive: true,
          // YouTube serves the earlier segments even when the stream's DVR is disabled
          isLiveDvrEnabled: true,
          vrProjection: null,
          duration: info.duration,
          storyboardSrc: null,
          captions: info.captions ?? [],
          captionTranslations: info.captionTranslations ?? [],
          subtitlesIncluded: includeSubtitles,
          version: info.version,
          rateLimitFallback: info.rateLimitFallback === true,
          mediaRequests: info.mediaRequests
        }

        if (deferIncompleteSource(source, live.localFormats)) continue
        return source
      }

      if (info.hlsManifestUrl === null) {
        // Repeat this attempt for yt-dlp's HLS formats, which --live-from-start omits
        liveFromStart = false
        attemptIndex--
        continue
      }
    }

    const postLiveDvrFormats = info.liveStatus === 'post_live'
      ? info.formats.filter(isPostLiveDvrSegmentedFormat)
      : []

    if (postLiveDvrFormats.length > 0) {
      const fragmentCount = Math.max(...postLiveDvrFormats.map(format => format.fragmentCount))
      const duration = info.duration !== null && info.duration > 0
        ? info.duration
        : Math.max(...postLiveDvrFormats.map(format => format.targetDuration * format.fragmentCount))
      const localFormats = await convertSequencedFormats(postLiveDvrFormats, duration)

      if (localFormats.some(format => format.has_video) && localFormats.some(format => format.has_audio)) {
        const manifest = await createDashManifest(
          { adaptive_formats: localFormats },
          true,
          undefined,
          undefined,
          undefined,
          undefined,
          createPostLiveDvrActions(duration, fragmentCount)
        )
        const source = {
          manifestSrc: `data:${MANIFEST_TYPE_DASH};charset=UTF-8,${encodeURIComponent(manifest)}`,
          manifestMimeType: MANIFEST_TYPE_DASH,
          legacyFormats: [],
          expiryDate: getSourceExpiry(info, postLiveDvrFormats),
          incomplete: info.incomplete === true,
          title: info.title,
          isLive: false,
          vrProjection: null,
          duration,
          storyboardSrc: info.storyboardVtt === null
            ? null
            : `data:text/vtt;charset=utf-8,${encodeURIComponent(info.storyboardVtt)}`,
          captions: info.captions ?? [],
          captionTranslations: info.captionTranslations ?? [],
          subtitlesIncluded: includeSubtitles,
          version: info.version,
          rateLimitFallback: info.rateLimitFallback === true,
          mediaRequests: info.mediaRequests
        }

        if (deferIncompleteSource(source, localFormats)) continue
        await cacheYtDlpPlaybackSource(videoId, effectiveCacheKey, source, persist, extraction)
        return source
      }
    }

    const httpFormats = info.formats.filter(format => format.protocol === 'https' && format.url !== null)
    preferVrHls ||= info.formats.some(isMeshFormat)
    // YouTube's direct mesh streams need their embedded projection mesh to be
    // rendered correctly. Its HLS rendition is a panorama that Shaka can show
    // with the existing equirectangular VR renderer.
    const needsPanorama = preferVrHls && !isLive
    const usePanoramicHls = needsPanorama && info.hlsManifestUrl !== null
    const legacyHttpFormats = httpFormats.filter(format => isVideoFormat(format) && isAudioFormat(format))
    const legacyFormatsPromise = convertLegacyFormats(legacyHttpFormats, () => { legacyProbeTimedOut = true })

    // live streams are only available as HLS, which is what makes rewinding within
    // the DVR window possible
    if (!isLive) {
      const adaptiveFormats = httpFormats.filter(format => !(isVideoFormat(format) && isAudioFormat(format)))
      const localFormats = getCompatibleAdaptiveFormats(await convertAdaptiveFormats(adaptiveFormats, info.duration, () => { adaptiveProbeTimedOut = true }))

      if (localFormats.some(format => format.has_video) && localFormats.some(format => format.has_audio)) {
        const manifest = await createDashManifest({ adaptive_formats: localFormats })
        const legacyFormats = await legacyFormatsPromise

        const source = {
          manifestSrc: `data:${MANIFEST_TYPE_DASH};charset=UTF-8,${encodeURIComponent(manifest)}`,
          manifestMimeType: MANIFEST_TYPE_DASH,
          legacyFormats,
          expiryDate: getSourceExpiry(info, adaptiveFormats),
          incomplete: info.incomplete === true || adaptiveProbeTimedOut || legacyProbeTimedOut,
          title: info.title,
          isLive: false,
          vrProjection: needsPanorama ? 'MESH' : null,
          duration: info.duration,
          storyboardSrc: info.storyboardVtt === null
            ? null
            : `data:text/vtt;charset=utf-8,${encodeURIComponent(info.storyboardVtt)}`,
          captions: info.captions ?? [],
          captionTranslations: info.captionTranslations ?? [],
          subtitlesIncluded: includeSubtitles,
          version: info.version,
          rateLimitFallback: info.rateLimitFallback === true,
          mediaRequests: info.mediaRequests
        }

        if (deferIncompleteSource(source, [...localFormats, ...legacyFormats]) && !usePanoramicHls) continue
        if (needsPanorama) {
          if (!source.incomplete) flatVrSource = source
        } else {
          await cacheYtDlpPlaybackSource(videoId, effectiveCacheKey, source, persist, extraction)
          return source
        }
      }
    }

    // The HLS rendition of VR180 videos is a flat view, not a panorama
    const hlsKind = info.hlsManifestUrl === null
      ? null
      : usePanoramicHls
        ? await probeVrHlsManifest(info.hlsManifestUrl)
        : await probeYtDlpHlsManifest(info.hlsManifestUrl) ? 'flat' : null
    if (hlsKind !== null) {
      const source = {
        manifestSrc: info.hlsManifestUrl,
        manifestMimeType: MANIFEST_TYPE_HLS,
        legacyFormats: await legacyFormatsPromise,
        expiryDate: getSourceExpiry(info, info.formats.filter(format => format.url !== null)),
        incomplete: info.incomplete === true || legacyProbeTimedOut,
        title: info.title,
        isLive,
        vrProjection: usePanoramicHls && hlsKind === 'panorama' ? 'EQUIRECTANGULAR' : null,
        duration: info.duration,
        storyboardSrc: info.storyboardVtt === null
          ? null
          : `data:text/vtt;charset=utf-8,${encodeURIComponent(info.storyboardVtt)}`,
        captions: info.captions ?? [],
        captionTranslations: info.captionTranslations ?? [],
        subtitlesIncluded: includeSubtitles,
        version: info.version,
        rateLimitFallback: info.rateLimitFallback === true,
        mediaRequests: info.mediaRequests
      }

      // Web clients, including yt-dlp's authenticated defaults, can expose only
      // the last 30 seconds of a rewindable live stream. Use the retry for its
      // full DVR manifest, preferring a complete source if that fails.
      if (
        isLive &&
        hasLimitedLiveDvrWindow(info.hlsManifestUrl)
      ) {
        if (limitedLiveSource === null || (limitedLiveSource.incomplete && !source.incomplete)) {
          limitedLiveSource = source
        }
        continue
      }

      const manifestFormats = info.formats.filter(format =>
        format.url === info.hlsManifestUrl || format.manifestUrl === info.hlsManifestUrl
      )
      if (deferIncompleteSource(source, [...manifestFormats, ...source.legacyFormats])) continue
      await cacheYtDlpPlaybackSource(videoId, effectiveCacheKey, source, persist, extraction)
      return source
    }

    if (!isLive) {
      const legacyFormats = await legacyFormatsPromise
      if (legacyFormats.length > 0) {
        const source = {
          manifestSrc: null,
          manifestMimeType: MANIFEST_TYPE_DASH,
          legacyFormats,
          expiryDate: getSourceExpiry(info, legacyHttpFormats),
          incomplete: info.incomplete === true || adaptiveProbeTimedOut || legacyProbeTimedOut,
          title: info.title,
          isLive: false,
          vrProjection: needsPanorama ? 'MESH' : null,
          duration: info.duration,
          storyboardSrc: info.storyboardVtt === null
            ? null
            : `data:text/vtt;charset=utf-8,${encodeURIComponent(info.storyboardVtt)}`,
          captions: info.captions ?? [],
          captionTranslations: info.captionTranslations ?? [],
          subtitlesIncluded: includeSubtitles,
          version: info.version,
          rateLimitFallback: info.rateLimitFallback === true,
          mediaRequests: info.mediaRequests
        }

        if (deferIncompleteSource(source, legacyFormats)) continue
        if (needsPanorama) {
          flatVrSource ??= source
          continue
        }
        await cacheYtDlpPlaybackSource(videoId, effectiveCacheKey, source, persist, extraction)
        return source
      }
    }

    extractionError = new Error('yt-dlp did not return any playable formats')
  }

  if (limitedLiveSource !== null && !limitedLiveSource.incomplete) {
    return limitedLiveSource
  }

  // Prefer a complete flat source to an incomplete one. An available panorama
  // keeps priority even when some formats are missing.
  if (flatVrSource !== null && incompleteSource?.vrProjection !== 'EQUIRECTANGULAR') {
    return flatVrSource
  }

  if (incompleteSource !== null) {
    return incompleteSource
  }

  if (limitedLiveSource !== null) {
    return limitedLiveSource
  }

  cachedSource = playbackSourceCache.get(videoId, effectiveCacheKey)
  if (cachedSource !== null && await registerCachedSourceMedia(cachedSource)) {
    return preferVrHls && !hasPreferredVrSource(cachedSource)
      ? { ...cachedSource, vrProjection: 'MESH' }
      : cachedSource
  }

  throw extractionError ?? new Error('yt-dlp did not return any playable formats')
}

/**
 * iOS plays the HTTPS formats and captions from registrations of their requests, so the
 * requests' URLs carry the expiry.
 * @param {YtDlpPlaybackInfo} info
 * @param {{ url: string }[]} formats
 */
function getSourceExpiry(info, formats) {
  return getEarliestYtDlpFormatExpiry([...formats, ...info.mediaRequests ?? []])
}

/**
 * iOS drops its registrations of media requests when the app quits, or two hours after
 * their last registration. Registering a cached source's requests again keeps its URLs,
 * which iOS derives from the requests.
 * @param {YtDlpPlaybackSource} source
 * @returns {Promise<boolean>} whether the source can play
 */
async function registerCachedSourceMedia(source) {
  if (!process.env.IS_IOS || !source.mediaRequests?.length) return true
  try {
    await registerIOSMedia(source.mediaRequests)
    return true
  } catch (error) {
    console.warn('Could not register the media of a cached yt-dlp source', error)
    return false
  }
}

/**
 * youtubei.js writes NaN for yt-dlp audio formats without a sample rate, which ExoPlayer rejects.
 * It also adds YouTube's cpn parameter to every stream URL and encodes their queries again.
 * The streams of other platforms keep the URLs that yt-dlp returned, which their headers are registered for.
 * @param {{ adaptive_formats: { url?: string }[] }} streamingData
 * @param {boolean} [isPostLiveDvr]
 * @param {((url: URL) => URL) | undefined} [urlTransformer]
 * @param {...any} rest
 */
async function createDashManifest(streamingData, isPostLiveDvr, urlTransformer, ...rest) {
  /** @type {Map<string, string>} */
  const externalUrls = new Map()
  for (const { url } of streamingData.adaptive_formats) {
    // The iOS media proxy's URLs are opaque, and its registrations don't depend on their queries
    if (typeof url !== 'string' || !/^https?:\/\//.test(url)) continue
    const withCpn = new URL(url)
    if (withCpn.hostname.endsWith('.googlevideo.com')) continue
    withCpn.searchParams.set('cpn', '')
    externalUrls.set(withCpn.href, url)
  }
  const transformUrl = (/** @type {URL} */ url) => {
    const transformed = urlTransformer ? urlTransformer(url) : url
    return externalUrls.get(String(transformed)) ?? transformed
  }
  return (await FormatUtils.toDash(streamingData, isPostLiveDvr, transformUrl, ...rest)).replaceAll(' audioSamplingRate="NaN"', '')
}
