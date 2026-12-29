// @ts-check
// Loads a caption track as cues, translated when the track asks for it.
import { getSubtitleRequestUrl, isTranslatedCaptionUrl } from '../../renderer/helpers/player/subtitleCookies'
import { createLocalCaption, normalizeLocalCaptionText } from '../../renderer/helpers/player/localCaptions.js'
import { toStyledYouTubeCaptionUrl } from '../../renderer/helpers/player/youtubeTimedText.js'
import { TranslationDownloadNotConfirmedError } from '../../renderer/helpers/translation/downloadConfirmation'
import i18n from '../../renderer/i18n/index'
import store from '../../renderer/store/index'
import { parseCaptions } from './captionCues.js'

/** @typedef {{ url: string }} CaptionTrack */

/** The address of a track without its format and translation. @param {string} url */
const toOriginalUrl = url => {
  const parsed = new URL(url)
  for (const parameter of ['tlang', 'fmt']) parsed.searchParams.delete(parameter)
  return parsed.toString()
}

/**
 * @param {object} input
 * @param {string} input.url of the track
 * @param {boolean} [input.automatic] whether the user didn't pick the captions, which then download no language model
 * @param {CaptionTrack[]} [input.tracks] the video's captions, to find the original of a translation
 * @param {AbortSignal} [signal]
 * @returns {Promise<{ cues: import('./captionCues.js').CaptionCue[], untranslated: boolean, originalIndex: number | null }>}
 *   `untranslated` when the translation needs a model that wasn't downloaded. The app then shows `originalIndex`.
 */
export async function loadCaptions({ url, automatic = false, tracks = [] }, signal) {
  const translated = isTranslatedCaptionUrl(url)
  /** @type {string} */
  let requestUrl
  try {
    requestUrl = await getSubtitleRequestUrl(translated ? url : toStyledYouTubeCaptionUrl(url), store.getters, undefined, undefined, { automatic })
  } catch (error) {
    if (!(error instanceof TranslationDownloadNotConfirmedError)) throw error
    const original = toOriginalUrl(url)
    const index = tracks.findIndex(track => track.url !== url && URL.canParse(track.url) && !isTranslatedCaptionUrl(track.url) && toOriginalUrl(track.url) === original)
    return { cues: [], untranslated: true, originalIndex: index === -1 ? null : index }
  }
  const response = await fetch(requestUrl, { signal })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return { cues: parseCaptions(await response.text()), untranslated: false, originalIndex: null }
}

/**
 * Reads a subtitle file that the user picked. It never leaves the device.
 * @param {{ fileName: string, text: string, usedLabels?: string[] }} input
 */
export function readLocalCaptions({ fileName, text, usedLabels = [] }) {
  const normalized = normalizeLocalCaptionText(fileName, text)
  const caption = createLocalCaption(fileName, normalized, usedLabels)
  const cues = caption ? parseCaptions(normalized) : []
  if (!caption || cues.length === 0) throw new Error(i18n.global.t('Video.Player.Subtitle File.Error'))
  return { label: caption.label, language: caption.language, mimeType: caption.mimeType, cues }
}
