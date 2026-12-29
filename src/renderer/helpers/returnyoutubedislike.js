import store from '../store/index'
import { capacitorHttpFetch } from './api/capacitor-http'

/** Public Return YouTube Dislike instances, offered in the settings. */
export const RYD_INSTANCES = ['https://ryd-proxy.kavin.rocks', 'https://returnyoutubedislikeapi.com']

/**
 * Fetches the dislike count for a video using the Return YouTube Dislike API
 * (or a compatible proxy) configured in the user settings.
 *
 * @param {string} videoId
 * @param {AbortSignal} signal
 * @returns {Promise<number>} The dislike count reported by the API, or `NaN`
 *   if the response did not contain a valid number.
 */
export async function getVideoDislikes(videoId, signal) {
  const url = store.getters.getReturnYouTubeDislikesUrl

  let requestUrl
  // The official API has a different URL scheme to the proxies
  if (new URL(url).hostname.replace('www.', '') === 'returnyoutubedislikeapi.com') {
    requestUrl = `https://returnyoutubedislikeapi.com/Votes?videoId=${encodeURIComponent(videoId)}`
  } else {
    requestUrl = `${url}/votes/${encodeURIComponent(videoId)}`
  }

  // Some instances, including the default proxy, send no CORS headers,
  // so the mobile WebView has to use the native HTTP client.
  const response = await (process.env.IS_CAPACITOR
    ? capacitorHttpFetch(requestUrl, { allowHttp: true, signal })
    : fetch(requestUrl, { signal }))
    .then(res => res.json())

  return response.dislikes
}
