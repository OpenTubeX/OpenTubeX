import { isYouTubeSubtitleUrl } from '../../../youtubeSubtitle.js'
import { isLiteBuild } from '../ytDlpCapabilities.js'
import { usesYtDlpCookiesFor } from '../../../ytDlpCookieUses.js'
import { getCaptionTranslationLanguage, getTranslatedCaptionUrl } from './captionTranslation.js'

export function shouldUseSubtitleCookies(url, getters) {
  // Lite Android builds cannot fetch subtitles through yt-dlp.
  return Boolean(!isLiteBuild &&
    usesYtDlpCookiesFor(getters.getYtDlpCookieUses, 'subtitles') && isYouTubeSubtitleUrl(url))
}

/**
 * Whether a caption URL asks for a translation, which only loads once the
 * track is shown, as translating it takes a while and may download a model.
 * @param {string} url
 */
export function isTranslatedCaptionUrl(url) {
  return getCaptionTranslationLanguage(url) !== null
}

/** @typedef {(text: string, targetLanguage: string, sourceLanguage?: string, service?: 'youtube' | 'device', automatic?: boolean) => Promise<string>} CaptionTranslate */

/** @type {CaptionTranslate} */
async function translateWithService(text, targetLanguage, sourceLanguage, service, automatic) {
  const { translateLines } = await import('../translation/index.js')
  return await translateLines(text, targetLanguage, { sourceLanguage, service, automatic })
}

/**
 * Translates the original track of a translated YouTube caption URL. The track
 * names its language, which short caption lines are hard to detect from, and
 * each translation service keeps its own results.
 * @param {string} url
 * @param {string} translationLanguage
 * @param {CaptionTranslate} translate
 * @param {'youtube' | 'device'} service
 * @param {boolean} automatic
 */
async function translateOriginalCaption(url, translationLanguage, translate, service, automatic) {
  const sourceLanguage = new URL(url).searchParams.get('lang') ?? undefined
  const load = () => getTranslatedCaptionUrl(url, translationLanguage,
    (text, language) => translate(text, language, sourceLanguage, service, automatic).catch((error) => {
      if (automatic && error?.name === 'TranslationDownloadNotConfirmedError' && !error.declined) skippedDownloads.add(error)
      throw error
    }), undefined,
    `${service}\n${url}`)
  try {
    return await load()
  } catch (error) {
    // Picking captions that waited for an automatic translation, which skipped the
    // model download without asking, downloads it.
    if (automatic || !skippedDownloads.has(error)) throw error
    return await load()
  }
}

/**
 * Downloads that automatic caption translations skipped without asking.
 * @type {WeakSet<Error>}
 */
const skippedDownloads = new WeakSet()

/**
 * @param {string} url
 * @param {Record<string, unknown>} getters
 * @param {{ ytDlpGetSubtitle: (url: string) => Promise<string | { error: string } | null> } | null} [bridge]
 * @param {CaptionTranslate} [translate]
 * @param {object} [options]
 * @param {boolean} [options.automatic] whether the user didn't pick the captions, such as ones shown by default,
 *   which then don't download a language model unless models download automatically
 * @returns {Promise<string>}
 */
export async function getSubtitleRequestUrl(url, getters, bridge, translate = translateWithService, { automatic = false } = {}) {
  const translationLanguage = getCaptionTranslationLanguage(url)
  // A track is translated by one service, even if the setting changes while it loads.
  const service = getters.getTranslationService
  // Translating on the device asks YouTube for no translation, not even with the account's cookies.
  if (translationLanguage !== null && service === 'device') {
    return await translateOriginalCaption(url, translationLanguage, translate, service, automatic)
  }
  try {
    const authenticatedUrl = await getAuthenticatedSubtitleUrl(url, getters, bridge)
    if (authenticatedUrl !== url || translationLanguage === null) return authenticatedUrl
  } catch (error) {
    if (translationLanguage === null) throw error
    console.warn('Translating the original captions, as the translation could not be loaded with the configured cookies', error)
  }
  // YouTube only translates captions for signed-in accounts
  return await translateOriginalCaption(url, translationLanguage, translate, service, automatic)
}

/**
 * @param {string} url
 * @param {Record<string, unknown>} getters
 * @param {{ ytDlpGetSubtitle: (url: string) => Promise<string | { error: string } | null> } | null} [bridge]
 * @returns {Promise<string>}
 */
async function getAuthenticatedSubtitleUrl(url, getters, bridge) {
  if (!shouldUseSubtitleCookies(url, getters)) {
    return url
  }

  if (bridge === undefined) {
    bridge = process.env.IS_CAPACITOR
      ? (await import('../ytDlp')).ytDlp
      : globalThis.window?.ftElectron
  }
  if (!bridge) return url

  const result = await bridge.ytDlpGetSubtitle(url)
  if (result === null) return url
  if (typeof result !== 'string') throw new Error(result.error)
  const params = new URL(url).searchParams
  // The WebVTT parser also reads YouTube's srv3 captions (`youtubeTimedText.js`)
  const mimeType = params.get('fmt') === 'srt' ? 'text/srt' : 'text/vtt'
  // The data URL hides the YouTube URL from Shaka's response filter, so apply
  // its automatic-caption positioning correction before handing over the text.
  const text = params.get('fmt') === 'vtt' && params.get('caps') === 'asr' && params.get('kind') === 'asr'
    ? result.replaceAll(/ align:start position:(?:10)?0%$/gm, '')
    : result
  return `data:${mimeType};charset=utf-8,${encodeURIComponent(text)}`
}
