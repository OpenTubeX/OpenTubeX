import { computed, watch } from 'vue'

import store from '../store/index'
import { getCachedRssFeedUrls, refreshRssFeeds, rssFeedCacheLoaded, rssFeedItems } from '../helpers/rssFeeds'

/**
 * The cached items of the followed RSS feeds. They load on first use, unless
 * fetching on startup is disabled and they are cached, and after feeds were
 * added in the settings. Only the feeds without cached items load then.
 * @param {() => boolean} [enabled]
 */
export function useFollowedRssFeedItems(enabled = () => true) {
  /** @type {import('vue').ComputedRef<import('../helpers/rssFeeds').RssFeed[]>} */
  const feeds = computed(() => enabled() ? store.getters.getFollowedRssFeeds : [])
  const feedUrls = computed(() => new Set(feeds.value.map(feed => feed.url)))
  const feedAvatars = computed(() => new Map(feeds.value.map(feed => [feed.url, feed.avatar ?? null])))

  // Removed feeds disappear right away, without waiting for the next refresh
  const items = computed(() => feedUrls.value.size === 0 ? [] : rssFeedItems.value.filter(item => feedUrls.value.has(item.feedUrl)))

  watch(feeds, async (value) => {
    if (value.length === 0) return
    await rssFeedCacheLoaded
    // The feeds changed meanwhile, and the watcher ran again for them
    if (value !== feeds.value) return
    const cachedUrls = getCachedRssFeedUrls()
    if (value.some(feed => !cachedUrls.has(feed.url))) {
      // Feeds that never loaded, for example because they failed, don't reload the cached ones
      refreshRssFeeds(value, { cachedUrls })
    }
  }, { immediate: true })

  return { feeds, feedUrls, feedAvatars, items }
}
