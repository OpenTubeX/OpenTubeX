import { toRaw } from 'vue'

import i18n from '../i18n/index'
import store from '../store/index'
import { isTextInUnreadableLanguage } from './comment-translations'
import { getReadableLanguages, isReadableLanguage } from './readable-languages'
import { getCachedOembedInfo, getOembedTitle } from './utils'

const DETECTION_CACHE_LIMIT = 1000
/** @type {Map<string, boolean>} Whether text is in an unreadable language, by readable languages and text */
const unreadableTextCache = new Map()

/**
 * @returns {string[]}
 */
export function getReadableLanguagesFromSettings() {
  return getReadableLanguages({
    appLocale: i18n.global.locale.value,
    contentLanguage: store.getters.getContentLanguage,
    languages: store.getters.getCommentTranslationIgnoredLanguages
  })
}

/**
 * The spoken language of a video, which its title and description usually share.
 * @param {import('youtubei.js').YT.VideoInfo} videoInfo
 * @returns {string | undefined}
 */
export function getOriginalVideoLanguage(videoInfo) {
  // Videos with dubs mark the original audio track
  const originalAudio = videoInfo.streaming_data?.adaptive_formats
    .find(format => format.has_audio && format.is_original)?.language
  if (originalAudio) return originalAudio

  // Otherwise the single automatic caption track transcribes the only audio track
  const automaticCaptions = videoInfo.captions?.caption_tracks?.filter(caption => caption.kind === 'asr') ?? []
  return automaticCaptions.length === 1 ? automaticCaptions[0].language_code : undefined
}

/**
 * Whether to show original text instead of YouTube's translation of it, once
 * the Prefer untranslated video text setting applies. Returns synchronously
 * when the answer is known, so cached results don't flash the other text.
 * @param {string} original
 * @param {string | null | undefined} translated
 * @param {string} [language] the language of the original text, when YouTube tells it, such as the original audio language
 * @returns {boolean | Promise<boolean>}
 */
export function showsOriginalText(original, translated, language) {
  if (store.getters.getAvoidTranslationLanguages !== 'readable' || !translated || original === translated) {
    return true
  }

  const readableLanguages = getReadableLanguagesFromSettings()
  if (language) return isReadableLanguage(language, readableLanguages)

  const key = `${readableLanguages.join()}\n${original}`
  const cached = unreadableTextCache.get(key)
  if (cached !== undefined) return !cached

  return isTextInUnreadableLanguage(original, readableLanguages)
    .then((unreadable) => {
      if (unreadableTextCache.size >= DETECTION_CACHE_LIMIT) {
        unreadableTextCache.delete(unreadableTextCache.keys().next().value)
      }
      unreadableTextCache.set(key, unreadable)
      return !unreadable
    })
    // Undetectable text keeps the original, which the setting prefers.
    .catch(() => true)
}

/**
 * The title to show for a video when untranslated text is preferred, from the oEmbed cache.
 * @param {string} videoId
 * @param {string | null | undefined} translatedTitle the title YouTube returned in the content language
 * @returns {string | null} null while the original title or its language is unknown
 */
export function getCachedPreferredVideoTitle(videoId, translatedTitle) {
  const original = getCachedOembedInfo(videoId)?.title
  if (!original) return null

  const showsOriginal = showsOriginalText(original, translatedTitle)
  if (showsOriginal instanceof Promise) return null
  return showsOriginal ? original : translatedTitle
}

/**
 * The title that cards show for a video instead of the one YouTube sent: the
 * one from DeArrow, or the untranslated one, as far as the caches hold them.
 * @param {{ videoId: string, title?: string | null }} video
 * @returns {string | null}
 */
export function getCachedShownTitle({ videoId, title }) {
  const deArrowTitle = store.getters.getUseDeArrowTitles ? toRaw(store.getters.getDeArrowCache)[videoId]?.title : null
  if (deArrowTitle) return deArrowTitle
  return store.getters.getAvoidTranslation === 'entire_app' ? getCachedPreferredVideoTitle(videoId, title) : null
}

/**
 * The title to show for a video when untranslated text is preferred.
 * @param {string} videoId
 * @param {string | null | undefined} translatedTitle the title YouTube returned in the content language
 * @returns {Promise<string | null>} null when the original title is unavailable
 */
export async function getPreferredVideoTitle(videoId, translatedTitle) {
  const original = await getOembedTitle(videoId)
  if (!original) return null

  return await showsOriginalText(original, translatedTitle) ? original : (translatedTitle ?? original)
}
