import store from '../store/index'
import { getFeedItemNotificationTarget } from '../../notificationHistory'
import { getExternalMediaHistoryId } from './externalMediaHistory'
import { getFeedItemLocalNotificationId } from './capacitorSystemNotifications'
import { deliverMobileFeedNotification } from './mobileFeedNotifications'
import { notificationThumbnailsAllowed, supportsNotificationHistory } from './notificationHistory'
import { isNotificationQuietTime } from './notificationQuietHours'
import { ANNOUNCED_RSS_FEED_ITEMS_KEY, readAnnouncedRssFeedItems } from './rssFeedNewItems.js'
import { toRssFeedSeenMarks } from './rssFeedSeenItems'
import { isBlockedFromNotifications } from './subscriptionFilters'

const ANNOUNCED_LIMIT = 500
const ANNOUNCE_LOCK_NAME = 'opentubex-rss-feed-notifications'

/**
 * @typedef {import('./rssFeeds').RssFeed} RssFeed
 * @typedef {import('./rssFeeds').RssFeedItem} RssFeedItem
 */

/** Whether the app shows notifications at all, so that announcing is worth it */
function rssFeedNotificationsShown() {
  return supportsNotificationHistory && store.getters.getNotificationMode !== 'off'
}

/**
 * Takes the items no window announced yet, and records them as announced.
 * @template {{ item: { url: string }, key: string }} T
 * @param {T[]} announcements `key` identifies the item's seen mark
 * @param {string} storageKey the list of announced items
 * @returns {Promise<T[]>}
 */
async function takeUnannouncedFeedItems(announcements, storageKey) {
  const take = () => {
    const announced = readAnnouncedRssFeedItems(storageKey)
    const known = new Set(announced.map(({ key }) => key))
    // A feed can list an item twice
    const fresh = announcements.filter(({ key }) => !known.has(key) && known.add(key))
    if (fresh.length > 0) {
      // A larger batch stays whole, as another window may take the same one
      localStorage.setItem(storageKey, JSON.stringify([
        ...fresh.map(({ key, item }) => ({ key, url: item.url })),
        ...announced
      ].slice(0, Math.max(ANNOUNCED_LIMIT, fresh.length))))
    }
    return fresh
  }
  return navigator.locks ? navigator.locks.request(ANNOUNCE_LOCK_NAME, take) : take()
}

/**
 * Whether the item is still to be announced, as the user can turn off the
 * feed's bell, or see the item, while the refresh saves it, and the block
 * lists can match it.
 * @param {{ feed: RssFeed, item: RssFeedItem, key: string }} announcement
 */
function isStillAnnounced({ feed, item, key }) {
  return store.getters.getFollowedRssFeeds.some((/** @type {RssFeed} */ followed) => followed.url === feed.url && followed.notifications === true) &&
    toRssFeedSeenMarks(store.getters.getRssFeedSeenItems).get(key) !== true &&
    !isBlockedFromNotifications({ videoId: getExternalMediaHistoryId(item.url), title: item.title, author: item.author })
}

/**
 * Shows a notification about a new feed item, which opens its media page, and
 * adds it to the history, as the notification mode says.
 * @param {{ url: string, title: string, body: string, thumbnail?: string, isWanted: () => boolean }} item
 * `isWanted` tells whether it is still to be shown, as the user can turn off
 * its notifications or see it while the mobile apps check the permission
 */
async function announceFeedItem({ url, title, body, thumbnail: itemThumbnail, isWanted }) {
  const target = getFeedItemNotificationTarget(url)
  if (!target || !rssFeedNotificationsShown()) return
  const thumbnail = itemThumbnail && notificationThumbnailsAllowed() ? itemThumbnail : undefined

  if (process.env.IS_ELECTRON) {
    await window.ftElectron.notificationHistory.notifyFeedItem({ url: target.query.url, title, body, thumbnail, silent: isNotificationQuietTime() })
    return
  }
  await deliverMobileFeedNotification({
    content: { title, body, ...(thumbnail ? { thumbnail } : {}) },
    target,
    android: { feedType: 'rss', id: target.query.url },
    ios: { id: getFeedItemLocalNotificationId(target.query.url), extra: { feedItemTarget: target } },
    isWanted: () => rssFeedNotificationsShown() && isWanted()
  })
}

/**
 * Announces the items that no window announced yet and that are still wanted.
 * @template {{ item: { url: string, title: string, thumbnail?: string }, key: string }} T
 * @param {T[]} announcements `key` identifies the item's seen mark
 * @param {string} storageKey the list of announced items, one per kind of
 * items so that they don't push each other out
 * @param {(announcement: T) => boolean} isStillAnnounced
 * @param {(announcement: T) => string} getTitle
 * @returns {Promise<T[]>} the announcements it notified about
 */
export async function announceFeedItems(announcements, storageKey, isStillAnnounced, getTitle) {
  /** @type {T[]} */
  const announced = []
  if (announcements.length === 0 || !rssFeedNotificationsShown()) return announced
  for (const announcement of await takeUnannouncedFeedItems(announcements, storageKey)) {
    if (!isStillAnnounced(announcement)) continue
    const { url, title, thumbnail } = announcement.item
    try {
      await announceFeedItem({ url, title: getTitle(announcement), body: title, thumbnail, isWanted: () => isStillAnnounced(announcement) })
      announced.push(announcement)
    } catch (error) {
      // One failed notification must not skip the others
      console.error('Failed to announce a new feed item', error)
    }
  }
  return announced
}

/**
 * Announces new items of feeds with notifications turned on.
 * @param {{ feed: RssFeed, item: RssFeedItem, key: string }[]} announcements
 */
export function announceRssFeedItems(announcements) {
  // Just the name, so narrow notifications don't cut it off
  return announceFeedItems(announcements, ANNOUNCED_RSS_FEED_ITEMS_KEY, isStillAnnounced,
    ({ feed, item }) => feed.title || item.author || new URL(feed.url).hostname)
}
