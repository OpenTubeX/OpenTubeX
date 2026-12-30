import { withoutWatchedDiscoveryVideos } from './history'
import { withoutLowViewSearchResults } from './search-minimum-views'

/**
 * A search for only Shorts still shows them.
 * @param {object} getters the store getters
 * @param {string} type the type of results the search is for
 * @returns {boolean}
 */
const hidesShorts = (getters, type) => getters.getHideSearchShorts && type !== 'shorts'

/**
 * Whether the settings can hide most of a page of results.
 * @param {object} getters the store getters
 * @param {string} type the type of results the search is for
 * @returns {boolean}
 */
export function canHideMostSearchResults(getters, type) {
  return getters.getSearchMinimumViews > 0 || hidesShorts(getters, type)
}

/**
 * Drops the YouTube search results that the user's settings hide.
 * @template {{ type?: string, videoId?: string, viewCount?: unknown, isShort?: boolean }} T
 * @param {T[]} results
 * @param {object} getters the store getters
 * @param {string} type the type of results the search is for
 * @returns {T[]}
 */
export function getVisibleSearchResults(results, getters, type) {
  const visible = withoutLowViewSearchResults(withoutWatchedDiscoveryVideos(results, getters), getters.getSearchMinimumViews)
  return hidesShorts(getters, type) ? visible.filter(result => !result.isShort) : visible
}
