/**
 * Whether yt-dlp may get the address: only web URLs with no embedded credentials.
 * @param {unknown} value
 * @returns {boolean}
 */
export function isYtDlpMediaUrl(value) {
  if (typeof value !== 'string' || value.length > 8192 || /\s/.test(value)) return false
  const url = URL.parse(value)
  return !!url && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
}
