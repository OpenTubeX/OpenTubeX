import { usesInvidiousApi } from './apiBackends.js'

/**
 * @param {object} options
 * @param {boolean} options.supportsLocalApi
 * @param {'local' | 'invidious' | 'yattee'} options.backendPreference
 * @param {boolean} options.backendFallback
 * @returns {boolean}
 */
export function isTrendingAvailable({ supportsLocalApi, backendPreference, backendFallback }) {
  return supportsLocalApi && (backendFallback || backendPreference === 'local')
}

/**
 * @param {object} options
 * @param {'local' | 'invidious' | 'yattee'} options.backendPreference
 * @param {boolean} options.backendFallback
 * @returns {boolean}
 */
export function isMostPopularAvailable({ backendPreference, backendFallback }) {
  return backendFallback || usesInvidiousApi(backendPreference)
}

/**
 * Removes navigation destinations that cannot be opened in the current app
 * state while preserving the configured order.
 *
 * @param {string[]} items
 * @param {object} options
 * @param {boolean} options.supportsLocalApi
 * @param {'local' | 'invidious' | 'yattee'} options.backendPreference
 * @param {boolean} options.backendFallback
 * @param {boolean} options.showWatchStats
 * @param {boolean} options.supportsYtDlp Pages of other platforms play through yt-dlp
 * @param {boolean} options.enableTwitchPage
 * @param {boolean} options.enableTimestampNotes
 * @returns {string[]}
 */
export function filterAvailableNavigationItems(items, options) {
  return items
    .filter(id => id !== 'trending' || isTrendingAvailable(options))
    .filter(id => id !== 'popular' || isMostPopularAvailable(options))
    .filter(id => id !== 'stats' || options.showWatchStats)
    .filter(id => id !== 'twitch' || (options.supportsYtDlp && options.enableTwitchPage))
    .filter(id => id !== 'notes' || options.enableTimestampNotes)
}
