// @ts-check
// The Subscriptions page: its tabs, the feeds in them, refreshes and seen marks.
import { ref, shallowReactive, watchEffect } from 'vue'
import store from '../../renderer/store/index'
import { useVisibleSubscriptionTabs } from '../../renderer/composables/useVisibleSubscriptionTabs'
import { readStored, writeStored } from '../../renderer/helpers/deviceStorage'
import { cancelFeedRefreshes, feedRefreshesTogether, refreshFeedTogether, refreshSubscriptionFeedTogether } from '../../renderer/helpers/feedsRefreshedTogether'
import { retryPlatformChannels, retryRssFeeds, setPlatformErrorsShown } from '../../renderer/helpers/followedFeedErrorRows'
import { isNewSubscriptionFeedContentType } from '../../renderer/helpers/newSubscriptionFeed'
import {
  activePlatformFeedFilter,
  platformFeed,
  platformFeedCategories,
  platformFeedErrorsDismissed,
  platformFeedRefreshing,
  refreshPlatformFeed,
  setPlatformFeedFilter,
  setPlatformItemsSeen,
  shownFollowedChannels,
  shownPlatforms,
} from '../../renderer/helpers/platformFeed'
import { getPlatformName, getPlatformChannelKey, parsePlatformChannelKey, PLATFORM_ICONS } from '../../platforms/routes.js'
import {
  activeRssFeedFilter,
  getRssFeedKey,
  refreshRssFeeds,
  rssFeedErrorsDismissed,
  rssFeedItems,
  rssFeedsRefreshing,
  setRssFeedFilter,
  setRssFeedItemsSeen,
  shownRssFeeds,
} from '../../renderer/helpers/rssFeeds'
import { getSubscriptionsForFeed } from '../../renderer/helpers/subscription-channels'
import { findGroupShowing, UNGROUPED_SUBSCRIPTION_GROUP_ID } from '../../renderer/helpers/subscription-groups'
import { filterFollowedFeedItems } from '../../renderer/helpers/subscriptionFilters'
import { clearSubscriptionChannelErrors } from '../../renderer/helpers/subscriptionRefreshErrors'
import { isSubscriptionRefreshReserved, takeSubscriptionFeedRefreshRequest } from '../../renderer/helpers/subscriptionFeedRefreshRequest'
import { refreshSubscriptionPremieres, requestSubscriptionRefreshCancellation, retrySubscriptionChannels } from '../../renderer/helpers/subscriptions'
import { SUBSCRIPTION_FEEDS } from '../../renderer/helpers/subscriptionFeeds'
import { SUBSCRIPTION_TAB_DEFINITIONS, SUBSCRIPTIONS_CURRENT_TAB_STORAGE_KEY } from '../../renderer/helpers/subscriptionTabs'
import { copyToClipboard, ERROR_TOAST_ICON, showError, showToast } from '../actions/toasts.js'
import { iconName } from '../format/icons.js'
import { locale, t } from '../format/text.js'
import { createNewFeed, newFeedSection } from '../pages/newFeed.js'
import { createPlatformsFeed, createRssFeed, followedFeedErrors, itemChannelKey, platformSectionTitle } from '../pages/followedFeeds.js'
import { definePage } from '../pages/registry.js'
import { channelErrors, createSubscriptionFeed, followsAnything, isFeedRefreshing } from '../pages/subscriptionFeed.js'
import { groupTabs } from './playlists.js'

/** @typedef {import('../pages/subscriptionFeed.js').FeedCategory} FeedCategory */
/** @typedef {'videos' | 'shorts' | 'live' | 'community' | 'new' | 'platforms' | 'feeds'} TabId */

const PREMIERE_CHECK_MS = 60_000
const NEW_FEED_TAB_KEY = 'Subscriptions/currentNewFeedTab'
const PLATFORM_TAB_KEY = 'subscriptionsPlatformFeedTab'

const visibleTabs = useVisibleSubscriptionTabs()
/** The tab that the page shows, as far as it told. */
const shownTab = ref(/** @type {string | null} */ (null))
/** How many screens show each feed whose page has to know of its refreshes. @type {Map<string, number>} */
const openFeeds = shallowReactive(new Map())

/** The feed of a tab. @param {string} tab */
const feedOf = tab => tab === 'community' ? 'posts' : tab

/** @param {string} id */
function tabLabel(id) {
  const definition = SUBSCRIPTION_TAB_DEFINITIONS.find(tab => tab.id === id)
  // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
  return definition ? t(definition.labelKey) : ''
}

/** @param {string} feed */
function isRefreshing(feed) {
  if (feed === 'platforms') return platformFeedRefreshing.value
  if (feed === 'feeds') return rssFeedsRefreshing.value
  return isFeedRefreshing(/** @type {FeedCategory} */ (feed))
}

/** Like the feeds, the dots leave out the items that the settings hide. */
function hasNewRssItems() {
  const urls = new Set(shownRssFeeds.value.map(feed => feed.url))
  return filterFollowedFeedItems(rssFeedItems.value.filter((/** @type {any} */ item) => urls.has(item.feedUrl)), store.getters, (/** @type {any} */ item) => item.feedUrl)
    .some((/** @type {any} */ item) => item.isNew === true)
}

function hasNewPlatformItems() {
  const keys = new Set(shownFollowedChannels.value.map(getPlatformChannelKey))
  return [platformFeed.value.live, platformFeed.value.videos].some(items =>
    filterFollowedFeedItems(items.filter(item => keys.has(itemChannelKey(item))), store.getters, itemChannelKey).some((/** @type {any} */ item) => item.isNew === true))
}

/** The tabs of the New feed follow the order of the page's tabs, without the types it leaves out. */
function newFeedTabs() {
  return visibleTabs.value.map(feedOf).filter(id => id !== 'new' && isNewSubscriptionFeedContentType(store.getters, id) &&
    // YouTube's RSS feeds have no posts.
    (id !== 'posts' || !store.getters.getUseRssFeeds))
}

/** @param {string} key @param {readonly string[]} values */
function storedChoice(key, values) {
  const stored = readStored(key)
  return stored !== null && values.includes(stored) ? stored : values[0] ?? null
}

function readHeader() {
  const { getters } = store
  const tabs = visibleTabs.value
  const newTabs = newFeedTabs()
  const groups = getters.getSubscriptionGroupList
  return {
    tabs: tabs.map(id => ({
      id,
      label: tabLabel(id),
      icon: iconName(SUBSCRIPTION_TAB_DEFINITIONS.find(tab => tab.id === id)?.icon),
      refreshing: id !== 'new' && isRefreshing(feedOf(id)),
      hasNew: id === 'platforms' ? hasNewPlatformItems() : id === 'feeds' ? hasNewRssItems() : false,
    })),
    /** The tab that the page starts with, unless its address names one. */
    startTab: storedChoice(SUBSCRIPTIONS_CURRENT_TAB_STORAGE_KEY, tabs),
    startNewFeedTab: storedChoice(NEW_FEED_TAB_KEY, newTabs),
    startPlatformTab: storedChoice(PLATFORM_TAB_KEY, platformFeedCategories.value),
    followsAnything: followsAnything(),
    hidden: tabs.length === 0
      ? t('Subscriptions.All Subscription Tabs Hidden', {
          subsection: t('Settings.Distraction Free Settings.Sections.Subscriptions Page'),
          settingsSection: t('Settings.Distraction Free Settings.Distraction Free Settings'),
        })
      : null,
    refreshing: getters.getSubscriptionFeedRefreshInProgress || feedRefreshesTogether.value.size > 0,
    newFeed: {
      view: getters.getNewSubscriptionFeedView === 'combined' ? 'combined' : 'tabbed',
      sortBy: {
        value: getters.getNewSubscriptionFeedSortBy === 'oldest' ? 'oldest' : 'newest',
        options: [{ value: 'newest', label: t('Subscriptions.Newest First'), icon: 'arrow-down-wide-short' }, { value: 'oldest', label: t('Subscriptions.Oldest First'), icon: 'arrow-down-short-wide' }],
      },
      tabs: newTabs.map(id => ({ id, label: newFeedSection(id).title, icon: newFeedSection(id).icon, refreshing: isRefreshing(id) })),
    },
    platforms: {
      view: getters.getPlatformFeedView === 'combined' ? 'combined' : 'tabbed',
      tabs: platformFeedCategories.value.map(id => ({ id, label: platformSectionTitle(id), icon: { live: 'tower-broadcast', clips: 'film', videos: 'video' }[id] ?? 'video' })),
      filter: shownPlatforms.value.length > 1
        ? {
            value: activePlatformFeedFilter.value,
            options: [
              { value: 'all', label: t('Subscriptions.Platforms.All Platforms'), icon: 'globe' },
              ...shownPlatforms.value.map((/** @type {any} */ platform) => {
                const id = typeof platform === 'string' ? platform : platform.id
                return { value: id, label: getPlatformName(id), icon: iconName(PLATFORM_ICONS[id]) }
              }),
            ],
          }
        : null,
    },
    rssFilter: shownRssFeeds.value.length > 1
      ? {
          value: activeRssFeedFilter.value,
          options: [
            { value: 'all', label: t('Subscriptions.RSS Feeds.All Feeds'), icon: 'rss' },
            ...shownRssFeeds.value.map((/** @type {any} */ feed) => ({ value: feed.url, label: feed.title || feed.url, icon: 'rss', image: feed.avatar || undefined }))
              .sort((a, b) => a.label.localeCompare(b.label, locale())),
          ],
        }
      : null,
    groups: groupTabs(groups, UNGROUPED_SUBSCRIPTION_GROUP_ID, t('Subscription Groups.Ungrouped')),
    groupId: getters.getActiveSubscriptionGroupId,
    pinnedGroupIds: getters.getPinnedSubscriptionGroupIds,
  }
}

/**
 * Requests from outside of the page, such as the launcher's shortcut, wait until
 * the shown feed has loaded and nothing else refreshes.
 */
function startRequestedRefresh() {
  const tab = shownTab.value ?? storedChoice(SUBSCRIPTIONS_CURRENT_TAB_STORAGE_KEY, visibleTabs.value)
  const feed = tab === null ? null : /** @type {any} */ (feedOf(tab))
  const starts = takeSubscriptionFeedRefreshRequest(() => ({
    presented: true,
    hasTab: feed !== null,
    refreshing: feed === 'new' ? store.getters.getSubscriptionFeedRefreshInProgress : isRefreshing(feed),
    ready: store.getters.getSubscriptionCacheReady && !store.getters.getSubscriptionFeedRefreshInProgress && !isSubscriptionRefreshReserved() &&
      (feed === 'platforms' || feed === 'feeds' || !!openFeeds.get(feed)),
  }))
  if (starts) feedsApi['feeds.refresh']({ feed })
}

const youTubeFeeds = definePage({ name: 'feed', keepIdle: false, identity: (/** @type {any} */ { feed }) => feed, create: createSubscriptionFeed })
const newFeeds = definePage({ name: 'newFeed', keepIdle: false, identity: () => '', create: createNewFeed })
const platformFeeds = definePage({ name: 'platformsFeed', keepIdle: false, identity: () => '', create: createPlatformsFeed })
const rssFeeds = definePage({ name: 'rssFeed', keepIdle: false, identity: () => '', create: createRssFeed })

/** @param {string} feed @param {ReturnType<typeof youTubeFeeds.slice.open>} page */
function openFeed(feed, page) {
  openFeeds.set(feed, (openFeeds.get(feed) ?? 0) + 1)
  return {
    read: page.read,
    close() {
      openFeeds.set(feed, /** @type {number} */ (openFeeds.get(feed)) - 1)
      page.close()
    }
  }
}

export const feedSlices = {
  'feeds.header': {
    open() {
      let open = true
      // Premieres can start early or move, which only their own requests tell.
      const timer = setInterval(() => {
        if (!store.getters.getSubscriptionFeedRefreshInProgress) refreshSubscriptionPremieres(() => open).catch((/** @type {unknown} */ error) => console.error(error))
      }, PREMIERE_CHECK_MS)
      const stopRequests = watchEffect(startRequestedRefresh)
      return {
        read: readHeader,
        close() {
          open = false
          clearInterval(timer)
          stopRequests()
        }
      }
    }
  },
  /** A feed of the subscribed channels. All tabs share it. */
  'feeds.youTube': { open: (/** @type {{ feed: FeedCategory }} */ { feed }) => openFeed(feed, youTubeFeeds.slice.open({ page: `feed/${feed}`, feed })) },
  'feeds.new': { open: () => openFeed('new', newFeeds.slice.open({ page: 'feed/new' })) },
  'feeds.platforms': { open: () => platformFeeds.slice.open({ page: 'feed/platforms' }) },
  'feeds.rss': { open: () => rssFeeds.slice.open({ page: 'feed/rss' }) },
}

function cancelSubscriptionRefresh() {
  Promise.resolve(requestSubscriptionRefreshCancellation()).catch(error => {
    console.error('Failed to cancel the subscription refresh', error)
    showToast({ message: t('Subscriptions.Refresh Cancel Failed'), icon: ERROR_TOAST_ICON })
  })
}

/**
 * The entries that the feeds of a tab have as new now, so that ones that arrive while
 * the marks are saved stay new.
 * @param {FeedCategory[]} feeds
 */
function newEntriesOf(feeds) {
  const channelIdsByTab = Object.fromEntries(feeds.map(feed => [
    feed, getSubscriptionsForFeed(store.getters.getActiveFeedSubscriptions, feed).map((/** @type {{ id: string }} */ channel) => channel.id)
  ]))
  const entriesByTab = Object.fromEntries(feeds.map(feed => [feed, channelIdsByTab[feed].flatMap((/** @type {string} */ channelId) => {
    /** @type {any[]} */
    const entries = store.getters[SUBSCRIPTION_FEEDS[feed].cache][channelId]?.[SUBSCRIPTION_FEEDS[feed].entries] ?? []
    return entries.filter(entry => entry.isNewInSubscriptionFeed === true)
      .map(entry => feed === 'posts' ? { postId: entry.postId } : { videoId: entry.videoId, isMembersOnly: entry.isMembersOnly === true })
  })]))
  return { tabs: feeds, channelIdsByTab, entriesByTab }
}

/**
 * Marks everything new of a tab as seen, as far as the selected group shows it.
 * @param {{ tab: TabId, section?: string | null, shownOnly?: boolean }} input `section` is the shown tab of the New
 *   or Platforms feed, null for all, and `shownOnly` marks only what the RSS or Platforms filter shows
 */
async function markAllSeen({ tab, section = null, shownOnly = false }) {
  const feeds = tab === 'new' ? section === null ? newFeedTabs() : [section] : [feedOf(tab)]
  const youTube = /** @type {FeedCategory[]} */ (feeds.filter(feed => feed !== 'feeds' && feed !== 'platforms'))
  const marks = newEntriesOf(youTube)
  const rssUrls = new Set(shownRssFeeds.value.map(feed => feed.url))
  const rssItems = !feeds.includes('feeds')
    ? []
    : shownOnly && tab === 'feeds'
      ? rssFeeds.get({ page: 'feed/rss' }).newItems()
      : rssFeedItems.value.filter((/** @type {any} */ item) => item.isNew === true && rssUrls.has(item.feedUrl))
  const followed = new Set(shownFollowedChannels.value.map(getPlatformChannelKey))
  const platformItems = !feeds.includes('platforms')
    ? []
    : shownOnly && tab === 'platforms'
      ? platformFeeds.get({ page: 'feed/platforms' }).newItems(section)
      // The cache keeps items of platforms that the user stopped using, which stay new until they show again.
      : ['live', 'videos'].filter(id => tab !== 'platforms' || section === null || id === section).flatMap(id => /** @type {any} */ (platformFeed.value)[id])
          .filter(item => item.isNew === true && followed.has(itemChannelKey(item)))
  const save = async () => {
    setRssFeedItemsSeen(rssItems, true)
    setPlatformItemsSeen(platformItems, true)
    if (youTube.length > 0) await store.dispatch('markSubscriptionEntriesAsSeen', marks)
  }
  if (tab === 'new') await newFeeds.get({ page: 'feed/new' }).markSeen(feeds, save)
  else await save()
}

/** Whether the selected group has channels that a feed shows. @param {string} feed */
function hasGroupChannels(feed) {
  if (feed === 'feeds') return shownRssFeeds.value.length > 0
  if (feed === 'platforms') return shownFollowedChannels.value.length > 0
  return getSubscriptionsForFeed(store.getters.getActiveFeedSubscriptions, /** @type {FeedCategory} */ (feed)).length > 0
}

/**
 * Selects a group, and leaves the tabs that show none of its channels, unless every tab shows none.
 * @param {{ id: string, tab?: string | null, newFeedTab?: string | null }} input `tab` and `newFeedTab` are the shown tabs
 */
async function openGroup({ id, tab = null, newFeedTab = null }) {
  if (!store.getters.getSubscriptionGroupList.some((/** @type {{ id: string }} */ group) => group.id === id)) return { tab, newFeedTab }
  await store.dispatch('selectSubscriptionGroup', id)
  const groupedNewFeedTab = newFeedTabs().find(hasGroupChannels)
  const showsGroup = (/** @type {string} */ candidate) => candidate === 'new' ? groupedNewFeedTab !== undefined : hasGroupChannels(feedOf(candidate))
  const shown = tab !== null && showsGroup(tab) ? tab : visibleTabs.value.find(showsGroup) ?? tab
  const leavesNewFeedTab = shown === 'new' && newFeedTab !== null && !hasGroupChannels(newFeedTab)
  return { tab: shown, newFeedTab: leavesNewFeedTab ? groupedNewFeedTab ?? newFeedTab : newFeedTab }
}

/** What the error box above a feed lists. @param {readonly (FeedCategory | 'platforms' | 'feeds')[]} feeds */
function listedErrors(feeds) {
  const [feed] = feeds
  return feed === 'platforms' || feed === 'feeds' ? followedFeedErrors(feed) : channelErrors(/** @type {FeedCategory[]} */ (feeds))
}

/** @param {{ id: string, name: string }} channel @param {boolean} show */
async function setErrorsShown({ id, name }, show) {
  const saved = await store.dispatch('updateChannelSettings', { channelId: id, settings: { showRefreshErrors: show } })
  if (!saved) {
    showError(t('Channel.Failed to save subscription settings'))
  } else if (!show) {
    showToast({ message: t('Subscriptions.Channel Errors.Channel Hidden', { channel: name }), icon: ['fas', 'eye-slash'], action: () => { setErrorsShown({ id, name }, true) } })
  }
}

export const feedsApi = {
  /** Remembers the shown tabs for the next visit. @param {{ tab?: TabId, newFeedTab?: string, platformTab?: string }} input */
  'feeds.showTab': ({ tab, newFeedTab, platformTab }) => {
    if (tab) {
      shownTab.value = tab
      writeStored(SUBSCRIPTIONS_CURRENT_TAB_STORAGE_KEY, tab)
    }
    if (newFeedTab) writeStored(NEW_FEED_TAB_KEY, newFeedTab)
    if (platformTab) writeStored(PLATFORM_TAB_KEY, platformTab)
  },
  /** Refreshes a feed, or all with `new`. @param {{ feed: FeedCategory | 'new' | 'platforms' | 'feeds' }} input */
  'feeds.refresh': async ({ feed }) => {
    if (feed === 'new') {
      newFeeds.get({ page: 'feed/new' }).refresh()
    } else if (feed === 'feeds') {
      await refreshFeedTogether('feeds', () => refreshRssFeeds(store.getters.getFollowedRssFeeds))
    } else if (feed === 'platforms') {
      await refreshFeedTogether('platforms', refreshPlatformFeed)
    } else if (!store.getters.getSubscriptionFeedRefreshInProgress) {
      await (openFeeds.get(feed) ? youTubeFeeds.get({ page: `feed/${feed}` }).refresh() : refreshSubscriptionFeedTogether(feed, { t }))
    }
  },
  /** Cancels a running refresh, and those that started together with it. @param {{ feed: FeedCategory | 'new' | 'platforms' | 'feeds' }} input */
  'feeds.cancelRefresh': ({ feed }) => cancelFeedRefreshes(
    feed === 'feeds' || feed === 'platforms' ? [feed] : ['subscriptions', ...(feed === 'new' ? /** @type {const} */ (['feeds', 'platforms']) : [])],
    cancelSubscriptionRefresh
  ),
  'feeds.retryCache': () => store.dispatch('grabAllSubscriptions'),
  'feeds.loadFullCache': () => store.dispatch('ensureFullSubscriptionCacheLoaded'),
  'feeds.markAllSeen': markAllSeen,
  /** @param {{ value: 'newest' | 'oldest' }} input */
  'feeds.sortNew': ({ value }) => store.dispatch('updateNewSubscriptionFeedSortBy', value),
  /** @param {{ feed: 'new' | 'platforms', view: 'tabbed' | 'combined' }} input */
  'feeds.setView': ({ feed, view }) => store.dispatch(feed === 'new' ? 'updateNewSubscriptionFeedView' : 'updatePlatformFeedView', view),
  /** Shows only one platform's or RSS feed's items, or `all`. @param {{ feed: 'platforms' | 'feeds', value: string }} input */
  'feeds.setFilter': ({ feed, value }) => feed === 'platforms' ? setPlatformFeedFilter(value) : setRssFeedFilter(value),
  /** Shows only the items of an RSS feed, which the selected group can hide. @param {{ url: string }} input */
  'feeds.showRssFeed': async ({ url }) => {
    const { getters } = store
    if (!getters.getFollowedRssFeeds.some((/** @type {{ url: string }} */ feed) => feed.url === url)) return
    if (!shownRssFeeds.value.some(feed => feed.url === url)) {
      await store.dispatch('selectSubscriptionGroup', findGroupShowing([getRssFeedKey(url)], getters.getSubscriptionGroupList))
    }
    setRssFeedFilter(url)
  },
  'feeds.openGroup': openGroup,
  /** @param {{ id: string, pinned: boolean }} input */
  'feeds.pinGroup': ({ id, pinned }) => store.dispatch('updatePinnedSubscriptionGroupIds', (/** @type {string[]} */ ids) => [...ids.filter(other => other !== id), ...(pinned ? [id] : [])]),

  /** Loads channels again that failed. Without IDs, all that still exist. @param {{ feeds: (FeedCategory | 'platforms' | 'feeds')[], channelIds?: string[] }} input */
  'feeds.errors.retry': ({ feeds, channelIds }) => {
    const rows = listedErrors(feeds).filter(row => channelIds ? channelIds.includes(row.id) : !row.missing)
    if (feeds[0] === 'platforms') return retryPlatformChannels(rows)
    if (feeds[0] === 'feeds') return retryRssFeeds(rows)
    return retrySubscriptionChannels(rows.map(({ id, feeds: failed }) => ({ id, feeds: failed })), t)
  },
  /** @param {{ feeds: (FeedCategory | 'platforms' | 'feeds')[] }} input */
  'feeds.errors.copy': ({ feeds }) => copyToClipboard(listedErrors(feeds).map(row => row.details).join('\n')),
  /** @param {{ feeds: (FeedCategory | 'platforms' | 'feeds')[] }} input */
  'feeds.errors.dismiss': ({ feeds }) => {
    if (feeds[0] === 'platforms') platformFeedErrorsDismissed.value = true
    else if (feeds[0] === 'feeds') rssFeedErrorsDismissed.value = true
    else for (const row of listedErrors(feeds)) clearSubscriptionChannelErrors(row.id, /** @type {FeedCategory[]} */ (feeds))
  },
  /** No longer reports a channel's errors, with undo. @param {{ id: string, name: string }} channel with its key as the ID on other platforms */
  'feeds.errors.hide': channel => {
    const followed = parsePlatformChannelKey(channel.id)
    return followed ? setPlatformErrorsShown({ ...followed, name: channel.name }, false) : setErrorsShown(channel, false)
  },
}
