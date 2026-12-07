// @ts-check

const FALLBACK_KEY = 'directPlayerFallback'
const REFUSALS_KEY = 'directPlayerRefusals'

/**
 * How long the watch page loads videos after the direct requests failed. YouTube
 * may serve them again later, such as after a VPN or Tor exit change, and a
 * wrong retry only costs one request.
 */
export const DIRECT_PLAYER_RETRY_DELAY_MS = 10 * 60_000

/**
 * @param {string | null | undefined} timestamp
 */
function isRecent(timestamp) {
  return Date.now() - Number(timestamp ?? 0) < DIRECT_PLAYER_RETRY_DELAY_MS
}

/**
 * The videos whose direct requests YouTube refused, while the watch page played them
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
 * Whether videos can skip the watch page and request /player and /next directly.
 * A failure turns this off for a while.
 * @param {string} [videoId] also checks whether YouTube refused this video's direct requests
 */
export function isDirectPlayerEnabled(videoId) {
  if (isRecent(globalThis.sessionStorage?.getItem(FALLBACK_KEY))) return false
  return videoId === undefined || !(videoId in getRecentRefusals())
}

/** Tries the direct requests again, as YouTube may serve them to another IP address */
export function forgetDirectPlayerFallback() {
  globalThis.sessionStorage?.removeItem(FALLBACK_KEY)
  globalThis.sessionStorage?.removeItem(REFUSALS_KEY)
}

/**
 * @param {string} reason
 */
export function disableDirectPlayer(reason) {
  if (!isDirectPlayerEnabled()) return
  console.warn(`Loading videos through the watch page for the next ${DIRECT_PLAYER_RETRY_DELAY_MS / 60_000} minutes: ${reason}`)
  globalThis.sessionStorage?.setItem(FALLBACK_KEY, String(Date.now()))
}

/**
 * Records that YouTube refused a video's direct requests, though the watch page
 * played it. YouTube can answer a single video differently, such as one it
 * shows as private to some requests, so only a second video turns the direct
 * requests off for the others.
 * @param {string} videoId
 * @param {string} reason
 */
export function recordDirectPlayerRefusal(videoId, reason) {
  const refusals = { ...getRecentRefusals(), [videoId]: Date.now() }
  globalThis.sessionStorage?.setItem(REFUSALS_KEY, JSON.stringify(refusals))
  if (Object.keys(refusals).length > 1) {
    disableDirectPlayer(reason)
  } else {
    console.warn(`Loading ${videoId} through the watch page for the next ${DIRECT_PLAYER_RETRY_DELAY_MS / 60_000} minutes: ${reason}`)
  }
}

/**
 * Whether YouTube asks to sign in to confirm the viewer's age, in any language
 * @param {any} playability the raw `playabilityStatus` of a /player response
 * @returns {boolean}
 */
export function isAgeRestrictedPlayability(playability) {
  return (playability?.desktopLegacyAgeGateReason ?? 0) > 0
}

/**
 * Returns why a /player response for a locally generated session needs the watch page instead.
 * @param {any} playerResponse the raw /player response
 * @returns {string | null} `null` when the response can be used
 */
export function getDirectPlayerFallbackReason(playerResponse) {
  const playability = playerResponse?.playabilityStatus
  if (playability?.status !== 'OK') {
    // The embedded player fallback handles these, as it does after the watch page
    const isAgeRestricted = (playability?.status === 'UNPLAYABLE' || playability?.status === 'LOGIN_REQUIRED') &&
      (playability.reason === 'Sign in to confirm your age' || isAgeRestrictedPlayability(playability))
    return isAgeRestricted ? null : `playability status ${playability?.status}: ${playability?.reason}`
  }
  if (!playerResponse.streamingData) return 'no streaming data'
  if (!playerResponse.streamingData.serverAbrStreamingUrl) return 'no SABR streaming URL'
  return null
}
