// How the page asks the TV's service for YouTube's answers, see service/youtube.js.

export const YOUTUBE_PATH = '/youtube/'
/** The address that answered, after redirects. */
export const FINAL_URL_HEADER = 'x-opentubex-url'
/** `manual` returns a redirect instead of following it. */
export const REDIRECT_HEADER = 'x-opentubex-redirect'

// The same hosts as in browser-extension/rules.json
const HOSTS = /(?:^|\.)(?:youtube|googlevideo|ytimg|ggpht|googleusercontent)\.com$/

/** @param {URL | null} url */
export function isServedByYouTube(url) {
  return url !== null && url.protocol === 'https:' && url.port === '' && url.username === '' && url.password === '' &&
    HOSTS.test(url.hostname)
}
