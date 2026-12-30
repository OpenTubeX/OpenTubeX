import { findCaptionByLocale } from '../../../captionLanguages.js'
import { selectReadableDub } from '../readable-languages.js'
import { isEnhancedAudioLabel, isStableVolumeOf } from './sabrAudioTracks.js'

/** Saved instead of a language for the audio that each video was made with */
export const ORIGINAL_AUDIO = 'original'

/**
 * An audio track the user picked, to find it again in another source of the video.
 * @typedef {{ label: string | null, language: string | null }} PickedAudioTrack
 *   `language` is `ORIGINAL_AUDIO` or a language, `null` when the video has only one
 */

// DASH manifests mark dubs `dub`, SABR ones `dubbed` or `dubbed-auto`
export const DUB_ROLES = ['dub', 'dubbed', 'dubbed-auto']

/**
 * DASH/SABR use the main role; HLS uses the primary flag from DEFAULT=YES.
 * Muxed variants have no audio roles.
 * @param {shaka.extern.Track[]} variants
 * @returns {shaka.extern.Track[]}
 */
function getOriginalAudioVariants(variants) {
  const main = variants.filter(variant => variant.audioRoles?.includes('main'))
  // DASH manifests give its Stable Volume and Voice Boost versions the role too
  const unprocessed = main.filter(({ label }) => !isEnhancedAudioLabel(label))
  if (unprocessed.length > 0) return unprocessed
  if (main.length > 0) return main

  const primary = variants.filter(variant => variant.primary)
  return primary.length > 0 ? primary : variants
}

/**
 * The value to save for a track of the video: its language, or `ORIGINAL_AUDIO`.
 * @param {shaka.extern.Track[]} variants
 * @param {string | undefined} language the track's language
 * @returns {string | null} `null` when the video has audio in one language only
 */
export function getAudioTrackLanguage(variants, language) {
  const languages = new Set(variants.map(variant => variant.language).filter(tag => tag && tag !== 'und'))
  if (languages.size < 2 || !language || !languages.has(language)) return null

  const original = getOriginalAudioVariants(variants)
  return original !== variants && original.some(variant => variant.language === language) ? ORIGINAL_AUDIO : language
}

/**
 * The variants of the audio track to play: the one the user picked for the video, else the
 * one in the channel's language, else a dub in a readable language when the original audio is
 * in none, else the original audio. Unless the user picked it, its Stable Volume version can
 * replace it.
 * @param {shaka.extern.Track[]} variants
 * @param {object} [choice]
 * @param {PickedAudioTrack | null} [choice.picked]
 * @param {string | null} [choice.channelLanguage] `ORIGINAL_AUDIO` or a language
 * @param {string[] | null} [choice.dubLanguages] the readable languages, when dubs replace other languages
 * @param {boolean} [choice.stableVolume] whether to prefer Stable Volume
 * @returns {shaka.extern.Track[]}
 */
export function getDefaultAudioVariants(variants, { stableVolume = false, ...choice } = {}) {
  const track = getAudioTrackVariants(variants, choice)
  if (!stableVolume || choice.picked) return track

  const stableVariants = variants.filter(variant => track.some(({ label }) => isStableVolumeOf(variant.label, label)))
  return stableVariants.length > 0 ? stableVariants : track
}

/**
 * @param {shaka.extern.Track[]} variants
 * @param {{ picked?: PickedAudioTrack | null, channelLanguage?: string | null, dubLanguages?: string[] | null }} choice see `getDefaultAudioVariants`
 * @returns {shaka.extern.Track[]}
 */
function getAudioTrackVariants(variants, { picked = null, channelLanguage = null, dubLanguages = null }) {
  if (picked?.label) {
    const labeled = variants.filter(variant => variant.label === picked.label)
    if (labeled.length > 0) return labeled
  }

  const original = getOriginalAudioVariants(variants)
  const originalSet = new Set(original)
  // HLS dubs have no roles, unlike its descriptive tracks
  const dubs = variants.filter(variant => !originalSet.has(variant) &&
    (variant.audioRoles?.length ? variant.audioRoles.some(role => DUB_ROLES.includes(role)) : variant.primary === false))
  const candidates = [...original, ...dubs]
  /** @param {shaka.extern.Track} track */
  const getTrackVariants = track => candidates
    .filter(variant => variant.language === track.language && variant.label === track.label)

  // Another source of the video can label its tracks differently, or lack the picked one
  for (const language of [picked?.language, channelLanguage]) {
    if (language === ORIGINAL_AUDIO) return original
    const track = language && findCaptionByLocale(candidates, language)
    if (track) return getTrackVariants(track)
  }

  if (!dubLanguages || original === variants) return original
  const dub = selectReadableDub(original, dubs, dubLanguages)
  return dub ? getTrackVariants(dub) : original
}
