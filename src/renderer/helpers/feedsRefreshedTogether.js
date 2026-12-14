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

/** @param {unknown} error */
function logError(error) {
  console.error('Failed to refresh a feed refreshed together with another', error)
}

/**
 * Starts the refreshes of the RSS and platform feeds the user chose to refresh
 * together, except `except`. A feed that refreshes already keeps refreshing,
 * as starting it again would abort the running refresh.
 * @param {string[]} together the feeds refreshed together
 * @param {OtherFeedRefreshedTogether} [except] the feed whose own refresh runs
 */
export function refreshOtherFeedsTogether(together, except) {
  if (except !== 'feeds' && together.includes('feeds') && !rssFeedsRefreshing.value) {
    const feeds = getRefreshedRssFeeds()
    if (feeds.length > 0) refreshRssFeeds(feeds).catch(logError)
  }
  if (except !== 'platforms' && together.includes('platforms') && !platformFeedRefreshing.value &&
    getFollowedChannels().length > 0) {
    refreshPlatformFeed().catch(logError)
  }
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

  refreshOtherFeedsTogether(together, feed)
  const categories = getEnabledSubscriptionFeedSources(store.getters)
    .map(source => source.category)
    .filter(category => together.includes(category))
  if (categories.length > 0 && !store.getters.getSubscriptionFeedRefreshInProgress &&
    store.getters.getActiveProfile.subscriptions.length > 0) {
    // Loaded on first use, like the subscription page's refreshes
    import('./subscriptionFeedRefresh')
      .then(({ refreshSubscriptionFeeds }) => refreshSubscriptionFeeds(categories, { t: i18n.global.t }))
      .catch(logError)
  }
  return result
}
