/**
 * @param {unknown} value
 * @returns {boolean}
 */
export function isYtDlpMediaUrl(value) {
  if (typeof value !== 'string' || value.length > 8192 || /\s/.test(value)) return false
  try {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
  } catch {
    return false
  }
}
