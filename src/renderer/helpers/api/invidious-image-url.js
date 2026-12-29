import store from '../../store/index'
import { createInvidiousFeedParsers } from './invidious-feed-parsers'

const { youtubeImageUrlToInvidious } = createInvidiousFeedParsers(
  () => store.getters.getApiServerUrl,
  () => store.getters.getBackendPreference !== 'yattee'
)

export { youtubeImageUrlToInvidious }

/**
 * Points proxied images to an instance, if there is one, as Yattee servers need
 * none. Their addresses in comments name no instance, and saved ones can name another.
 * @param {string} url an address, or HTML with addresses
 * @param {string?} currentInstance
 * @returns {string}
 */
export function invidiousImageUrlToInvidious(url, currentInstance = null) {
  if (!currentInstance) return url
  return url.replaceAll(/(?:https?:\/\/[^\s"'<>]+?)?\/ggpht\//g, `${currentInstance}/ggpht/`)
}
