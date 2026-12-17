// Sites answer requests from IP addresses they block, such as those of VPN
// servers and Tor exits, with one of these, which yt-dlp reports as `HTTP Error <status>`.
const BLOCKED_REQUEST = /\bHTTP Error (?:403|412|429)\b/

/**
 * Whether a yt-dlp error may come from a site that blocks the proxy yt-dlp used.
 * @param {unknown} error
 * @param {boolean} useProxy
 * @returns {boolean}
 */
export function mayBeBlockedProxy(error, useProxy) {
  return useProxy && typeof error === 'string' && BLOCKED_REQUEST.test(error)
}

/**
 * Adds a hint to a message that ends with a yt-dlp error the proxy may cause.
 * @param {string} message
 * @param {unknown} error
 * @param {boolean} useProxy
 * @param {(key: string) => string} translate
 * @returns {string}
 */
export function appendProxyBlockHint(message, error, useProxy, translate) {
  if (!mayBeBlockedProxy(error, useProxy)) return message
  // The messages end with yt-dlp's English error, which often lacks a full stop
  const sentence = /[.!?]$/.test(message) ? message : `${message}.`
  return `${sentence} ${translate('Settings.Proxy Settings.Proxy May Be Blocked')}`
}
