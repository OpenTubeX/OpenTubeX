// @ts-check

/** Bilibili's APIs, which reject requests with the origin of another site, such as the app's */
const BILIBILI_API_HOSTS = new Set(['api.bilibili.com', 'api.live.bilibili.com', 'app.bilibili.com'])

/**
 * Sends a request of the app to Bilibili's APIs without the app's origin.
 * @param {URL} url
 * @param {Record<string, string | string[]>} requestHeaders
 */
export function removeBilibiliApiOrigin(url, requestHeaders) {
  if (url.protocol !== 'https:' || !BILIBILI_API_HOSTS.has(url.hostname)) return
  for (const name of Object.keys(requestHeaders)) {
    if (name.toLowerCase() === 'origin') delete requestHeaders[name]
  }
}
