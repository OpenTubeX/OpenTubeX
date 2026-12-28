import store from '../../store/index'
import { createInvidiousFeedParsers } from './invidious-feed-parsers'

const { youtubeImageUrlToInvidious } = createInvidiousFeedParsers(
  () => store.getters.getApiServerUrl,
  () => store.getters.getBackendPreference !== 'yattee'
)

export { youtubeImageUrlToInvidious }

/**
 * @param {string} url
 * @param {string?} currentInstance
 * @returns {string}
 */
export function invidiousImageUrlToInvidious(url, currentInstance = null) {
  return url.replaceAll('/ggpht/', `${currentInstance}/ggpht/`)
}
