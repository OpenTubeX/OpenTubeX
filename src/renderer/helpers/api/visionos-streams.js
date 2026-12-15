// @ts-check

const FALLBACK_KEY = 'visionOsStreamsFallback'
const REFUSALS_KEY = 'visionOsStreamsRefusals'

/**
 * How long videos play the WEB client's streams after googlevideo refused a
 * visionOS stream. YouTube may serve them again later, such as to another IP
 * address, but a wrong retry costs a stalled start, so this waits longer than
 * the direct player.
 */
export const VISIONOS_STREAMS_RETRY_DELAY_MS = 30 * 60_000

/**
 * @param {string | number | null | undefined} timestamp
 */
function isRecent(timestamp) {
  return timestamp != null && Date.now() - Number(timestamp) < VISIONOS_STREAMS_RETRY_DELAY_MS
}

/**
 * The videos whose fresh visionOS streams googlevideo refused too
 * @returns {Record<string, number>}
 */
function getRecentRefusals() {
  try {
    const refusals = JSON.parse(globalThis.sessionStorage?.getItem(REFUSALS_KEY) ?? '{}')
    return Object.fromEntries(Object.entries(refusals).filter(([, at]) => isRecent(at)))
  } catch {
    return {}
  }
}

/**
 * Whether videos can play the direct streams of the visionOS client. They need
 * neither a PO token nor the player script, and play without SABR and its
 * backoffs. Like the direct player, a refusal turns them off for a while.
 * @param {string} [videoId] also checks whether googlevideo refused this video's streams
 */
export function isVisionOsStreamsEnabled(videoId) {
  if (isRecent(globalThis.sessionStorage?.getItem(FALLBACK_KEY))) return false
  return videoId === undefined || !(videoId in getRecentRefusals())
}

/** Tries the visionOS streams again, as YouTube may serve them to another IP address */
export function forgetVisionOsStreamsFallback() {
  globalThis.sessionStorage?.removeItem(FALLBACK_KEY)
  globalThis.sessionStorage?.removeItem(REFUSALS_KEY)
}

/**
 * Records that googlevideo refused a video's visionOS streams, and the fresh
 * ones that replaced them. It can refuse the streams of a single player while
 * others keep playing, so only a second video turns them off for the others.
 * @param {string} videoId
 * @param {string} reason
 * @returns {boolean} whether the other videos stop using the visionOS streams too
 */
export function recordVisionOsStreamsRefusal(videoId, reason) {
  if (!isVisionOsStreamsEnabled()) return true
  const refusals = { ...getRecentRefusals(), [videoId]: Date.now() }
  globalThis.sessionStorage?.setItem(REFUSALS_KEY, JSON.stringify(refusals))
  const minutes = VISIONOS_STREAMS_RETRY_DELAY_MS / 60_000
  if (Object.keys(refusals).length > 1) {
    console.warn(`Playing videos through the WEB client's streams for the next ${minutes} minutes: ${reason}`)
    globalThis.sessionStorage?.setItem(FALLBACK_KEY, String(Date.now()))
    return true
  }
  console.warn(`Playing ${videoId} through the WEB client's streams for the next ${minutes} minutes: ${reason}`)
  return false
}

/**
 * @param {string | undefined} url a stream request's URL
 */
export function isVisionOsStreamUrl(url) {
  if (!url) return false
  try {
    const { hostname, searchParams } = new URL(url)
    return hostname.endsWith('.googlevideo.com') && searchParams.get('c') === 'VISIONOS'
  } catch {
    return false
  }
}

/**
 * The YouTube experiment (`fexp`) whose direct streams googlevideo refuses with
 * HTTP 403 past about their first minute, as they lack a PO token. YouTube
 * assigns it per visitor data, so another visitor usually gets streams without
 * it. Their HLS manifest plays in full.
 */
const STREAMS_TOKEN_EXPERIMENT = '52227522'

/** Why a response in that experiment cannot provide the streams */
export const STREAMS_TOKEN_EXPERIMENT_REASON = 'streams that stop after about a minute without a PO token'

/**
 * @param {any} format an adaptive format of a /player response
 */
function isInStreamsTokenExperiment(format) {
  try {
    return new URL(format.url).searchParams.get('fexp')?.split(',').includes(STREAMS_TOKEN_EXPERIMENT) ?? false
  } catch {
    return false
  }
}

/**
 * Returns why a visionOS /player response cannot provide a video's streams.
 * @param {any} playerResponse the raw /player response
 * @param {string} videoId
 * @returns {string | null} `null` when its streams can be used
 */
export function getVisionOsStreamsFallbackReason(playerResponse, videoId) {
  const playability = playerResponse?.playabilityStatus
  if (playability?.status !== 'OK') return `playability status ${playability?.status}: ${playability?.reason}`

  const details = playerResponse.videoDetails
  if (details?.videoId !== videoId) return 'response for another video'
  // Ongoing streams and premieres keep their SABR, HLS and DASH manifests
  if (details.isLive || details.isUpcoming || details.isPostLiveDvr) return 'live or upcoming video'

  const formats = playerResponse.streamingData?.adaptiveFormats
  if (!Array.isArray(formats) || formats.length === 0) return 'no adaptive formats'
  if (formats.some(format => typeof format.url !== 'string')) return 'formats without a direct URL'
  if (formats.some(format => format.drmFamilies)) return 'DRM protected formats'
  if (formats.some(isInStreamsTokenExperiment)) return STREAMS_TOKEN_EXPERIMENT_REASON
  return null
}
