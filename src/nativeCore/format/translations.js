// @ts-check
// Translations of posts and descriptions. The card or page that shows a text
// asks whether it is in a language the user cannot read, and the user, or the
// setting, shows its translation in place.
import { shallowReactive } from 'vue'
import store from '../../renderer/store/index'
import { queueAutomaticTranslation, shouldOfferCommentTranslation } from '../../renderer/helpers/comment-translations'
import { normalizeYouTubeCaptionLanguageCode } from '../../renderer/helpers/player/youtubeCaptionLanguages'
import { TranslationDownloadNotConfirmedError } from '../../renderer/helpers/translation/downloadConfirmation'
import { showApiErrorToast } from '../../renderer/helpers/utils'
import { locale, t } from './text.js'

/** @typedef {'post' | 'description'} TextKind */
/** @typedef {{ offered: boolean, loading: boolean, shown: boolean, text: string | null, handled: boolean }} Translation */

const MAX_KEPT = 500

const SETTINGS = {
  post: { enabled: 'getEnablePostTranslations', automatic: 'getAutoTranslatePosts' },
  description: { enabled: 'getEnableDescriptionTranslations', automatic: 'getAutoTranslateDescriptions' },
}

/** @type {Map<string, Translation>} by language and text */
const translations = shallowReactive(new Map())

const targetLanguage = () => normalizeYouTubeCaptionLanguageCode(locale())

/** @returns {string[]} */
function ignoredLanguages() {
  const languages = store.getters.getCommentTranslationIgnoredLanguages
  return Array.isArray(languages) ? languages : []
}

/** @param {TextKind} kind @param {string} text */
function keyOf(kind, text) {
  return `${kind}\n${targetLanguage()}\n${ignoredLanguages().join()}\n${text}`
}

/** @param {string} key @param {Partial<Translation>} change */
function update(key, change) {
  const next = { offered: false, loading: false, shown: false, text: null, handled: false, ...translations.get(key), ...change }
  translations.set(key, next)
  if (translations.size > MAX_KEPT) translations.delete(/** @type {string} */ (translations.keys().next().value))
}

/**
 * @param {string} key
 * @param {string} text
 * @param {string | null} language the one of the key, as the locale can change before the turn of an automatic translation
 * @param {boolean} automatic failed automatic translations leave the button without a message
 * @param {string | null} [likelyLanguage]
 */
async function load(key, text, language, automatic, likelyLanguage) {
  update(key, { loading: true })
  try {
    // Loaded on demand, as most pages never translate anything.
    const { translateDescriptionText } = await import('../../renderer/helpers/translation/index')
    const translated = await translateDescriptionText(text, /** @type {string} */ (language), { automatic, likelyLanguage: likelyLanguage ?? undefined })
    update(key, { text: translated, shown: true })
  } catch (error) {
    // A download the user declined, or one that automatic translations don't start, needs no message.
    if (!(error instanceof TranslationDownloadNotConfirmedError)) {
      console.error(error)
      if (!automatic) showApiErrorToast(t('Text Translation.Translation failed'), error)
    }
  } finally {
    update(key, { loading: false })
  }
}

/**
 * Finds out whether a text that came on screen can be translated.
 * @param {TextKind} kind
 * @param {string} text plain text
 * @param {string | null} [likelyLanguage] such as the language a video is spoken in
 */
export async function wantTranslation(kind, text, likelyLanguage) {
  const { getters } = store
  const language = targetLanguage()
  if (!getters[SETTINGS[kind].enabled] || !language || text.trim() === '') return
  const key = keyOf(kind, text)
  if (!translations.has(key)) {
    update(key, {})
    try {
      update(key, { offered: await shouldOfferCommentTranslation(text, language, ignoredLanguages()) })
    } catch (error) {
      // Asked again the next time the text shows.
      translations.delete(key)
      console.error('Could not detect the language of a text', error)
      return
    }
  }
  const translation = translations.get(key)
  if (!translation?.offered || translation.handled || !getters[SETTINGS[kind].automatic]) return
  // Only once, and not after the user translated it, so that the original stays when they return to it.
  queueAutomaticTranslation(
    () => getters[SETTINGS[kind].enabled] && getters[SETTINGS[kind].automatic] && translations.get(key)?.handled === false,
    () => {
      update(key, { handled: true })
      return load(key, text, language, true, likelyLanguage)
    }
  )
}

/**
 * What a text shows: its translation, and the button that switches to it or back.
 * @param {TextKind} kind
 * @param {string} text
 * @returns {{ text: string | null, loading: boolean, label: string } | null} null without a translation to offer
 */
export function translationOf(kind, text) {
  if (!store.getters[SETTINGS[kind].enabled] || text.trim() === '') return null
  const translation = translations.get(keyOf(kind, text))
  if (!translation?.offered) return null
  const language = targetLanguage()
  const shown = translation.shown && translation.text !== null
  return {
    text: shown ? translation.text : null,
    loading: translation.loading,
    label: shown
      ? t('Comments.Show original')
      : t('Comments.Translate to {language}', { language: (language && new Intl.DisplayNames([locale(), 'en'], { type: 'language' }).of(language)) ?? language ?? locale() }),
  }
}

/** @param {TextKind} kind @param {string} text @param {string | null} [likelyLanguage] */
export async function toggleTranslation(kind, text, likelyLanguage) {
  const key = keyOf(kind, text)
  const translation = translations.get(key)
  if (!translation?.offered || translation.loading) return
  update(key, { handled: true })
  if (translation.shown) update(key, { shown: false })
  else if (translation.text !== null) update(key, { shown: true })
  else await load(key, text, targetLanguage(), false, likelyLanguage)
}
