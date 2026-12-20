import { computed, onScopeDispose, shallowReactive, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import store from '../store/index'
import { normalizeYouTubeCaptionLanguageCode } from '../helpers/player/youtubeCaptionLanguages'
import { TranslationDownloadNotConfirmedError } from '../helpers/translation/downloadConfirmation'
import { showApiErrorToast, showToast } from '../helpers/utils'

// Chats drop old messages, so translations past this many are forgotten too.
const MAX_TRANSLATIONS = 500
// A busy chat sends more than the device translates, so automatic translations
// take the newest messages, a batch at a time, and skip what scrolled by.
const MAX_QUEUED_MESSAGES = 40
/** How many of the newest messages a chat offers for automatic translation */
export const MAX_AUTOMATIC_CANDIDATES = MAX_QUEUED_MESSAGES
const AUTOMATIC_BATCH_SIZE = 20
const AUTOMATIC_BATCH_DELAY_MS = 500

/**
 * @typedef {{ status: 'loading' } | { status: 'shown' | 'hidden', text: string } | { status: 'none' }} ChatTranslation
 *   `none` marks messages that automatic translation left as they are, such as
 *   ones in the app language
 */

/**
 * Translations of live chat messages, by message ID.
 * @param {() => boolean} [isActive] whether the chat shows, which automatic translations wait for
 * @param {(() => string | null | undefined) | null} [getLikelyLanguage] the language of the stream, which most
 *   messages are in, once it is known
 */
export function useChatTranslation(isActive = () => true, getLikelyLanguage = null) {
  const { locale, t } = useI18n()

  const enabled = computed(() => !!store.getters.getEnableLiveChatTranslations)
  const automatic = computed(() => enabled.value && !!store.getters.getAutoTranslateLiveChat)
  const targetLanguage = computed(() => normalizeYouTubeCaptionLanguageCode(locale.value))
  const targetLanguageName = computed(() => {
    const language = targetLanguage.value
    return new Intl.DisplayNames([locale.value, 'en'], { type: 'language' }).of(language) ?? language
  })

  /** @type {Map<string, ChatTranslation>} */
  const translations = shallowReactive(new Map())
  /**
   * Whether detection is confident that a message is in another language than
   * the app language and the ignored ones, by message ID. Like comments, only
   * those messages offer a translation.
   * @type {Map<string, boolean>}
   */
  const offers = shallowReactive(new Map())
  /** Messages whose language is being detected */
  const pendingOffers = new Set()
  let offerGeneration = 0
  /** Counts how often the offers started over, for the shown message to check again */
  const offerRevision = shallowRef(0)
  /** @type {{ id: string, text: string }[]} */
  let queue = []
  /** Messages that are queued or being translated automatically */
  const queuedIds = new Set()
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null
  let translating = false
  let generation = 0
  let disposed = false

  /**
   * @param {string} id
   * @param {ChatTranslation} translation
   */
  function setTranslation(id, translation) {
    translations.set(id, translation)
    if (translations.size > MAX_TRANSLATIONS) translations.delete(translations.keys().next().value)
  }

  /**
   * @param {string} id
   * @param {boolean} offered
   */
  function setOffer(id, offered) {
    offers.set(id, offered)
    if (offers.size > MAX_TRANSLATIONS) offers.delete(offers.keys().next().value)
  }

  function getIgnoredLanguages() {
    const saved = store.getters.getCommentTranslationIgnoredLanguages
    return Array.isArray(saved) ? saved : []
  }

  function clearQueue() {
    queue = []
    queuedIds.clear()
  }

  function reset() {
    generation++
    clearQueue()
    translations.clear()
    resetOffers()
  }

  function resetOffers() {
    offerGeneration++
    offerRevision.value++
    offers.clear()
    pendingOffers.clear()
  }

  // Translations into another language are of no use anymore, and turning
  // translations off hides them and drops the ones still loading.
  watch(targetLanguage, reset)
  watch(enabled, (isEnabled) => {
    if (!isEnabled) reset()
  })
  watch(automatic, (isAutomatic) => {
    if (!isAutomatic) clearQueue()
  })
  // Messages in a language the user now reads, or no longer does, offer anew.
  watch(() => store.getters.getCommentTranslationIgnoredLanguages, resetOffers)

  /**
   * Detects whether a message offers a translation, once.
   * @param {string} id
   * @param {string} text the message without emotes
   */
  async function checkOffer(id, text) {
    if (!enabled.value || offers.has(id) || pendingOffers.has(id)) return
    pendingOffers.add(id)
    const requestGeneration = offerGeneration
    try {
      const { shouldOfferCommentTranslation } = await import('../helpers/comment-translations')
      const offered = await shouldOfferCommentTranslation(text, targetLanguage.value, getIgnoredLanguages())
      if (!disposed && requestGeneration === offerGeneration) setOffer(id, offered)
    } catch (error) {
      console.error('Chat message language detection failed', error)
    } finally {
      if (requestGeneration === offerGeneration) pendingOffers.delete(id)
    }
  }

  /**
   * Detects whether the message in the active row offers a translation, and
   * again when the offers start over, such as after a language setting changed.
   * @param {import('vue').Ref<HTMLElement | null>} activeRow
   * @param {(id: string) => string | undefined} getText the text of a message without emotes
   */
  function checkActiveRowOffer(activeRow, getText) {
    watch([activeRow, enabled, offerRevision], ([row]) => {
      const id = row?.dataset.messageId
      const text = id === undefined ? undefined : getText(id)
      if (id !== undefined && text !== undefined) checkOffer(id, text)
    })
  }

  /**
   * Whether a message offers a translation, or has one to show or hide.
   * @param {string} id
   */
  function offersTranslation(id) {
    const translation = translations.get(id)
    return (translation !== undefined && translation.status !== 'none') || offers.get(id) === true
  }

  /** Loaded on demand, as most chats are never translated. */
  async function translate(texts, options) {
    const { translateChatMessages } = await import('../helpers/translation/index')
    return await translateChatMessages(texts, targetLanguage.value, { ...options, likelyLanguage: getLikelyLanguage?.() })
  }

  /**
   * Shows or hides the translation of a message.
   * @param {string} id
   * @param {string} text the message without emotes
   */
  async function toggleTranslation(id, text) {
    if (!enabled.value) return
    const current = translations.get(id)
    if (current?.status === 'loading') return
    if (current && 'text' in current) {
      setTranslation(id, { status: current.status === 'shown' ? 'hidden' : 'shown', text: current.text })
      return
    }

    const requestGeneration = generation
    // The service chosen when asking translates, even if the setting changes meanwhile.
    const service = store.getters.getTranslationService
    setTranslation(id, { status: 'loading' })
    let result
    try {
      [result] = await translate([text], { service })
    } catch (error) {
      result = error
    }
    if (disposed || requestGeneration !== generation) return

    if (typeof result === 'string') {
      setTranslation(id, { status: 'shown', text: result })
      return
    }
    translations.delete(id)
    if (result === null) {
      showToast(t('Text Translation.Already In Language', { language: targetLanguageName.value }))
    } else if (!(result instanceof TranslationDownloadNotConfirmedError)) {
      // A download the user declined needs no message.
      console.error(result)
      showApiErrorToast(t('Text Translation.Translation failed'), result)
    }
  }

  /**
   * Translates a new message automatically, when the setting is on.
   * @param {string} id
   * @param {string} text the message without emotes
   */
  function translateAutomatically(id, text) {
    if (!automatic.value || translations.has(id) || queuedIds.has(id) || text.trim() === '') return
    queue.push({ id, text })
    queuedIds.add(id)
    if (queue.length > MAX_QUEUED_MESSAGES) {
      for (const skipped of queue.splice(0, queue.length - MAX_QUEUED_MESSAGES)) queuedIds.delete(skipped.id)
    }
    scheduleBatch()
  }

  function scheduleBatch() {
    if (timer !== null || translating || disposed) return
    timer = setTimeout(runBatch, AUTOMATIC_BATCH_DELAY_MS)
  }

  async function runBatch() {
    timer = null
    if (disposed || queue.length === 0) return
    // A hidden chat translates its newest messages once it shows again.
    if (!isActive() || document.visibilityState === 'hidden') {
      timer = setTimeout(runBatch, AUTOMATIC_BATCH_DELAY_MS * 4)
      return
    }

    // The newest messages first, as the oldest scroll by first
    const batch = queue.splice(-AUTOMATIC_BATCH_SIZE).filter(({ id }) => !translations.has(id))
    if (batch.length === 0) {
      scheduleBatch()
      return
    }

    translating = true
    const batchGeneration = generation
    const batchOfferGeneration = offerGeneration
    try {
      const service = store.getters.getTranslationService
      const ignored = getIgnoredLanguages()
      // Like comments, only messages that detection is confident are in another
      // language are translated automatically, as short ones are easy to mistake.
      const { shouldOfferCommentTranslation } = await import('../helpers/comment-translations')
      const offered = await Promise.all(batch.map(({ text }) => shouldOfferCommentTranslation(text, targetLanguage.value, ignored)))
      // A chat that closed or a setting that changed meanwhile needs no translation, nor a download for it.
      // Nor does a batch that started under another translation service.
      if (disposed || batchGeneration !== generation) return
      if (batchOfferGeneration === offerGeneration) batch.forEach(({ id }, index) => setOffer(id, offered[index]))
      if (!automatic.value || store.getters.getTranslationService !== service) return
      const translatable = batch.filter((_message, index) => offered[index])
      const translated = translatable.length > 0
        ? await translate(translatable.map(({ text }) => text), {
            skippedLanguages: ignored,
            service,
            automatic: true,
            // Each request checks again, as detection and loading take a moment.
            mayTranslate: () => !disposed && batchGeneration === generation && automatic.value && store.getters.getTranslationService === service,
          })
        : []
      if (disposed || batchGeneration !== generation) return
      /** @type {Map<string, string | null | Error>} */
      const results = new Map(translatable.map(({ id }, index) => [id, translated[index]]))
      let failed = false
      batch.forEach(({ id }) => {
        const result = results.get(id) ?? null
        // The user may have translated it by hand meanwhile.
        if (translations.has(id)) return
        if (typeof result === 'string') setTranslation(id, { status: 'shown', text: result })
        else if (result === null) setTranslation(id, { status: 'none' })
        else if (!(result instanceof TranslationDownloadNotConfirmedError)) failed = true
      })
      // Messages that failed keep their Translate button, like ones whose model isn't downloaded.
      if (failed) console.warn('Some chat messages could not be translated', [...results.values()].find(result => result instanceof Error && !(result instanceof TranslationDownloadNotConfirmedError)))
    } catch (error) {
      console.error('Automatic chat translation failed', error)
    } finally {
      translating = false
      // Messages that failed stay marked, so a failing service isn't asked again for each of them.
      if (batchGeneration === generation && queuedIds.size > MAX_TRANSLATIONS) queuedIds.clear()
      if (queue.length > 0) scheduleBatch()
    }
  }

  onScopeDispose(() => {
    disposed = true
    if (timer !== null) clearTimeout(timer)
    clearQueue()
  })

  return { enabled, automatic, translations, targetLanguage, toggleTranslation, translateAutomatically, checkActiveRowOffer, offersTranslation }
}
