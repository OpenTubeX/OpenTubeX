import { eld } from 'eld/medium'

import { detectCommentTranslationAvailability, detectTextLanguage, detectUnreadableText } from '../helpers/comment-language-detection.js'

globalThis.addEventListener('message', ({ data }) => {
  const { id, text, targetLanguage, ignoredLanguages, readableLanguages, detectLanguage, likelyLanguage } = data

  try {
    if (detectLanguage) {
      globalThis.postMessage({ id, language: detectTextLanguage(eld, text, likelyLanguage) })
      return
    }
    globalThis.postMessage({
      id,
      available: readableLanguages
        ? detectUnreadableText(eld, text, readableLanguages)
        : detectCommentTranslationAvailability(
            eld,
            text,
            targetLanguage,
            ignoredLanguages
          )
    })
  } catch (error) {
    globalThis.postMessage({
      id,
      error: error instanceof Error ? error.message : String(error)
    })
  }
})
