import { eld } from 'eld/extrasmall'

import { detectCommentTranslationAvailability, detectUnreadableText } from '../helpers/comment-language-detection.js'

globalThis.addEventListener('message', ({ data }) => {
  const { id, text, targetLanguage, ignoredLanguages, readableLanguages } = data

  try {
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
