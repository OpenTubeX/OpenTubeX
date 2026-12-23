import { getDashQualityFromDimensions } from './videoQuality.js'

// Shaka counts matching entries, so repeat powerEfficient intentionally to give
// hardware decoding two points and smoothness one. This keeps software AV1 from
// tying with hardware VP9 while preserving smoothness as the tie-breaker when
// both codecs use hardware decoding, or neither does.
export const preferredVideoDecodingAttributes = ['powerEfficient', 'powerEfficient', 'smooth']

/**
 * Automatic quality filters by codec prefix (see `chooseAutoVariants`), but Shaka
 * applies these video preferences by exact match. The final codec-free entry
 * preserves automatic HDR selection when
 * a full codec identifier does not exactly match a prefix, or no codec matches.
 * @param {string[]} codecs
 * @returns {{ codec: string, hdrLevel: 'AUTO' }[]}
 */
export function getVideoCodecPreferences(codecs) {
  return [...codecs, ''].map(codec => ({ codec, hdrLevel: 'AUTO' }))
}

/**
 * @param {string} preference
 * @returns {string[]}
 */
export function getCodecPrefixes(preference) {
  switch (preference) {
    case 'av1': return ['av01']
    case 'vp9': return ['vp09', 'vp9']
    case 'h264': return ['avc1']
    default: return []
  }
}

/**
 * The fallback only applies to a preferred codec, and a codec can't replace itself.
 * @param {string} preference
 * @param {string} fallback
 * @returns {string[]}
 */
export function getFallbackCodecPrefixes(preference, fallback) {
  return preference === 'auto' || preference === fallback ? [] : getCodecPrefixes(fallback)
}

const CODEC_ALIASES = { avc3: 'avc1', hev1: 'hvc1', vp9: 'vp09' }

/**
 * @param {string | null | undefined} codecs
 * @returns {string} e.g. `av01` for `av01.0.12M.08`
 */
export function getCodecFamily(codecs) {
  const prefix = (codecs ?? '').split('.', 1)[0].toLowerCase()
  return CODEC_ALIASES[prefix] ?? prefix
}

/** @param {shaka.extern.Variant} variant */
function getQuality(variant) {
  return getDashQualityFromDimensions(variant.video?.width, variant.video?.height) ?? 0
}

/**
 * @template {shaka.extern.Variant} T
 * @param {T[]} variants
 * @param {string[]} codecs
 * @returns {T[]} the variants in the first of the codecs that is available
 */
function filterByFirstCodec(variants, codecs) {
  for (const codec of codecs) {
    const matching = variants.filter(variant => variant.video?.codecs.startsWith(codec))
    if (matching.length > 0) return matching
  }
  return []
}

/**
 * The variants in the preferred codec. Without any, the fallback codec replaces
 * the others, but only at the resolutions it has. Some videos have a codec at a
 * single resolution, which would otherwise take away the rest of them.
 * @template {shaka.extern.Variant} T
 * @param {T[]} variants
 * @param {string[]} preferredCodecs
 * @param {string[]} fallbackCodecs
 * @returns {T[]}
 */
export function getCodecCandidates(variants, preferredCodecs, fallbackCodecs) {
  const preferred = filterByFirstCodec(variants, preferredCodecs)
  if (preferred.length > 0) return preferred
  const fallback = new Set(filterByFirstCodec(variants, fallbackCodecs))
  const fallbackQualities = new Set([...fallback].map(getQuality))
  return variants.filter(variant => fallback.has(variant) || !fallbackQualities.has(getQuality(variant)))
}

/** Lower is better, as in Shaka */
const CODEC_EFFICIENCY = { avc1: 1, vp8: 1, vp09: 0.9, hvc1: 0.85, av01: 0.7 }

/**
 * The variants that automatic quality chooses from. Shaka normally removes all
 * other variants from the manifest, which also hides them from the resolution
 * menu, so the player turns that off with `streaming.dontChooseCodecs` and only
 * applies this choice to ABR. Mirrors Shaka's unexported
 * `StreamUtils.chooseCodecsAndFilterManifest`: the first preferred codec that
 * is available, then for each width the variants matching the most preferred
 * decoding attributes, then for each resolution the codec of its lowest
 * bitrate stream.
 * @param {shaka.extern.Variant[]} variants
 * @param {string[]} preferredCodecs
 * @param {string[]} preferredDecodingAttributes
 * @returns {shaka.extern.Variant[]}
 */
export function chooseAutoVariants(variants, preferredCodecs, preferredDecodingAttributes) {
  let candidates = filterByFirstCodec(variants, preferredCodecs)
  if (candidates.length === 0) candidates = variants

  if (preferredDecodingAttributes.length > 0) {
    const getScore = variant => preferredDecodingAttributes.filter(attribute => variant.decodingInfos[0]?.[attribute]).length
    const bestScores = new Map()
    for (const variant of candidates) {
      const width = variant.video?.width || 0
      bestScores.set(width, Math.max(bestScores.get(width) ?? 0, getScore(variant)))
    }
    candidates = candidates.filter(variant => getScore(variant) === bestScores.get(variant.video?.width || 0))
  }

  const videoStreams = [...new Set(candidates.map(variant => variant.video).filter(Boolean))]
    .sort((a, b) => {
      if (a.bandwidth && b.bandwidth && a.bandwidth !== b.bandwidth) {
        return a.bandwidth - b.bandwidth
      }
      if (a.width !== b.width) {
        return a.width - b.width
      }
      return (CODEC_EFFICIENCY[getCodecFamily(a.codecs)] ?? 1) - (CODEC_EFFICIENCY[getCodecFamily(b.codecs)] ?? 1)
    })

  /** @type {Map<string, string>} */
  const groupCodecs = new Map()
  const chosenStreams = new Set()
  for (const stream of videoStreams) {
    const group = [
      stream.width,
      stream.height,
      Math.round(stream.frameRate || 0),
      stream.hdr,
      stream.fastSwitching,
      stream.dependencyStream?.baseOriginalId,
      [...(stream.roles ?? [])].sort().join('_')
    ].join(';')
    const codec = getCodecFamily(stream.codecs)
    if (!groupCodecs.has(group)) {
      groupCodecs.set(group, codec)
    }
    if (groupCodecs.get(group) === codec) {
      chosenStreams.add(stream)
    }
  }

  return candidates.filter(variant => !variant.video || chosenStreams.has(variant.video))
}

/**
 * The variants in the fallback codec with a higher resolution than the chosen
 * variants offer. Limited to hardware decoding, as decoding high resolutions
 * in software drops frames and drains the battery.
 * @template {shaka.extern.Variant} T
 * @param {shaka.extern.Variant[]} chosenVariants
 * @param {T[]} variants
 * @param {string[]} fallbackCodecs
 * @param {string[]} preferredDecodingAttributes
 * @returns {T[]}
 */
export function getHigherFallbackVariants(chosenVariants, variants, fallbackCodecs, preferredDecodingAttributes) {
  if (fallbackCodecs.length === 0) return []
  const highestQuality = Math.max(0, ...chosenVariants.map(getQuality))
  return chooseAutoVariants(variants.filter(variant =>
    fallbackCodecs.some(codec => variant.video?.codecs.startsWith(codec)) &&
    variant.decodingInfos[0]?.powerEfficient && getQuality(variant) > highestQuality
  ), [], preferredDecodingAttributes)
}

/** Codecs to fall back to once every chosen stream is disabled, cheapest to decode first */
const FALLBACK_CODECS = ['avc1', 'vp09', 'vp9']

/**
 * `chooseAutoVariants` for a playable subset of the manifest. Shaka disables a
 * stream for a while when it drops frames or fails to load, and leaves it out
 * of the playable variants. Choosing from those alone would hand its
 * resolution to another codec, often AV1, the hardest to decode, so the
 * choice is made with the disabled variants and then limited to the playable
 * ones. Automatic quality then drops to another resolution of the same codec,
 * as with Shaka's own codec filtering. Only when every chosen stream is
 * disabled does it fall back to another codec, the fallback codec or else the
 * cheapest to decode first.
 *
 * Failed requests and dropped frames disable one stream after another, and
 * once none within the ABR restrictions is left, Shaka ignores them, so
 * automatic quality would climb above the quality limit on metered networks.
 * The cheapest disabled stream within the restrictions is offered again
 * instead, the one Shaka's own fallback would choose without them.
 * @param {shaka.extern.Variant[]} playableVariants
 * @param {Iterable<shaka.extern.Variant>} knownVariants including disabled ones
 * @param {string[]} preferredCodecs
 * @param {string[]} fallbackCodecs for videos and higher resolutions without the preferred codec
 * @param {string[]} preferredDecodingAttributes
 * @param {(variant: shaka.extern.Variant) => boolean} [meetsRestrictions] the ABR restrictions
 * @returns {shaka.extern.Variant[]}
 */
export function chooseAutoVariantsWithDisabled(
  playableVariants, knownVariants, preferredCodecs, fallbackCodecs, preferredDecodingAttributes,
  meetsRestrictions = () => true
) {
  const playable = new Set(playableVariants)
  const candidates = [...knownVariants].filter(variant => playable.has(variant) ||
    (variant.disabledUntilTime > 0 && variant.allowedByApplication && variant.allowedByKeySystem))
  const chosenCandidates = chooseAutoVariants(
    getCodecCandidates(candidates, preferredCodecs, fallbackCodecs), [], preferredDecodingAttributes
  )
  const chosenVideoIds = new Set(chosenCandidates.map(variant => variant.video?.id))
  const chosen = playableVariants.filter(variant => !variant.video || chosenVideoIds.has(variant.video.id))
  const autoVariants = chosen.some(variant => variant.video)
    ? [...chosen, ...getHigherFallbackVariants(chosenCandidates, playableVariants, fallbackCodecs, preferredDecodingAttributes)]
    : chooseAutoVariants(
        playableVariants, [...preferredCodecs, ...fallbackCodecs, ...FALLBACK_CODECS], preferredDecodingAttributes
      )

  const videoVariants = autoVariants.filter(variant => variant.video)
  if (videoVariants.length === 0 || videoVariants.some(meetsRestrictions)) {
    return autoVariants
  }
  // Keep the audio of the playable variants, which follow the chosen language and role
  const audioStreams = new Set(playableVariants.map(variant => variant.audio))
  // Streams that failed to append stay disabled for good
  const disabledWithinRestrictions = candidates.filter(variant => !playable.has(variant) &&
    Number.isFinite(variant.disabledUntilTime) && variant.video && chosenVideoIds.has(variant.video.id) &&
    audioStreams.has(variant.audio) && meetsRestrictions(variant))
  if (disabledWithinRestrictions.length === 0) {
    return autoVariants
  }
  const cheapest = disabledWithinRestrictions.reduce((best, variant) => variant.bandwidth < best.bandwidth ? variant : best)
  return [...autoVariants, ...disabledWithinRestrictions.filter(variant => variant.video === cheapest.video)]
}
