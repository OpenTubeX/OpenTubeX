/** @typedef {'videos' | 'shorts' | 'live' | 'posts'} SubscriptionFeed */

/**
 * The store names of each subscription feed, and the fields of a cache entry
 * that hold its items and of an item that holds its ID
 * @type {Record<SubscriptionFeed, { cache: string, updateCache: string, entries: 'videos' | 'posts', id: 'videoId' | 'postId', autoRefreshInterval: string }>}
 */
export const SUBSCRIPTION_FEEDS = {
  videos: {
    cache: 'getVideoCache',
    updateCache: 'updateSubscriptionVideosCacheByChannel',
    entries: 'videos',
    id: 'videoId',
    autoRefreshInterval: 'getSubscriptionFeedAutoRefreshInterval'
  },
  shorts: {
    cache: 'getShortsCache',
    updateCache: 'updateSubscriptionShortsCacheByChannel',
    entries: 'videos',
    id: 'videoId',
    autoRefreshInterval: 'getSubscriptionShortsAutoRefreshInterval'
  },
  live: {
    cache: 'getLiveCache',
    updateCache: 'updateSubscriptionLiveCacheByChannel',
    entries: 'videos',
    id: 'videoId',
    autoRefreshInterval: 'getSubscriptionLiveAutoRefreshInterval'
  },
  posts: {
    cache: 'getPostsCache',
    updateCache: 'updateSubscriptionPostsCacheByChannel',
    entries: 'posts',
    id: 'postId',
    autoRefreshInterval: 'getSubscriptionPostsAutoRefreshInterval'
  }
}

/**
 * @param {SubscriptionFeed} feed
 * @param {(key: string) => string} t
 */
export function getSubscriptionRefreshTitle(feed, t) {
  switch (feed) {
    case 'shorts':
      return t('Subscriptions.Refreshing Subscription Shorts')
    case 'live':
      return t('Subscriptions.Refreshing Subscription Live Streams')
    case 'posts':
      return t('Subscriptions.Refreshing Subscription Posts')
    default:
      return t('Subscriptions.Refreshing Subscription Videos')
  }
}
