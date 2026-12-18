import Autolinker from 'autolinker'

import {
  detectCommentTranslationAvailability,
  detectTextLanguage as detectTextLanguageWith,
  detectUnreadableText,
  URL_PATTERN_SOURCE,
} from './comment-language-detection.js'
import { withTimeoutFallback } from '../../sharedUtils.js'
import { mightContainAutolink } from './descriptionLinks.js'

export {
  COMMENT_TRANSLATION_LANGUAGE_CODES,
  normalizeCommentTranslationLanguageCode,
} from './comment-language-detection.js'

/**
 * Injection key of a getter for the language that text on a page is probably
 * in, such as the spoken language of the video that comments are about. It
 * settles short text that detection can't tell apart from related languages.
 * @type {import('vue').InjectionKey<() => string | null | undefined | Promise<string | null | undefined>>}
 */
export const likelyTextLanguageKey = Symbol('likely-text-language')

let languageDetectorPromise
let languageDetectorWorker
let nextLanguageDetectionId = 0
const pendingLanguageDetections = new Map()

async function getLanguageDetector() {
  languageDetectorPromise ??= import('eld/medium').then(({ eld }) => eld)
  return await languageDetectorPromise
}

function getLanguageDetectorWorker() {
  if (languageDetectorWorker) return languageDetectorWorker

  languageDetectorWorker = new Worker(
    new URL('../workers/comment-language-detector.worker.js', import.meta.url),
    { type: 'module' }
  )
  languageDetectorWorker.addEventListener('message', ({ data }) => {
    const pending = pendingLanguageDetections.get(data.id)
    if (!pending) return

    pendingLanguageDetections.delete(data.id)
    if (data.error) {
      pending.reject(new Error(data.error))
    } else if (typeof data.language === 'string') {
      pending.resolve(data.language)
    } else {
      pending.resolve(data.available === true)
    }
  })
  languageDetectorWorker.addEventListener('error', (event) => {
    const error = new Error(event.message || 'Comment language detection worker failed')
    for (const { reject } of pendingLanguageDetections.values()) {
      reject(error)
    }
    pendingLanguageDetections.clear()
    languageDetectorWorker?.terminate()
    languageDetectorWorker = undefined
  })

  return languageDetectorWorker
}

/**
 * Stop language detection and release the worker that owns the eld library.
 */
export function terminateCommentTranslationLanguageDetector() {
  languageDetectorWorker?.terminate()
  languageDetectorWorker = undefined

  for (const { resolve } of pendingLanguageDetections.values()) {
    resolve(null)
  }
  pendingLanguageDetections.clear()
}

/**
 * Only offer translation when local detection can confidently distinguish the
 * comment from the target language. Ambiguous and unsupported text stays
 * button-free instead of prompting for a translation it may not need.
 * @param {string} text
 * @param {string} targetLanguage
 * @param {string[]} [ignoredLanguages]
 * @returns {Promise<boolean>}
 */
export async function shouldOfferCommentTranslation(text, targetLanguage, ignoredLanguages = []) {
  if (typeof Worker === 'undefined') {
    const detector = await getLanguageDetector()
    return detectCommentTranslationAvailability(
      detector,
      text,
      targetLanguage,
      ignoredLanguages
    )
  }

  // A cancelled detection offers nothing
  return await detectInWorker({
    text,
    targetLanguage,
    ignoredLanguages: [...ignoredLanguages],
  }) === true
}

/**
 * Whether local detection is confident that text is in none of the readable languages.
 * @param {string} text
 * @param {string[]} readableLanguages
 * @returns {Promise<boolean>} rejects when the detection is cancelled, which decides nothing
 */
export async function isTextInUnreadableLanguage(text, readableLanguages) {
  if (typeof Worker === 'undefined') {
    return detectUnreadableText(await getLanguageDetector(), text, readableLanguages)
  }

  const unreadable = await detectInWorker({ text, readableLanguages: [...readableLanguages] })
  if (unreadable === null) throw new Error('Language detection was cancelled')
  return unreadable
}

/**
 * The most likely language of text, to choose the models that translate it on the device.
 * @param {string} text
 * @param {string | null} [likelyLanguage] the language the text is probably in, such as the spoken language of the video it is about
 * @returns {Promise<string>} an eld language code, or an empty string when it has no words
 */
export async function detectTextLanguage(text, likelyLanguage) {
  if (typeof Worker === 'undefined') return detectTextLanguageWith(await getLanguageDetector(), text, likelyLanguage ?? undefined)

  const language = await detectInWorker({ text, detectLanguage: true, likelyLanguage: likelyLanguage ?? undefined })
  if (language === null) throw new Error('Language detection was cancelled')
  return /** @type {string} */ (language)
}

/**
 * @param {object} message
 * @returns {Promise<boolean | string | null>} null when the detector was released first
 */
function detectInWorker(message) {
  const id = ++nextLanguageDetectionId
  const worker = getLanguageDetectorWorker()
  return new Promise((resolve, reject) => {
    pendingLanguageDetections.set(id, { resolve, reject })
    try {
      worker.postMessage({ id, ...message })
    } catch (error) {
      pendingLanguageDetections.delete(id)
      reject(error)
    }
  })
}

// Automatic translations start with each page of comments or posts, so they
// take turns instead of sending dozens of requests at once.
const MAX_AUTOMATIC_TRANSLATIONS = 2
// A stalled request gives up its turn after this long, so it cannot hold up the queue
const AUTOMATIC_TRANSLATION_TURN_MS = 30_000
let runningAutomaticTranslations = 0
/** @type {(() => void)[]} */
const queuedAutomaticTranslations = []

/**
 * Runs an automatic translation once fewer than the maximum are running.
 * @param {() => boolean} isWanted checked again when its turn comes, as the text may be gone by then
 * @param {() => Promise<void>} translate
 * @returns {Promise<void>}
 */
export async function queueAutomaticTranslation(isWanted, translate) {
  if (runningAutomaticTranslations >= MAX_AUTOMATIC_TRANSLATIONS) {
    await new Promise(resolve => queuedAutomaticTranslations.push(resolve))
  } else {
    runningAutomaticTranslations++
  }

  try {
    if (isWanted()) await withTimeoutFallback(translate(), AUTOMATIC_TRANSLATION_TURN_MS)
  } finally {
    const next = queuedAutomaticTranslations.shift()
    // The finished translation hands its slot to the next one
    if (next) next()
    else runningAutomaticTranslations--
  }
}

/**
 * Keep the text sent for translation separate from the rendered comment HTML.
 * @param {{text?: string}[]} runs
 * @returns {string}
 */
export function getCommentTranslationSource(runs) {
  return runs.map(run => run.text ?? '').join('')
}

/**
 * @param {string} text
 * @returns {string}
 */
export function sanitizeCommentTranslationSource(text) {
  // InnerTube rejects emoji and other symbols with HTTP 400. Match the
  // character set used by youtubei.js' CommentView translation method, plus
  // combining marks, which many scripts such as Devanagari need. Line breaks
  // become spaces so that words on separate lines stay separate.
  return text.replaceAll(/\s/gu, ' ').replaceAll(/[^\p{L}\p{M}\p{N}\p{P}\p{Z}]/gu, '')
}

/**
 * @param {string} text
 * @param {string} targetLanguage
 * @param {(text: string, targetLanguage: string) => Promise<{translated_content: unknown}>} translate
 * @returns {Promise<string>}
 */
export async function requestCommentTranslation(text, targetLanguage, translate) {
  const source = sanitizeCommentTranslationSource(text)
  if (source.trim() === '') {
    return formatCommentTranslation(source)
  }

  const response = await translate(source, targetLanguage)
  return formatCommentTranslation(response.translated_content)
}

const commentTranslationAutolinker = new Autolinker()

/**
 * Escape translated text before adding links and passing it to the comment renderer.
 * @param {unknown} translatedText
 * @returns {string}
 */
export function formatCommentTranslation(translatedText) {
  if (typeof translatedText !== 'string' || translatedText.trim() === '') {
    throw new Error('YouTube did not return a comment translation')
  }

  const escapedText = translatedText
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')

  return mightContainAutolink(escapedText)
    ? commentTranslationAutolinker.link(escapedText)
    : escapedText
}

// URLs, e-mail addresses, `#hashtags` and `@handles`. The translation service
// translates the words in them too, which would break their links. Sentence
// punctuation after a handle stays outside of it.
const PROTECTED_TOKEN_PATTERN = new RegExp([
  URL_PATTERN_SOURCE,
  String.raw`[\w.+-]+@[\w-]+(?:\.[\w-]+)+`,
  String.raw`(?<![\p{L}\p{N}_])[#@][\p{L}\p{N}_](?:[\p{L}\p{N}_.-]*[\p{L}\p{N}_])?`,
].join('|'), 'gu')
// The service keeps numbered placeholders like `{0}` in place, even when it reorders the sentence.
const PLACEHOLDER_PATTERN = /\{(\d+)\}/g

/**
 * Replaces a protected word with a placeholder, also when punctuation such as
 * `Kappa!` follows or precedes it. Emotes with punctuation in their names,
 * such as `D:`, match as a whole first.
 * @param {string} word
 * @param {ReadonlySet<string> | ReadonlyMap<string, unknown>} protectedWords
 * @param {(token: string) => string} placeholder
 */
function protectWord(word, protectedWords, placeholder) {
  if (protectedWords.has(word)) return placeholder(word)
  const [, before, core, after] = /^(\p{P}*)(.*?)(\p{P}*)$/u.exec(word)
  return core !== word && protectedWords.has(core) ? `${before}${placeholder(core)}${after}` : word
}

/**
 * Translate multiline text, such as a description, keeping its links and,
 * unless the translation merges or splits lines, its blank lines, which the
 * translation service adds and drops at will.
 * @param {string} text
 * @param {(text: string) => Promise<string>} translate translates newline-separated lines
 * @param {object} [options]
 * @param {ReadonlySet<string> | ReadonlyMap<string, unknown>} [options.protectedWords] words to keep as they are, such as chat emotes
 * @returns {Promise<string>} plain text
 */
export async function translateTextKeepingLayout(text, translate, { protectedWords } = {}) {
  const lines = text.split(/\r?\n/)
  const lineIndexes = lines.flatMap((line, index) => line.trim() === '' ? [] : [index])
  if (lineIndexes.length === 0) return text

  // Text that already contains placeholders is sent as is.
  const tokens = []
  const protect = !/\{\d+\}/.test(text)
  const placeholder = token => `{${tokens.push(token) - 1}}`
  const sources = lineIndexes.map((index) => {
    const line = lines[index].trim()
    if (!protect) return line
    const protectedLine = line.replaceAll(PROTECTED_TOKEN_PATTERN, placeholder)
    return protectedWords && protectedWords.size > 0
      ? protectedLine.split(/(\s+)/).map(word => protectWord(word, protectedWords, placeholder)).join('')
      : protectedLine
  })

  const translated = (await translate(sources.join('\n'))).trim()
  if (translated === '') throw new Error('YouTube did not return a translation')

  const translatedLines = translated.split('\n').map(line => line.trim()).filter(line => line !== '')
  let result
  if (translatedLines.length === sources.length) {
    lineIndexes.forEach((lineIndex, index) => {
      lines[lineIndex] = /^\s*/.exec(lines[lineIndex])[0] + translatedLines[index]
    })
    result = lines.join('\n')
  } else {
    // Merged or split lines can no longer be matched to their source lines.
    result = translated
  }
  if (!protect) return result

  const restored = new Set()
  result = result.replaceAll(PLACEHOLDER_PATTERN, (placeholder, index, offset, string) => {
    const token = tokens[index]
    if (token === undefined) return placeholder
    restored.add(Number(index))
    // Keep words the translation attached directly, as in Japanese, out of the link.
    return /^[\p{L}\p{N}_]/u.test(string.slice(offset + placeholder.length)) ? `${token} ` : token
  })
  // Links the translation dropped are added at the end rather than lost.
  const dropped = tokens.filter((_token, index) => !restored.has(index))
  return dropped.length > 0 ? `${result} ${dropped.join(' ')}` : result
}
