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
