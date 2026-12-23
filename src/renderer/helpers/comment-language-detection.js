const MIN_LANGUAGE_SCORE_MARGIN = 0.25
// eld calls a result unreliable below 75% of the language's average score by
// default, which rejects most real Korean text: names and a few English words
// keep it well below that average. The margin against the target language
// still keeps ambiguous text button-free.
const MIN_RELIABILITY_RATIO = 0.5
// Text that scores this close in a language the user reads, such as German
// detected as Danish, counts as readable: titles keep their original text, and
// text in an ignored language is not offered a translation.
const MIN_READABLE_SCORE_MARGIN = 0.1
// A likely language this close to the detected one wins. Short text in the
// likely language is then detected right far more often, while text in
// another language is rarely mistaken for it.
const MIN_LIKELY_LANGUAGE_SCORE_MARGIN = 0.05

const CJK_CHARACTERS = String.raw`\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}\u3000-\u303F\uFF00-\uFFEF`
/**
 * A URL in text, without sentence punctuation after it. URLs may contain
 * letters like `ü`, but end at CJK text, which these languages write right
 * after a URL and which URLs usually percent-encode.
 */
export const URL_PATTERN_SOURCE = String.raw`\b(?:https?:\/\/|www\.)[^\s${CJK_CHARACTERS}]*[^\s.,;:!?'")\]${CJK_CHARACTERS}]`
// URLs, domains without a scheme and `@handles`
const IGNORED_FOR_DETECTION_PATTERN = new RegExp([
  String.raw`(?:^|\s)@\S+`,
  URL_PATTERN_SOURCE,
  String.raw`(?<![\p{L}\p{N}_@.])(?:[\p{L}\p{N}-]+\.)+[a-z]{2,}\b(?:\/[^\s${CJK_CHARACTERS}]*)?`,
].join('|'), 'gu')
const HASHTAG_PATTERN = /(?<![\p{L}\p{N}_])#([\p{L}\p{N}_]+)/gu
const LATIN_WORD_PATTERN = /[\p{scx=Latin}\p{M}\p{N}_'’-]*\p{scx=Latin}[\p{scx=Latin}\p{M}\p{N}_'’-]*/gu
const NON_LATIN_LETTER_PATTERN = /[^\P{L}\p{scx=Latin}]/gu
const HAS_NON_LATIN_LETTER_PATTERN = new RegExp(NON_LATIN_LETTER_PATTERN.source, 'u')

/**
 * The words of text to detect its language from. Hashtags often hold most of
 * the words of a short Latin title, without which eld can take German for
 * Catalan, but hashtags in another script than the text would outweigh it.
 * @param {string} text
 * @returns {string}
 */
function getDetectedText(text) {
  const withoutLinks = text.replaceAll(IGNORED_FOR_DETECTION_PATTERN, ' ')
  const withoutHashtags = withoutLinks.replaceAll(HASHTAG_PATTERN, ' ')
  if (HAS_NON_LATIN_LETTER_PATTERN.test(withoutHashtags)) return withoutHashtags

  return withoutLinks.replaceAll(HASHTAG_PATTERN, (_, word) => HAS_NON_LATIN_LETTER_PATTERN.test(word) ? ' ' : ` ${word} `)
}

// About a short sentence in Korean, so that a single foreign word in an
// English comment doesn't offer a translation.
const MIN_NON_LATIN_LETTERS = 12

// Languages included in eld's medium (M60) detector. Keeping the list
// here lets Settings offer only languages that comment detection can identify.
export const COMMENT_TRANSLATION_LANGUAGE_CODES = Object.freeze([
  'am', 'ar', 'az', 'be', 'bg', 'bn', 'ca', 'cs', 'da', 'de',
  'el', 'en', 'es', 'et', 'eu', 'fa', 'fi', 'fr', 'gu', 'he',
  'hi', 'hr', 'hu', 'hy', 'is', 'it', 'ja', 'ka', 'kn', 'ko',
  'ku', 'lo', 'lt', 'lv', 'ml', 'mr', 'ms', 'nl', 'no', 'or',
  'pa', 'pl', 'pt', 'ro', 'ru', 'sk', 'sl', 'sq', 'sr', 'sv',
  'ta', 'te', 'th', 'tl', 'tr', 'uk', 'ur', 'vi', 'yo', 'zh'
])

const COMMENT_TRANSLATION_LANGUAGE_CODE_SET = new Set(COMMENT_TRANSLATION_LANGUAGE_CODES)

/**
 * Normalize app locales and saved preferences to the codes used by eld.
 * @param {unknown} language
 * @returns {string}
 */
export function normalizeCommentTranslationLanguageCode(language) {
  if (typeof language !== 'string' || language === '') {
    return ''
  }

  const baseLanguage = language.split('-')[0]
  if (baseLanguage === 'nb' || baseLanguage === 'nn') {
    return 'no'
  }
  if (baseLanguage === 'fil') {
    return 'tl'
  }

  return baseLanguage
}

/**
 * Whether text is clearly in a language outside `readableLanguages`. Short
 * titles rarely reach eld's reliability threshold, so this only requires the
 * detected language to beat every readable one by a margin.
 * @param {import('eld')} detector
 * @param {string} text
 * @param {string[]} readableLanguages
 * @returns {boolean}
 */
export function detectUnreadableText(detector, text, readableLanguages) {
  const detectedText = getDetectedText(text)
  if (!detectedText.trim()) return false

  const result = detector.detect(detectedText)
  const readable = new Set(readableLanguages.map(normalizeCommentTranslationLanguageCode))
  if (!result.language || readable.has(result.language)) return false

  const scores = result.getScores()
  const bestReadableScore = Math.max(0, ...[...readable].map(language => scores[language] ?? 0))
  return scores[result.language] - bestReadableScore >= MIN_READABLE_SCORE_MARGIN
}

/**
 * @param {import('eld')} detector
 * @param {string} text
 * @param {string} targetLanguage
 * @param {string[]} ignoredLanguages
 * @returns {boolean}
 */
export function detectCommentTranslationAvailability(
  detector,
  text,
  targetLanguage,
  ignoredLanguages
) {
  if (!text.trim() || !targetLanguage) {
    return false
  }

  const normalizedTarget = normalizeCommentTranslationLanguageCode(targetLanguage)
  if (!COMMENT_TRANSLATION_LANGUAGE_CODE_SET.has(normalizedTarget)) {
    return false
  }

  const normalizedIgnoredLanguages = new Set(
    ignoredLanguages.map(normalizeCommentTranslationLanguageCode)
  )
  const offersTranslation = (detectedText) => {
    const result = detector.detect(detectedText)
    if (
      !result.language ||
      !result.isReliable(MIN_RELIABILITY_RATIO) ||
      result.language === normalizedTarget ||
      normalizedIgnoredLanguages.has(result.language)
    ) {
      return false
    }

    const scores = result.getScores()
    const score = scores[result.language]
    return score - (scores[normalizedTarget] ?? 0) >= MIN_LANGUAGE_SCORE_MARGIN &&
      // Short text in an ignored language often scores almost as high in a related one
      [...normalizedIgnoredLanguages].every(language => score - (scores[language] ?? 0) >= MIN_READABLE_SCORE_MARGIN)
  }

  const detectedText = getDetectedText(text)
  if (offersTranslation(detectedText)) {
    return true
  }

  // Latin labels, names and brands can outweigh the actual text, such as a
  // Korean description with a list of social media links.
  const nonLatinText = detectedText.replaceAll(LATIN_WORD_PATTERN, ' ')
  if (
    nonLatinText !== detectedText &&
    (nonLatinText.match(NON_LATIN_LETTER_PATTERN)?.length ?? 0) >= MIN_NON_LATIN_LETTERS &&
    offersTranslation(nonLatinText)
  ) {
    return true
  }

  return isInScriptOfNoLanguage(detectedText, [normalizedTarget, ...normalizedIgnoredLanguages])
}

/**
 * The most likely language of text, to choose the models that translate it
 * on the device. Like translation offers, this prefers the non-Latin part of
 * text whose Latin words are only labels, names and links.
 * @param {import('eld')} detector
 * @param {string} text
 * @param {string} [likelyLanguage] the language the text is probably in, such as the spoken language of the video it is about
 * @returns {string} an eld language code, or an empty string when there are no words
 */
export function detectTextLanguage(detector, text, likelyLanguage) {
  const detectedText = getDetectedText(text)
  if (!detectedText.trim()) return ''

  const nonLatinText = detectedText.replaceAll(LATIN_WORD_PATTERN, ' ')
  if (nonLatinText !== detectedText && (nonLatinText.match(NON_LATIN_LETTER_PATTERN)?.length ?? 0) >= MIN_NON_LATIN_LETTERS) {
    const result = detector.detect(nonLatinText)
    if (result.language && result.isReliable(MIN_RELIABILITY_RATIO)) return preferLikelyLanguage(result, likelyLanguage)
  }
  return preferLikelyLanguage(detector.detect(detectedText), likelyLanguage)
}

/**
 * Short text often scores almost as high in a related language, such as
 * German in Finnish or Danish, which the likely language settles.
 * @param {ReturnType<import('eld')['detect']>} result
 * @param {string} [likelyLanguage]
 * @returns {string}
 */
function preferLikelyLanguage(result, likelyLanguage) {
  const likely = normalizeCommentTranslationLanguageCode(likelyLanguage)
  if (!result.language || !COMMENT_TRANSLATION_LANGUAGE_CODE_SET.has(likely) || likely === result.language) return result.language || ''

  const scores = result.getScores()
  return scores[result.language] - (scores[likely] ?? 0) < MIN_LIKELY_LANGUAGE_SCORE_MARGIN ? likely : result.language
}

// The scripts each language is written in, apart from Latin, which every
// language that is not listed uses. Languages with several scripts, such as
// Punjabi in Shahmukhi or Iranian Azerbaijani, list all of them.
const LANGUAGE_SCRIPTS = {
  am: ['Ethiopic'],
  az: ['Latin', 'Arabic'],
  ar: ['Arabic'],
  be: ['Cyrillic'],
  bg: ['Cyrillic'],
  bn: ['Bengali'],
  el: ['Greek'],
  fa: ['Arabic'],
  gu: ['Gujarati'],
  he: ['Hebrew'],
  hi: ['Devanagari'],
  hy: ['Armenian'],
  ja: ['Han', 'Hiragana', 'Katakana'],
  ka: ['Georgian'],
  kn: ['Kannada'],
  ko: ['Hangul', 'Han'],
  ku: ['Latin', 'Arabic'],
  lo: ['Lao'],
  ml: ['Malayalam'],
  mr: ['Devanagari'],
  or: ['Oriya'],
  pa: ['Gurmukhi', 'Arabic'],
  ru: ['Cyrillic'],
  sr: ['Cyrillic', 'Latin'],
  ta: ['Tamil'],
  te: ['Telugu'],
  th: ['Thai'],
  uk: ['Cyrillic'],
  ur: ['Arabic'],
  zh: ['Han'],
}
const SCRIPTS = [...new Set(['Latin', ...Object.values(LANGUAGE_SCRIPTS).flat()])]
  .map(script => ({ script, pattern: new RegExp(String.raw`^\p{sc=${script}}$`, 'u') }))
const LETTER_PATTERN = /\p{L}/gu
// Fewer letters, such as "ok", are rarely worth a translation. A CJK
// character is a word on its own.
const MIN_SCRIPT_LETTERS = 3
const MIN_CJK_SCRIPT_LETTERS = 2
const CJK_SCRIPTS = new Set(['Han', 'Hiragana', 'Katakana', 'Hangul'])

/**
 * Whether all letters of text are in a script that none of these languages
 * use, such as a reply too short for detection, like "Awesome!", for a
 * Russian reader. Such text is certainly in none of them.
 * @param {string} text
 * @param {string[]} languages
 * @returns {boolean}
 */
function isInScriptOfNoLanguage(text, languages) {
  const letters = text.match(LETTER_PATTERN) ?? []
  const scripts = new Set()
  for (const letter of letters) {
    const script = SCRIPTS.find(({ pattern }) => pattern.test(letter))?.script
    // Letters of other scripts could belong to any language
    if (script === undefined) return false
    scripts.add(script)
  }
  const minimum = [...scripts].every(script => CJK_SCRIPTS.has(script)) ? MIN_CJK_SCRIPT_LETTERS : MIN_SCRIPT_LETTERS
  if (letters.length < minimum) return false

  const usedScripts = new Set(languages.flatMap(language => LANGUAGE_SCRIPTS[language] ?? ['Latin']))
  return [...scripts].every(script => !usedScripts.has(script))
}
