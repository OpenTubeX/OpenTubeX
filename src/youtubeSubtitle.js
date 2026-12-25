/**
 * yt-dlp names translations of uploaded tracks after both, e.g. `de-en` or `de-en-<track name>`.
 * @param {string} targetLanguage the caption URL's `tlang`
 * @param {string | null} sourceLanguage its `lang`
 */
export function getTranslationLanguage(targetLanguage, sourceLanguage) {
  const source = sourceLanguage?.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return (source && targetLanguage.match(new RegExp(`^(.+?)-${source}(?:-.+)?$`))?.[1]) || targetLanguage
}

/**
 * Only YouTube's subtitle endpoint may use the configured playback cookies.
 * @param {unknown} value
 * @returns {boolean}
 */
export function isYouTubeSubtitleUrl(value) {
  if (typeof value !== 'string') return false
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.hostname === 'www.youtube.com' &&
      url.port === '' && url.username === '' && url.password === '' &&
      url.pathname === '/api/timedtext' && ['vtt', 'srt', 'srv3'].includes(url.searchParams.get('fmt'))
  } catch {
    return false
  }
}

/**
 * YouTube's WebVTT of automatic captions keeps each line until the next one starts, however long
 * nobody speaks. Its SRT says when the line ends, for players that can't read srv3
 * (`youtubeTimedText.js`), which has the timing of each word too.
 * @param {string} url
 * @returns {string} the SRT URL of automatic captions, or the unchanged URL of anything else
 */
export function toTimedAutomaticCaptionUrl(url) {
  if (!isYouTubeSubtitleUrl(url)) return url
  const parsed = new URL(url)
  if (parsed.searchParams.get('kind') !== 'asr' || parsed.searchParams.get('fmt') !== 'vtt') return url
  parsed.searchParams.set('fmt', 'srt')
  return parsed.toString()
}

/**
 * @param {string} text
 * @returns {string}
 */
export function srtToWebVtt(text) {
  return 'WEBVTT\n\n' + text.replace(/^\uFEFF/, '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll(/^(\d+:\d{2}:\d{2}),(\d{3} --> \d+:\d{2}:\d{2}),(\d{3})/gm, '$1.$2.$3')
}
