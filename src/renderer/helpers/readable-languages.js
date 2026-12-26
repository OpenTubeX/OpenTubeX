import { normalizeCommentTranslationLanguageCode } from './comment-language-detection.js'
import { getContentLanguageTag } from './content-language.js'

/**
 * The base codes of the languages the user reads, most preferred first: a content
 * language chosen in Settings, the app language, and the languages added to the
 * translation settings.
 * @param {{ appLocale: string, contentLanguage: string, languages: unknown }} settings
 * @returns {string[]}
 */
export function getReadableLanguages({ appLocale, contentLanguage, languages }) {
  const readable = [
    // `app` follows the app language, but falls back to English when YouTube lacks it.
    contentLanguage && contentLanguage !== 'app' ? getContentLanguageTag(contentLanguage) : '',
    appLocale,
    ...(Array.isArray(languages) ? languages : [])
  ].map(normalizeCommentTranslationLanguageCode).filter(Boolean)

  return [...new Set(readable)]
}

/**
 * @param {string | null | undefined} language a BCP 47 tag or YouTube language code, such as `en-US` or `iw`
 * @param {string[]} readableLanguages
 * @returns {boolean}
 */
export function isReadableLanguage(language, readableLanguages) {
  if (!language) return false
  return readableLanguages.includes(normalizeCommentTranslationLanguageCode(getContentLanguageTag(language)))
}

/**
 * Picks the dub to play instead of original audio that is in none of the readable languages.
 * @template {{ language: string }} T
 * @param {T[]} originalTracks the tracks with the original audio
 * @param {T[]} dubTracks the dubbed tracks
 * @param {string[]} readableLanguages
 * @returns {T | null} the dub in the most preferred readable language, if the original audio needs one
 */
export function selectReadableDub(originalTracks, dubTracks, readableLanguages) {
  const originalLanguage = originalTracks.find(track => track.language && track.language !== 'und')?.language
  if (!originalLanguage || isReadableLanguage(originalLanguage, readableLanguages)) return null

  for (const language of readableLanguages) {
    const dub = dubTracks.find(track => isReadableLanguage(track.language, [language]))
    if (dub) return dub
  }
  return null
}
