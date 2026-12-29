import { computed, watch } from 'vue'

import store from '../store/index'
import { refreshRssFeedsIfNeeded, rssFeedCacheReady, rssFeedItems, rssFeedsLoadPending, shownRssFeeds } from '../helpers/rssFeeds'

/**
 * The cached items of the followed RSS feeds. They load on first use, unless
 * fetching on startup is disabled and they are cached, and after feeds were
 * added in the settings. Only the feeds without cached items load then.
 * `cacheLoading` tells that the items aren't known yet, as the cache loads and
 * the windows agree on a refresh before the feeds that need it start loading.
 * `shownFeeds` are the feeds whose items show for the selected subscription group.
 * @param {() => boolean} [enabled]
 */
export function useFollowedRssFeedItems(enabled = () => true) {
  /** @type {import('vue').ComputedRef<import('../helpers/rssFeeds').RssFeed[]>} */
  const feeds = computed(() => enabled() ? store.getters.getFollowedRssFeeds : [])
  const shownFeeds = computed(() => enabled() ? shownRssFeeds.value : [])
  const feedUrls = computed(() => new Set(shownFeeds.value.map(feed => feed.url)))
  const feedAvatars = computed(() => new Map(feeds.value.map(feed => [feed.url, feed.avatar ?? null])))

  // Removed feeds disappear right away, without waiting for the next refresh
  const items = computed(() => feedUrls.value.size === 0 ? [] : rssFeedItems.value.filter(item => feedUrls.value.has(item.feedUrl)))
  const cacheLoading = computed(() => feeds.value.length > 0 && (!rssFeedCacheReady.value || rssFeedsLoadPending.value))

  watch(feeds, (value) => {
    if (value.length > 0) refreshRssFeedsIfNeeded()
  }, { immediate: true })

  return { feeds, shownFeeds, feedUrls, feedAvatars, items, cacheLoading }
}
