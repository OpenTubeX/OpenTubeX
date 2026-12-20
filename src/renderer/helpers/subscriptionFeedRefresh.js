import store from '../store/index'
import {
  getSubscriptionRefreshCancelCount,
  refreshSubscriptionLiveFromRemote,
  refreshSubscriptionPostsFromRemote,
  refreshSubscriptionShortsFromRemote,
  refreshSubscriptionVideosFromRemote,
  withSharedChannelRequests
} from './subscriptions'
import { withAndroidSubscriptionRefreshBatch } from './androidSubscriptionRefresh'
import { getEnabledSubscriptionFeedSources } from './newSubscriptionFeed'

/** @typedef {'videos' | 'shorts' | 'live' | 'posts'} SubscriptionFeedCategory */

const REFRESHERS = {
  videos: refreshSubscriptionVideosFromRemote,
  shorts: refreshSubscriptionShortsFromRemote,
  live: refreshSubscriptionLiveFromRemote,
  posts: refreshSubscriptionPostsFromRemote
}

/**
 * Refreshes the feeds one after another, sharing the channels' uploads, and
 * which channels are removed, between them.
 * @param {SubscriptionFeedCategory[]} categories
 * @param {{ t: (key: string) => string, automatic?: boolean }} options
 * @param {(category: SubscriptionFeedCategory, result: unknown) => void} [onRefreshed] Called after each feed
 */
export async function refreshSubscriptionFeeds(categories, options, onRefreshed) {
  const cancelCountAtStart = getSubscriptionRefreshCancelCount()
  await withAndroidSubscriptionRefreshBatch(() => withSharedChannelRequests(async () => {
    for (const category of categories) {
      // Also covers a cancellation between two feeds, when no feed refresh
      // was running to receive it
      if (getSubscriptionRefreshCancelCount() !== cancelCountAtStart) {
        break
      }

      const result = await REFRESHERS[category](options)
      onRefreshed?.(category, result)
    }
  }), { title: options.t('Subscriptions.Subscriptions'), cancelLabel: options.t('Feed.Cancel Refresh') })
}

/**
 * Starts the refresh of a feed and, when the user started the refresh, then
 * of the other visible feeds they chose to refresh together with it.
 * @param {SubscriptionFeedCategory} category
 * @param {{ t: (key: string) => string, automatic?: boolean }} options
 * @returns {{ result: Promise<unknown>, refreshes: Promise<unknown> }} `result`
 * is the result of the feed's own refresh, null if it didn't run, and resolves
 * as soon as that refresh finishes, so the feed can show its results while the
 * others still refresh. `refreshes` settles once all of them did.
 */
export function startSubscriptionFeedRefresh(category, options) {
  /** @type {string[]} */
  const together = store.getters.getSubscriptionFeedsRefreshedTogether
  // Automatic refreshes follow each feed's own interval
  const otherFeeds = options.automatic || !together.includes(category)
    ? []
    : getEnabledSubscriptionFeedSources(store.getters)
        .map(feed => feed.category)
        .filter(feed => feed !== category && together.includes(feed))
  if (otherFeeds.length === 0) {
    const result = REFRESHERS[category](options)
    return { result, refreshes: result }
  }

  let resolved = false
  let resolveResult, rejectResult
  const result = new Promise((resolve, reject) => {
    resolveResult = resolve
    rejectResult = reject
  })
  const refreshes = refreshSubscriptionFeeds([category, ...otherFeeds], options, (feed, feedResult) => {
    if (feed === category) {
      resolved = true
      resolveResult(feedResult)
    }
  }).then(() => resolveResult(null), (error) => {
    // The caller only waits for its own feed, so nothing else would see a
    // later feed's error
    if (resolved) {
      console.error(error)
    } else {
      rejectResult(error)
    }
  })
  return { result, refreshes }
}

/**
 * Refreshes a feed and, when the user started the refresh, then the other
 * visible feeds they chose to refresh together with it.
 * @param {SubscriptionFeedCategory} category
 * @param {{ t: (key: string) => string, automatic?: boolean }} options
 * @returns {Promise<unknown>} The result of the feed's own refresh, see `startSubscriptionFeedRefresh`
 */
export function refreshSubscriptionFeed(category, options) {
  return startSubscriptionFeedRefresh(category, options).result
}
