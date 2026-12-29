import { computed } from 'vue'

import store from '../store/index'
import { useVisibleSubscriptionTabs } from '../composables/useVisibleSubscriptionTabs'
import { loadRssFeedCache, rssFeedItems, setRssFeedFilter } from './rssFeeds'
import { normalizeHttpUrl } from '../../sharedUtils'

/**
 * Feeds have no page, so their names link to the RSS tab with only their
 * items, like the feeds of the channel list.
 */

const visibleSubscriptionTabs = useVisibleSubscriptionTabs()
/** @type {import('vue').ComputedRef<Map<string, import('./rssFeeds').RssFeed>>} */
const followedFeeds = computed(() => new Map(store.getters.getFollowedRssFeeds.map(feed => [feed.url, feed])))
/**
 * The followed feeds of the cached media files, such as podcast episodes, by
 * the files' addresses. Removed feeds keep their cached items for a while, so
 * a file that another followed feed also lists links to that one.
 */
const mediaFileFeedUrls = computed(() => {
  const followed = followedFeeds.value
  /** @type {Map<string, string>} */
  const feedUrls = new Map()
  for (const item of rssFeedItems.value) {
    if (item.enclosure === true && !feedUrls.has(item.url) && followed.has(item.feedUrl)) feedUrls.set(item.url, item.feedUrl)
  }
  return feedUrls
})

/**
 * @param {string} feedUrl
 * @returns {{ to: import('vue-router').RouteLocationRaw, 'data-tab-title': string, onClick: () => void } | null}
 * the attributes of the router link, or null when the feed isn't followed or the RSS tab is hidden
 */
export function getRssFeedLinkAttributes(feedUrl) {
  const feed = followedFeeds.value.get(feedUrl)
  if (!feed || !visibleSubscriptionTabs.value.includes('feeds')) return null
  return {
    to: { path: '/subscriptions', query: { tab: 'feeds', rssFeed: feed.url } },
    'data-tab-title': feed.title || feed.url,
    // The page only applies the query when it changes, so a link to the address
    // that is already open, after the header's filter changed, applies it here
    onClick: () => setRssFeedFilter(feed.url)
  }
}

let cacheRequested = false

/**
 * The followed feed of a media file, such as a podcast episode in the history
 * or a playlist, whose entries don't save their feed.
 * @param {string} url
 * @returns {string | null}
 */
export function findMediaFileFeedUrl(url) {
  if (followedFeeds.value.size === 0 || !visibleSubscriptionTabs.value.includes('feeds')) return null
  // The cached items only load on their own for the pages that list them
  if (!cacheRequested) {
    cacheRequested = true
    loadRssFeedCache().then(() => {}, error => console.error('Failed to read the RSS feed items', error))
  }
  const href = normalizeHttpUrl(url)
  return href === null ? null : (mediaFileFeedUrls.value.get(href) ?? null)
}
