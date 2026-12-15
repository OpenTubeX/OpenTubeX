import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import store from '../store/index'

import { useRelativeTimeClock } from './useRelativeTimeClock'
import { formatShortDateTime } from '../helpers/dateFormat'
import { getCachedRelativeTimeFormat, getRelativeTimeFromDate } from '../helpers/utils'

/** @typedef {'videos' | 'shorts' | 'live' | 'posts'} SubscriptionFeed */

/**
 * The store getters with each feed's refresh state, and the field of a cache
 * entry that holds its items
 * @type {Record<SubscriptionFeed, { lastRefresh: string, nextAutoRefresh: string, autoRefreshInterval: string, entries: string }>}
 */
const FEED_STATUS_SOURCES = {
  videos: {
    lastRefresh: 'getSubscriptionFeedLastRefreshTimestamp',
    nextAutoRefresh: 'getSubscriptionFeedNextAutoRefreshTimestamp',
    autoRefreshInterval: 'getSubscriptionFeedAutoRefreshInterval',
    entries: 'videos'
  },
  shorts: {
    lastRefresh: 'getSubscriptionShortsLastRefreshTimestamp',
    nextAutoRefresh: 'getSubscriptionShortsNextAutoRefreshTimestamp',
    autoRefreshInterval: 'getSubscriptionShortsAutoRefreshInterval',
    entries: 'videos'
  },
  live: {
    lastRefresh: 'getSubscriptionLiveLastRefreshTimestamp',
    nextAutoRefresh: 'getSubscriptionLiveNextAutoRefreshTimestamp',
    autoRefreshInterval: 'getSubscriptionLiveAutoRefreshInterval',
    entries: 'videos'
  },
  posts: {
    lastRefresh: 'getSubscriptionPostsLastRefreshTimestamp',
    nextAutoRefresh: 'getSubscriptionPostsNextAutoRefreshTimestamp',
    autoRefreshInterval: 'getSubscriptionPostsAutoRefreshInterval',
    entries: 'posts'
  }
}

/**
 * @param {number} remainingMs
 */
function getRelativeTimeValue(remainingMs) {
  const direction = remainingMs < 0 ? -1 : 1
  const absRemainingSeconds = Math.max(Math.round(Math.abs(remainingMs) / 1000), 0)

  if (absRemainingSeconds < 60) {
    return { value: direction * absRemainingSeconds, unit: 'second' }
  }

  const absRemainingMinutes = Math.round(absRemainingSeconds / 60)
  if (absRemainingMinutes < 60) {
    return { value: direction * absRemainingMinutes, unit: 'minute' }
  }

  return { value: direction * Math.round(absRemainingMinutes / 60), unit: 'hour' }
}

/**
 * The refresh status that a subscription feed tab shows in its header: when it
 * was last updated and when it refreshes automatically next.
 *
 * @param {object} options
 * @param {SubscriptionFeed} options.feed
 * @param {import('vue').Ref<{ id: string }[]>} options.activeSubscriptionList The channels the feed shows
 * @param {import('vue').Ref<{ timestamp: Date }[]>} options.cacheEntries The cache entries of those channels
 * @param {import('vue').Ref<number | null>} options.lastRemoteRefreshSuccessTimestamp When this tab last refreshed the feed
 */
export function useSubscriptionFeedStatus({ feed, activeSubscriptionList, cacheEntries, lastRemoteRefreshSuccessTimestamp }) {
  const sources = FEED_STATUS_SOURCES[feed]
  const now = useRelativeTimeClock()

  const isRefreshOrImportActive = computed(() => (
    (store.getters.getSubscriptionFeedRefreshInProgress && store.getters.getSubscriptionFeedRefreshTab === feed) ||
    store.getters.getSubscriptionFeedImportTab === feed
  ))

  const cacheForAllActiveProfileChannelsPresent = computed(() => {
    // A group can leave no channels for this feed, which has nothing to fetch
    if (activeSubscriptionList.value.length === 0) {
      return true
    }

    if (cacheEntries.value.length < activeSubscriptionList.value.length) {
      return false
    }

    return cacheEntries.value.every((cacheEntry) => {
      return cacheEntry[sources.entries] != null
    })
  })

  // The channels the last update label was computed for
  let lastRefreshTimestampList = null
  const lastRefreshTimestamp = computed((previous) => {
    const channels = activeSubscriptionList.value
    const sameChannels = channels === lastRefreshTimestampList
    lastRefreshTimestampList = channels
    // A feed without channels has nothing that could be updated, even though
    // refreshing it completes
    if (channels.length === 0) {
      return ''
    }

    // Cache is not ready when data is just loaded from remote
    if (lastRemoteRefreshSuccessTimestamp.value) {
      // A later refresh elsewhere, such as an imported closed-app one, completes the feed too
      const timestamp = Math.max(lastRemoteRefreshSuccessTimestamp.value, store.getters[sources.lastRefresh] ?? 0)
      return getRelativeTimeFromDate(timestamp, true, true, now.value)
    }

    // Avoid scanning every channel's cache entry on every channel update during
    // a refresh, unless another profile or group shows other channels.
    if (isRefreshOrImportActive.value && previous !== undefined && sameChannels) {
      return previous
    }

    if (!cacheForAllActiveProfileChannelsPresent.value || cacheEntries.value.length === 0) {
      return ''
    }

    // Closed-app refreshes skip unchanged channels, so their cache entries keep
    // the previous fetch time while the completed refresh is newer.
    let latestTimestamp = store.getters[sources.lastRefresh] ?? 0
    cacheEntries.value.forEach((cacheEntry) => {
      const timestamp = cacheEntry.timestamp.getTime()
      // An invalid persisted date compares false instead of hiding valid ones.
      if (timestamp > latestTimestamp) latestTimestamp = timestamp
    })
    if (latestTimestamp === 0) return ''
    return getRelativeTimeFromDate(latestTimestamp, true, true, now.value)
  })

  /** The next automatic refresh, or null when the feed does not refresh automatically */
  function getNextAutoRefresh() {
    const timestamp = store.getters[sources.nextAutoRefresh]
    const interval = parseInt(store.getters[sources.autoRefreshInterval], 10)

    if (!timestamp || Number.isNaN(interval) || interval <= 0) {
      return null
    }

    return timestamp
  }

  return {
    isRefreshOrImportActive,
    cacheForAllActiveProfileChannelsPresent,
    lastRefreshTimestamp,
    ...useNextAutoRefreshLabels(getNextAutoRefresh, now)
  }
}

/**
 * The header labels of a feed's next automatic refresh: its date and time, and
 * how soon it is for the tooltip.
 * @param {() => number | null} getNextAutoRefresh null while the feed doesn't refresh automatically
 * @param {Readonly<import('vue').Ref<number>>} now
 */
function useNextAutoRefreshLabels(getNextAutoRefresh, now) {
  const { locale } = useI18n()

  const nextAutoRefreshTimestamp = computed(() => {
    const timestamp = getNextAutoRefresh()
    if (timestamp === null) return ''

    return formatShortDateTime(timestamp, locale.value, store.getters.getDateFormat, store.getters.getTimeFormat)
  })

  const nextAutoRefreshTooltip = computed(() => {
    const timestamp = getNextAutoRefresh()
    if (timestamp === null) return ''

    const relativeTime = getRelativeTimeValue(timestamp - now.value)

    return getCachedRelativeTimeFormat(locale.value, 'auto').format(relativeTime.value, relativeTime.unit)
  })

  return { nextAutoRefreshTimestamp, nextAutoRefreshTooltip }
}

/**
 * The refresh status that the RSS and platform feed tabs show in their header:
 * when any window last refreshed the feed, and when it refreshes automatically
 * next.
 * @param {object} options
 * @param {Readonly<import('vue').Ref<number | null>>} options.lastRefresh
 * @param {Readonly<import('vue').Ref<number | null>>} options.nextAutoRefresh
 * @param {() => number} options.getAutoRefreshInterval 0 while the feed doesn't refresh automatically
 */
export function useFeedRefreshStatus({ lastRefresh, nextAutoRefresh, getAutoRefreshInterval }) {
  const now = useRelativeTimeClock()

  const lastRefreshTimestamp = computed(() => lastRefresh.value === null
    ? ''
    : getRelativeTimeFromDate(lastRefresh.value, true, true, now.value))

  return {
    lastRefreshTimestamp,
    ...useNextAutoRefreshLabels(() => getAutoRefreshInterval() > 0 ? nextAutoRefresh.value : null, now)
  }
}
