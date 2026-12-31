import store from '../store/index'
import { getFollowedChannels } from './platformFeed'
import { getRssFeedKey } from './rssFeeds'
import { supportsYtDlp } from './ytDlpCapabilities'
import { findPlatformMetadata, getPlatformChannelKey, PLATFORM_ICONS } from '../../platforms/routes'

/**
 * @typedef {object} GroupChannel
 * @property {string} id its key in subscription groups
 * @property {string} name
 * @property {string | null} handle
 * @property {string} searchText
 * @property {string | null | undefined} thumbnail as saved
 * @property {[string, string]} [fallbackIcon] for a feed without a thumbnail
 * @property {string} [platformName] unless it is on YouTube
 * @property {[string, string]} [platformIcon]
 */

/**
 * Everything that subscription groups can hold: any channel of the profiles
 * that share subscriptions, and everything followed on other platforms.
 * @param {(key: string) => string} t
 * @returns {GroupChannel[]}
 */
export function getGroupChannels(t) {
  const subscriptions = store.getters.getSubscriptionRootProfile.subscriptions.map(({ id, name, thumbnail, handle }) => ({
    id,
    name: name ?? id,
    handle: handle ?? null,
    searchText: handle ? `${name ?? id}\n${handle}` : name ?? id,
    thumbnail
  }))
  const followed = getFollowedChannels().map(channel => ({
    id: getPlatformChannelKey(channel),
    name: channel.name,
    handle: null,
    searchText: channel.name,
    thumbnail: channel.avatar ?? null,
    platformName: findPlatformMetadata(channel.platform)?.name ?? channel.platform,
    platformIcon: PLATFORM_ICONS[channel.platform] ?? ['fas', 'globe']
  }))
  const rssFeeds = supportsYtDlp && store.getters.getEnableRssFeeds ? store.getters.getFollowedRssFeeds : []
  const feeds = rssFeeds.map(feed => ({
    id: getRssFeedKey(feed.url),
    name: feed.title || feed.url,
    handle: null,
    searchText: `${feed.title}\n${feed.url}`,
    thumbnail: feed.avatar ?? null,
    fallbackIcon: ['fas', 'rss'],
    platformName: t('Subscriptions.RSS Feeds.Tab'),
    platformIcon: ['fas', 'rss']
  }))
  return [...subscriptions, ...followed, ...feeds]
}
