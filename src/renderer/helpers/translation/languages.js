// @ts-check

/**
 * The languages that Mozilla's models translate between, through English.
 * Messages one sends can be translated into these with either service.
 */
export const MODEL_LANGUAGES = Object.freeze([
  'af', 'ar', 'az', 'be', 'bg', 'bn', 'bs', 'ca', 'cs', 'da', 'de', 'el', 'en', 'es', 'et',
  'eu', 'fa', 'fi', 'fr', 'gl', 'gu', 'he', 'hi', 'hr', 'hu', 'id', 'is', 'it', 'ja', 'kn',
  'ko', 'lt', 'lv', 'ml', 'mr', 'ms', 'nb', 'nl', 'pl', 'pt', 'ro', 'ru', 'sk', 'sl', 'sq',
  'sr', 'sv', 'ta', 'te', 'th', 'tl', 'tr', 'ug', 'uk', 'ur', 'vi', 'zh-Hans', 'zh-Hant'
])

// Common characters that Simplified and Traditional Chinese write differently, in matching order.
const SIMPLIFIED_CHARACTERS = '们这个说时来会对为国学发过还没么样经东见长话让开关问间动体点实现进从头亲机爱欢乐车电视频买卖钱觉读书写听语认识应该谁后边号员门题业务产华议'
const TRADITIONAL_CHARACTERS = '們這個說時來會對為國學發過還沒麼樣經東見長話讓開關問間動體點實現進從頭親機愛歡樂車電視頻買賣錢覺讀書寫聽語認識應該誰後邊號員門題業務產華議'
const SIMPLIFIED_SET = new Set(SIMPLIFIED_CHARACTERS)
const TRADITIONAL_SET = new Set(TRADITIONAL_CHARACTERS)

/**
 * Whether Chinese text is written in Traditional characters. Language
 * detection only tells that text is Chinese, while each script has its own models.
 * @param {string} text
 * @returns {boolean}
 */
export function isTraditionalChinese(text) {
  let simplified = 0
  let traditional = 0
  for (const character of text) {
    if (SIMPLIFIED_SET.has(character)) simplified++
    else if (TRADITIONAL_SET.has(character)) traditional++
  }
  return traditional > simplified
}

/**
 * Maps a language code, such as an app locale, a YouTube caption language or
 * a detected language, to the code of the on-device translation models.
 * @param {string} language
 * @param {string} [text] Chinese text, to tell its script from when the code doesn't
 * @returns {string} an empty string when there is no language
 */
export function toModelLanguage(language, text = '') {
  if (typeof language !== 'string' || language === '') return ''

  const [base, ...subtags] = language.replace('_', '-').split('-')
  const lowerBase = base.toLowerCase()
  if (lowerBase === 'zh') {
    // A script, as in `zh-Hans-TW`, says more than a region.
    if (subtags.some(subtag => /^hant$/i.test(subtag))) return 'zh-Hant'
    if (subtags.some(subtag => /^hans$/i.test(subtag))) return 'zh-Hans'
    if (subtags.some(subtag => /^(?:tw|hk|mo)$/i.test(subtag))) return 'zh-Hant'
    if (subtags.some(subtag => /^(?:cn|sg)$/i.test(subtag))) return 'zh-Hans'
    return isTraditionalChinese(text) ? 'zh-Hant' : 'zh-Hans'
  }
  switch (lowerBase) {
    // Norwegian has Bokmål models, which Nynorsk readers understand too.
    case 'no':
    case 'nn':
      return 'nb'
    case 'fil':
      return 'tl'
    case 'iw':
      return 'he'
    case 'in':
      return 'id'
    default:
      return lowerBase
  }
}

/**
 * The model directions that translate between two languages. Models exist
 * between English and each other language, so other pairs pivot through English.
 * @param {string} sourceLanguage
 * @param {string} targetLanguage
 * @returns {[string, string][]}
 */
export function getTranslationSteps(sourceLanguage, targetLanguage) {
  if (sourceLanguage === targetLanguage) return []
  if (sourceLanguage === 'en' || targetLanguage === 'en') return [[sourceLanguage, targetLanguage]]
  return [[sourceLanguage, 'en'], ['en', targetLanguage]]
}
