import { selectReadableDub } from '../readable-languages.js'

// DASH manifests mark dubs `dub`, SABR ones `dubbed` or `dubbed-auto`
const DUB_ROLES = new Set(['dub', 'dubbed', 'dubbed-auto'])

/**
 * DASH/SABR use the main role; HLS uses the primary flag from DEFAULT=YES.
 * Muxed variants have no audio roles.
 * @param {shaka.extern.Track[]} variants
 * @returns {shaka.extern.Track[]}
 */
function getOriginalAudioVariants(variants) {
  const main = variants.filter(variant => variant.audioRoles?.includes('main'))
  if (main.length > 0) return main

  const primary = variants.filter(variant => variant.primary)
  return primary.length > 0 ? primary : variants
}

/**
 * The variants of the audio track to play when the user hasn't picked one: the
 * original audio, or a dub in a readable language when the original audio is in none.
 * @param {shaka.extern.Track[]} variants
 * @param {string[] | null} [dubLanguages] the readable languages, when dubs replace other languages
 * @returns {shaka.extern.Track[]}
 */
export function getDefaultAudioVariants(variants, dubLanguages = null) {
  const original = getOriginalAudioVariants(variants)
  if (!dubLanguages || original === variants) return original

  const originalSet = new Set(original)
  // HLS dubs have no roles, unlike its descriptive tracks
  const dubs = variants.filter(variant => !originalSet.has(variant) &&
    (variant.audioRoles?.length ? variant.audioRoles.some(role => DUB_ROLES.has(role)) : variant.primary === false))
  const dub = selectReadableDub(original, dubs, dubLanguages)
  if (!dub) return original

  return dubs.filter(variant => variant.language === dub.language && variant.label === dub.label)
}
