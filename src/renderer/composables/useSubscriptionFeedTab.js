import { computed, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import store from '../store/index'

import { useKeepAliveEffectScope } from './useKeepAliveEffectScope'
import { useSubscriptionChannelUpdates } from './useSubscriptionChannelUpdates'
import { useSubscriptionFeedStatus } from './useSubscriptionFeedStatus'
import { getSubscriptionsForFeed } from '../helpers/subscription-channels'
import { SUBSCRIPTION_FEEDS } from '../helpers/subscriptionFeeds'

/**
 * The feeds that were already fetched automatically, which happens once per window
 * @type {Set<import('../helpers/subscriptionFeeds').SubscriptionFeed>}
 */
const autoFetchedFeeds = new Set()

/**
 * Loads a subscription feed from the cache or the network for its tab, whose
 * list has the template ref `tabUi`.
 * @template T
 * @param {object} options
 * @param {import('../helpers/subscriptionFeeds').SubscriptionFeed} options.feed
 * @param {import('vue').ComputedRef<string>} options.refreshTitle
 * @param {(cacheEntries: object[]) => T[]} options.buildList The items to show from the cache entries of the feed's channels
 * @param {(cacheEntries: object[]) => boolean} [options.isLargeFeed] Whether the feed is too large to rebuild for every refreshed channel
 * @param {boolean} [options.loadsWhenMounted]
 */
export function useSubscriptionFeedTab({ feed, refreshTitle, buildList, isLargeFeed = () => false, loadsWhenMounted = true }) {
  const { t } = useI18n()
  const tabUi = useTemplateRef('tabUi')
  useKeepAliveEffectScope()

  const isLoading = ref(true)
  const items = shallowRef([])
  const attemptedFetch = ref(false)
  /** @type {import('vue').Ref<number | null>} */
  const lastRemoteRefreshSuccessTimestamp = ref(null)

  let alreadyLoadedRemotely = false
  let remoteRefreshRunning = false

  /** @type {import('vue').ComputedRef<boolean>} */
  const subscriptionCacheReady = computed(() => store.getters.getSubscriptionCacheReady)

  const activeSubscriptionList = computed(() => (
    getSubscriptionsForFeed(store.getters.getActiveFeedSubscriptions, feed)
  ))

  const cacheEntries = computed(() => {
    const cache = store.state.subscriptionCache[SUBSCRIPTION_FEEDS[feed].stateCache]
    return activeSubscriptionList.value.map(channel => cache[channel.id]).filter(entry => entry != null)
  })

  const {
    cacheForAllActiveProfileChannelsPresent,
    lastRefreshTimestamp,
    nextAutoRefreshTimestamp
  } = useSubscriptionFeedStatus({ feed, activeSubscriptionList, cacheEntries, lastRemoteRefreshSuccessTimestamp })

  const hasNewContent = computed(() => tabUi.value?.hasNewContent === true)

  // Watching the channel ids instead of deep watching the subscription list,
  // avoids traversing every channel object on unrelated changes
  // and firing on channel name/thumbnail updates
  watch(() => activeSubscriptionList.value.map((channel) => channel.id).join(','), () => {
    lastRemoteRefreshSuccessTimestamp.value = null
    // Without a cache, the previous channels' items would stay until the refresh publishes
    items.value = []
    isLoading.value = true
    loadFromCacheSometimes()
  })

  if (!subscriptionCacheReady.value) {
    watch(subscriptionCacheReady, () => {
      if (!alreadyLoadedRemotely) {
        loadFromCacheSometimes()
      } else if (!remoteRefreshRunning) {
        // The automatic refresh ended before the cache loaded, for example
        // when the startup load failed and was retried
        loadFromCache()
      }
    })
  }

  // Startup shows a trimmed cache first. Show the whole cache once it replaces that.
  watch(() => store.getters.getSubscriptionCachePartial, (partial, wasPartial) => {
    if (partial || !wasPartial || remoteRefreshRunning || !subscriptionCacheReady.value) return
    loadFromCache()
  })

  if (loadsWhenMounted) {
    onMounted(() => {
      if (!store.getters.getFetchSubscriptionsAutomatically || autoFetchedFeeds.has(feed)) {
        loadFromCacheSometimes()
        return
      }

      alreadyLoadedRemotely = true
      refresh(true)
      autoFetchedFeeds.add(feed)
    })
  }

  function loadFromCacheSometimes() {
    // Can only load reliably when cache ready
    if (!subscriptionCacheReady.value) return

    // This method is called on view visible
    if (cacheForAllActiveProfileChannelsPresent.value) {
      attemptedFetch.value = true
      loadFromCache()
      return
    }

    if (store.getters.getFetchSubscriptionsAutomatically) {
      // `isLoading.value = false` is called inside `refresh` when needed
      refresh(true)
      return
    }

    // Auto fetch disabled, show the cache that is available for the profile
    attemptedFetch.value = false
    loadFromCache()
  }

  function loadFromCache() {
    items.value = buildList(cacheEntries.value)
    isLoading.value = false
  }

  // Show the channels that have been fetched so far, instead of waiting for the
  // whole refresh to finish
  const publishRefresh = useSubscriptionChannelUpdates(feed, (refreshSucceeded) => {
    // A finished refresh fills the feed even when the saved cache failed to load
    if (refreshSucceeded || subscriptionCacheReady.value) loadFromCache()
  }, () => isLargeFeed(cacheEntries.value))

  /**
   * @param {boolean} [automatic] Leaves out channels fetched moments ago
   */
  async function refresh(automatic = false) {
    remoteRefreshRunning = true
    const wasShowingCache = !isLoading.value && items.value.length > 0
    isLoading.value = true
    attemptedFetch.value = true

    // Whatever is cached is shown right away, the refresh then replaces it
    // channel by channel
    if (!wasShowingCache && subscriptionCacheReady.value && cacheEntries.value.length > 0) {
      loadFromCache()
    }

    let succeeded = false
    const getLastRefresh = () => store.getters.getSubscriptionRefreshTimestamps[feed].last
    const previousRefresh = getLastRefresh()
    try {
      const { refreshSubscriptionFeedTogether } = await import('../helpers/feedsRefreshedTogether')
      succeeded = await refreshSubscriptionFeedTogether(feed, { t, automatic }) !== null
      // Unchanged when every channel failed
      if (succeeded && getLastRefresh() !== previousRefresh) {
        lastRemoteRefreshSuccessTimestamp.value = getLastRefresh()
      }
    } finally {
      remoteRefreshRunning = false
      // Publishes canceled and failed refreshes too, as a retried cache load waited
      // for them. A hidden feed keeps loading until it shows the result.
      isLoading.value = (succeeded || subscriptionCacheReady.value) && !publishRefresh(succeeded)
    }
  }

  return {
    isLoading,
    items,
    attemptedFetch,
    loadFromCache,
    subscriptionCacheReady,
    /** What the Subscriptions page uses of the tab */
    exposed: { refresh, isLoading, lastRefreshTimestamp, nextAutoRefreshTimestamp, refreshTitle, hasNewContent }
  }
}
