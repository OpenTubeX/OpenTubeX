import { getContentLanguageTag } from './content-language.js'
import { PREMIERE_LABELS } from './youtube-premiere-labels.js'

/** The language YouTube writes its text in, as a YouTube `hl` code */
let youTubeTextLanguage = 'en'

/**
 * Sets the language that relative dates and counts from YouTube are parsed in.
 * English text is still recognized, as some requests and cached data use it.
 * @param {string} language a YouTube `hl` code
 */
export function setYouTubeTextLanguage(language) {
  youTubeTextLanguage = language
}

/** @returns {string} the YouTube `hl` code set with `setYouTubeTextLanguage` */
export function getYouTubeTextLanguage() {
  return youTubeTextLanguage
}

/**
 * Parses text in a language, then restores the previous one
 * @template T
 * @param {string} language a YouTube `hl` code
 * @param {() => T} parse a synchronous parser
 * @returns {T}
 */
export function withYouTubeTextLanguage(language, parse) {
  const previous = youTubeTextLanguage
  youTubeTextLanguage = language
  try {
    return parse()
  } finally {
    youTubeTextLanguage = previous
  }
}

/** @type {WeakMap<object, string>} */
const requestLanguages = new WeakMap()

/**
 * Remembers the language of a response that keeps its session private, such as comments
 * @template {object} T
 * @param {T} response
 * @param {string | undefined} language a YouTube `hl` code
 * @returns {T}
 */
export function setRequestLanguage(response, language) {
  if (language) requestLanguages.set(response, language)
  return response
}

/**
 * @param {{ session?: { lang: string }, actions?: { session: { lang: string } } | null } | null | undefined} source
 *   the Innertube instance that sent the request, a response that keeps its session, such as a channel page,
 *   or a response passed to `setRequestLanguage`
 * @returns {string | undefined} the YouTube `hl` code the request used
 */
export function getRequestLanguage(source) {
  return (source && requestLanguages.get(source)) ?? source?.session?.lang ?? source?.actions?.session?.lang
}

/**
 * Parses a response in the language it was requested in. Parsers otherwise expect the content language,
 * which can change while a response loads.
 * @template T
 * @param {Parameters<typeof getRequestLanguage>[0]} source see `getRequestLanguage`
 * @param {() => T} parse a synchronous parser
 * @returns {T}
 */
export function parseInRequestLanguage(source, parse) {
  const language = getRequestLanguage(source)
  return language ? withYouTubeTextLanguage(language, parse) : parse()
}

/**
 * @param {string} language a YouTube `hl` code
 * @returns {string | null} the Intl locale, or `null` when Intl doesn't support it
 */
function getIntlLocale(language) {
  if (intlLocales.has(language)) return intlLocales.get(language)

  const locale = getContentLanguageTag(language)
  let supported
  try {
    supported = Intl.NumberFormat.supportedLocalesOf(locale).length > 0 ? locale : null
  } catch {
    supported = null
  }
  intlLocales.set(language, supported)
  return supported
}

/** @type {Map<string, string | null>} */
const intlLocales = new Map()

const NUMBERING_SYSTEMS = ['arab', 'arabext', 'beng', 'deva', 'gujr', 'guru', 'khmr', 'knda', 'laoo', 'mlym', 'mymr', 'orya', 'telu', 'thai', 'tibt']

/** @type {Map<string, string> | undefined} */
let nativeDigits
/** @type {Map<string, string>} */
const normalizedTexts = new Map()
const ASCII_TEXT_REGEX = /^[\x20-\x7E]*$/

function getNativeDigits() {
  if (!nativeDigits) {
    nativeDigits = new Map()
    for (const numberingSystem of NUMBERING_SYSTEMS) {
      const format = new Intl.NumberFormat('en', { numberingSystem })
      for (let digit = 0; digit < 10; digit++) {
        nativeDigits.set(format.format(digit), String(digit))
      }
    }
  }
  return nativeDigits
}

/**
 * Lowercases text and replaces native digits and unusual spaces,
 * so that it can be compared with the patterns built from Intl.
 * @param {string} text
 */
export function normalizeYouTubeText(text) {
  let normalized = normalizedTexts.get(text)
  if (normalized !== undefined) return normalized

  // Printable ASCII, such as most English texts, has no native digits, marks
  // or unusual spaces, and NFKC leaves it unchanged.
  if (ASCII_TEXT_REGEX.test(text)) {
    normalized = text.trim().toLowerCase().replaceAll(/ +/g, ' ')
  } else {
    normalized = text.normalize('NFKC')
      .replaceAll(/[^\d\P{Nd}]/gu, digit => getNativeDigits().get(digit) ?? digit)
      .replaceAll(/[\p{Zs}\s]+/gu, ' ')
      // Bidirectional marks, such as Hebrew's after compact numbers
      .replaceAll(/[\u200E\u200F\u061C]/g, '')
      // Arabic decimal and group separators
      .replaceAll('\u066B', '.')
      .replaceAll('\u066C', ',')
      .toLowerCase()
      .trim()
  }

  // Feeds repeat the same few texts, such as "vor 3 Tagen"
  if (normalizedTexts.size >= 2000) normalizedTexts.clear()
  normalizedTexts.set(text, normalized)
  return normalized
}

/** @param {string} text */
function escapeRegExp(text) {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&').replaceAll(' ', '\\s*')
}

/** Scripts of alphabets, whose abbreviations end with their word */
const WORD_END_SCRIPTS = /[\p{scx=Latin}\p{scx=Cyrillic}\p{scx=Greek}\p{scx=Armenian}\p{scx=Georgian}\p{scx=Hebrew}\p{scx=Arabic}]$/u
const LETTER_OR_MARK = /[\p{L}\p{M}]/u

/**
 * Matches `(?<![\p{L}\p{M}])` without compiling per-pattern Unicode lookbehinds.
 * @param {string} text
 * @param {number} index
 */
function hasLeadingWordChar(text, index) {
  if (index <= 0) return false
  const code = text.charCodeAt(index - 1)
  if (code >= 0xDC00 && code <= 0xDFFF && index >= 2) {
    const lead = text.charCodeAt(index - 2)
    if (lead >= 0xD800 && lead <= 0xDBFF) {
      return LETTER_OR_MARK.test(text.slice(index - 2, index))
    }
  }
  return LETTER_OR_MARK.test(text[index - 1])
}

/**
 * Matches `(?![\p{L}\p{M}])` without compiling per-pattern Unicode lookaheads.
 * @param {string} text
 * @param {number} index
 */
function hasTrailingWordChar(text, index) {
  if (index >= text.length) return false
  const code = text.charCodeAt(index)
  if (code >= 0xD800 && code <= 0xDBFF && index + 1 < text.length) {
    const trail = text.charCodeAt(index + 1)
    if (trail >= 0xDC00 && trail <= 0xDFFF) {
      return LETTER_OR_MARK.test(text.slice(index, index + 2))
    }
  }
  return LETTER_OR_MARK.test(text[index])
}

/**
 * Finds the first match of a global regex whose boundaries obey Unicode word checks.
 * @param {string} text
 * @param {RegExp} regex
 * @param {boolean} checkStart
 * @param {boolean} checkEnd
 * @returns {RegExpExecArray | null}
 */
function execWithWordBoundary(text, regex, checkStart, checkEnd) {
  regex.lastIndex = 0
  let match
  while ((match = regex.exec(text)) !== null) {
    const start = match.index
    const end = start + match[0].length
    if ((!checkStart || !hasLeadingWordChar(text, start)) && (!checkEnd || !hasTrailingWordChar(text, end))) {
      return match
    }
    regex.lastIndex = match[0].length === 0 ? start + 1 : start + 1
  }
  return null
}

const RELATIVE_TIME_UNITS = {
  second: 1000,
  minute: 60000,
  hour: 3600000,
  day: 86400000,
  week: 604800000,
  // 30 day month being used
  month: 2592000000,
  year: 31556952000
}

/** Abbreviations YouTube uses where Intl spells the time unit out */
const YOUTUBE_TIME_UNITS = {
  // YouTube writes "əvvəl" where Intl writes "öncə", and abbreviates some units
  az: { 'st əvvəl': 'hour', 'gün əvvəl': 'day', 'hft əvvəl': 'week', 'ay əvvəl': 'month', 'il əvvəl': 'year' }
}

/** Covers every plural category in every locale */
const PLURAL_SAMPLES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 20, 21, 22, 23, 25, 100, 101, 102, 103, 105, 111, 1000]

/**
 * `loose` patterns only match the time unit, so they also match counts such as "12M views"
 * @typedef {{
 *   plainSource: string,
 *   unicodeSource: string,
 *   plainRegex: RegExp | null,
 *   checkStart: boolean,
 *   checkEnd: boolean,
 *   duration: number,
 *   fixedAmount?: number,
 *   loose?: boolean
 * }} RelativeTimePattern
 * @type {Map<string, RelativeTimePattern[]>}
 */
const relativeTimePatterns = new Map()
/** @type {Map<string, { patterns: RelativeTimePattern[], anyPattern: RegExp, hasFixedAmount: boolean }>} */
const relativeTimeAnyPatterns = new Map()
/** @type {Map<string, number | null>} */
const relativeTimeResults = new Map()

/** @type {Map<string, number[]>} */
const localePluralSamples = new Map()

/**
 * Picks one representative sample per Intl.PluralRules category for `locale`
 * (always keeping 1 and 2 for languages that spell out singular/dual forms),
 * cutting cold-start `formatToParts` calls from 567 down to ~42-84.
 * @param {string} locale
 * @returns {number[]}
 */
function getPluralSamples(locale) {
  let samples = localePluralSamples.get(locale)
  if (samples) return samples
  const rules = new Intl.PluralRules(locale)
  const seen = new Set()
  samples = []
  for (const amount of PLURAL_SAMPLES) {
    const category = rules.select(amount)
    if (amount <= 2 || !seen.has(category)) {
      seen.add(category)
      samples.push(amount)
    }
  }
  localePluralSamples.set(locale, samples)
  return samples
}

/**
 * Builds patterns such as "vor (\d+) tagen" from Intl's relative times.
 * Patterns with more text come first, so that "(\d+) min" doesn't match "(\d+) mo".
 * @param {string} locale
 * @returns {RelativeTimePattern[]}
 */
function getRelativeTimePatterns(locale) {
  let patterns = relativeTimePatterns.get(locale)
  if (patterns) return patterns

  /**
   * Maps templates to their time span, leaving out templates that more than one time span uses
   * @returns {{ add: (key: string, value: { duration: number, fixedAmount?: number }) => void, entries: () => [string, { duration: number, fixedAmount?: number }][] }}
   */
  const createTemplates = () => {
    const templates = new Map()
    const ambiguous = new Set()
    return {
      add: (key, value) => {
        const existing = templates.get(key)
        if (existing && (existing.duration !== value.duration || existing.fixedAmount !== value.fixedAmount)) {
          ambiguous.add(key)
        } else {
          templates.set(key, value)
        }
      },
      entries: () => [...templates].filter(([key]) => !ambiguous.has(key)).sort(([a], [b]) => b.length - a.length)
    }
  }
  const templates = createTemplates()
  // Only the word next to the number, for YouTube's wording that differs from Intl's,
  // such as Azerbaijani "6 ay əvvəl" instead of "6 ay öncə"
  const unitWords = createTemplates()
  const samples = getPluralSamples(locale)

  for (const style of ['long', 'short', 'narrow']) {
    const format = new Intl.RelativeTimeFormat(locale, { numeric: 'always', style, numberingSystem: 'latn' })
    for (const [unit, duration] of Object.entries(RELATIVE_TIME_UNITS)) {
      for (const amount of samples) {
        const parts = format.formatToParts(-amount, unit)
        const first = parts.findIndex(part => part.type !== 'literal')
        if (first === -1) {
          // Some languages spell out one, such as Arabic's "قبل ساعة واحدة"
          templates.add(normalizeYouTubeText(parts.map(part => part.value).join('')), { duration, fixedAmount: amount })
          continue
        }
        const last = parts.findLastIndex(part => part.type !== 'literal')
        const before = normalizeYouTubeText(parts.slice(0, first).map(part => part.value).join(''))
        const after = normalizeYouTubeText(parts.slice(last + 1).map(part => part.value).join(''))
        if (before || after) {
          templates.add(`${before}\u0000${after}`, { duration })
        }
        if (before) {
          unitWords.add(`${before.split(' ').at(-1)}\u0000`, { duration })
        }
        if (after) {
          unitWords.add(`\u0000${after.split(' ')[0]}`, { duration })
        }
      }
    }
  }

  for (const [phrase, unit] of Object.entries(YOUTUBE_TIME_UNITS[locale] ?? {})) {
    templates.add(`\u0000${phrase}`, { duration: RELATIVE_TIME_UNITS[unit] })
  }

  patterns = [
    ...templates.entries(),
    ...unitWords.entries().map(([key, value]) => [key, { ...value, loose: true }])
  ]
    .map(([key, value]) => {
      if (value.fixedAmount !== undefined) {
        const source = escapeRegExp(key)
        return {
          plainSource: source,
          unicodeSource: source,
          plainRegex: null,
          checkStart: false,
          checkEnd: false,
          ...value
        }
      }
      const [before, after] = key.split('\u0000')
      // A word that the time unit is only the start of, such as "m" in "mo", must not match
      const checkStart = WORD_END_SCRIPTS.test(before[0] ?? '')
      const checkEnd = WORD_END_SCRIPTS.test(after)
      const plainSource = `${escapeRegExp(before)}\\s*(\\d+)\\s*${escapeRegExp(after)}`
      const start = checkStart ? '(?<![\\p{L}\\p{M}])' : ''
      const end = checkEnd ? '(?![\\p{L}\\p{M}])' : ''
      return {
        plainSource,
        unicodeSource: `${start}${plainSource}${end}`,
        plainRegex: null,
        checkStart,
        checkEnd,
        ...value
      }
    })

  relativeTimePatterns.set(locale, patterns)
  return patterns
}

/**
 * @param {string} text normalized text
 * @param {string} locale
 * @param {boolean} loose also match the time unit alone, for text known to be a relative time
 * @returns {number | null} the time span in milliseconds
 */
function parseRelativeTime(text, locale, loose) {
  const key = `${locale}\u0000${loose}\u0000${text}`
  if (relativeTimeResults.has(key)) return relativeTimeResults.get(key)

  const hasDigit = /\d/.test(text)
  if (!hasDigit && locale === 'en') {
    if (relativeTimeResults.size >= 1000) relativeTimeResults.clear()
    relativeTimeResults.set(key, null)
    return null
  }

  let result = null
  const groupKey = `${locale}\u0000${loose}`
  let group = relativeTimeAnyPatterns.get(groupKey)
  if (!group) {
    const patterns = getRelativeTimePatterns(locale).filter(pattern => loose || !pattern.loose)
    const anyPattern = new RegExp(patterns.map(({ plainSource }) => `(?:${plainSource})`).join('|'))
    const hasFixedAmount = patterns.some(pattern => pattern.fixedAmount !== undefined)
    group = { patterns, anyPattern, hasFixedAmount }
    relativeTimeAnyPatterns.set(groupKey, group)
  }

  if ((hasDigit || group.hasFixedAmount) && group.anyPattern.test(text)) {
    for (const pattern of group.patterns) {
      if (!hasDigit && pattern.fixedAmount === undefined) continue
      pattern.plainRegex ??= new RegExp(pattern.plainSource, 'g')
      const match = execWithWordBoundary(text, pattern.plainRegex, pattern.checkStart, pattern.checkEnd)
      if (match) {
        result = (pattern.fixedAmount ?? parseInt(match[1])) * pattern.duration
        break
      }
    }
  }

  // Feeds repeat the same few texts, such as "vor 3 Tagen"
  if (relativeTimeResults.size >= 1000) relativeTimeResults.clear()
  relativeTimeResults.set(key, result)
  return result
}

/**
 * The relative time patterns of a language, for parsers without Intl, such as Android's
 * native background refreshes. They match text normalized like `normalizeYouTubeText` does.
 * @param {string} language a YouTube `hl` code
 * @returns {{ pattern: string, seconds: number, amount?: number, loose?: boolean }[]} none for English, which those parsers know
 */
export function getRelativeTimePatternSources(language) {
  const locale = language === 'en' ? null : getIntlLocale(language)
  if (!locale) return []
  return getRelativeTimePatterns(locale).map(({ unicodeSource, duration, fixedAmount, loose }) => ({
    pattern: unicodeSource,
    seconds: duration / 1000,
    ...(fixedAmount !== undefined ? { amount: fixedAmount } : {}),
    ...(loose ? { loose: true } : {})
  }))
}

/**
 * Parses relative times such as "vor 3 Tagen" in the language set with `setYouTubeTextLanguage`.
 * English ones are left to the caller, which also accepts YouTube's abbreviations.
 * @param {string} text
 * @returns {number | null} the time span in milliseconds
 */
export function parseRelativeTimeSpan(text) {
  const locale = youTubeTextLanguage === 'en' ? null : getIntlLocale(youTubeTextLanguage)
  return locale ? parseRelativeTime(normalizeYouTubeText(text), locale, true) : null
}

/** Lakh and crore, which YouTube uses where Intl uses thousands and millions */
const INDIAN_ABBREVIATIONS = {
  kn: { ಲಕ್ಷ: 5, ಕೋಟಿ: 7 },
  ml: { ലക്ഷം: 5, കോടി: 7 },
  ta: { லட்சம்: 5, கோடி: 7 },
  te: { లక్ష: 5, లక్షలు: 5, కోటి: 7, కోట్లు: 7 }
}

/**
 * @typedef {{ regex: RegExp, checkStart: boolean, checkEnd: boolean, exponent: number }} CompactNumberPattern
 * @type {Map<string, { patterns: CompactNumberPattern[], decimal: string }>}
 */
const compactNumberPatterns = new Map()

/**
 * Builds patterns such as "(\d+(?:[.,]\d+)?) mio\." from Intl's compact numbers.
 * Longer abbreviations come first, so that "(\d+) m" doesn't match "(\d+) mio.".
 * @param {string} locale
 */
function getCompactNumberPatterns(locale) {
  let entry = compactNumberPatterns.get(locale)
  if (entry) return entry

  /** @type {Map<string, number>} */
  const abbreviations = new Map()
  for (const compactDisplay of ['short', 'long']) {
    const format = new Intl.NumberFormat(locale, { notation: 'compact', compactDisplay, numberingSystem: 'latn' })
    // Several leading digits, for plural forms such as Arabic "1 ألف" and "3 آلاف"
    for (let power = 3; power <= 15; power++) {
      for (const leading of [1, 2, 3, 5]) {
        const value = leading * 10 ** power
        const parts = format.formatToParts(value)
        const index = parts.findIndex(part => part.type === 'compact')
        if (index === -1) continue
        const integer = parts.filter(part => part.type === 'integer').map(part => part.value).join('')
        const abbreviation = normalizeYouTubeText(parts[index].value)
        const key = `${index < parts.findIndex(part => part.type === 'integer') ? 'before' : 'after'}\u0000${abbreviation}`
        if (!abbreviations.has(key)) {
          abbreviations.set(key, Math.round(Math.log10(value / Number(integer))))
        }
      }
    }
  }

  for (const [abbreviation, exponent] of Object.entries(INDIAN_ABBREVIATIONS[locale] ?? {})) {
    abbreviations.set(`after\u0000${abbreviation}`, exponent)
  }

  const number = '(\\d+(?:[.,]\\d+)?)'
  const patterns = [...abbreviations]
    .sort(([a], [b]) => b.length - a.length)
    .map(([key, exponent]) => {
      const [position, abbreviation] = key.split('\u0000')
      // Alphabets need a word end, so that "k" doesn't match "kommentare". Other scripts can
      // continue the word, such as Bengali "হাটি", or don't use spaces, such as Japanese "万回".
      const checkStart = position === 'before' && WORD_END_SCRIPTS.test(abbreviation[0] ?? '')
      const checkEnd = position !== 'before' && WORD_END_SCRIPTS.test(abbreviation)
      const source = position === 'before'
        ? `${escapeRegExp(abbreviation)}\\s*${number}`
        : `${number}\\s*${escapeRegExp(abbreviation)}`
      return { regex: new RegExp(source, 'g'), checkStart, checkEnd, exponent }
    })

  const decimal = new Intl.NumberFormat(locale, { numberingSystem: 'latn' }).formatToParts(1.5)
    .find(part => part.type === 'decimal')?.value ?? '.'

  entry = { patterns, decimal }
  compactNumberPatterns.set(locale, entry)
  return entry
}

/** @type {Map<string, number | null>} */
const compactNumberResults = new Map()
const COMPACT_NUMBER_CACHE_LIMIT = 512

/**
 * Parses abbreviated counts such as "1.2M", "1,2 Mio." or "16万",
 * in English or the language set with `setYouTubeTextLanguage`.
 * @param {string} text
 * @returns {number | null} `null` when the text has no abbreviated count
 */
export function parseCompactNumber(text) {
  if (typeof text !== 'string' || text.length === 0) return null
  const cacheKey = `${youTubeTextLanguage}\u0000${text}`
  const cached = compactNumberResults.get(cacheKey)
  if (cached !== undefined) return cached

  const normalized = normalizeYouTubeText(text)
  const locales = [youTubeTextLanguage === 'en' ? null : getIntlLocale(youTubeTextLanguage), 'en'].filter(locale => locale !== null)

  // English abbreviations, such as Spanish "7,9 K", still use the language's decimal separator
  const { decimal } = getCompactNumberPatterns(locales[0])
  let result = null
  for (const locale of locales) {
    const { patterns } = getCompactNumberPatterns(locale)
    for (const { regex, checkStart, checkEnd, exponent } of patterns) {
      const match = execWithWordBoundary(normalized, regex, checkStart, checkEnd)
      if (!match) continue

      const [integer, fraction = ''] = match[1].split(/[.,]/)
      // A separator that isn't the decimal one groups digits, as in "1.234 Mio.", which leaves three
      // digits after it. English counts, such as "1.2K" from Invidious, keep their decimal point.
      const isFraction = fraction !== '' && (match[1][integer.length] === decimal || fraction.length !== 3)
      const digits = isFraction ? integer + fraction : match[1].replaceAll(/\D/g, '')
      const scale = exponent - (isFraction ? fraction.length : 0)
      result = scale >= 0 ? parseInt(digits + '0'.repeat(scale)) : Math.round(parseInt(digits) / 10 ** -scale)
      break
    }
    if (result !== null) break
  }
  if (compactNumberResults.size >= COMPACT_NUMBER_CACHE_LIMIT) {
    compactNumberResults.clear()
  }
  compactNumberResults.set(cacheKey, result)
  return result
}

/**
 * @typedef {{
 *   monthRegex: RegExp | null,
 *   monthMap: Map<string, { month: number, bounded: boolean }>,
 *   order: ('year' | 'month' | 'day')[],
 *   dayPeriods: { regex: RegExp, bounded: boolean, pm: boolean }[]
 * }} DatePatterns
 * @type {Map<string, DatePatterns>}
 */
const datePatterns = new Map()

/**
 * Learns month names, the order of numeric dates and the AM/PM markers from Intl
 * @param {string} locale
 * @returns {DatePatterns}
 */
function getDatePatterns(locale) {
  let patterns = datePatterns.get(locale)
  if (patterns) return patterns

  /** @type {Map<string, number>} */
  const monthNames = new Map()
  /** @type {Set<string>} */
  const monthPrefixes = new Set()
  const formats = [
    { month: 'long' },
    { month: 'short' },
    // The forms used in dates, such as Russian "июня" instead of "июнь"
    { day: 'numeric', month: 'long' },
    { day: 'numeric', month: 'short' }
  // YouTube writes Gregorian dates, even where the locale's own calendar is another, such as Persian
  ].map(options => new Intl.DateTimeFormat(locale, { ...options, calendar: 'gregory', timeZone: 'UTC' }))
  for (let month = 0; month < 12; month++) {
    const date = new Date(Date.UTC(2001, month, 15))
    for (const format of formats) {
      const parts = format.formatToParts(date)
      const index = parts.findIndex(part => part.type === 'month')
      const name = normalizeYouTubeText(parts[index]?.value ?? '')
      const attached = parts[index - 1]?.type === 'literal' ? parts[index - 1].value.match(/[\p{L}\p{M}]+$/u)?.[0] : undefined
      if (attached) monthPrefixes.add(normalizeYouTubeText(attached))
      // Numeric months, such as Vietnamese "thg 6", are read as numbers instead
      if (!name || /^\d+$/.test(name)) continue
      monthNames.set(name, month)
      if (name.endsWith('.')) monthNames.set(name.slice(0, -1), month)
    }
  }

  const order = new Intl.DateTimeFormat(locale, { dateStyle: 'short', calendar: 'gregory', timeZone: 'UTC' })
    .formatToParts(new Date(Date.UTC(2033, 10, 22)))
    .map(part => part.type)
    .filter(type => type === 'year' || type === 'month' || type === 'day')

  const dayPeriods = []
  const timeFormat = new Intl.DateTimeFormat(locale, { hour: 'numeric', hourCycle: 'h12', timeZone: 'UTC' })
  for (const [hour, pm] of [[3, false], [15, true]]) {
    const value = timeFormat.formatToParts(new Date(Date.UTC(2001, 0, 1, hour))).find(part => part.type === 'dayPeriod')?.value
    if (value) {
      const normalized = normalizeYouTubeText(value)
      dayPeriods.push({
        regex: new RegExp(escapeRegExp(normalized), 'g'),
        bounded: WORD_END_SCRIPTS.test(normalized),
        pm
      })
    }
  }

  const sortedMonths = [...monthNames].sort(([a], [b]) => b.length - a.length)
  const monthMap = new Map(sortedMonths.map(([name, month]) => [name, { month, bounded: WORD_END_SCRIPTS.test(name) }]))
  const prefix = monthPrefixes.size > 0
    ? `(?:${[...monthPrefixes].sort((a, b) => b.length - a.length).map(escapeRegExp).join('|')})?`
    : ''
  const monthRegex = sortedMonths.length > 0
    ? new RegExp(`${prefix}(${sortedMonths.map(([name]) => escapeRegExp(name)).join('|')})`, 'g')
    : null

  patterns = {
    monthRegex,
    monthMap,
    order,
    dayPeriods
  }
  datePatterns.set(locale, patterns)
  return patterns
}

/**
 * Parses a date in a locale's format, such as "17 juil. 2026", "29.11.26, 16:25" or "2026/11/29 16:25".
 * @param {string} text normalized text
 * @param {string} locale
 * @returns {number | null} the timestamp in the local time zone
 */
function parseDate(text, locale) {
  const { monthRegex, monthMap, order, dayPeriods } = getDatePatterns(locale)

  let rest = text
  let month = null
  if (monthRegex !== null) {
    monthRegex.lastIndex = 0
    let match
    while ((match = monthRegex.exec(rest)) !== null) {
      const info = monthMap.get(match[1])
      const start = match.index
      const end = start + match[0].length
      if (info && (!info.bounded || (!hasLeadingWordChar(rest, start) && !hasTrailingWordChar(rest, end)))) {
        month = info.month
        rest = rest.slice(0, start) + ' ' + rest.slice(end)
        break
      }
      monthRegex.lastIndex = start + 1
    }
  }

  let hours = 0
  let minutes = 0
  // Some languages, such as Finnish, separate minutes with a period
  const time = rest.match(/(\d{1,2}):(\d{2})/) ?? rest.match(/(?<![\d.])(\d{1,2})\.(\d{2})(?![\d.])/)
  // A time needs a date to go with it, so "1.2" isn't one
  if (time && rest.replace(time[0], ' ').match(/\d+/g)?.length >= (month === null ? 3 : 2)) {
    hours = Number(time[1])
    minutes = Number(time[2])
    rest = rest.replace(time[0], ' ')
    const dayPeriod = dayPeriods.find(({ regex, bounded }) => execWithWordBoundary(rest, regex, bounded, bounded) !== null)
    if (dayPeriod?.pm && hours < 12) hours += 12
    if (dayPeriod && !dayPeriod.pm && hours === 12) hours = 0
  }

  const numbers = rest.match(/\d+/g) ?? []
  let year, day
  if (month !== null) {
    year = numbers.find(number => number.length === 4)
    day = numbers.find(number => number !== year && number.length <= 2)
  } else {
    if (numbers.length < 3) return null
    // Year-first dates, such as "2026/11/29", even where Intl writes the year last
    const parts = numbers[0].length === 4 ? ['year', 'month', 'day'] : order
    const values = Object.fromEntries(parts.map((part, index) => [part, numbers[index]]))
    year = values.year
    day = values.day
    month = Number(values.month) - 1
  }

  if (year === undefined || day === undefined) return null
  const fullYear = year.length === 2 ? 2000 + Number(year) : Number(year)
  const date = new Date(fullYear, month, Number(day), hours, minutes)
  // Rejects impossible dates, which Date moves to the next month
  return date.getMonth() === month && date.getDate() === Number(day) ? date.getTime() : null
}

/**
 * Parses a date such as "Joined Jun 3, 2008", "Am 03.06.2008 beigetreten" or
 * "Geplant für: 29.11.26, 16:25", in English or the language set with `setYouTubeTextLanguage`.
 * @param {string} text
 * @returns {number | null} the timestamp in the local time zone
 */
export function parseYouTubeDate(text) {
  if (typeof text !== 'string' || !text) return null
  const normalized = normalizeYouTubeText(text)
  const locale = youTubeTextLanguage === 'en' ? null : getIntlLocale(youTubeTextLanguage)
  for (const candidate of [locale, 'en']) {
    if (candidate === null) continue
    const timestamp = parseDate(normalized, candidate)
    if (timestamp !== null) return timestamp
  }
  return null
}

/** @type {Map<string, { offset: 0 | -1, regex: RegExp }[]>} */
const relativeDayPatterns = new Map()

function getRelativeDayPatterns(locale) {
  let patterns = relativeDayPatterns.get(locale)
  if (patterns) return patterns
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  patterns = []
  for (const offset of /** @type {const} */ ([-1, 0])) {
    const word = normalizeYouTubeText(format.format(offset, 'day'))
    // "1 day ago" has a number, so it isn't a word for yesterday
    // Words in scripts without spaces, such as "今日更新", have no boundaries
    if (!/\d/.test(word)) {
      const bounded = WORD_END_SCRIPTS.test(word)
      patterns.push({
        offset,
        regex: new RegExp(`${bounded ? '(?<![\\p{L}\\p{M}])' : ''}${escapeRegExp(word)}${bounded ? '(?![\\p{L}\\p{M}])' : ''}`, 'u')
      })
    }
  }
  relativeDayPatterns.set(locale, patterns)
  return patterns
}

/**
 * Recognizes "today" and "yesterday", in English or the language set with `setYouTubeTextLanguage`
 * @param {string} text
 * @returns {0 | -1 | null} the offset in days
 */
export function parseRelativeDay(text) {
  if (typeof text !== 'string') return null
  const normalized = normalizeYouTubeText(text)
  const locale = youTubeTextLanguage === 'en' ? null : getIntlLocale(youTubeTextLanguage)
  for (const candidate of [locale, 'en']) {
    if (candidate === null) continue
    for (const { offset, regex } of getRelativeDayPatterns(candidate)) {
      if (regex.test(normalized)) return offset
    }
  }
  return null
}

const DATE_OR_TIME_REGEX = /\d{1,2}:\d{2}|\d{1,4}\s*[./-]\s*\d{1,2}\s*[./-]\s*\d{1,4}/

/**
 * Whether the text is a relative time such as "vor 3 Tagen", in English or the language set with `setYouTubeTextLanguage`
 * @param {string} text
 * @param {boolean} [loose] also accept the time unit alone, such as Azerbaijani "6 ay əvvəl" for Intl's "6 ay öncə".
 *   It also matches counts and names, such as "12M views" or "2 Minute Papers", so only use it when nothing else matches.
 */
export function isLocalizedRelativeTime(text, loose = false) {
  const normalized = normalizeYouTubeText(text)
  const locale = youTubeTextLanguage === 'en' ? null : getIntlLocale(youTubeTextLanguage)
  if (locale !== null && parseRelativeTime(normalized, locale, loose) !== null) return true
  return parseRelativeTime(normalized, 'en', false) !== null
}

/**
 * Whether the text can be a count such as "35.538 Aufrufe" or "16万回視聴", rather than a date or time
 * @param {string} text
 */
export function isLocalizedCountText(text) {
  const normalized = normalizeYouTubeText(text)
  return /\d/.test(normalized) && !DATE_OR_TIME_REGEX.test(normalized) && !isLocalizedRelativeTime(text)
}

/** @type {Map<string, RegExp | null>} */
const listConjunctionPatterns = new Map()

/**
 * Whether the text joins names like a list, such as "A and B", "A und B" or "A、B",
 * in the language set with `setYouTubeTextLanguage`
 * @param {string} text
 */
export function isLocalizedListText(text) {
  const locale = youTubeTextLanguage === 'en' ? null : getIntlLocale(youTubeTextLanguage)
  if (!locale) return false

  if (!listConjunctionPatterns.has(locale)) {
    const conjunctions = new Set()
    const format = new Intl.ListFormat(locale, { type: 'conjunction' })
    for (const names of [['a', 'b'], ['a', 'b', 'c']]) {
      const literal = format.formatToParts(names).filter(part => part.type === 'literal').at(-1)?.value
      // A comma alone also separates parts of a single name
      if (literal && normalizeYouTubeText(literal) !== ',') conjunctions.add(literal)
    }
    listConjunctionPatterns.set(locale, conjunctions.size === 0
      ? null
      : new RegExp([...conjunctions].map(literal => {
          const word = normalizeYouTubeText(literal)
          return WORD_END_SCRIPTS.test(word) ? `(?<![\\p{L}\\p{M}])${escapeRegExp(word)}(?![\\p{L}\\p{M}])` : escapeRegExp(word)
        }).join('|'), 'u'))
  }

  const pattern = listConjunctionPatterns.get(locale)
  return pattern !== null && pattern.test(normalizeYouTubeText(text))
}

/** @type {Map<string, { upcoming: [prefix: string, suffix: string], live: string } | null>} */
const premiereLabels = new Map()

/**
 * @param {string} language a YouTube `hl` code
 */
function getPremiereLabels(language) {
  if (!premiereLabels.has(language)) {
    const labels = PREMIERE_LABELS[language]
    const [prefix, suffix] = labels?.[0].split('{date}').map(normalizeYouTubeText) ?? []
    premiereLabels.set(language, labels ? { upcoming: [prefix, suffix], live: normalizeYouTubeText(labels[1]) } : null)
  }
  return premiereLabels.get(language)
}

/**
 * Whether a lockup's text marks a premiere rather than a scheduled live stream,
 * in English or the language set with `setYouTubeTextLanguage`
 * @param {string | undefined} text an upcoming premiere's time, such as "Premiere am 02.12.26, 03:00",
 *   or the badge of a premiere that is live, such as "PREMIERE"
 * @param {'upcoming' | 'live'} state
 */
export function isPremiereText(text, state) {
  if (typeof text !== 'string' || !text) return false
  const normalized = normalizeYouTubeText(text)
  return [youTubeTextLanguage, 'en'].some(language => {
    const labels = getPremiereLabels(language)
    if (!labels) return false
    if (state === 'live') return normalized === labels.live
    const [prefix, suffix] = labels.upcoming
    return normalized.startsWith(prefix) && normalized.endsWith(suffix)
  })
}
