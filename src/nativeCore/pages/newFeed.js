// @ts-check
// The New feed: everything of the other feeds that the user has not seen.
import { computed, onScopeDispose, ref, shallowRef, toRaw, watch } from 'vue'
import store from '../../renderer/store/index'
import { useEarlyHistoryEntries } from '../../renderer/composables/useEarlyHistoryEntries'
import { useFollowedRssFeedItems } from '../../renderer/composables/useFollowedRssFeedItems'
import { useRefreshAllSubscriptionFeeds } from '../../renderer/composables/useRefreshAllSubscriptionFeeds'
import { useSubscriptionChannelUpdates } from '../../renderer/composables/useSubscriptionChannelUpdates'
import { getExternalMediaHistoryId, isExternalMediaWatched } from '../../renderer/helpers/externalMediaHistory'
import {
  getEnabledSubscriptionFeedSources,
  getNewSubscriptionFeedSources,
  getNewSubscriptionFeedSourcesKey,
  isNewSubscriptionFeedContentType,
  SUBSCRIPTION_FEED_CATEGORIES,
} from '../../renderer/helpers/newSubscriptionFeed'
import { getFollowedChannels, platformFeed, platformFeedLoading, refreshPlatformFeedIfNeeded, shownFollowedChannels } from '../../renderer/helpers/platformFeed'
import { getRssFeedItemKey, rssFeedsRefreshing } from '../../renderer/helpers/rssFeeds'
import { getNewSubscriptionFeedOptions, useSubscriptionsNewFeedContent } from '../../renderer/helpers/sharedNewSubscriptionFeed'
import { MAX_INCREMENTAL_SUBSCRIPTION_FEED_ENTRIES } from '../../renderer/helpers/subscription-channels'
import { filterFollowedFeedItems } from '../../renderer/helpers/subscriptionFilters'
import { registerShownSubscriptionErrorBox } from '../../renderer/helpers/subscriptionRefreshErrors'
import { supportsYtDlp } from '../../renderer/helpers/ytDlpCapabilities'
import { itemResults, sortNewestFirst } from '../../platforms/normalize'
import { getPlatformChannelKey, getPlatformItemKey } from '../../platforms/routes.js'
import { t } from '../format/text.js'
import { createList, listInfo } from '../lists.js'
import { itemChannelKey, PLATFORM_FEED_CONTEXT, rssContext } from './followedFeeds.js'
import { channelErrors, emptyFeedState, isFeedRefreshing, refreshesRssFeeds } from './subscriptionFeed.js'

const CATEGORIES = /** @type {readonly import('./subscriptionFeed.js').FeedCategory[]} */ (SUBSCRIPTION_FEED_CATEGORIES)

/** @param {string} id */
export function newFeedSection(id) {
  switch (id) {
    case 'shorts': return { title: t('Global.Shorts'), icon: 'clapperboard' }
    case 'live': return { title: t('Global.Live'), icon: 'tower-broadcast' }
    case 'posts': return { title: t('Global.Posts'), icon: 'message' }
    case 'platforms': return { title: t('Subscriptions.Platforms.Tab'), icon: 'globe' }
    case 'feeds': return { title: t('Subscriptions.RSS Feeds.Tab'), icon: 'rss' }
    default: return { title: t('Global.Videos'), icon: 'video' }
  }
}

/** @param {unknown} _input @param {{ id: string }} page */
export function createNewFeed(_input, page) {
  const { refresh, isRefreshing } = useRefreshAllSubscriptionFeeds()
  const content = useSubscriptionsNewFeedContent()
  /** Shown while a refresh runs, so that not every loaded channel rebuilds the feed. @type {import('vue').ShallowRef<any>} */
  const snapshot = shallowRef(null)
  let isLarge = false
  const refreshActive = () => store.getters.getSubscriptionFeedRefreshInProgress || store.getters.getSubscriptionFeedImportTab !== null
  watch(refreshActive, active => {
    if (!active) {
      isLarge = false
      snapshot.value = null
      return
    }
    let count = 0
    for (const { cache, entriesKey } of getEnabledSubscriptionFeedSources(store.getters)) {
      for (const channel of Object.values(/** @type {object} */ (cache))) count += /** @type {any} */ (channel)?.[entriesKey]?.length ?? 0
    }
    isLarge = count > MAX_INCREMENTAL_SUBSCRIPTION_FEED_ENTRIES
    snapshot.value = content.value
  }, { immediate: true, flush: 'sync' })
  const updateSnapshot = () => { if (snapshot.value !== null) snapshot.value = content.value }
  for (const category of CATEGORIES) useSubscriptionChannelUpdates(category, updateSnapshot, () => isLarge)
  // The user's own changes show at once, also during a large refresh.
  watch(() => [
    getNewSubscriptionFeedOptions(store.getters.getActiveFeedSubscriptions),
    store.getters.getSubscriptionSeenVideos,
    store.getters.getSubscriptionSeenPosts,
    getNewSubscriptionFeedSourcesKey(store.getters),
    store.getters.getHistoryEntriesRevision,
  ], updateSnapshot)
  const shown = computed(() => /** @type {Record<string, any[]>} */ (snapshot.value ?? content.value))

  const isOldestFirst = () => store.getters.getNewSubscriptionFeedSortBy === 'oldest'
  const { feedAvatars, items: rssItems, cacheLoading } = useFollowedRssFeedItems(() => supportsYtDlp && store.getters.getEnableRssFeeds)
  const newRssItems = computed(() => {
    if (!isNewSubscriptionFeedContentType(store.getters, 'feeds')) return []
    store.getters.getHistoryEntriesRevision // eslint-disable-line no-unused-expressions
    const history = toRaw(store.getters.getHistoryCacheById)
    const items = filterFollowedFeedItems(rssItems.value.filter((/** @type {any} */ item) => item.isNew === true && !isExternalMediaWatched(item.url, history)),
      store.getters, (/** @type {any} */ item) => item.feedUrl)
    return isOldestFirst() ? items.toReversed() : items
  })
  const channels = computed(() => getFollowedChannels())
  // Clips come from viewers, so only live streams and uploads are new content.
  const newPlatformItems = computed(() => {
    if (!isNewSubscriptionFeedContentType(store.getters, 'platforms')) return []
    store.getters.getHistoryEntriesRevision // eslint-disable-line no-unused-expressions
    const history = toRaw(store.getters.getHistoryCacheById)
    const keys = new Set(shownFollowedChannels.value.map(getPlatformChannelKey))
    const { live, videos } = platformFeed.value
    const items = filterFollowedFeedItems(sortNewestFirst(/** @type {any[]} */ ([...live, ...videos]).filter(item => item.isNew === true && keys.has(itemChannelKey(item)) &&
      // Every broadcast of a channel shares its address, so live streams are never watched.
      (item.isLive === true || !isExternalMediaWatched(item.url, history)))), store.getters, itemChannelKey)
    return isOldestFirst() ? items.toReversed() : items
  })
  useEarlyHistoryEntries(() => [...newRssItems.value, ...newPlatformItems.value.filter(item => !item.isLive)].map(item => getExternalMediaHistoryId(item.url)))
  watch(channels, refreshPlatformFeedIfNeeded, { immediate: true })
  onScopeDispose(registerShownSubscriptionErrorBox((/** @type {string} */ feed, /** @type {string} */ channelId) =>
    getNewSubscriptionFeedSources(store.getters).some(source => source.category === feed) &&
    store.getters.getActiveFeedSubscriptions.some((/** @type {{ id: string }} */ channel) => channel.id === channelId)))
  /** Marking everything as seen empties the feed at once, before the marks are saved. */
  const hiddenSections = ref(/** @type {string[]} */ ([]))

  /** @type {Record<string, import('../lists.js').List>} */
  const lists = {}
  for (const category of CATEGORIES) {
    lists[category] = createList(`${page.id}/${category}`, {
      items: () => hiddenSections.value.includes(category) ? [] : shown.value[category],
      filter: false,
      key: entry => entry.postId ?? entry.videoId,
      context: () => ({
        page: 'subscriptions',
        dataType: category === 'posts' ? 'community' : 'video',
        channelsHidden: false,
        videosHidden: true,
        canHideVideo: true,
        newFeed: true,
        feedType: category,
        shorts: category === 'shorts',
        overrides: { hideNewSubscriptionFeedIndicator: true, isInNewSubscriptionFeed: true, ...(category === 'shorts' ? { isShort: true } : {}) },
      }),
    })
  }
  lists.platforms = createList(`${page.id}/platforms`, {
    items: () => hiddenSections.value.includes('platforms') ? [] : newPlatformItems.value.flatMap(itemResults),
    filter: false,
    key: entry => getPlatformItemKey(entry.item),
    context: { ...PLATFORM_FEED_CONTEXT, newFeed: true },
  })
  lists.feeds = createList(`${page.id}/feeds`, {
    items: () => hiddenSections.value.includes('feeds') ? [] : newRssItems.value.flatMap((/** @type {any} */ item) => itemResults(item)),
    filter: false,
    key: entry => getRssFeedItemKey(entry.item),
    context: () => ({ ...rssContext(feedAvatars.value), newFeed: true }),
  })

  /** @param {string} id */
  function isSectionLoading(id) {
    if (id === 'platforms') return platformFeedLoading.value
    if (id === 'feeds') return rssFeedsRefreshing.value || cacheLoading.value
    return !store.getters.getSubscriptionCacheReady || isFeedRefreshing(/** @type {any} */ (id))
  }

  /** Whether any channel or feed can refresh, for a single section or all of them. @param {string} [id] */
  function hasSources(id) {
    if (id === 'platforms') return shownFollowedChannels.value.length > 0
    if (id === 'feeds') return refreshesRssFeeds()
    return store.getters.getActiveFeedSubscriptions.length > 0 || refreshesRssFeeds() || channels.value.length > 0
  }

  return {
    state() {
      const failed = store.getters.getSubscriptionCacheLoadFailed
      return {
        refreshing: isRefreshing.value || refreshActive() || rssFeedsRefreshing.value || platformFeedLoading.value,
        hasSources: hasSources(),
        progress: store.getters.getSubscriptionFeedRefreshInProgress ? store.getters.getSubscriptionFeedRefreshProgress ?? null : null,
        cacheError: failed ? t('Subscriptions.Cache Load Error') : null,
        errors: channelErrors(getNewSubscriptionFeedSources(store.getters).map(source => /** @type {any} */ (source.category))),
        sections: Object.entries(lists).map(([id, list]) => ({ id, ...newFeedSection(id), loading: isSectionLoading(id), hasSources: hasSources(id), hasNew: list.entries.value.length > 0, list: listInfo(list) })),
        empty: emptyFeedState({ isNew: true }),
      }
    },
    refresh,
    /** @param {string[]} sections @param {() => Promise<void>} save */
    async markSeen(sections, save) {
      hiddenSections.value = sections
      try {
        await save()
      } finally {
        hiddenSections.value = []
      }
    },
  }
}
