import store from '../store/index'
import { getFeedItemNotificationTarget } from '../../notificationHistory'
import { getFeedItemLocalNotificationId } from './capacitorSystemNotifications'
import { deliverMobileFeedNotification } from './mobileFeedNotifications'
import { notificationThumbnailsAllowed, supportsNotificationHistory } from './notificationHistory'
import { isNotificationQuietTime } from './notificationQuietHours'
import { ANNOUNCED_RSS_FEED_ITEMS_KEY, readAnnouncedRssFeedItems } from './rssFeedNewItems.js'
import { toRssFeedSeenMarks } from './rssFeedSeenItems'

const ANNOUNCED_LIMIT = 500
const ANNOUNCE_LOCK_NAME = 'opentubex-rss-feed-notifications'

/**
 * @typedef {import('./rssFeeds').RssFeed} RssFeed
 * @typedef {import('./rssFeeds').RssFeedItem} RssFeedItem
 */

/** Whether the app shows notifications at all, so that announcing is worth it */
export function rssFeedNotificationsShown() {
  return supportsNotificationHistory && store.getters.getNotificationMode !== 'off'
}

/**
 * Takes the items no window announced yet, and records them as announced.
 * @template {{ item: { url: string }, key: string }} T
 * @param {T[]} announcements `key` identifies the item's seen mark
 * @param {string} [storageKey] the list of announced items, of RSS feed items
 * by default, so that platform items don't push those out
 * @returns {Promise<T[]>}
 */
export async function takeUnannouncedFeedItems(announcements, storageKey = ANNOUNCED_RSS_FEED_ITEMS_KEY) {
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
 * feed's bell, or see the item, while the refresh saves it.
 * @param {RssFeed} feed
 * @param {string} key
 */
function isStillAnnounced(feed, key) {
  return store.getters.getFollowedRssFeeds.some((/** @type {RssFeed} */ followed) => followed.url === feed.url && followed.notifications === true) &&
    toRssFeedSeenMarks(store.getters.getRssFeedSeenItems).get(key) !== true
}

/**
 * Shows a notification about a new item, and adds it to the history, as the
 * notification mode says.
 * @param {RssFeed} feed
 * @param {RssFeedItem} item
 * @param {string} key the item's seen mark
 */
async function announce(feed, item, key) {
  // Just the name, so narrow notifications don't cut it off
  return announceFeedItem({
    url: item.url,
    title: feed.title || item.author || new URL(feed.url).hostname,
    body: item.title,
    thumbnail: item.thumbnail,
    isWanted: () => isStillAnnounced(feed, key)
  })
}

/**
 * Shows a notification about a new feed item, which opens its media page, and
 * adds it to the history, as the notification mode says.
 * @param {{ url: string, title: string, body: string, thumbnail?: string, isWanted: () => boolean }} item
 * `isWanted` tells whether it is still to be shown, as the user can turn off
 * its notifications or see it while the mobile apps check the permission
 */
export async function announceFeedItem({ url, title, body, thumbnail: itemThumbnail, isWanted }) {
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
 * Announces new items of feeds with notifications turned on. Items that
 * another window announced already are left out.
 * @param {{ feed: RssFeed, item: RssFeedItem, key: string }[]} announcements
 * `key` identifies the item across windows
 * @returns {Promise<{ feed: RssFeed, item: RssFeedItem, key: string }[]>} the announcements it notified about
 */
export async function announceRssFeedItems(announcements) {
  /** @type {typeof announcements} */
  const announced = []
  if (announcements.length === 0 || !rssFeedNotificationsShown()) return announced
  for (const announcement of await takeUnannouncedFeedItems(announcements)) {
    if (!isStillAnnounced(announcement.feed, announcement.key)) continue
    // One failed notification must not skip the others
    await announce(announcement.feed, announcement.item, announcement.key)
      .then(() => announced.push(announcement), error => console.error('Failed to announce a new RSS feed item', error))
  }
  return announced
}
