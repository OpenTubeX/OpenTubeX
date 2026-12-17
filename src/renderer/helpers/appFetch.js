/**
 * Requests another site. Requests go through the native HTTP client on
 * mobile, as sites don't send CORS headers for the app's pages, and only over
 * HTTPS there.
 * @param {string} url
 * @param {RequestInit} options
 */
export async function appFetch(url, options) {
  if (process.env.IS_CAPACITOR) {
    const { capacitorHttpFetch } = await import('./api/capacitor-http')
    return await capacitorHttpFetch(url, options)
  }
  return await fetch(url, options)
}

/**
 * `appFetch` that also requests HTTP addresses on mobile, for feeds and
 * self-hosted RSSHub servers, which don't always use HTTPS.
 * @param {string} url
 * @param {RequestInit} options
 */
export async function appFetchAllowingHttp(url, options) {
  if (process.env.IS_CAPACITOR) {
    const { capacitorHttpFetch } = await import('./api/capacitor-http')
    return await capacitorHttpFetch(url, { ...options, allowHttp: true })
  }
  return await fetch(url, options)
}
