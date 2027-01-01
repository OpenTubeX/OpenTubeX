// @ts-check
// The feeds of channels followed on other platforms and of RSS feeds.
import { computed, watch } from 'vue'
import store from '../../renderer/store/index'
import { useEarlyHistoryEntries } from '../../renderer/composables/useEarlyHistoryEntries'
import { useFollowedRssFeedItems } from '../../renderer/composables/useFollowedRssFeedItems'
import { getExternalMediaHistoryId } from '../../renderer/helpers/externalMediaHistory'
import { feedRefreshesTogether, refreshFeedTogether } from '../../renderer/helpers/feedsRefreshedTogether'
import { getPlatformErrorRows, getRssErrorRows } from '../../renderer/helpers/followedFeedErrorRows'
import {
  activePlatformFeedFilter,
  followedChannelsIdentity,
  getFollowedChannels,
  getPlatformFeedAutoRefreshInterval,
  platformFeed,
  platformFeedCategories,
  platformFeedErrorsDismissed,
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
  shownRssFeeds,
} from '../../renderer/helpers/rssFeeds'
import { filterFollowedFeedItems } from '../../renderer/helpers/subscriptionFilters'
import { getPlatformChannelKey, getPlatformItemKey } from '../../platforms/routes.js'
import { itemResults } from '../../platforms/normalize'
import { routeText } from '../format/routes.js'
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

/**
 * @param {'platforms' | 'feeds'} feed
 * @param {import('../../renderer/helpers/followedFeedErrorRows').RefreshErrorRow} row
 */
function errorRow(feed, { id, name, thumbnail, link, reasons, trace, unavailable, needsCheck = false }) {
  return { id, name, thumbnail, route: routeText(/** @type {any} */ (link?.to)) ?? null, feeds: [feed], reasons, details: trace, missing: unavailable, needsCheck, hideable: feed === 'platforms' }
}

/** The channels on other platforms or the RSS feeds that failed to load, unless the user closed their box. @param {'platforms' | 'feeds'} feed */
export function followedFeedErrors(feed) {
  if (feed === 'feeds') return rssFeedErrorsDismissed.value ? [] : getRssErrorRows(shownRssFeeds.value).map(row => errorRow(feed, row))
  return platformFeedErrorsDismissed.value
    ? []
    : getPlatformErrorRows(shownFollowedChannels.value).map(row => ({ ...errorRow(feed, row), channel: { platform: row.channel.platform, id: row.channel.id } }))
}

/** @param {unknown} _input @param {{ id: string }} page */
export function createPlatformsFeed(_input, page) {
  const channels = computed(() => getFollowedChannels())
  const groupIsEmpty = () => channels.value.length > 0 && shownFollowedChannels.value.length === 0
  const sections = computed(() => {
    // Channels that are no longer followed disappear right away.
    const keys = new Set(shownFollowedChannels.value.map(getPlatformChannelKey))
    /** @type {any} */
    const items = platformFeed.value
    return ['live', 'videos', 'clips'].map(id => ({
      id,
      items: filterFollowedFeedItems(items[id].filter((/** @type {any} */ item) => keys.has(itemChannelKey(item)) &&
        (activePlatformFeedFilter.value === 'all' || item.platform === activePlatformFeedFilter.value)), store.getters, itemChannelKey),
    }))
  })
  const errors = computed(() => followedFeedErrors('platforms'))
  useEarlyHistoryEntries(() => sections.value.flatMap(section => section.items.map((/** @type {any} */ item) => getExternalMediaHistoryId(item.url))))
  // Also for channels followed on another device.
  watch(followedChannelsIdentity, refreshPlatformFeedIfNeeded, { immediate: true })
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
  return {
    state: () => ({
      loading: platformFeedLoading.value && !groupIsEmpty(),
      refreshing: platformFeedRefreshing.value,
      canRefresh: shownFollowedChannels.value.length > 0 && !platformFeedLoading.value,
      canCancel: platformFeedRefreshing.value || feedRefreshesTogether.value.has('platforms'),
      ...refreshStatus(platformFeedLastRefresh.value ?? 0, getPlatformFeedAutoRefreshInterval() > 0 ? platformFeedNextAutoRefresh.value : null,
        { hasSources: shownFollowedChannels.value.length > 0, loading: platformFeedLoading.value, refreshing: platformFeedRefreshing.value }),
      refreshInterval: getPlatformFeedAutoRefreshInterval() || null,
      errorSummary: t('Subscriptions.Platforms.Refresh Errors', { count: errors.value.length }, errors.value.length),
      errors: errors.value,
      sections: sections.value.map(({ id }, index) => ({
        id,
        title: platformSectionTitle(id),
        visible: platformFeedCategories.value.includes(/** @type {any} */ (id)),
        hasNew: newItems([id]).length > 0,
        list: listInfo(lists[index]),
      })),
      // The error box already explains why failed channels show no items.
      empty: groupIsEmpty() ? emptyGroupState() : errors.value.length > 0 ? null : { icon: 'globe', text: t('Platforms.Empty Tab') },
    }),
    refresh: () => refreshFeedTogether('platforms', refreshPlatformFeed),
    /** The new items that Mark all as seen marks. @param {string | null} category */
    newItems: category => newItems(category === null ? ['live', 'videos'] : [category]),
  }
}

/** @param {unknown} _input @param {{ id: string }} page */
export function createRssFeed(_input, page) {
  const { feeds, shownFeeds, feedAvatars, items: followed, cacheLoading } = useFollowedRssFeedItems()
  const items = computed(() => filterFollowedFeedItems(activeRssFeedFilter.value === 'all'
    ? followed.value
    : followed.value.filter((/** @type {any} */ item) => item.feedUrl === activeRssFeedFilter.value), store.getters, (/** @type {any} */ item) => item.feedUrl))
  useEarlyHistoryEntries(() => items.value.slice(0, 200).map((/** @type {any} */ item) => getExternalMediaHistoryId(item.url)))
  const errors = computed(() => followedFeedErrors('feeds'))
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
      // The error box already explains why failed feeds show no items.
      const showsFailed = !rssFeedErrorsDismissed.value && (filter === 'all' ? errors.value.length === shownFeeds.value.length : rssFeedErrors.value.has(filter))
      return {
        loading: loading() && !groupIsEmpty(),
        refreshing: rssFeedsRefreshing.value,
        canRefresh: shownFeeds.value.length > 0 && !loading(),
        canCancel: rssFeedsRefreshing.value || feedRefreshesTogether.value.has('feeds'),
        ...refreshStatus(rssFeedsLastRefresh.value ?? 0, getRssFeedsAutoRefreshInterval() > 0 ? rssFeedsNextAutoRefresh.value : null,
          { hasSources: shownFeeds.value.length > 0, loading: loading(), refreshing: rssFeedsRefreshing.value }),
        refreshInterval: getRssFeedsAutoRefreshInterval() || null,
        errorSummary: t('Subscriptions.RSS Feeds.Refresh Errors', { count: errors.value.length }, errors.value.length),
        errors: errors.value,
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
