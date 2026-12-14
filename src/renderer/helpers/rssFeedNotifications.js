import { LocalNotifications } from '@capacitor/local-notifications'

import i18n from '../i18n/index'
import store from '../store/index'
import { getFeedItemNotificationTarget } from '../../notificationHistory'
import { isWithinQuietHours } from '../../newUploadNotifications'
import { deliverAndroidNotification } from './androidBackgroundSync.js'
import { isAppHidden } from './appVisibility'
import { capacitorNotificationHistory } from './capacitorNotificationHistory'
import { getFeedItemLocalNotificationId } from './capacitorSystemNotifications'
import { parseTimeOfDay } from './digitalWellbeing'
import {
  notificationThumbnailsAllowed,
  openNotificationEntry,
  showInAppNotification,
  supportsNotificationHistory
} from './notificationHistory'

const isAndroid = process.env.IS_CAPACITOR && !process.env.IS_IOS

/**
 * The items each window announced, newest first, so that windows refreshing
 * at the same time announce each item once.
 */
const ANNOUNCED_STORAGE_KEY = 'rssFeedAnnouncedItems'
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
    /** @type {string[]} */
    let announced = []
    try {
      const saved = JSON.parse(localStorage.getItem(ANNOUNCED_STORAGE_KEY) ?? '[]')
      if (Array.isArray(saved)) announced = saved.filter(key => typeof key === 'string')
    } catch { }
    const known = new Set(announced)
    const fresh = announcements.filter(({ key }) => !known.has(key))
    if (fresh.length > 0) {
      localStorage.setItem(ANNOUNCED_STORAGE_KEY,
        JSON.stringify([...fresh.map(({ key }) => key), ...announced].slice(0, ANNOUNCED_LIMIT)))
    }
    return fresh
  }
  return navigator.locks ? navigator.locks.request(ANNOUNCE_LOCK_NAME, take) : take()
}

/**
 * The quiet hours of the digital wellbeing settings, during which
 * notifications make no sound
 */
function isQuiet() {
  return store.getters.getBedtimeSilenceNotifications && isWithinQuietHours({
    start: parseTimeOfDay(store.getters.getBedtimeStart),
    end: parseTimeOfDay(store.getters.getBedtimeEnd)
  })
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
  const silent = isQuiet()
  const mode = store.getters.getNotificationMode

  if (process.env.IS_ELECTRON) {
    await window.ftElectron.notificationHistory.notifyFeedItem({ url: target.query.url, title, body, thumbnail, silent })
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
      silent,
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
  await LocalNotifications.schedule({
    notifications: [{
      id: getFeedItemLocalNotificationId(target.query.url),
      title,
      body,
      // Shown right away, so it needs no exact alarm, which the system would ask the user to allow
      isExactNotification: false,
      extra: { feedItemTarget: target }
    }]
  })
}

/**
 * Announces new items of feeds with notifications turned on. Items that
 * another window announced already are left out.
 * @param {{ feed: RssFeed, item: RssFeedItem, key: string }[]} announcements
 * `key` identifies the item across windows
 */
export async function announceRssFeedItems(announcements) {
  if (announcements.length === 0 || !rssFeedNotificationsShown()) return
  for (const { feed, item } of await takeUnannounced(announcements)) {
    // One failed notification must not skip the others
    await announce(feed, item).catch(error => console.error('Failed to announce a new RSS feed item', error))
  }
}

/**
 * Opens the items of the notifications iOS showed. Android shows them like
 * uploads, and the desktop app in its main process.
 * @returns {() => void} stops handling them
 */
export function handleRssFeedNotificationTaps() {
  if (!process.env.IS_IOS) return () => {}
  let stopped = false
  let remove = null
  LocalNotifications.addListener('localNotificationActionPerformed', ({ actionId, notification }) => {
    const checked = getFeedItemNotificationTarget(notification?.extra?.feedItemTarget?.query?.url)
    if (!checked) return
    capacitorNotificationHistory.markTargetsRead([checked])
    if (actionId !== 'dismiss') openNotificationEntry({ ...checked, read: true })
  }).then(handle => {
    if (stopped) handle.remove()
    else remove = () => handle.remove()
  })
  return () => {
    stopped = true
    remove?.()
  }
}
