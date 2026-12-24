import store from '../store/index'
import { getPlatform } from '../../platforms/index'
import { SEARCH_CHAR_LIMIT } from '../../constants'
import { defaultSearchSettings, findSearchType, YOUTUBE } from '../../searchSettings.js'
import { requestWithFallback } from './api/fallback'
import { getInvidiousSearchResults } from './api/invidious'
import { getLocalSearchContinuation, getLocalSearchResults } from './api/local'
import { defineSearchFields, filterBySearch } from './localSearch'
import { getPlatformFetch } from './platformFetch'
import { searchPodcastEpisodes, searchPodcasts } from './podcasts'
import { rssFeedCacheLoaded, rssFeedItems } from './rssFeeds'
import { PODCASTS_SOURCE, RSS_SOURCE } from './searchPlatforms'

/**
 * @typedef {import('../../platforms/mergedSearch').SearchSource} SearchSource
 * @typedef {'videos' | 'channels' | 'playlists'} SearchType the types that a search of all platforms finds
 */

const RSS_PAGE_SIZE = 20
const RSS_SEARCH_FIELDS = defineSearchFields(['title', 'author'])

/**
 * @param {string} query
 * @param {SearchType} type
 * @returns {SearchSource['search']}
 */
function searchYouTube(query, type) {
  const settings = { ...defaultSearchSettings(YOUTUBE), type: findSearchType(YOUTUBE, type) }
  const toPage = (results, continuation, fromLocal = false) => ({ results: results.map(data => ({ kind: 'youtube', data, local: fromLocal })), continuation })

  const local = async signal => {
    const { results, continuationData } = await getLocalSearchResults(query, settings, store.getters.getShowFamilyFriendlyOnly, signal)
    return toPage(results, results.length > 0 && continuationData != null ? { local: continuationData } : null, true)
  }
  const invidious = async (signal, page = 1) => {
    const { results, rawResultsCount } = await getInvidiousSearchResults(query, page, settings, signal)
    if (!results) throw new Error('Invidious returned no search results')
    return toPage(results, rawResultsCount > 0 ? { invidiousPage: page + 1 } : null)
  }

  return async (continuation, signal) => {
    if (query.length > SEARCH_CHAR_LIMIT) return toPage([], null)
    if (continuation?.local) {
      const { results, continuationData } = await getLocalSearchContinuation(continuation.local)
      return toPage(results, results.length > 0 && continuationData != null ? { local: continuationData } : null, true)
    }
    if (continuation) return await invidious(signal, continuation.invidiousPage)
    const { result } = await requestWithFallback({ local, invidious }, {
      backend: store.getters.getBackendPreference,
      fallback: store.getters.getBackendFallback,
      signal
    })
    return result
  }
}

/**
 * Finds podcasts as channels, and their episodes as videos. Apple's search has no further pages.
 * @param {string} query
 * @param {SearchType} type
 * @returns {SearchSource['search']}
 */
function searchPodcastDirectory(query, type) {
  return async (_continuation, signal) => ({
    results: type === 'videos'
      ? (await searchPodcastEpisodes(query, signal)).map(item => ({ kind: 'item', item }))
      : (await searchPodcasts(query, signal)).map(podcast => ({ kind: 'podcast', podcast })),
    continuation: null
  })
}

/**
 * Searches the items of the followed feeds that the app has cached.
 * @param {string} query
 * @returns {SearchSource['search']}
 */
function searchRssFeeds(query) {
  // The pages go through the items found at the start, which a refresh of the feeds meanwhile would shift
  let matches = []
  return async (continuation) => {
    if (continuation === null) {
      await rssFeedCacheLoaded
      const feeds = new Map(store.getters.getFollowedRssFeeds.map(feed => [feed.url, feed]))
      matches = filterBySearch(rssFeedItems.value.filter(item => feeds.has(item.feedUrl)), query, RSS_SEARCH_FIELDS)
        .map(item => ({ kind: 'item', item: { ...item, authorAvatar: feeds.get(item.feedUrl).avatar } }))
    }
    const start = continuation ?? 0
    const end = start + RSS_PAGE_SIZE
    return {
      results: matches.slice(start, end),
      continuation: end < matches.length ? end : null
    }
  }
}

/**
 * The sources that a search of all platforms runs on, without those that have
 * nothing of the type, such as Kick for videos.
 * @param {string[]} ids see `getSearchSources`
 * @param {string} query
 * @param {SearchType} type
 * @returns {SearchSource[]}
 */
export function createSearchSources(ids, query, type) {
  return ids.flatMap(id => {
    if (id === YOUTUBE) return [{ id, search: searchYouTube(query, type) }]
    if (id === PODCASTS_SOURCE) return type === 'playlists' ? [] : [{ id, search: searchPodcastDirectory(query, type) }]
    if (id === RSS_SOURCE) return type === 'videos' ? [{ id, search: searchRssFeeds(query) }] : []
    const platform = getPlatform(id)
    const platformType = findSearchType(id, type)
    if (!platform || !platformType) return []
    // Read once, as later pages continue on the server that searched, such as PeerTube's
    const options = platform.searchOptions?.(store.getters)
    return [{
      id,
      search: (continuation, signal) => platform.search(getPlatformFetch(id), query, platformType, continuation, signal, options)
    }]
  })
}
