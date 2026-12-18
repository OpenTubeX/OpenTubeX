import store from '../../store/index'
import {
  detectTextLanguage,
  formatCommentTranslation,
  sanitizeCommentTranslationSource,
  translateTextKeepingLayout,
} from '../comment-translations'
import { toModelLanguage } from './languages'

/** @returns {'youtube' | 'device'} */
function getService() {
  return store.getters.getTranslationService
}

/**
 * @param {string[]} lines
 * @param {string} targetLanguage
 * @param {object} [options]
 * @param {string} [options.sourceLanguage] detected from the lines when missing
 * @param {string | null} [options.likelyLanguage] the language the lines are probably in, which settles ambiguous detections
 * @param {boolean} [options.automatic] whether the user didn't start the translation, which then doesn't ask again for a declined download
 * @returns {Promise<string[]>}
 */
async function translateLinesOnDevice(lines, targetLanguage, { sourceLanguage, likelyLanguage, automatic = false } = {}) {
  const language = sourceLanguage || await detectTextLanguage(lines.join('\n'), likelyLanguage)
  // Loaded on demand, as most sessions never translate on the device.
  const { translateOnDevice } = await import('./deviceTranslation')
  return await translateOnDevice(lines, language, targetLanguage, { automatic })
}

/**
 * Translates newline-separated lines, such as captions, line by line.
 * @param {string} text
 * @param {string} targetLanguage
 * @param {object} [options]
 * @param {string} [options.sourceLanguage] detected when missing, and by YouTube's service always
 * @param {string | null} [options.likelyLanguage] the language the text is probably in, such as the spoken language of its video, which settles ambiguous detections
 * @param {'youtube' | 'device'} [options.service] the service to use, such as for all the lines of a caption track; the selected one by default
 * @param {boolean} [options.automatic] whether the user didn't start the translation, which then doesn't ask again for a declined download
 * @returns {Promise<string>} the translated lines
 */
export async function translateLines(text, targetLanguage, { sourceLanguage, likelyLanguage, service = getService(), automatic = false } = {}) {
  if (service === 'device') {
    return (await translateLinesOnDevice(text.split('\n'), targetLanguage, { sourceLanguage, likelyLanguage, automatic })).join('\n')
  }
  const { translateLines: translateWithYouTube } = await import('../api/local')
  return await translateWithYouTube(text, targetLanguage)
}

/**
 * Translates a description or post, keeping its blank lines and links.
 * @param {string} text
 * @param {string} targetLanguage
 * @param {object} [options]
 * @param {string | null} [options.likelyLanguage] the language the text is probably in, such as the spoken language of its video
 * @param {boolean} [options.automatic] whether the user didn't start the translation, which then doesn't ask again for a declined download
 * @returns {Promise<string>} plain text
 */
export async function translateDescriptionText(text, targetLanguage, { likelyLanguage, automatic = false } = {}) {
  return await translateTextKeepingLayout(text, lines => translateLines(lines, targetLanguage, { likelyLanguage, automatic }))
}

/**
 * Translates a comment into escaped, autolinked HTML for the comment renderer.
 * @param {string} text
 * @param {string} targetLanguage
 * @param {object} [options]
 * @param {string | null} [options.likelyLanguage] the language the comment is probably in, such as the spoken language of its video
 * @param {boolean} [options.automatic] whether the user didn't start the translation, which then doesn't ask again for a declined download
 * @returns {Promise<string>}
 */
export async function translateCommentText(text, targetLanguage, { likelyLanguage, automatic = false } = {}) {
  if (getService() === 'device') {
    return formatCommentTranslation(await translateDescriptionText(text, targetLanguage, { likelyLanguage, automatic }))
  }
  const { translateCommentText: translateWithYouTube } = await import('../api/local')
  return await translateWithYouTube(text, targetLanguage)
}

/**
 * Translates a chat message the user is about to send, keeping its emotes, mentions and links.
 * @param {string} text
 * @param {string} targetLanguage
 * @param {object} options
 * @param {string} options.sourceLanguage the language the user writes in, as short messages are hard to detect
 * @param {ReadonlySet<string> | ReadonlyMap<string, unknown>} [options.protectedWords] the names of emotes
 * @param {'youtube' | 'device'} [options.service] the selected one by default
 * @param {boolean} [options.automatic] whether the user didn't start the translation, such as a preview while typing,
 *   which then doesn't ask again for a declined download
 * @returns {Promise<string>}
 */
export async function translateOwnChatMessage(text, targetLanguage, { sourceLanguage, protectedWords, service = getService(), automatic = false }) {
  return await translateTextKeepingLayout(text, lines => translateLines(lines, targetLanguage, { sourceLanguage, service, automatic }), { protectedWords })
}

/**
 * Translates chat messages, grouped by their language so that each request
 * has one source language, which YouTube's service needs as much as the models.
 * @param {string[]} texts single-line messages
 * @param {string} targetLanguage
 * @param {object} [options]
 * @param {string} [options.sourceLanguage] the language of every message, such as of one's own message; otherwise detected per message
 * @param {string | null} [options.likelyLanguage] the language the messages are probably in, such as the stream's, which settles ambiguous detections
 * @param {string[]} [options.skippedLanguages] languages to leave untranslated, such as ones the user reads
 * @param {'youtube' | 'device'} [options.service] the service that the user chose when asking, the selected one by default
 * @param {() => boolean} [options.mayTranslate] checked right before each request, such as whether automatic translation is still on
 * @param {boolean} [options.automatic] whether the user didn't start the translation, which then doesn't ask again for a declined download
 * @returns {Promise<(string | null | Error)[]>} each translation, null for messages in the target or a
 *   skipped language, or without words, such as only emotes, and the error of failed translations
 */
export async function translateChatMessages(texts, targetLanguage, { sourceLanguage, likelyLanguage, skippedLanguages = [], service = getService(), mayTranslate = () => true, automatic = false } = {}) {
  const flattened = texts.map(text => text.replaceAll(/\s+/g, ' ').trim())
  const languages = sourceLanguage
    ? flattened.map(() => sourceLanguage)
    : await Promise.all(flattened.map(text => detectTextLanguage(text, likelyLanguage)))

  // Messages are grouped by the model language, as each script of Chinese has
  // its own models, while ignored languages are detection codes, which cover both.
  /** @type {Map<string, { language: string, modelLanguage: string, indexes: number[] }>} */
  const groups = new Map()
  languages.forEach((language, index) => {
    const modelLanguage = toModelLanguage(language, flattened[index])
    const key = `${language}\n${modelLanguage}`
    const group = groups.get(key)
    if (group) group.indexes.push(index)
    else groups.set(key, { language, modelLanguage, indexes: [index] })
  })

  /** @type {(string | null | Error)[]} */
  const results = flattened.map(() => null)
  const device = service === 'device'
  const target = toModelLanguage(targetLanguage)
  const skipped = new Set([...skippedLanguages, ...skippedLanguages.map(language => toModelLanguage(language))])
  await Promise.all([...groups.values()].map(async ({ language, modelLanguage, indexes }) => {
    if (modelLanguage === '' || modelLanguage === target || skipped.has(language) || skipped.has(modelLanguage)) return

    try {
      /** @param {() => Promise<any>} send */
      const request = async (send) => {
        if (!mayTranslate()) throw new Error('The translation was cancelled')
        return await send()
      }
      let translated
      if (device) {
        translated = await request(() => translateLinesOnDevice(indexes.map(index => flattened[index]), targetLanguage, { sourceLanguage: modelLanguage, automatic }))
      } else {
        // YouTube's service rejects emoji and other symbols.
        indexes = indexes.filter(index => sanitizeCommentTranslationSource(flattened[index]).trim() !== '')
        const sources = indexes.map(index => sanitizeCommentTranslationSource(flattened[index]))
        if (sources.length === 0) return
        translated = (await request(() => translateLines(sources.join('\n'), targetLanguage, { service }))).split('\n')
        // The service can merge short lines, after which each message is translated on its own.
        if (translated.length !== sources.length) {
          translated = await Promise.all(sources.map(source => request(() => translateLines(source, targetLanguage, { service }))))
        }
      }
      indexes.forEach((textIndex, index) => {
        results[textIndex] = translated[index].trim() || null
      })
    } catch (error) {
      for (const index of indexes) results[index] = error instanceof Error ? error : new Error(String(error))
    }
  }))
  return results
}
