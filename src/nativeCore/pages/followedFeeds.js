// @ts-check
// The feeds of channels followed on other platforms and of RSS feeds.
import { computed, ref, watch } from 'vue'
import store from '../../renderer/store/index'
import { useEarlyHistoryEntries } from '../../renderer/composables/useEarlyHistoryEntries'
import { useFollowedRssFeedItems } from '../../renderer/composables/useFollowedRssFeedItems'
import { getExternalMediaHistoryId } from '../../renderer/helpers/externalMediaHistory'
import { feedRefreshesTogether, refreshFeedTogether } from '../../renderer/helpers/feedsRefreshedTogether'
import {
  activePlatformFeedFilter,
  getFollowedChannels,
  getPlatformFeedAutoRefreshInterval,
  limitedPlatformFeed,
  platformFeedCategories,
  platformFeedFailedChannels,
  platformFeedLastRefresh,
  platformFeedLoading,
  platformFeedNextAutoRefresh,
  platformFeedRefreshing,
  setPlatformItemsSeen,
  refreshPlatformFeed,
  refreshPlatformFeedIfNeeded,
  shownFollowedChannels,
} from '../../renderer/helpers/platformFeed'
import {
  activeRssFeedFilter,
  getRssFeedItemKey,
  getRssFeedsAutoRefreshInterval,
  refreshRssFeeds,
  rssFeedErrors,
  rssFeedErrorsDismissed,
  rssFeedsLastRefresh,
  rssFeedsNextAutoRefresh,
  rssFeedsRefreshing,
} from '../../renderer/helpers/rssFeeds'
import { filterFollowedFeedItems } from '../../renderer/helpers/subscriptionFilters'
import { getPlatformChannelKey, getPlatformItemKey } from '../../platforms/routes.js'
import { itemResults } from '../../platforms/normalize'
import { t } from '../format/text.js'
import { createList, listInfo } from '../lists.js'
import { emptyGroupState, refreshStatus } from './subscriptionFeed.js'

/** @param {any} item */
export const itemChannelKey = item => getPlatformChannelKey({ platform: item.platform, id: item.channelId })

/** The context of lists of items of followed channels. @type {import('../format/context.js').ItemContext} */
export const PLATFORM_FEED_CONTEXT = {
  page: 'subscriptions',
  channelsHidden: false,
  videosHidden: true,
  canHideVideo: true,
  setSeen: setPlatformItemsSeen,
}

/** Shows a section's name, in the combined view. @param {string} id */
export function platformSectionTitle(id) {
  if (id === 'live') return t('Global.Live')
  return id === 'clips' ? t('Subscriptions.Platforms.Clips') : t('Global.Videos')
}

/** @param {unknown} _input @param {{ id: string }} page */
export function createPlatformsFeed(_input, page) {
  const channels = computed(() => getFollowedChannels())
  const groupIsEmpty = () => channels.value.length > 0 && shownFollowedChannels.value.length === 0
  const errorsDismissed = ref(false)
  const sections = computed(() => {
    // Channels that are no longer followed disappear right away.
    const keys = new Set(shownFollowedChannels.value.map(getPlatformChannelKey))
    /** @type {any} */
    const items = limitedPlatformFeed.value
    return ['live', 'videos', 'clips'].map(id => ({
      id,
      items: filterFollowedFeedItems(items[id].filter((/** @type {any} */ item) => keys.has(itemChannelKey(item)) &&
        (activePlatformFeedFilter.value === 'all' || item.platform === activePlatformFeedFilter.value)), store.getters, itemChannelKey),
    }))
  })
  const failed = computed(() => {
    const keys = new Set(shownFollowedChannels.value.map(getPlatformChannelKey))
    return platformFeedFailedChannels.value.filter(key => keys.has(key))
  })
  useEarlyHistoryEntries(() => sections.value.flatMap(section => section.items.map((/** @type {any} */ item) => getExternalMediaHistoryId(item.url))))
  // Also for channels followed on another device.
  watch(channels, refreshPlatformFeedIfNeeded, { immediate: true })
  // A closed banner stays closed until other channels fail.
  watch(platformFeedFailedChannels, (value, previous) => {
    const before = new Set(previous)
    if (value.length !== before.size || value.some(key => !before.has(key))) errorsDismissed.value = false
  })
  const lists = sections.value.map(({ id }, index) => createList(`${page.id}/${id}`, {
    items: () => sections.value[index].items.flatMap(itemResults),
    filter: false,
    key: entry => getPlatformItemKey(entry.item),
    // Clips come from viewers, so they are never new.
    context: { ...PLATFORM_FEED_CONTEXT, seenActions: id !== 'clips' },
  }))
  /** Clips come from viewers, so only live streams and uploads are new content. @param {string[]} categories */
  const newItems = categories => sections.value.filter(section => section.id !== 'clips' && categories.includes(section.id))
    .flatMap(section => section.items.filter((/** @type {any} */ item) => item.isNew === true))
  const error = () => !platformFeedLoading.value && failed.value.length > 0 && !errorsDismissed.value
    ? t('Subscriptions.Platforms.Refresh Errors', { count: failed.value.length }, failed.value.length)
    : null
  return {
    state: () => ({
      loading: platformFeedLoading.value && !groupIsEmpty(),
      refreshing: platformFeedRefreshing.value,
      canRefresh: shownFollowedChannels.value.length > 0 && !platformFeedLoading.value,
      canCancel: platformFeedRefreshing.value || feedRefreshesTogether.value.has('platforms'),
      ...refreshStatus(platformFeedLastRefresh.value ?? 0, getPlatformFeedAutoRefreshInterval() > 0 ? platformFeedNextAutoRefresh.value : null,
        { hasSources: shownFollowedChannels.value.length > 0, loading: platformFeedLoading.value, refreshing: platformFeedRefreshing.value }),
      refreshInterval: getPlatformFeedAutoRefreshInterval() || null,
      error: error(),
      sections: sections.value.map(({ id }, index) => ({
        id,
        title: platformSectionTitle(id),
        visible: platformFeedCategories.value.includes(/** @type {any} */ (id)),
        hasNew: newItems([id]).length > 0,
        list: listInfo(lists[index]),
      })),
      // The banner already explains why failed channels show no items.
      empty: groupIsEmpty() ? emptyGroupState() : error() !== null ? null : { icon: 'globe', text: t('Platforms.Empty Tab') },
    }),
    refresh: () => refreshFeedTogether('platforms', refreshPlatformFeed),
    dismissErrors() { errorsDismissed.value = true },
    /** The new items that Mark all as seen marks. @param {string | null} category */
    newItems: category => newItems(category === null ? ['live', 'videos'] : [category]),
  }
}

/** @param {unknown} _input @param {{ id: string }} page */
export function createRssFeed(_input, page) {
  const { feeds, shownFeeds, feedUrls, feedAvatars, items: followed, cacheLoading } = useFollowedRssFeedItems()
  const items = computed(() => filterFollowedFeedItems(activeRssFeedFilter.value === 'all'
    ? followed.value
    : followed.value.filter((/** @type {any} */ item) => item.feedUrl === activeRssFeedFilter.value), store.getters, (/** @type {any} */ item) => item.feedUrl))
  useEarlyHistoryEntries(() => items.value.slice(0, 200).map((/** @type {any} */ item) => getExternalMediaHistoryId(item.url)))
  const failed = computed(() => rssFeedErrors.value.filter(url => feedUrls.value.has(url)))
  const groupIsEmpty = () => feeds.value.length > 0 && shownFeeds.value.length === 0
  const loading = () => rssFeedsRefreshing.value || cacheLoading.value
  const list = createList(page.id, {
    items: () => items.value.flatMap((/** @type {any} */ item) => itemResults(item)),
    filter: false,
    key: entry => getRssFeedItemKey(entry.item),
    context: () => rssContext(feedAvatars.value),
  })
  return {
    state() {
      const filter = activeRssFeedFilter.value
      // The banner already explains why failed feeds show no items.
      const showsFailed = !rssFeedErrorsDismissed.value && (filter === 'all' ? failed.value.length === shownFeeds.value.length : failed.value.includes(filter))
      return {
        loading: loading() && !groupIsEmpty(),
        refreshing: rssFeedsRefreshing.value,
        canRefresh: shownFeeds.value.length > 0 && !loading(),
        canCancel: rssFeedsRefreshing.value || feedRefreshesTogether.value.has('feeds'),
        ...refreshStatus(rssFeedsLastRefresh.value ?? 0, getRssFeedsAutoRefreshInterval() > 0 ? rssFeedsNextAutoRefresh.value : null,
          { hasSources: shownFeeds.value.length > 0, loading: loading(), refreshing: rssFeedsRefreshing.value }),
        refreshInterval: getRssFeedsAutoRefreshInterval() || null,
        error: !loading() && failed.value.length > 0 && !rssFeedErrorsDismissed.value
          ? t('Subscriptions.RSS Feeds.Refresh Errors', { count: failed.value.length }, failed.value.length)
          : null,
        hasNew: items.value.some((/** @type {any} */ item) => item.isNew === true),
        empty: feeds.value.length === 0
          ? { icon: 'rss', text: t('Subscriptions.RSS Feeds.No Feeds'), action: 'manage' }
          : groupIsEmpty()
            ? emptyGroupState()
            : showsFailed
              ? null
              : { icon: 'rss', text: filter === 'all' ? t('Subscriptions.RSS Feeds.Empty Items') : t('Subscriptions.RSS Feeds.Empty Feed Items') },
        list: listInfo(list),
      }
    },
    refresh: () => refreshFeedTogether('feeds', () => refreshRssFeeds(feeds.value)),
    dismissErrors() { rssFeedErrorsDismissed.value = true },
    newItems: () => items.value.filter((/** @type {any} */ item) => item.isNew === true),
  }
}

/** @param {Map<string, string | null>} avatars @returns {import('../format/context.js').ItemContext} */
export function rssContext(avatars) {
  return {
    page: 'subscriptions',
    channelsHidden: false,
    videosHidden: true,
    canHideVideo: true,
    overridesFor: item => {
      const avatar = avatars.get(item.feedUrl)
      return avatar ? { authorAvatar: avatar } : null
    },
  }
}
