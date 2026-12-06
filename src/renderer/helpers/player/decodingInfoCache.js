// @ts-check

/*
 * Shaka asks MediaCapabilities about every pairing of a manifest's video and
 * audio streams, one after another, before it requests any media. YouTube's
 * 20 or so video and 5 audio formats make that about 100 calls, which take
 * seconds in Android's WebView. The answers depend on the codec, resolution,
 * frame rate and color, not on the bitrate or on which track they are paired
 * with, so each track is asked about once and the answers are combined.
 */

// Enough for the formats of many videos. The answers don't change while the app runs.
const MAX_CACHED_TRACKS = 1000
const MAX_PERSISTED_TRACKS = 500
const STORAGE_KEY = 'opentubex:decodingInfoCache:v1'
// The browser's smoothness predictions change as it records playback, so a
// later session asks again for answers older than this
const PERSISTED_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000
// Some Android WebViews never answer a query. Shaka stops waiting for one after
// five seconds, so a later query asks again instead of waiting for it too.
const PENDING_QUERY_TIMEOUT_MS = 5000

/** @type {Map<string, Promise<MediaCapabilitiesDecodingInfo>>} */
const trackInfos = new Map()
/** @type {Map<string, MediaCapabilitiesDecodingInfo>} */
const resolvedTrackInfos = new Map()
/** @type {Map<string, number>} when the browser gave each answer */
const answeredAt = new Map()

/** @type {((config: MediaDecodingConfiguration) => Promise<MediaCapabilitiesDecodingInfo>) | null} */
let queryDecodingInfo = null
let persistenceEnabled = false
/** @type {ReturnType<typeof setTimeout> | null} */
let persistTimer = null

/**
 * What the saved answers depend on: the browser engine, which the user agent
 * names, and whether the GPU decodes video, which it doesn't.
 * @returns {string | undefined}
 */
function getDecodingEnvironment() {
  const userAgent = globalThis.navigator?.userAgent
  if (!userAgent) return undefined
  return globalThis.window?.ftElectron?.hardwareAccelerationDisabled ? `${userAgent} (no GPU)` : userAgent
}

function schedulePersist() {
  if (!persistenceEnabled || persistTimer !== null) return
  persistTimer = setTimeout(() => {
    persistTimer = null
    try {
      const ua = getDecodingEnvironment()
      if (!ua || typeof globalThis.localStorage === 'undefined') return
      /** @type {Array<[string, [boolean, boolean, boolean], number]>} */
      const entries = []
      const start = Math.max(0, resolvedTrackInfos.size - MAX_PERSISTED_TRACKS)
      let index = 0
      for (const [key, info] of resolvedTrackInfos) {
        if (index++ < start) continue
        entries.push([
          key,
          [Boolean(info.supported), Boolean(info.smooth), Boolean(info.powerEfficient)],
          answeredAt.get(key) ?? Date.now(),
        ])
      }
      globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ua, entries }))
    } catch {
      // Storage quota or private context; keep working purely in memory.
    }
  }, 1000)
}

function hydratePersistedCache() {
  try {
    const ua = getDecodingEnvironment()
    if (!ua || typeof globalThis.localStorage === 'undefined') return
    const raw = globalThis.localStorage.getItem(STORAGE_KEY)
    if (!raw) return
    const parsed = JSON.parse(raw)
    if (parsed?.ua !== ua || !Array.isArray(parsed.entries)) return
    for (const item of parsed.entries) {
      if (!Array.isArray(item) || typeof item[0] !== 'string' || !Array.isArray(item[1]) || item[1].length < 3) continue
      const [key, flags, savedAt] = item
      if (!(Date.now() - Number(savedAt) < PERSISTED_MAX_AGE_MS)) continue
      /** @type {MediaCapabilitiesDecodingInfo} */
      const info = {
        supported: Boolean(flags[0]),
        smooth: Boolean(flags[1]),
        powerEfficient: Boolean(flags[2]),
        keySystemAccess: null,
      }
      resolvedTrackInfos.set(key, info)
      answeredAt.set(key, Number(savedAt))
      trackInfos.set(key, Promise.resolve(info))
    }
  } catch {
    // Ignore malformed cache entries.
  }
}

/**
 * Corrects codec strings like Shaka does before asking MediaCapabilities,
 * which rejects the short forms.
 * @param {string} contentType
 */
export function normalizeContentType(contentType) {
  const [mimeType, ...parameters] = contentType.split(';')
  const codecs = parameters.join(';').match(/codecs\s*=\s*"?([^"]*)"?/i)?.[1]
  if (codecs === undefined) return mimeType.trim().toLowerCase()
  const corrected = codecs.split(',').map(codec => {
    const trimmed = codec.trim()
    if (trimmed.toLowerCase() === 'vp9') return 'vp09.00.41.08'
    const avc = /^avc1\.(\d+)\.(\d+)$/.exec(trimmed)
    if (avc) return `avc1.${Number(avc[1]).toString(16)}${`000${Number(avc[2]).toString(16)}`.slice(-4)}`
    return trimmed.toLowerCase() === 'opus' ? 'opus' : trimmed
  })
  return `${mimeType.trim().toLowerCase()}; codecs="${corrected.join(',')}"`
}

/**
 * @param {string} type
 * @param {VideoConfiguration} video
 */
function videoKey(type, video) {
  return JSON.stringify(['video', type, normalizeContentType(video.contentType), video.width, video.height,
    Math.round(video.framerate * 1000) / 1000, video.transferFunction ?? null, video.colorGamut ?? null, video.hdrMetadataType ?? null])
}

/**
 * @param {string} type
 * @param {AudioConfiguration} audio
 */
function audioKey(type, audio) {
  return JSON.stringify(['audio', type, normalizeContentType(audio.contentType), Number(audio.channels ?? 0),
    Number(audio.samplerate ?? 0), audio.spatialRendering ?? false])
}

/**
 * @param {string} key
 * @param {MediaDecodingConfiguration} config
 */
function queryTrack(key, config) {
  let info = trackInfos.get(key)
  if (!info) {
    info = /** @type {NonNullable<typeof queryDecodingInfo>} */ (queryDecodingInfo)(config)
    trackInfos.set(key, info)
    if (trackInfos.size > MAX_CACHED_TRACKS) {
      const oldest = trackInfos.keys().next().value
      if (oldest !== undefined) {
        trackInfos.delete(oldest)
        resolvedTrackInfos.delete(oldest)
        answeredAt.delete(oldest)
      }
    }
    const query = info
    const forget = () => {
      if (trackInfos.get(key) === query) {
        trackInfos.delete(key)
        resolvedTrackInfos.delete(key)
        answeredAt.delete(key)
      }
    }
    const timer = setTimeout(forget, PENDING_QUERY_TIMEOUT_MS)
    // A failed query is asked again
    query.then(result => {
      clearTimeout(timer)
      if (trackInfos.get(key) === query) {
        resolvedTrackInfos.set(key, result)
        answeredAt.set(key, Date.now())
        schedulePersist()
      }
    }, () => {
      clearTimeout(timer)
      forget()
    })
  }
  return info
}

/**
 * @param {MediaDecodingConfiguration} config
 * @returns {Promise<MediaCapabilitiesDecodingInfo>}
 */
function cachedDecodingInfo(config) {
  const query = /** @type {NonNullable<typeof queryDecodingInfo>} */ (queryDecodingInfo)
  // Key systems and odd configurations keep their own query
  if (config.keySystemConfiguration || (!config.video && !config.audio) ||
    (config.video && !(config.video.width > 0 && config.video.height > 0 && config.video.framerate > 0))) {
    return query(config)
  }
  const { type, video, audio } = config
  /** @type {Promise<MediaCapabilitiesDecodingInfo>[]} */
  const tracks = []
  if (video) tracks.push(queryTrack(videoKey(type, video), { type, video: { ...video, contentType: normalizeContentType(video.contentType) } }))
  if (audio) tracks.push(queryTrack(audioKey(type, audio), { type, audio: { ...audio, contentType: normalizeContentType(audio.contentType) } }))
  // Like a query for both tracks, the video track decides whether playback is
  // smooth and power efficient. WebKit leaves both false for audio tracks.
  return Promise.all(tracks).then(infos => ({
    ...infos[0],
    supported: infos.every(info => info.supported),
  }))
}

/**
 * Answers MediaCapabilities queries per track, from a cache.
 * @param {MediaCapabilities | undefined} [mediaCapabilities]
 */
export function installDecodingInfoCache(mediaCapabilities = globalThis.navigator?.mediaCapabilities) {
  if (!mediaCapabilities || queryDecodingInfo !== null) return
  queryDecodingInfo = mediaCapabilities.decodingInfo.bind(mediaCapabilities)
  mediaCapabilities.decodingInfo = cachedDecodingInfo
  if (mediaCapabilities === globalThis.navigator?.mediaCapabilities) {
    persistenceEnabled = true
    hydratePersistedCache()
  }
}

/**
 * Returns the resolved MediaCapabilities result synchronously when this track
 * is already in the cache, or `undefined` if it has not settled yet.
 * @param {MediaDecodingConfiguration} config
 * @returns {MediaCapabilitiesDecodingInfo | undefined}
 */
export function getCachedDecodingInfoSync(config) {
  if (config.keySystemConfiguration || (!config.video && !config.audio)) return undefined
  if (config.video && !config.audio) {
    if (!(config.video.width > 0 && config.video.height > 0 && config.video.framerate > 0)) return undefined
    return resolvedTrackInfos.get(videoKey(config.type, config.video))
  }
  if (config.audio && !config.video) {
    return resolvedTrackInfos.get(audioKey(config.type, config.audio))
  }
  return undefined
}

/**
 * Queries the per-track MediaCapabilities cache directly when installed.
 * @param {MediaDecodingConfiguration} config
 * @returns {Promise<MediaCapabilitiesDecodingInfo | null>}
 */
export function queryDecodingInfoCached(config) {
  if (queryDecodingInfo === null) {
    installDecodingInfoCache()
  }
  if (queryDecodingInfo === null) return Promise.resolve(null)
  // Some Android WebViews never answer, so the caller goes on without one
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(null), PENDING_QUERY_TIMEOUT_MS)
    cachedDecodingInfo(config).then(info => {
      clearTimeout(timer)
      resolve(info)
    }, () => {
      clearTimeout(timer)
      resolve(null)
    })
  })
}

/**
 * Asks about all tracks of a manifest at once, before Shaka asks about their
 * pairings one at a time.
 * @param {MediaDecodingConfiguration[]} configs single-track configurations
 */
export function prewarmDecodingInfo(configs) {
  if (queryDecodingInfo === null) {
    installDecodingInfoCache()
  }
  if (queryDecodingInfo === null) return
  for (const config of configs) cachedDecodingInfo(config).catch(() => {})
}

let commonDecodingPrewarmed = false

/**
 * Pre-warms MediaCapabilities for the standard YouTube codec/resolution matrix
 * during startup idle so opening the first video does not pay ~50-100ms of IPC
 * queries to the browser media process.
 */
export function prewarmCommonDecodingInfo() {
  if (commonDecodingPrewarmed) return
  if (queryDecodingInfo === null) installDecodingInfoCache()
  if (queryDecodingInfo === null) return
  commonDecodingPrewarmed = true

  /** @type {MediaDecodingConfiguration[]} */
  const configs = [
    { type: 'media-source', audio: { contentType: 'audio/webm; codecs="opus"', channels: '2', bitrate: 128_000, samplerate: 48_000, spatialRendering: false } },
    { type: 'media-source', audio: { contentType: 'audio/mp4; codecs="mp4a.40.2"', channels: '2', bitrate: 128_000, samplerate: 44_100, spatialRendering: false } },
    { type: 'media-source', audio: { contentType: 'audio/mp4; codecs="mp4a.40.5"', channels: '2', bitrate: 48_000, samplerate: 44_100, spatialRendering: false } },
  ]
  /** @type {Array<[string, number, number, number]>} */
  const videoProfiles = [
    ['video/mp4; codecs="av01.0.08M.08"', 1920, 1080, 24],
    ['video/mp4; codecs="av01.0.08M.08"', 1920, 1080, 25],
    ['video/mp4; codecs="av01.0.08M.08"', 1920, 1080, 30],
    ['video/mp4; codecs="av01.0.09M.08"', 1920, 1080, 60],
    ['video/mp4; codecs="av01.0.05M.08"', 1280, 720, 30],
    ['video/mp4; codecs="av01.0.08M.08"', 1280, 720, 60],
    ['video/mp4; codecs="av01.0.12M.08"', 2560, 1440, 30],
    ['video/mp4; codecs="av01.0.13M.08"', 3840, 2160, 60],
    ['video/webm; codecs="vp09.00.40.08"', 1920, 1080, 24],
    ['video/webm; codecs="vp09.00.40.08"', 1920, 1080, 25],
    ['video/webm; codecs="vp09.00.40.08"', 1920, 1080, 30],
    ['video/webm; codecs="vp09.00.41.08"', 1920, 1080, 30],
    ['video/webm; codecs="vp09.00.41.08"', 1920, 1080, 60],
    ['video/webm; codecs="vp09.00.41.08"', 1280, 720, 30],
    ['video/webm; codecs="vp09.00.41.08"', 1280, 720, 60],
    ['video/mp4; codecs="avc1.640028"', 1920, 1080, 24],
    ['video/mp4; codecs="avc1.640028"', 1920, 1080, 25],
    ['video/mp4; codecs="avc1.640028"', 1920, 1080, 30],
    ['video/mp4; codecs="avc1.64002a"', 1920, 1080, 60],
    ['video/mp4; codecs="avc1.4d401f"', 1280, 720, 30],
    ['video/mp4; codecs="avc1.640020"', 1280, 720, 60],
  ]
  for (const [contentType, width, height, framerate] of videoProfiles) {
    // Pre-warm both untagged and BT.709 (`srgb`) variants since YouTube sets
    // `COLOR_PRIMARIES_BT709` on most HD adaptive formats.
    configs.push(
      {
        type: 'media-source',
        video: { contentType, width, height, bitrate: 1_000_000, framerate },
      },
      {
        type: 'media-source',
        video: { contentType, width, height, bitrate: 1_000_000, framerate, colorGamut: 'srgb' },
      }
    )
  }
  prewarmDecodingInfo(configs)
}

/**
 * Builds the MediaCapabilities single-track configuration for one raw YouTube
 * adaptive format (from `/player` JSON or SABR manifest), matching the keys
 * Shaka queries via `getDashDecodingConfigs`.
 * @param {any} format
 * @returns {MediaDecodingConfiguration | null}
 */
export function getAdaptiveFormatDecodingConfig(format) {
  const rawMime = format?.mimeType ?? format?.mime_type
  if (typeof rawMime !== 'string' || !rawMime) return null
  const contentType = normalizeContentType(rawMime)
  if (contentType.startsWith('video/')) {
    const width = Number(format.width) || 64
    const height = Number(format.height) || 64
    const rawFps = Number(format.fps ?? format.frameRate)
    const framerate = rawFps > 0 ? rawFps : 30
    /** @type {VideoConfiguration} */
    const video = {
      contentType,
      width,
      height,
      bitrate: Number(format.bitrate) || 1,
      framerate,
    }
    const color = format.colorInfo ?? format.color_info
    const transfer = color?.transferCharacteristics ?? color?.transfer_characteristics
    const primaries = color?.primaries
    if (transfer === 'COLOR_TRANSFER_CHARACTERISTICS_SMPTEST2084' || transfer === 16) video.transferFunction = 'pq'
    if (transfer === 'COLOR_TRANSFER_CHARACTERISTICS_ARIB_STD_B67' || transfer === 18) video.transferFunction = 'hlg'
    if (primaries === 'COLOR_PRIMARIES_BT709' || primaries === 1) video.colorGamut = 'srgb'
    if (primaries === 'COLOR_PRIMARIES_BT2020' || primaries === 9) video.colorGamut = 'rec2020'
    return { type: 'media-source', video }
  }
  if (contentType.startsWith('audio/')) {
    return {
      type: 'media-source',
      audio: {
        contentType,
        channels: String(Number(format.audioChannels ?? format.audio_channels) || 2),
        bitrate: Number(format.bitrate) || 1,
        samplerate: Number(format.audioSampleRate ?? format.audio_sample_rate) || 1,
        spatialRendering: false,
      }
    }
  }
  return null
}

/**
 * Builds single-track MediaCapabilities configurations for an array of raw
 * YouTube adaptive formats so they can be pre-warmed as soon as `/player`
 * answers, before Shaka even mounts.
 * @param {any[]} formats
 * @returns {MediaDecodingConfiguration[]}
 */
export function getAdaptiveFormatsDecodingConfigs(formats) {
  /** @type {MediaDecodingConfiguration[]} */
  const configs = []
  for (const format of formats ?? []) {
    const config = getAdaptiveFormatDecodingConfig(format)
    if (config) configs.push(config)
  }
  return configs
}

/**
 * A parsed XML element, like `shaka.extern.xml.Node`
 * @typedef {{ tagName: string, attributes: Record<string, string>, children: (XmlNode | string)[] }} XmlNode
 */

/**
 * @param {XmlNode | string} node
 * @returns {node is XmlNode}
 */
const isElement = node => typeof node !== 'string'

/** @param {string | undefined} frameRate */
function parseFrameRate(frameRate) {
  if (!frameRate) return 30
  const [numerator, denominator = '1'] = frameRate.split('/')
  const value = Number(numerator) / Number(denominator)
  return value > 0 ? value : 30
}

/**
 * The single-track configurations Shaka asks MediaCapabilities about for a DASH manifest.
 * @param {XmlNode} mpd
 * @returns {MediaDecodingConfiguration[]}
 */
export function getDashDecodingConfigs(mpd) {
  /** @type {MediaDecodingConfiguration[]} */
  const configs = []
  for (const period of mpd.children.filter(isElement)) {
    if (period.tagName !== 'Period') continue
    for (const adaptationSet of period.children.filter(isElement)) {
      if (adaptationSet.tagName !== 'AdaptationSet') continue
      const setChildren = adaptationSet.children.filter(isElement)
      const property = (/** @type {XmlNode[]} */ children, /** @type {string} */ name) =>
        children.find(child => /Property$/.test(child.tagName) && child.attributes.schemeIdUri === `urn:mpeg:mpegB:cicp:${name}`)?.attributes.value
      for (const representation of setChildren) {
        if (representation.tagName !== 'Representation') continue
        const children = representation.children.filter(isElement)
        const attributes = { ...adaptationSet.attributes, ...representation.attributes }
        const mimeType = attributes.mimeType ?? ''
        const contentType = attributes.codecs ? `${mimeType}; codecs="${attributes.codecs}"` : mimeType
        if (mimeType.startsWith('video/')) {
          const transfer = Number(property(children, 'TransferCharacteristics') ?? property(setChildren, 'TransferCharacteristics'))
          const primaries = Number(property(children, 'ColourPrimaries') ?? property(setChildren, 'ColourPrimaries'))
          /** @type {VideoConfiguration} */
          const video = {
            contentType,
            width: Number(attributes.width) || 64,
            height: Number(attributes.height) || 64,
            bitrate: Number(attributes.bandwidth) || 1,
            framerate: parseFrameRate(attributes.frameRate),
          }
          if (transfer === 16) video.transferFunction = 'pq'
          if (transfer === 18) video.transferFunction = 'hlg'
          if ([1, 5, 6, 7].includes(primaries)) video.colorGamut = 'srgb'
          if (primaries === 9) video.colorGamut = 'rec2020'
          if (primaries === 11 || primaries === 12) video.colorGamut = 'p3'
          configs.push({ type: 'media-source', video })
        } else if (mimeType.startsWith('audio/')) {
          const channels = [...children, ...setChildren].find(child => child.tagName === 'AudioChannelConfiguration')?.attributes.value
          configs.push({
            type: 'media-source',
            audio: {
              contentType,
              channels: String(Number(channels) || 2),
              bitrate: Number(attributes.bandwidth) || 1,
              samplerate: Number(attributes.audioSamplingRate) || 1,
              spatialRendering: false,
            }
          })
        }
      }
    }
  }
  return configs
}
