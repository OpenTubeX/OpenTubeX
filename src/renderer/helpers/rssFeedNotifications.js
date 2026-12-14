import { LocalNotifications } from '@capacitor/local-notifications'

import i18n from '../i18n/index'
import store from '../store/index'
import { getFeedItemNotificationTarget } from '../../notificationHistory'
import { deliverAndroidNotification } from './androidBackgroundSync.js'
import { isAppHidden } from './appVisibility'
import { capacitorNotificationHistory } from './capacitorNotificationHistory'
import { getFeedItemLocalNotificationId } from './capacitorSystemNotifications'
import { notificationThumbnailsAllowed, showInAppNotification, supportsNotificationHistory } from './notificationHistory'
import { isNotificationQuietTime } from './notificationQuietHours'
import { ANNOUNCED_RSS_FEED_ITEMS_KEY, readAnnouncedRssFeedItems } from './rssFeedNewItems.js'
import { toRssFeedSeenMarks } from './rssFeedSeenItems'

const isAndroid = process.env.IS_CAPACITOR && !process.env.IS_IOS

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
 * @param {{ feed: RssFeed, item: RssFeedItem, key: string }[]} announcements
 */
async function takeUnannounced(announcements) {
  const take = () => {
    const announced = readAnnouncedRssFeedItems()
    const known = new Set(announced.map(({ key }) => key))
    // A feed can list an item twice
    const fresh = announcements.filter(({ key }) => !known.has(key) && known.add(key))
    if (fresh.length > 0) {
      // A larger batch stays whole, as another window may take the same one
      localStorage.setItem(ANNOUNCED_RSS_FEED_ITEMS_KEY, JSON.stringify([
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
 */
async function announce(feed, item) {
  const target = getFeedItemNotificationTarget(item.url)
  if (!target || !rssFeedNotificationsShown()) return
  const name = feed.title || item.author || new URL(feed.url).hostname
  const title = item.enclosure === true
    ? i18n.global.t('Subscriptions.New episode from {feed}', { feed: name })
    : i18n.global.t('Subscriptions.New in {feed}', { feed: name })
  const body = item.title
  const thumbnail = item.thumbnail && notificationThumbnailsAllowed() ? item.thumbnail : undefined
  const mode = store.getters.getNotificationMode

  if (process.env.IS_ELECTRON) {
    await window.ftElectron.notificationHistory.notifyFeedItem({ url: target.query.url, title, body, thumbnail, silent: isNotificationQuietTime() })
    return
  }
  if (isAndroid) {
    // Android shows it like an upload, or leaves it to the visible app, which
    // adds it to the history.
    await deliverAndroidNotification({
      feedType: 'rss',
      id: target.query.url,
      title,
      body,
      thumbnail,
      silent: isNotificationQuietTime,
      history: mode === 'both'
    })
    return
  }
  // Checked first, as the system suspends hidden apps, also during the check,
  // so the app may be visible again once it returns
  const granted = (await LocalNotifications.checkPermissions()).display === 'granted'
  if (mode === 'both') {
    const [entry] = capacitorNotificationHistory.add([{ title, body, ...(thumbnail ? { thumbnail } : {}), ...target }])
    // Read on another device already
    if (!entry || entry.read) return
    if (!isAppHidden()) {
      showInAppNotification(entry)
      return
    }
  }
  if (!granted || !rssFeedNotificationsShown()) return
  // After the checks, during which quiet time can begin
  const silent = isNotificationQuietTime()
  await LocalNotifications.schedule({
    notifications: [{
      id: getFeedItemLocalNotificationId(target.query.url),
      title,
      body,
      // Shown right away, so it needs no exact alarm, which the system would ask the user to allow
      isExactNotification: false,
      // iOS plays no sound for notifications that name none, and during quiet
      // hours adds them to the list without lighting up the screen
      ...(silent ? { interruptionLevel: /** @type {const} */ ('passive') } : {}),
      extra: { feedItemTarget: target }
    }]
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
  for (const announcement of await takeUnannounced(announcements)) {
    if (!isStillAnnounced(announcement.feed, announcement.key)) continue
    // One failed notification must not skip the others
    await announce(announcement.feed, announcement.item)
      .then(() => announced.push(announcement), error => console.error('Failed to announce a new RSS feed item', error))
  }
  return announced
}
