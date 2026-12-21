/**
 * @param {string} language
 */
function getBaseLanguage(language) {
  return language.replace('_', '-').toLowerCase().split('-')[0]
}

/**
 * @param {string} languageA
 * @param {string} languageB
 */
export function isSameBaseLanguage(languageA, languageB) {
  return getBaseLanguage(languageA) === getBaseLanguage(languageB)
}

/**
 * YouTube adds an auto-generated caption track for every AI-dubbed audio track,
 * which transcribes the machine dub instead of the original speech.
 * Only call this for auto-generated tracks.
 * @param {string} language
 * @param {string | null | undefined} originalLanguage the language of the original audio track
 * @param {string[]} captionLanguages the languages of all caption tracks
 */
export function isDubbedCaptionLanguage(language, originalLanguage, captionLanguages) {
  // Without original language captions, a mismatch is more likely wrong metadata than a dub
  return !!originalLanguage && !isSameLanguage(language, originalLanguage) &&
    captionLanguages.some(other => isSameLanguage(other, originalLanguage))
}

// YouTube still uses the older code "iw" for Hebrew, and "no", the macro
// language of Norwegian Bokmål ("nb") and Nynorsk ("nn"), for both of them.
// According to https://en.wikipedia.org/wiki/List_of_ISO_639-1_codes
/** @type {Record<string, string[]>} */
const LANGUAGE_ALIASES = {
  he: ['iw'],
  iw: ['he'],
  nb: ['no'],
  nn: ['no'],
  no: ['nb', 'nn'],
}

/**
 * The base languages that count as the locale's language: its own, and the
 * other codes of that language.
 * @param {string} locale
 * @returns {Set<string>}
 */
export function getLocaleLanguages(locale) {
  const language = getBaseLanguage(locale)
  return new Set([language, ...LANGUAGE_ALIASES[language] ?? []])
}

/**
 * Whether two language tags name the same language, also under another code.
 * @param {string} languageA
 * @param {string} languageB
 */
export function isSameLanguage(languageA, languageB) {
  return getLocaleLanguages(languageA).has(getBaseLanguage(languageB))
}

/**
 * Finds the caption that most closely matches the preferred locale: the
 * locale itself, then another variant of its language, then the language
 * under another code.
 * @template {{ language: string }} T
 * @param {T[]} captions
 * @param {string} preferredLocale
 * @returns {T | null}
 */
export function findCaptionByLocale(captions, preferredLocale) {
  const normalizedLocale = preferredLocale.replace('_', '-').toLowerCase()

  return findExactCaption(captions, normalizedLocale) ??
    captions.find(caption => isSameBaseLanguage(caption.language, normalizedLocale)) ??
    captions.find(caption => isSameLanguage(caption.language, normalizedLocale)) ??
    null
}

/**
 * Finds the caption in exactly the preferred locale.
 * @template {{ language: string }} T
 * @param {T[]} captions
 * @param {string} preferredLocale
 * @returns {T | null}
 */
export function findExactCaption(captions, preferredLocale) {
  const normalizedLocale = preferredLocale.replace('_', '-').toLowerCase()
  return captions.find(caption => caption.language.replace('_', '-').toLowerCase() === normalizedLocale) ?? null
}

/**
 * Selects the caption that should be enabled by default.
 * The auto-translation last picked in the player wins over original tracks in its language, as those can be incomplete,
 * and over original tracks in other languages unless they match the preferred locale.
 * Transcripts of dubbed audio are never picked, as they are machine translations of lower quality.
 * Without a match for the preferred locale, the original audio language is preferred.
 * @template {{ language: string, isAutotranslated?: boolean, isDubbed?: boolean, isOriginalLanguage?: boolean, isPreferredTranslation?: boolean }} T
 * @param {T[]} captions
 * @param {string} preferredLocale
 * @param {boolean} enableCaptionTranslations
 * @returns {T | null}
 */
export function getPreferredCaption(captions, preferredLocale, enableCaptionTranslations) {
  const rememberedTranslation = captions.find(caption => caption.isPreferredTranslation)
  // The remembered translation only replaces original captions in its own language,
  // not original captions in a different preferred language
  if (rememberedTranslation && (
    isSameLanguage(rememberedTranslation.language, preferredLocale) ||
    !findCaptionByLocale(captions.filter(caption => !caption.isDubbed && !caption.isAutotranslated), preferredLocale)
  )) {
    return rememberedTranslation
  }

  const selectableCaptions = captions.filter(caption =>
    !caption.isDubbed && (enableCaptionTranslations || !caption.isAutotranslated)
  )

  return findCaptionByLocale(selectableCaptions, preferredLocale) ??
    selectableCaptions.find(caption => caption.isOriginalLanguage) ??
    selectableCaptions[0] ??
    null
}

/**
 * Picks the YouTube caption track to machine translate.
 * @template {{ kind?: string, language_code: string, is_translatable: boolean }} T
 * @param {T[]} captionTracks
 * @param {string | null | undefined} originalLanguage the language of the original audio track, if known
 * @returns {T | undefined}
 */
export function getCaptionTranslationSource(captionTracks, originalLanguage) {
  // Dubbed videos have an auto-generated track per audio track, so prefer the original speech
  if (originalLanguage) {
    const originalTracks = captionTracks.filter(track => isSameLanguage(track.language_code, originalLanguage))
    const originalTrack = originalTracks.find(track => track.kind !== 'asr' && track.is_translatable) ??
      originalTracks.find(track => track.kind === 'asr')
    if (originalTrack) return originalTrack
  }

  const autoGeneratedCaptionTrack = captionTracks.find(track => track.kind === 'asr')

  if (autoGeneratedCaptionTrack) {
    // A user uploaded caption track in the language of the video is more trustworthy than auto-generated captions
    return captionTracks.find(track => track.kind !== 'asr' && track.language_code === autoGeneratedCaptionTrack.language_code) ??
      autoGeneratedCaptionTrack
  }

  // if there is no auto-generated track choose the first translatable track
  return captionTracks.find(track => track.is_translatable) ?? captionTracks[0]
}
