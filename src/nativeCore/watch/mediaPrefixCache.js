// @ts-check
// Stands in for src/renderer/helpers/player/mediaPrefixCache.js. The native
// player loads its media itself, so it also picks, loads and keeps the
// beginnings of the videos that probably play next.
import { emit } from '../transport.js'

/** The beginning of the video the viewer opens may stay, and that of another one stops loading. @param {string} videoId */
export function setMediaIntentVideo(videoId) {
  emit('prefetch.intent', { videoId })
}

/** Forgets the streams of an IP address or client that YouTube refuses. */
export function clearMediaPrefixCache() {
  emit('prefetch.clear')
}

/** @param {any} range */
const toRange = range => ({ start: Number(range?.start), end: Number(range?.end) })

/** @param {any} format of a raw `/player` response */
function toFormat(format) {
  const index = toRange(format?.indexRange)
  if (typeof format?.url !== 'string' || typeof format.mimeType !== 'string' || !(index.end > 0)) return null
  return {
    url: format.url,
    mimeType: format.mimeType,
    bitrate: Number(format.bitrate) || 0,
    width: Number(format.width) || 0,
    height: Number(format.height) || 0,
    frameRate: Number(format.fps) || 0,
    length: Number(format.contentLength) || null,
    indexStart: index.start,
    indexEnd: index.end,
    // YouTube's track IDs start with the language, and end in 4 for the original audio
    language: format.audioTrack?.id?.split('.')[0] ?? null,
    isOriginal: format.audioTrack ? format.audioTrack.audioIsDefault === true : true,
    isDrc: format.isDrc === true || /[?&]xtags=[^&]*drc(=|%3D)1/i.test(format.url),
  }
}

/**
 * @param {string} videoId
 * @param {any} data raw visionOS `/player` response
 * @param {{ kind?: 'intent' | 'upcoming', startTime?: number, exactStart?: boolean, indexOnly?: boolean, defaultQuality: string, defaultVideoFormat: string, audioLanguage?: string | null, stableVolume?: boolean }} options
 */
export async function prefetchVisionOsMedia(videoId, data, options) {
  const formats = (data?.streamingData?.adaptiveFormats ?? []).map(toFormat).filter(Boolean)
  if (formats.length === 0) return
  emit('prefetch.media', {
    videoId,
    isUpcoming: options.kind === 'upcoming',
    startSeconds: Number(options.startTime) > 2 ? Number(options.startTime) : 0,
    isExactStart: options.exactStart === true,
    onlyIndex: options.indexOnly === true,
    quality: options.defaultQuality,
    onlyAudio: options.defaultVideoFormat === 'audio',
    audioLanguage: options.audioLanguage ?? null,
    stableVolume: options.stableVolume === true,
    formats,
  })
}
