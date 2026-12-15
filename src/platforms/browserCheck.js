// @ts-check
import { readTextPrefix } from './request.js'

/** How much of a failed page shows whether it is a challenge, whose markers are in its head */
const CHALLENGE_PREFIX_BYTES = 64_000

/**
 * The site only shows the page to browsers that passed a check, such as a
 * Cloudflare challenge. Platforms with `browserCheck` let the user pass it.
 */
export class PlatformBrowserCheckError extends Error {
  /**
   * @param {string} platform the platform's ID, or `rss` for feeds
   * @param {string} url the page that asked for the check
   */
  constructor(platform, url) {
    super(`${platform} asked for a browser check`)
    this.name = 'PlatformBrowserCheckError'
    this.platform = platform
    this.url = url
  }
}

/**
 * Whether a response asks for a browser check: Cloudflare marks its
 * challenges with a header, and its challenge pages name it in their head.
 * The start of a failed response's body is read for that, and the rest
 * cancelled.
 * @param {Response} response
 */
export async function isBrowserCheckResponse(response) {
  if (response.headers.get('cf-mitigated') === 'challenge') return true
  if (response.ok || !response.headers.get('content-type')?.includes('text/html')) return false
  return /challenges\.cloudflare\.com|_cf_chl_opt|<title>Just a moment\.\.\.<\/title>/i.test(await readTextPrefix(response, CHALLENGE_PREFIX_BYTES))
}
