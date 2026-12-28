// @ts-check
import { getDashQualityFromDimensions } from './videoQuality.js'

/**
 * The parts of a `shaka.extern.Variant` that choosing one needs
 * @typedef {{ video?: { width?: number, height?: number } | null, audio?: { bandwidth?: number } | null }} QualityVariant
 */

/**
 * Picks the variant that playback of a chosen quality starts with, like the
 * quality menu picks one for it: that quality, else the closest one below it,
 * else the lowest. Of those, it takes the best audio.
 * @template {QualityVariant} T
 * @param {T[]} variants the variants Shaka chooses from, in the preferred audio and codecs
 * @param {number} quality
 * @returns {T | null}
 */
export function chooseStartVariant(variants, quality) {
  const withVideo = variants.filter(variant => variant.video?.width && variant.video?.height)
  if (withVideo.length === 0) return null

  /** @param {T} variant */
  const width = variant => variant.video?.width ?? 0
  /** @param {T} variant */
  const height = variant => variant.video?.height ?? 0
  const isPortrait = height(withVideo[0]) > width(withVideo[0])
  /** @param {T} variant */
  const size = variant => isPortrait ? width(variant) : height(variant)

  /** @param {T} variant */
  const qualityOf = variant => getDashQualityFromDimensions(width(variant), height(variant)) ?? 0

  let matches = withVideo.filter(variant => qualityOf(variant) === quality)
  if (matches.length === 0) {
    matches = withVideo.filter(variant => quality > qualityOf(variant))
  }
  if (matches.length === 0) {
    const lowest = Math.min(...withVideo.map(size))
    matches = withVideo.filter(variant => size(variant) === lowest)
  }

  const largest = Math.max(...matches.map(size))
  return matches
    .filter(variant => size(variant) === largest)
    .reduce((best, variant) => (variant.audio?.bandwidth ?? 0) > (best.audio?.bandwidth ?? 0) ? variant : best)
}

const BANDWIDTH_ESTIMATE_KEY = 'playerBandwidthEstimate'
// A connection's speed changes over the day, so an older measurement says little
const BANDWIDTH_ESTIMATE_MAX_AGE_MS = 60 * 60 * 1000

function getConnectionType() {
  // @ts-ignore Only Chromium has the Network Information API
  return globalThis.navigator?.connection?.type ?? 'unknown'
}

/**
 * The bandwidth that automatic quality measured last on this kind of
 * connection, so the next video starts at a quality that fits it.
 * @returns {number | null} bits per second
 */
export function loadBandwidthEstimate() {
  try {
    const saved = JSON.parse(globalThis.localStorage?.getItem(BANDWIDTH_ESTIMATE_KEY) ?? 'null')
    if (saved?.connectionType !== getConnectionType() || !(saved.bitsPerSecond > 0) ||
      !(Date.now() - saved.savedAt < BANDWIDTH_ESTIMATE_MAX_AGE_MS)) return null
    return saved.bitsPerSecond
  } catch {
    return null
  }
}

/**
 * @param {number} bitsPerSecond
 */
export function saveBandwidthEstimate(bitsPerSecond) {
  if (!Number.isFinite(bitsPerSecond) || bitsPerSecond <= 0) return
  try {
    globalThis.localStorage?.setItem(BANDWIDTH_ESTIMATE_KEY, JSON.stringify({
      bitsPerSecond: Math.round(bitsPerSecond),
      connectionType: getConnectionType(),
      savedAt: Date.now(),
    }))
  } catch {}
}
