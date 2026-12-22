import { isHistoryEntryWatched } from './history'
import {
  applySubscriptionVideoLimit,
  getValidSubscriptionChannels,
  isMembersOnlySubscriptionVideoVisible,
  isSubscriptionFeedTypeEnabled
} from './subscription-channels'
import { getSubscriptionVideoSortTimestamp, getUpcomingPremiereTimestamp } from './subscription-entries'
import { isVideoHiddenByPreferences } from './subscriptionFilters'
import { getNewSubscriptionEntriesSnapshot } from './subscription-entry-snapshot'

/**
 * Returns the locally cached subscription feeds enabled by the current
 * distraction-free settings.
 *
 * @param {Record<string, unknown>} getters
 */
export function getEnabledSubscriptionFeedSources(getters) {
  const feeds = []

  if (!getters.getHideSubscriptionsVideos) {
    feeds.push({ category: 'videos', cache: getters.getVideoCache, entriesKey: 'videos', includeCollaborations: getters.getIncludeSubscriptionCollaborations === true })
  }
  if (!getters.getHideSubscriptionsShorts) {
    feeds.push({ category: 'shorts', cache: getters.getShortsCache, entriesKey: 'videos' })
  }
  if (!getters.getHideLiveStreams && !getters.getHideSubscriptionsLive) {
    feeds.push({ category: 'live', cache: getters.getLiveCache, entriesKey: 'videos' })
  }
  if (!getters.getHideSubscriptionsCommunity && !getters.getUseRssFeeds) {
    feeds.push({ category: 'posts', cache: getters.getPostsCache, entriesKey: 'posts' })
  }

  return feeds
}

/** The YouTube subscription feeds, in the order of their tabs */
export const SUBSCRIPTION_FEED_CATEGORIES = Object.freeze(['videos', 'shorts', 'live', 'posts'])

/**
 * Returns the subscription feeds the distraction-free settings hide, which
 * don't refresh.
 *
 * @param {Record<string, unknown>} getters
 */
export function getHiddenSubscriptionFeeds(getters) {
  const shownFeeds = new Set(getEnabledSubscriptionFeedSources(getters).map(feed => feed.category))
  return SUBSCRIPTION_FEED_CATEGORIES.filter(feed => !shownFeeds.has(feed))
}

/** The content types the New feed can include, in the order of its tabs */
export const NEW_SUBSCRIPTION_FEED_CONTENT_TYPES = Object.freeze(['videos', 'shorts', 'live', 'posts', 'platforms', 'feeds'])

/**
 * Whether the New feed includes a content type. It includes every type the
 * user has not excluded, so new types show up by default.
 *
 * @param {Record<string, unknown>} getters
 * @param {string} type
 */
export function isNewSubscriptionFeedContentType(getters, type) {
  const excluded = getters.getNewSubscriptionFeedExcludedTypes
  return !Array.isArray(excluded) || !excluded.includes(type)
}

/**
 * The enabled subscription feeds whose content the New feed includes.
 *
 * @param {Record<string, unknown>} getters
 */
export function getNewSubscriptionFeedSources(getters) {
  return getEnabledSubscriptionFeedSources(getters).filter(feed => isNewSubscriptionFeedContentType(getters, feed.category))
}

/**
 * Changes when the feeds the New feed reads change, but not with their caches.
 * @param {Record<string, unknown>} getters
 */
export function getNewSubscriptionFeedSourcesKey(getters) {
  return getNewSubscriptionFeedSources(getters)
    .map(feed => `${feed.category}:${feed.includeCollaborations === true}`)
    .join(',')
}

/**
 * Applies the New feed's seen, history, filtering, deduplication, per-channel,
 * and sorting rules to cached subscription entries.
 *
 * Premieres and scheduled streams change how entries are hidden and sorted
 * once they start. `stableUntil` is the earliest such start, so callers can
 * reuse the result until then unless its reactive sources change.
 *
 * @param {object} options
 * @param {{ category: string, cache: object, entriesKey: string, includeCollaborations?: boolean }[]} options.feeds
 * @param {unknown} options.activeSubscriptions
 * @param {Record<string, object>} options.historyCacheById
 * @param {boolean} options.hideLiveStreams
 * @param {boolean} options.hideUpcomingPremieres
 * @param {string[]} options.forbiddenTitles
 * @param {Set<string>} [options.hiddenVideoIds]
 * @param {boolean} options.onlyShowLatestFromChannel
 * @param {number} options.onlyShowLatestFromChannelNumber
 * @param {boolean} options.restrictedPlaybackConfigured
 * @param {boolean} options.showScheduledLiveStreamsFirst
 * @param {'newest' | 'oldest'} options.sortBy
 * @returns {{ content: Record<'videos' | 'shorts' | 'live' | 'posts', object[]>, stableUntil: number }}
 */
export function buildNewSubscriptionFeed({
  feeds,
  activeSubscriptions,
  historyCacheById,
  hideLiveStreams,
  hideUpcomingPremieres,
  forbiddenTitles,
  hiddenVideoIds,
  onlyShowLatestFromChannel,
  onlyShowLatestFromChannelNumber,
  restrictedPlaybackConfigured,
  showScheduledLiveStreamsFirst,
  sortBy,
}) {
  const now = Date.now()
  let stableUntil = Infinity
  const entries = {
    videos: [],
    shorts: [],
    live: [],
    posts: [],
  }
  const seenIds = new Set()
  const subscriptionsById = new Map(
    getValidSubscriptionChannels(activeSubscriptions).map(channel => [channel.id, channel])
  )

  for (const { category, cache, entriesKey, includeCollaborations = false } of feeds) {
    for (const channelId in cache) {
      const subscription = subscriptionsById.get(channelId)
      if (subscription == null || !isSubscriptionFeedTypeEnabled(subscription, category)) {
        continue
      }

      const cacheEntry = cache[channelId]
      const source = cacheEntry?.[entriesKey]
      if (!source?.length) continue
      const newEntries = getNewSubscriptionEntriesSnapshot(source)
      for (let i = 0; i < newEntries.length; i++) {
        const entry = newEntries[i]
        if (entry.isCollaboration === true && !includeCollaborations) {
          continue
        }

        if (!isMembersOnlySubscriptionVideoVisible(
          entry,
          subscription,
          restrictedPlaybackConfigured
        )) {
          continue
        }

        // Premiere history depends on the clock, so recheck it even when this
        // channel's entry snapshot has not changed.
        const historyEntry = entry.videoId != null ? historyCacheById[entry.videoId] : undefined
        if (historyEntry != null) {
          const premiereStart = getUpcomingHistoryPremiereStart(historyEntry, now)
          if (premiereStart < stableUntil) stableUntil = premiereStart
          if (isHistoryEntryWatched(historyEntry)) continue
        }

        const id = entry.videoId ?? entry.postId
        if (id == null || seenIds.has(id)) {
          continue
        }

        seenIds.add(id)
        entries[category].push(entry)
      }
    }
  }

  let mediaEntries = ['videos', 'shorts', 'live'].flatMap(category => {
    return entries[category].map(entry => {
      const scheduledStart = getUpcomingPremiereTimestamp(entry)
      if (scheduledStart > now && scheduledStart < stableUntil) stableUntil = scheduledStart
      return {
        category,
        entry,
        timestamp: getNewSubscriptionEntryTimestamp(entry, showScheduledLiveStreamsFirst, now)
      }
    })
  })

  mediaEntries = mediaEntries.filter(({ entry }) => !isVideoHiddenByPreferences(entry, {
    hideLiveStreams,
    hideUpcomingPremieres,
    hiddenVideoIds,
    forbiddenTitles,
  }))

  mediaEntries.sort((a, b) => b.timestamp - a.timestamp)

  const hasPerChannelLimit = [...subscriptionsById.values()].some(subscription => (
    Number.isInteger(subscription.dailyVideoLimit) && subscription.dailyVideoLimit > 0
  ))
  if (onlyShowLatestFromChannel || hasPerChannelLimit) {
    const categoriesByVideoId = new Map(
      mediaEntries.map(({ category, entry }) => [entry.videoId, category])
    )
    mediaEntries = applySubscriptionVideoLimit(
      mediaEntries.map(({ entry }) => entry),
      activeSubscriptions,
      onlyShowLatestFromChannel ? onlyShowLatestFromChannelNumber : null
    ).map(entry => ({
      category: categoriesByVideoId.get(entry.videoId),
      entry
    }))
  }

  const mediaByCategory = mediaEntries.reduce((result, { category, entry }) => {
    result[category].push(entry)
    return result
  }, {
    videos: [],
    shorts: [],
    live: [],
  })

  const applySortPreference = categoryEntries => (
    sortBy === 'oldest' ? categoryEntries.toReversed() : categoryEntries
  )

  return {
    content: {
      videos: applySortPreference(mediaByCategory.videos),
      shorts: applySortPreference(mediaByCategory.shorts),
      live: applySortPreference(mediaByCategory.live),
      posts: applySortPreference(entries.posts
        .sort((a, b) => getNewSubscriptionEntryTimestamp(b) - getNewSubscriptionEntryTimestamp(a))
        .filter(entry => {
          const lowerCaseAuthor = entry.author?.toLowerCase()
          return entry.postId != null &&
            !forbiddenTitles.some(text => lowerCaseAuthor?.includes(text))
        })),
    },
    stableUntil,
  }
}

/**
 * When a watched premiere's history entry starts counting as watched.
 * @param {object} historyEntry
 * @param {number} now
 */
function getUpcomingHistoryPremiereStart(historyEntry, now) {
  if (historyEntry.isUpcoming !== true || historyEntry.isLive === true) return Infinity
  const start = Number(historyEntry.premiereTimestamp) * 1000
  return Number.isFinite(start) && start > now ? start : Infinity
}

/**
 * Sorts scheduled entries like the subscription feed and posts by their
 * publication time.
 * @param {object} entry
 * @param {boolean} [showScheduledLiveStreamsFirst]
 * @param {number} [now]
 */
export function getNewSubscriptionEntryTimestamp(entry, showScheduledLiveStreamsFirst = true, now = Date.now()) {
  return getSubscriptionVideoSortTimestamp(entry, showScheduledLiveStreamsFirst, now) ?? entry.publishedTime ?? 0
}
