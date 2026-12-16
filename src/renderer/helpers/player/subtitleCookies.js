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
 * @param {string} text
 * @param {string} targetLanguage
 * @param {string} [sourceLanguage]
 * @param {'youtube' | 'device'} [service]
 * @returns {Promise<string>}
 */
async function translateWithService(text, targetLanguage, sourceLanguage, service) {
  const { translateLines } = await import('../translation/index.js')
  return await translateLines(text, targetLanguage, { sourceLanguage, service })
}

/**
 * Translates the original track of a translated YouTube caption URL. The track
 * names its language, which short caption lines are hard to detect from, and
 * each translation service keeps its own results.
 * @param {string} url
 * @param {string} translationLanguage
 * @param {(text: string, targetLanguage: string, sourceLanguage?: string, service?: 'youtube' | 'device') => Promise<string>} translate
 * @param {'youtube' | 'device'} service
 */
async function translateOriginalCaption(url, translationLanguage, translate, service) {
  const sourceLanguage = new URL(url).searchParams.get('lang') ?? undefined
  return await getTranslatedCaptionUrl(url, translationLanguage,
    (text, language) => translate(text, language, sourceLanguage, service), undefined,
    `${service}\n${url}`)
}

/**
 * @param {string} url
 * @param {Record<string, unknown>} getters
 * @param {{ ytDlpGetSubtitle: (url: string) => Promise<string | { error: string } | null> } | null} [bridge]
 * @param {(text: string, targetLanguage: string, sourceLanguage?: string, service?: 'youtube' | 'device') => Promise<string>} [translate]
 * @returns {Promise<string>}
 */
export async function getSubtitleRequestUrl(url, getters, bridge, translate = translateWithService) {
  const translationLanguage = getCaptionTranslationLanguage(url)
  // A track is translated by one service, even if the setting changes while it loads.
  const service = getters.getTranslationService
  // Translating on the device asks YouTube for no translation, not even with the account's cookies.
  if (translationLanguage !== null && service === 'device') {
    return await translateOriginalCaption(url, translationLanguage, translate, service)
  }
  try {
    const authenticatedUrl = await getAuthenticatedSubtitleUrl(url, getters, bridge)
    if (authenticatedUrl !== url || translationLanguage === null) return authenticatedUrl
  } catch (error) {
    if (translationLanguage === null) throw error
    console.warn('Translating the original captions, as the translation could not be loaded with the configured cookies', error)
  }
  // YouTube only translates captions for signed-in accounts
  return await translateOriginalCaption(url, translationLanguage, translate, service)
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
  const mimeType = params.get('fmt') === 'srt' ? 'text/srt' : 'text/vtt'
  // The data URL hides the YouTube URL from Shaka's response filter, so apply
  // its automatic-caption positioning correction before handing over the text.
  const text = mimeType === 'text/vtt' && params.get('caps') === 'asr' && params.get('kind') === 'asr'
    ? result.replaceAll(/ align:start position:(?:10)?0%$/gm, '')
    : result
  return `data:${mimeType};charset=utf-8,${encodeURIComponent(text)}`
}
