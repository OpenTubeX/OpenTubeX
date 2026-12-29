import { isYtDlpMediaUrl } from '../../ytDlpMediaUrl.js'
import { isYouTubeHostname } from '../../youTubeHostname.js'

export function isYouTubeMediaUrl(value) {
  if (!isYtDlpMediaUrl(value)) return false
  return isYouTubeHostname(new URL(value).hostname)
}

/**
 * Keep YouTube and the selected Invidious instance on their existing routes.
 * Other sites go straight to yt-dlp before the YouTube path parser can mistake
 * e.g. `vimeo.com/12345` for a channel.
 * @param {unknown} value
 * @param {string} invidiousInstanceUrl
 */
export function shouldOpenExternalMediaUrl(value, invidiousInstanceUrl = '') {
  if (!isYtDlpMediaUrl(value)) return false

  const url = new URL(value)
  const hostname = url.hostname.toLowerCase().replace(/\.$/, '')
  if (isYouTubeHostname(hostname) || hostname === 'redirect.invidious.io') return false

  try {
    const instance = new URL(invidiousInstanceUrl)
    const instanceHost = instance.hostname.toLowerCase().replace(/\.$/, '')
    const instancePath = instance.pathname.replace(/\/$/, '')
    if (url.protocol === instance.protocol && hostname === instanceHost && url.port === instance.port &&
      (url.pathname === instancePath || url.pathname.startsWith(`${instancePath}/`))) return false
  } catch { /* No configured instance. */ }

  return true
}
