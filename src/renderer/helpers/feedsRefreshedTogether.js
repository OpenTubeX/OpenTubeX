import { shallowRef } from 'vue'

import i18n from '../i18n/index'
import store from '../store/index'
import { getEnabledSubscriptionFeedSources } from './newSubscriptionFeed'
import { refreshRssFeeds, rssFeedsRefreshing } from './rssFeeds'
import { getFollowedChannels, platformFeedRefreshing, refreshPlatformFeed, supportsPlatformFollows } from './platformFeed'
import { supportsYtDlp } from './ytDlpCapabilities'

/**
 * The feeds besides YouTube's that can refresh together with the others: the
 * RSS feeds and the channels followed on other platforms, by their tab IDs.
 * @typedef {'feeds' | 'platforms'} OtherFeedRefreshedTogether
 */

/** The feeds of other sources that the app supports, in the order of their tabs */
export const OTHER_FEEDS_REFRESHED_TOGETHER = /** @type {OtherFeedRefreshedTogether[]} */ (
  supportsYtDlp ? [...(supportsPlatformFollows ? ['platforms'] : []), 'feeds'] : []
)

/** @returns {import('./rssFeeds').RssFeed[]} */
function getRefreshedRssFeeds() {
  return supportsYtDlp && store.getters.getEnableRssFeeds ? store.getters.getFollowedRssFeeds : []
}

/**
 * The feeds of other sources that have nothing to refresh, which can't be chosen.
 * @returns {OtherFeedRefreshedTogether[]}
 */
export function getUnavailableOtherFeeds() {
  return OTHER_FEEDS_REFRESHED_TOGETHER.filter(feed => feed === 'feeds'
    ? !store.getters.getEnableRssFeeds
    : getFollowedChannels().length === 0)
}

/**
 * The feeds whose refreshes the user started together, and the subscription
 * feeds, which refresh one after another.
 * @typedef {OtherFeedRefreshedTogether | 'subscriptions'} FeedRefreshedTogether
 */

/**
 * The running refreshes that the user started together, by feed, so that
 * canceling one of them cancels the others. The feed the user refreshed counts
 * until all of them finished.
 */
export const feedRefreshesTogether = shallowRef(/** @type {ReadonlyMap<FeedRefreshedTogether, Promise<unknown>>} */ (new Map()))

/**
 * @param {FeedRefreshedTogether} feed
 * @param {Promise<unknown>} refresh settles when the feed's refresh does, and doesn't reject
 */
function track(feed, refresh) {
  feedRefreshesTogether.value = new Map(feedRefreshesTogether.value).set(feed, refresh)
  refresh.then(() => {
    // A later refresh of the same feed replaced it
    if (feedRefreshesTogether.value.get(feed) !== refresh) return
    const refreshes = new Map(feedRefreshesTogether.value)
    refreshes.delete(feed)
    feedRefreshesTogether.value = refreshes
  })
  return refresh
}

/**
 * The feeds whose refreshes stop when those of `feeds` are canceled: the feeds
 * themselves, and the others the user started together with them.
 * @param {FeedRefreshedTogether[]} feeds
 * @returns {Set<FeedRefreshedTogether>}
 */
export function getFeedsCanceledTogether(feeds) {
  const together = feedRefreshesTogether.value
  return new Set(feeds.some(feed => together.has(feed)) ? [...feeds, ...together.keys()] : feeds)
}

/** @param {unknown} error */
function logError(error) {
  console.error('Failed to refresh a feed refreshed together with another', error)
}

/**
 * Starts the refreshes of the other feeds the user chose to refresh together
 * with `feed`. A feed that refreshes already keeps refreshing, as starting it
 * again would abort the running refresh.
 * @param {string[]} together the feeds refreshed together
 * @param {FeedRefreshedTogether} feed the feed whose own refresh runs
 * @returns {Promise<unknown>[]} the started refreshes, which don't reject
 */
function startOtherFeedRefreshes(together, feed) {
  const started = []
  if (feed !== 'feeds' && together.includes('feeds') && !rssFeedsRefreshing.value) {
    const feeds = getRefreshedRssFeeds()
    if (feeds.length > 0) started.push(track('feeds', refreshRssFeeds(feeds).catch(logError)))
  }
  if (feed !== 'platforms' && together.includes('platforms') && !platformFeedRefreshing.value &&
    getFollowedChannels().length > 0) {
    started.push(track('platforms', refreshPlatformFeed().catch(logError)))
  }
  if (feed !== 'subscriptions') {
    const categories = getEnabledSubscriptionFeedSources(store.getters)
      .map(source => source.category)
      .filter(category => together.includes(category))
    if (categories.length > 0 && !store.getters.getSubscriptionFeedRefreshInProgress &&
      store.getters.getActiveProfile.subscriptions.length > 0) {
      // Loaded on first use, like the subscription page's refreshes
      started.push(track('subscriptions', import('./subscriptionFeedRefresh')
        .then(({ refreshSubscriptionFeeds }) => refreshSubscriptionFeeds(categories, { t: i18n.global.t }))
        .catch(logError)))
    }
  }
  return started
}

/**
 * Refreshes the RSS or platform feed and, as the user chose, the other feeds
 * that refresh together with it. Automatic refreshes don't call this, as they
 * follow each feed's own interval.
 * @template T
 * @param {OtherFeedRefreshedTogether} feed
 * @param {() => Promise<T>} refresh the feed's own refresh
 * @returns {Promise<T>} the feed's own refresh, which doesn't wait for the others
 */
export function refreshFeedTogether(feed, refresh) {
  const result = refresh()
  /** @type {string[]} */
  const together = store.getters.getSubscriptionFeedsRefreshedTogether
  if (!together.includes(feed)) return result

  const started = startOtherFeedRefreshes(together, feed)
  if (started.length > 0) track(feed, Promise.allSettled([result, ...started]))
  return result
}

/**
 * Refreshes a subscription feed like `refreshSubscriptionFeed`, and, when the
 * user started the refresh, also the RSS and platform feeds they chose to
 * refresh together with it, alongside.
 * @param {import('./subscriptionFeedRefresh').SubscriptionFeedCategory} category
 * @param {{ t: (key: string) => string, automatic?: boolean }} options
 * @returns {Promise<unknown>} the result of the feed's own refresh
 */
export async function refreshSubscriptionFeedTogether(category, options) {
  // Loaded on first use, like the subscription page's refreshes
  const { startSubscriptionFeedRefresh } = await import('./subscriptionFeedRefresh')
  const { result, refreshes } = startSubscriptionFeedRefresh(category, options)
  /** @type {string[]} */
  const together = store.getters.getSubscriptionFeedsRefreshedTogether
  if (!options.automatic && together.includes(category)) {
    const started = startOtherFeedRefreshes(together, 'subscriptions')
    if (started.length > 0) track('subscriptions', Promise.allSettled([refreshes, ...started]))
  }
  return result
}
