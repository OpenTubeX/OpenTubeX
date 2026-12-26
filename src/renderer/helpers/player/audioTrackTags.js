import { generateAudioTrackField } from '../api/local'

/**
 * googlevideo puts the audio track details into a stream's URL, which yt-dlp
 * and Yattee's server don't report.
 * @param {import('youtubei.js').Misc.Format} format
 * @param {URL} url
 * @param {{ language: string | null, isDrc?: boolean }} fallback what the format's source says itself
 */
export function applyAudioTrackTags(format, url, { language, isDrc = false }) {
  const xtags = (url.searchParams.get('xtags') ?? '').split(':')
  format.language = xtags.find(tag => tag.startsWith('lang='))?.split('=')[1] || language
  format.is_drc = xtags.includes('drc=1') || isDrc

  const audioContent = xtags.find(tag => tag.startsWith('acont='))?.split('=')[1]
  format.is_dubbed = audioContent === 'dubbed'
  format.is_descriptive = audioContent === 'descriptive'
  format.is_secondary = audioContent === 'secondary'
  format.is_auto_dubbed = audioContent === 'dubbed-auto'
  format.is_original = audioContent === 'original' ||
    (
      !format.is_dubbed &&
      !format.is_descriptive &&
      !format.is_secondary &&
      !format.is_auto_dubbed &&
      !format.is_drc
    )
}

/**
 * YouTube only labels the audio tracks when there is more than one to choose from
 * @template {import('youtubei.js').Misc.Format[]} T
 * @param {T} formats
 * @returns {T}
 */
export function addAudioTrackFields(formats) {
  const audioFormats = formats.filter(format => format.has_audio)
  if (new Set(audioFormats.map(format => `${format.language}-${format.is_original}`)).size > 1) {
    // match YouTube's local API response with English
    const languageNames = new Intl.DisplayNames('en-US', { type: 'language', languageDisplay: 'standard' })

    for (const format of audioFormats) {
      generateAudioTrackField(format, languageNames)
    }
  }

  return formats
}
