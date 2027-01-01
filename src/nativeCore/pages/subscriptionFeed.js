// @ts-check
// The feeds of the subscribed channels: videos, Shorts, live streams and posts.
import { computed, onScopeDispose, ref, shallowRef, toRaw, watch } from 'vue'
import store from '../../renderer/store/index'
import { useSubscriptionChannelUpdates } from '../../renderer/composables/useSubscriptionChannelUpdates'
import { formatShortDateTime } from '../../renderer/helpers/dateFormat'
import { getEmptyGroupState } from '../../renderer/helpers/emptyGroup'
import { feedRefreshesTogether, refreshSubscriptionFeedTogether } from '../../renderer/helpers/feedsRefreshedTogether'
import { isHistoryEntryWatched } from '../../renderer/helpers/history'
import { getFollowedChannels } from '../../renderer/helpers/platformFeed'
import { hasConfiguredRestrictedPlaybackAuthentication } from '../../renderer/helpers/restricted-playback'
import {
  applySubscriptionVideoLimit,
  filterMembersOnlySubscriptionVideos,
  getSubscriptionsForFeed,
  listsSubscriptionChannelError,
  MAX_INCREMENTAL_SUBSCRIPTION_FEED_ENTRIES,
} from '../../renderer/helpers/subscription-channels'
import { getUpcomingPremiereTimestamp } from '../../renderer/helpers/subscription-entries'
import { isSubscriptionEntryNew } from '../../renderer/helpers/subscription-seen-videos'
import { isVideoHiddenByPreferences, updateVideoListAfterProcessing } from '../../renderer/helpers/subscriptionFilters'
import { SUBSCRIPTION_FEEDS } from '../../renderer/helpers/subscriptionFeeds'
import { registerShownSubscriptionErrorBox, subscriptionChannelErrors } from '../../renderer/helpers/subscriptionRefreshErrors'
import { getRelativeTimeFromDate } from '../../renderer/helpers/utils'
import { supportsYtDlp } from '../../renderer/helpers/ytDlpCapabilities'
import { runAt } from '../../sharedUtils.js'
import { now } from '../format/clock.js'
import { iconName } from '../format/icons.js'
import { locale, t } from '../format/text.js'
import { createList, listInfo } from '../lists.js'

/** @typedef {'videos' | 'shorts' | 'live' | 'posts'} FeedCategory */

/** The feeds that were already fetched automatically, which happens once per start of the app. @type {Set<FeedCategory>} */
const autoFetchedFeeds = new Set()

/** @param {FeedCategory} category @returns {{ last: number | null, next: number | null }} */
const refreshTimes = category => store.getters.getSubscriptionRefreshTimestamps[category]

export const refreshesRssFeeds = () => supportsYtDlp && store.getters.getEnableRssFeeds && store.getters.getFollowedRssFeeds.length > 0

/** Whether any feed has something to refresh, sort or filter. */
export const followsAnything = () => store.getters.getActiveProfile.subscriptions.length > 0 || refreshesRssFeeds() || getFollowedChannels().length > 0

/** @param {FeedCategory} category */
export function isFeedRefreshing(category) {
  const { getters } = store
  return (getters.getSubscriptionFeedRefreshInProgress && getters.getSubscriptionFeedRefreshTab === category) || getters.getSubscriptionFeedImportTab === category
}

/**
 * When a feed was refreshed and refreshes next, for its header, which says why
 * without a refresh so far.
 * @param {number} last
 * @param {number | null} next
 * @param {{ hasSources: boolean, loading: boolean, refreshing: boolean }} feed
 */
export function refreshStatus(last, next, { hasSources, loading, refreshing }) {
  return {
    hasSources,
    lastRefresh: last > 0 ? getRelativeTimeFromDate(last, true, true, now.value) : null,
    // Whether it was updated before is only known once its cache loaded.
    neverRefreshed: refreshing ? t('Feed.Refreshing') : loading ? null : t('Feed.Not Updated Yet'),
    nextRefresh: next === null
      ? null
      : { at: next, text: formatShortDateTime(next, locale(), store.getters.getDateFormat, store.getters.getTimeFormat) },
  }
}

/**
 * The channels that failed to load in these feeds. Channels that no longer
 * exist come first, as they need the user's decision.
 * @param {readonly FeedCategory[]} feeds
 */
export function channelErrors(feeds) {
  const channels = new Map(store.getters.getActiveFeedSubscriptions.map((/** @type {any} */ channel) => [channel.id, channel]))
  const rows = []
  for (const [id, errors] of subscriptionChannelErrors) {
    // Refreshes cover the whole profile, but only the channels of the shown group are listed.
    const channel = channels.get(id)
    if (channel === undefined) continue
    const failed = feeds.filter(feed => errors[feed] !== undefined && listsSubscriptionChannelError(channel, feed))
    if (failed.length === 0) continue
    const feedErrors = failed.map(feed => /** @type {NonNullable<typeof errors[typeof feed]>} */ (errors[feed]))
    const missing = feedErrors.some(error => error.unavailable)
    rows.push({
      id,
      name: channel.name || id,
      thumbnail: channel.thumbnail || null,
      route: `/channel/${id}`,
      feeds: failed,
      reasons: missing ? [t('Channel.This channel does not exist')] : [...new Set(feedErrors.flatMap(error => error.reasons))],
      details: feedErrors.map(error => error.trace).join('\n'),
      missing,
    })
  }
  return rows.sort((a, b) => Number(b.missing) - Number(a.missing) || a.name.localeCompare(b.name))
}

/** Why the selected group leaves a feed empty. */
export function emptyGroupState() {
  const { icon, message } = getEmptyGroupState(t)
  return { icon: iconName(icon), text: message }
}

/**
 * Why a feed is empty although its channels loaded.
 * @param {object} feed
 * @param {boolean} [feed.isNew]
 * @param {boolean} [feed.isPosts]
 * @param {boolean} [feed.attempted]
 * @param {boolean} [feed.followsOthers] whether the user follows RSS feeds or channels on other platforms
 * @param {boolean} [feed.showsOthers] whether the selected group has some of those that this feed lists
 * @param {boolean} [feed.hidesOthers] whether it has none of those that this feed lists
 */
export function emptyFeedState({ isNew = false, isPosts = false, attempted = true, followsOthers = false, showsOthers = false, hidesOthers = false }) {
  const { getters } = store
  const isSubscribed = getters.getActiveProfile.subscriptions.length > 0
  if (!isSubscribed && !followsOthers) {
    return { icon: 'users', text: t('Subscriptions.No Subscriptions'), description: t('Subscriptions.No Subscriptions Description'), action: 'import' }
  }
  if (!showsOthers && getters.getActiveFeedSubscriptions.length === 0 && (isSubscribed || hidesOthers)) return emptyGroupState()
  if (isNew) return { icon: 'check', text: t('Subscriptions.No New Content') }
  if (!getters.getFetchSubscriptionsAutomatically && !attempted) return { icon: 'arrows-rotate', text: t('Subscriptions.Disabled Automatic Fetching') }
  return isPosts ? { icon: 'message', text: t('Subscriptions.Empty Posts') } : { icon: 'video', text: t('Subscriptions.Empty Channels') }
}

/**
 * The entries of a feed that the settings let through, in its order. Feeds
 * ignore the channel filter, but not single hidden videos.
 * @param {any[]} entries
 * @param {boolean} isPosts
 */
function filterFeedEntries(entries, isPosts) {
  const { getters } = store
  if (isPosts) {
    /** @type {string[]} */
    const forbidden = getters.getForbiddenTitlesToRemove
    return entries.filter(post => !forbidden.some(text => post.author?.toLowerCase().includes(text)))
  }
  let list = filterMembersOnlySubscriptionVideos(entries, getters.getActiveProfile.subscriptions, hasConfiguredRestrictedPlaybackAuthentication(getters))
  const preferences = {
    hideLiveStreams: getters.getHideLiveStreams,
    hideUpcomingPremieres: getters.getHideUpcomingPremieres,
    hiddenVideoIds: getters.getVideosHiddenIdsToRemove,
    forbiddenTitles: getters.getForbiddenTitlesToRemove,
    now: Date.now(),
  }
  if (preferences.hideLiveStreams || preferences.hideUpcomingPremieres || preferences.forbiddenTitles.length > 0 || preferences.hiddenVideoIds.size > 0) {
    // Edits of cached metadata change this version, which avoids tracking every cached entry.
    store.state.subscriptionCache.channelMetadataVersion // eslint-disable-line no-unused-expressions
    list = list.filter((/** @type {any} */ video) => !isVideoHiddenByPreferences(video, preferences))
  }
  if (getters.getHideWatchedSubs) {
    getters.getHistoryEntriesRevision // eslint-disable-line no-unused-expressions
    const history = toRaw(getters.getHistoryCacheById)
    list = list.filter((/** @type {any} */ video) => video.videoId == null || !isHistoryEntryWatched(history[video.videoId]))
  }
  // Collaborations count toward a collaborator in the feed, so channels outside the group must not take them.
  return applySubscriptionVideoLimit(list, getters.getActiveFeedSubscriptions, getters.getOnlyShowLatestFromChannel ? getters.getOnlyShowLatestFromChannelNumber : null)
}

/**
 * @param {{ feed: FeedCategory }} input
 * @param {{ id: string }} page
 */
export function createSubscriptionFeed({ feed }, page) {
  const source = SUBSCRIPTION_FEEDS[feed]
  const isPosts = feed === 'posts'
  const entries = shallowRef(/** @type {any[]} */ ([]))
  const loading = ref(true)
  const attempted = ref(false)
  /** When this page refreshed the feed, which a later refresh elsewhere can follow. */
  const refreshedAt = ref(/** @type {number | null} */ (null))
  let refreshing = false
  let ended = false
  let fetchedFirst = false
  let cancelStart = () => {}

  // YouTube's RSS feeds have no posts, and Yattee servers neither.
  const unavailable = () => !isPosts
    ? null
    : store.getters.getUseRssFeeds
      ? {
          icon: 'rss',
          text: t('Subscriptions.Posts.RSS Message', {
            rssSetting: t('Settings.Subscription Settings.Fetch Feeds from RSS'),
            hideSetting: t('Settings.Distraction Free Settings.Hide Subscriptions Posts'),
          }),
        }
      : store.getters.getBackendPreference === 'yattee' && !(process.env.SUPPORTS_LOCAL_API && store.getters.getBackendFallback)
        ? {
            icon: 'server',
            text: t('Yattee Server.Posts unavailable', { fallbackSetting: t('Settings.General Settings.Fallback to Non-Preferred Backend on Failure') }),
          }
        : null

  const channels = computed(() => getSubscriptionsForFeed(store.getters.getActiveFeedSubscriptions, feed))
  const cacheEntries = computed(() => {
    const cache = store.state.subscriptionCache[source.stateCache]
    return /** @type {any[]} */ (channels.value.map((/** @type {{ id: string }} */ channel) => cache[channel.id]).filter((/** @type {any} */ entry) => entry != null))
  })
  const isCached = () => channels.value.length === 0 ||
    (cacheEntries.value.length === channels.value.length && cacheEntries.value.every(entry => entry[source.entries] != null))
  const isLarge = () => cacheEntries.value.reduce((count, entry) => count + (entry[source.entries]?.length ?? 0), 0) > MAX_INCREMENTAL_SUBSCRIPTION_FEED_ENTRIES

  function readCache() {
    if (ended) return
    cancelStart()
    /** @type {number | null} */
    let nextStart = null
    if (feed === 'videos') {
      const { processedAt, nextPremiereTimestamp } = store.getters.getSubscriptionVideosFeed
      if (processedAt > Date.now() || (nextPremiereTimestamp !== null && nextPremiereTimestamp <= Date.now())) store.commit('invalidateSubscriptionVideosFeed')
      const current = store.getters.getSubscriptionVideosFeed
      entries.value = current.videos
      nextStart = current.nextPremiereTimestamp
    } else {
      const cached = cacheEntries.value.flatMap(entry => toRaw(entry[source.entries] ?? []))
      entries.value = isPosts ? cached.sort((a, b) => b.publishedTime - a.publishedTime) : updateVideoListAfterProcessing(cached)
      if (feed === 'live') {
        for (const video of cached) {
          const start = getUpcomingPremiereTimestamp(video)
          if (start !== null && start > Date.now() && (nextStart === null || start < nextStart)) nextStart = start
        }
      }
    }
    loading.value = false
    // Streams and premieres that start move, and show as live.
    if (nextStart !== null) cancelStart = runAt(readCache, nextStart)
  }

  const publishRefresh = useSubscriptionChannelUpdates(feed, succeeded => {
    // A finished refresh fills the feed even when the saved cache failed to load.
    if (succeeded || store.getters.getSubscriptionCacheReady) readCache()
  }, isLarge)

  /** @param {boolean} [automatic] leaves out channels fetched moments ago */
  async function refresh(automatic = false) {
    if (unavailable() !== null) return
    refreshing = true
    attempted.value = true
    // What is cached shows right away, and the refresh replaces it channel by channel.
    if ((loading.value || entries.value.length === 0) && store.getters.getSubscriptionCacheReady && cacheEntries.value.length > 0) readCache()
    loading.value = true
    let succeeded = false
    const previous = refreshTimes(feed).last
    try {
      succeeded = await refreshSubscriptionFeedTogether(feed, { t, automatic }) !== null
      const { last } = refreshTimes(feed)
      // Unchanged when every channel failed.
      if (succeeded && last !== previous) refreshedAt.value = last
    } finally {
      refreshing = false
      loading.value = (succeeded || store.getters.getSubscriptionCacheReady) && !publishRefresh(succeeded)
    }
  }

  function load() {
    if (!store.getters.getSubscriptionCacheReady) return
    if (isCached()) {
      attempted.value = true
      readCache()
    } else if (store.getters.getFetchSubscriptionsAutomatically) {
      refresh(true)
    } else {
      attempted.value = false
      readCache()
    }
  }

  // The IDs, as names and avatars of channels change without changing the feed.
  watch(() => channels.value.map((/** @type {{ id: string }} */ channel) => channel.id).join(','), () => {
    refreshedAt.value = null
    // The previous channels' entries, which only a cached selection would replace at once.
    entries.value = []
    loading.value = true
    load()
  })
  watch(() => [
    store.getters.getShowScheduledLiveStreamsFirst,
    store.getters.getHideLiveStreams,
    store.getters.getHideUpcomingPremieres,
    store.getters.getIncludeSubscriptionCollaborations,
  ], () => {
    if (store.getters.getSubscriptionCacheReady) readCache()
  })
  watch(() => store.getters.getSubscriptionCacheReady, ready => {
    if (!ready || refreshing) return
    if (fetchedFirst) readCache()
    else load()
  })
  // Startup shows a trimmed cache first.
  watch(() => store.getters.getSubscriptionCachePartial, partial => {
    if (!partial && !refreshing && store.getters.getSubscriptionCacheReady) readCache()
  })

  // Fetches once per start of the app, and after that only channels that are missing.
  if (unavailable() === null && store.getters.getFetchSubscriptionsAutomatically && !autoFetchedFeeds.has(feed)) {
    fetchedFirst = true
    refresh(true)
    autoFetchedFeeds.add(feed)
  } else {
    load()
  }

  // Refreshes only point to errors that the user cannot see here.
  onScopeDispose(registerShownSubscriptionErrorBox((/** @type {string} */ failedFeed, /** @type {string} */ channelId) =>
    failedFeed === feed && store.getters.getActiveFeedSubscriptions.some((/** @type {{ id: string }} */ channel) => channel.id === channelId)))
  onScopeDispose(() => {
    ended = true
    cancelStart()
  })

  const shown = computed(() => filterFeedEntries(entries.value, isPosts))
  const hasNew = computed(() => {
    const { getters } = store
    getters.getHistoryEntriesRevision // eslint-disable-line no-unused-expressions
    const history = toRaw(getters.getHistoryCacheById)
    // Every change replaces the marks, so this tracks one dependency instead of one for each entry.
    const seen = toRaw((isPosts ? getters.getSubscriptionSeenPosts : getters.getSubscriptionSeenVideos).byId)
    return shown.value.some((/** @type {any} */ entry) => isSubscriptionEntryNew(entry, seen, getters.getActiveDataScope, isPosts ? 'postId' : 'videoId') &&
      (entry.videoId == null || !isHistoryEntryWatched(history[entry.videoId])))
  })

  const list = createList(page.id, {
    items: () => shown.value,
    filter: false,
    key: entry => isPosts ? entry.postId : entry.videoId,
    context: () => ({
      page: 'subscriptions',
      dataType: isPosts ? 'community' : 'video',
      channelsHidden: false,
      videosHidden: true,
      canHideVideo: true,
      feedType: feed,
      ...(feed === 'shorts' ? { shorts: true, overrides: { isShort: true } } : {}),
    }),
  })

  function lastRefreshTime() {
    if (channels.value.length === 0) return 0
    const completed = refreshTimes(feed).last ?? 0
    if (refreshedAt.value !== null) return Math.max(refreshedAt.value, completed)
    if (completed === 0 && (!isCached() || cacheEntries.value.length === 0)) return 0
    // Reading every channel's entry on each update of a refresh would be wasteful.
    if (isFeedRefreshing(feed)) return completed
    // Retrying failed channels completes no refresh, but updates their entries.
    return cacheEntries.value.reduce((latest, entry) => Math.max(latest, entry.timestamp?.getTime() || 0), completed)
  }

  return {
    state() {
      const { getters } = store
      const interval = Number.parseInt(getters[source.autoRefreshInterval], 10)
      const next = refreshTimes(feed).next
      const isRefreshing = isFeedRefreshing(feed)
      const failed = getters.getSubscriptionCacheLoadFailed
      const hasChannels = channels.value.length > 0
      return {
        feed,
        loading: !failed && hasChannels && (loading.value || isRefreshing) && shown.value.length === 0,
        refreshing: isRefreshing,
        progress: isRefreshing ? getters.getSubscriptionFeedRefreshProgress ?? null : null,
        canRefresh: hasChannels && !loading.value && !getters.getSubscriptionFeedRefreshInProgress && unavailable() === null,
        // Only one of these feeds refreshes at a time, so each of them can cancel it.
        canCancel: getters.getSubscriptionFeedRefreshInProgress || feedRefreshesTogether.value.has('subscriptions'),
        cacheError: failed ? t('Subscriptions.Cache Load Error') : null,
        hasNew: hasNew.value,
        canMarkSeen: hasNew.value && getters.getShowNewSubscriptionFeedIndicators,
        ...refreshStatus(lastRefreshTime(), next && interval > 0 ? next : null, { hasSources: hasChannels, loading: loading.value, refreshing: isRefreshing }),
        refreshInterval: interval > 0 ? interval : null,
        unavailable: unavailable(),
        empty: emptyFeedState({ isPosts, attempted: attempted.value }),
        errors: channelErrors([feed]),
        partial: getters.getSubscriptionCachePartial === true,
        list: listInfo(list),
      }
    },
    refresh: () => refresh(false),
  }
}
