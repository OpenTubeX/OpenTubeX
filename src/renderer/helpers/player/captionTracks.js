// @ts-check

import { findCaptionByLocale, findExactCaption, getLocaleLanguages } from '../../../captionLanguages.js'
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

  if (findCaptionByLocale(tracks.filter(caption => !caption.isDubbed), preferredLocale)) {
    return [...tracks]
  }

  // The locale itself, then its language's YouTube code, before making one
  // YouTube doesn't list, and only then another variant of its language.
  const languages = getLocaleLanguages(preferredLocale)
  const translation = findExactCaption(translations, preferredLocale) ??
    translations.find(caption => languages.has(caption.language.toLowerCase())) ??
    translate?.(preferredLocale) ??
    findCaptionByLocale(translations, preferredLocale)
  return translation ? [...tracks, { ...translation, isAutotranslated: true }] : [...tracks]
}
