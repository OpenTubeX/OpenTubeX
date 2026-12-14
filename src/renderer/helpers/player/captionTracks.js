// @ts-check

import { findCaptionByLocale } from '../../../captionLanguages.js'
import { normalizeYouTubeCaptionLanguageCode } from './youtubeCaptionLanguages.js'

/**
 * @typedef {{
 *   language: string,
 *   label: string,
 *   isDubbed?: boolean,
 *   isAutotranslated?: boolean,
 *   isPreferredTranslation?: boolean,
 *   originalLanguage?: string,
 * }} CaptionTrack
 */

/**
 * The caption languages that count as the preferred locale, including the
 * older codes YouTube still uses for some of them.
 * @param {string} preferredLocale
 * @returns {Set<string>}
 */
function getPreferredCaptionLanguages(preferredLocale) {
  const languages = new Set([preferredLocale, preferredLocale.split('-')[0]])

  // special cases
  switch (preferredLocale) {
    case 'nn':
    case 'nb-NO':
      // according to https://en.wikipedia.org/wiki/List_of_ISO_639-1_codes
      // "no" is the macro language for "nb" and "nn"
      languages.add('no')
      break
    case 'he':
      // according to https://en.wikipedia.org/wiki/List_of_ISO_639-1_codes
      // "iw" is the old/original code for Hewbrew, these days it's "he"
      languages.add('iw')
      break
  }

  return languages
}

/**
 * Adds the auto-translation the player should offer to a video's caption
 * tracks: the one last picked from the player's auto-translate menu, as
 * original tracks can be incomplete, unless the tracks are already in that
 * language, or otherwise one into the preferred locale when no original track
 * is in it. Sorting the list is left to the caller.
 * @template {CaptionTrack} T
 * @param {{
 *   tracks: T[],
 *   translations: T[],
 *   rememberedLocale: string,
 *   preferredLocale: string,
 *   translate?: (language: string) => T | null,
 * }} options `translations` are the ones YouTube lists, each with the
 *   `originalLanguage` of the track it translates. `translate` makes one into
 *   a language YouTube doesn't list, when the backend can.
 * @returns {T[]}
 */
export function buildCaptionList({ tracks, translations, rememberedLocale, preferredLocale, translate }) {
  if (tracks.length === 0) return []

  const rememberedLanguage = normalizeYouTubeCaptionLanguageCode(rememberedLocale)
  const rememberedTranslation = rememberedLanguage && translations.find(caption =>
    normalizeYouTubeCaptionLanguageCode(caption.language) === rememberedLanguage &&
    normalizeYouTubeCaptionLanguageCode(caption.originalLanguage ?? '') !== rememberedLanguage
  )
  if (rememberedTranslation) {
    return [...tracks, { ...rememberedTranslation, isPreferredTranslation: true }]
  }

  const preferredLanguages = getPreferredCaptionLanguages(preferredLocale)
  const originalTracks = tracks.filter(caption => !caption.isDubbed)
  if (findCaptionByLocale(originalTracks, preferredLocale) ||
    originalTracks.some(caption => preferredLanguages.has(caption.language))) {
    return [...tracks]
  }

  const translation = translations.find(caption => preferredLanguages.has(caption.language)) ??
    translate?.(preferredLocale) ??
    findCaptionByLocale(translations, preferredLocale)
  return translation ? [...tracks, { ...translation, isAutotranslated: true }] : [...tracks]
}
