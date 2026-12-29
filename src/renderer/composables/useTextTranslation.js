import { computed, inject, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import store from '../store/index'
import { likelyTextLanguageKey, queueAutomaticTranslation, shouldOfferCommentTranslation } from '../helpers/comment-translations'
import { normalizeYouTubeCaptionLanguageCode } from '../helpers/player/youtubeCaptionLanguages'
import { TranslationDownloadNotConfirmedError } from '../helpers/translation/downloadConfirmation'
import { showApiErrorToast } from '../helpers/utils'

/**
 * The settings of the translations of comments, descriptions or posts.
 * @param {'getEnableCommentTranslations' | 'getEnableDescriptionTranslations' | 'getEnablePostTranslations'} enabledGetter
 */
export function useTextTranslationSettings(enabledGetter) {
  const { locale } = useI18n()

  // The device translates where YouTube's service is missing, such as in the web build.
  const enabled = computed(() => !!store.getters[enabledGetter])

  const targetLanguage = computed(() => normalizeYouTubeCaptionLanguageCode(locale.value))

  const targetLanguageName = computed(() => {
    const language = targetLanguage.value
    if (!language) return locale.value
    return new Intl.DisplayNames([locale.value, 'en'], { type: 'language' }).of(language) ?? language
  })

  /** @type {import('vue').ComputedRef<string[]>} */
  const ignoredLanguages = computed(() => {
    const languages = store.getters.getCommentTranslationIgnoredLanguages
    return Array.isArray(languages) ? languages : []
  })

  return { enabled, targetLanguage, targetLanguageName, ignoredLanguages }
}

/**
 * Offers a translation of plain text, such as a description or post, when it
 * is in a language other than the app language and the ignored ones, and
 * shows it right away when the user translates that text automatically.
 * @param {() => string} getText
 * @param {'getEnableDescriptionTranslations' | 'getEnablePostTranslations'} enabledGetter
 * @param {'getAutoTranslateDescriptions' | 'getAutoTranslatePosts'} automaticGetter
 */
export function useTextTranslation(getText, enabledGetter, automaticGetter) {
  const { t } = useI18n()
  const { enabled, targetLanguage, targetLanguageName, ignoredLanguages } = useTextTranslationSettings(enabledGetter)
  const automatic = computed(() => !!store.getters[automaticGetter])
  // A video's description is usually in its spoken language
  const getLikelyLanguage = inject(likelyTextLanguageKey, null)

  const available = ref(false)
  const loading = ref(false)
  const showTranslation = ref(false)
  /** @type {import('vue').ShallowRef<{ source: string, language: string, text: string } | null>} */
  const translation = shallowRef(null)
  let detectionGeneration = 0
  // Each text is translated automatically only once, and not after the user
  // translated it by hand, so Show original sticks
  /** @type {Set<string>} */
  const handledKeys = new Set()
  const getKey = () => `${targetLanguage.value}\n${getText()}`
  // The text and language that detection last offered a translation for
  let offeredKey = ''
  let disposed = false
  onScopeDispose(() => { disposed = true })

  watch([getText, targetLanguage, ignoredLanguages, enabled, automatic], async ([text, language, ignored, isEnabled, isAutomatic], previous) => {
    const generation = ++detectionGeneration
    available.value = false
    offeredKey = ''
    if (previous && previous[0] !== text) showTranslation.value = false
    if (!isEnabled || !language || text.trim() === '') return

    try {
      const offer = await shouldOfferCommentTranslation(text, language, ignored)
      if (generation !== detectionGeneration) return
      available.value = offer
      if (offer) offeredKey = `${language}\n${text}`
      if (offer && isAutomatic) translateAutomatically(text, language)
    } catch (error) {
      console.error('Text language detection failed', error)
    }
  }, { immediate: true })

  /** The translated plain text while it is shown, otherwise `null`. */
  const translatedText = computed(() => {
    const current = translation.value
    if (!available.value || !showTranslation.value || current === null) return null
    if (current.language !== targetLanguage.value || current.source !== getText()) return null
    return current.text
  })

  /**
   * @param {string} source
   * @param {string} language
   */
  function translateAutomatically(source, language) {
    const key = `${language}\n${source}`
    if (handledKeys.has(key)) return

    queueAutomaticTranslation(
      () => !disposed && automatic.value && translatedText.value === null &&
        !handledKeys.has(key) && offeredKey === key && getKey() === key,
      () => {
        // Another text is still loading, after which this one is tried again
        if (loading.value) return
        handledKeys.add(key)
        return loadTranslation(true)
      }
    )
  }

  async function toggleTranslation() {
    handledKeys.add(getKey())
    if (translatedText.value !== null) {
      showTranslation.value = false
      return
    }

    await loadTranslation(false)
  }

  /**
   * @param {boolean} automatically failed automatic translations leave the Translate button without a toast
   */
  async function loadTranslation(automatically) {
    const source = getText()
    const language = targetLanguage.value
    if (translation.value?.source === source && translation.value.language === language) {
      showTranslation.value = true
      return
    }
    if (loading.value) return

    loading.value = true
    try {
      // Loaded on demand, as most pages never translate anything.
      const { translateDescriptionText } = await import('../helpers/translation/index')
      const text = await translateDescriptionText(source, language, { automatic: automatically, likelyLanguage: getLikelyLanguage?.() })
      translation.value = { source, language, text }
      // The text may have changed meanwhile, in which case the translation stays hidden.
      showTranslation.value = getText() === source
    } catch (error) {
      // A download the user declined, or one that automatic translations don't start, needs no message.
      if (!(error instanceof TranslationDownloadNotConfirmedError)) {
        console.error(error)
        if (!automatically) showApiErrorToast(t('Text Translation.Translation failed'), error)
      }
    } finally {
      loading.value = false
      // The text or language may have changed while this one was loading
      if (!disposed && automatic.value && offeredKey === getKey() && translatedText.value === null) {
        translateAutomatically(getText(), targetLanguage.value)
      }
    }
  }

  return { available, loading, translatedText, targetLanguageName, toggleTranslation }
}
