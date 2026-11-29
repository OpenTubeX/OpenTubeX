/** The `hl` codes of the languages YouTube offers, in the order of its language picker */
export const YOUTUBE_CONTENT_LANGUAGES = [
  'af', 'az', 'id', 'ms', 'bs', 'ca', 'cs', 'da', 'de', 'et', 'en-IN', 'en-GB', 'en', 'es', 'es-419', 'es-US',
  'eu', 'fil', 'fr', 'fr-CA', 'gl', 'hr', 'zu', 'is', 'it', 'sw', 'lv', 'lt', 'hu', 'nl', 'no', 'uz', 'pl',
  'pt-PT', 'pt', 'ro', 'sq', 'sk', 'sl', 'sr-Latn', 'fi', 'sv', 'vi', 'tr', 'be', 'bg', 'ky', 'kk', 'mk', 'mn',
  'ru', 'sr', 'uk', 'el', 'hy', 'iw', 'ur', 'ar', 'fa', 'ne', 'mr', 'hi', 'as', 'bn', 'pa', 'gu', 'or', 'ta',
  'te', 'kn', 'ml', 'si', 'th', 'lo', 'my', 'ka', 'am', 'km', 'zh-CN', 'zh-TW', 'zh-HK', 'ja', 'ko'
]

/** Languages whose YouTube code differs from the BCP 47 one */
const YOUTUBE_LANGUAGE_ALIASES = { he: 'iw', nb: 'no', nn: 'no' }

/**
 * @param {string} setting the `contentLanguage` setting, `app` or a YouTube `hl` code
 * @param {string} appLocale the app's display language, such as `de-DE`
 * @returns {string} the YouTube `hl` code, English when YouTube doesn't offer the language
 */
export function resolveContentLanguage(setting, appLocale) {
  if (setting !== 'app') {
    return YOUTUBE_CONTENT_LANGUAGES.includes(setting) ? setting : 'en'
  }

  let locale
  try {
    locale = new Intl.Locale(appLocale)
  } catch {
    return 'en'
  }

  const language = YOUTUBE_LANGUAGE_ALIASES[locale.language] ?? locale.language
  const candidates = [
    locale.region && `${language}-${locale.region}`,
    locale.script && `${language}-${locale.script}`,
    // Latin American Spanish
    language === 'es' && locale.region && locale.region !== 'ES' && 'es-419',
    language
  ]
  return candidates.find(candidate => candidate && YOUTUBE_CONTENT_LANGUAGES.includes(candidate)) ?? 'en'
}

/**
 * @param {string} language a YouTube `hl` code
 * @returns {string} the BCP 47 tag, for `Intl.DisplayNames`
 */
export function getContentLanguageTag(language) {
  return { iw: 'he', no: 'nb' }[language] ?? language
}
