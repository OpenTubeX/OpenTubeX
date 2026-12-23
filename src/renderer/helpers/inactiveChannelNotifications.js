import { watch } from 'vue'

import { getPlatformChannelKey } from '../../platforms/routes'
import { formatInactivityPeriod, getPlatformLastUploads, getRssFeedLastItems, isInactive, loadYouTubeLastUploads } from './lastUploads'
import { recordNotification, supportsNotificationHistory } from './notificationHistory'
import { getFollowedChannels, platformFeedCacheLoaded } from './platformFeed'
import { rssFeedCacheLoaded } from './rssFeeds'
import { openInternalPath, showToast } from './utils'
import i18n from '../i18n/index'
import store from '../store/index'

/**
 * Notifies once about subscribed channels and followed feeds that stopped
 * uploading for the period the user chose, see helpers/lastUploads.js.
 */

// The last upload each inactive channel or feed was notified about, by key
const STORAGE_KEY = 'inactiveChannelsNotified'
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000

/** @returns {Record<string, number>} */
function loadNotified() {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {}
  } catch {
    return {}
  }
}

/**
 * The keys that became inactive since the last notification, and what to
 * keep for the next one: only the inactive keys, so that a channel that
 * uploads again is notified about when it stops again.
 * @param {Map<string, number>} lastUploads by key
 * @param {number} days
 * @param {Record<string, number>} notified
 * @param {number} now
 */
export function findNewlyInactive(lastUploads, days, notified, now) {
  const newly = []
  const keep = {}
  for (const [key, lastUpload] of lastUploads) {
    if (!isInactive(lastUpload, days, now)) continue
    keep[key] = lastUpload
    if (notified[key] !== lastUpload) newly.push(key)
  }
  return { newly, keep }
}

/**
 * Shows a toast like other news of the app, which the bell keeps when it shows.
 * @param {import('../../notificationHistory').NotificationHistoryInput} notification
 */
function notify(notification) {
  showToast({
    message: notification.body,
    icon: ['fas', 'clock'],
    action: () => openInternalPath({ path: notification.path, query: notification.query }),
  })
  recordNotification(notification)
}

/** Whether notifications are on; the desktop and mobile apps can turn them off */
function notificationsOn() {
  return !supportsNotificationHistory || store.getters.getNotificationMode !== 'off'
}

/**
 * @param {() => boolean} isCurrent false once the setting changed or the checks stopped
 */
async function check(isCurrent) {
  const days = store.getters.getInactiveChannelNotificationDays
  if (!(days > 0) || !store.getters.getSubscriptionCacheReady || !notificationsOn()) return
  await Promise.all([rssFeedCacheLoaded, platformFeedCacheLoaded])
  const now = Date.now()
  const t = i18n.global.t
  const period = formatInactivityPeriod(days, i18n.global.locale.value)

  const channelIds = [...new Set(store.getters.getAllRootSubscriptions.map(channel => channel.id))]
  const youtube = await loadYouTubeLastUploads(channelIds, now)
  const platformUploads = getPlatformLastUploads(now)
  const channels = new Map(youtube)
  for (const channel of getFollowedChannels()) {
    const key = getPlatformChannelKey(channel)
    if (platformUploads.has(key)) channels.set(key, platformUploads.get(key))
  }
  const feedItems = getRssFeedLastItems(now)
  const feeds = new Map(store.getters.getFollowedRssFeeds.flatMap(feed => feedItems.has(feed.url) ? [[`rss:${feed.url}`, feedItems.get(feed.url)]] : []))

  // Notifications or the setting may have been turned off meanwhile
  if (!isCurrent() || !notificationsOn()) return
  const notified = loadNotified()
  const channelResult = findNewlyInactive(channels, days, notified, now)
  const feedResult = findNewlyInactive(feeds, days, notified, now)
  if (channelResult.newly.length > 0) {
    notify({
      kind: 'channels-inactive',
      path: '/subscribedchannels',
      query: { inactiveFor: String(days) },
      title: t('Channels.Inactive Channels'),
      body: t('Channels.Inactive Notification', { count: channelResult.newly.length, period }, channelResult.newly.length),
    })
  }
  if (feedResult.newly.length > 0) {
    notify({
      kind: 'feeds-inactive',
      // The channel list shows only the inactive feeds
      path: '/subscribedchannels',
      query: { platform: 'rss', inactiveFor: String(days) },
      title: t('Subscriptions.RSS Feeds.Followed Feeds'),
      body: t('Subscriptions.RSS Feeds.Inactive Notification', { count: feedResult.newly.length, period }, feedResult.newly.length),
    })
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...channelResult.keep, ...feedResult.keep }))
  } catch (error) {
    console.error(error)
  }
}

/**
 * Checks after the subscription feeds loaded and every few hours, while the setting is on.
 * @returns {() => void} stops the checks
 */
export function startInactiveChannelNotifications() {
  let timer = null
  let generation = 0
  const run = () => {
    clearTimeout(timer)
    const current = generation
    check(() => current === generation).catch(error => console.error('Failed to check for inactive channels', error))
    timer = setTimeout(run, CHECK_INTERVAL_MS)
  }
  const stopWatching = watch(
    () => notificationsOn() && store.getters.getInactiveChannelNotificationDays > 0 && store.getters.getSubscriptionCacheReady && store.getters.getInactiveChannelNotificationDays,
    (days) => {
      clearTimeout(timer)
      generation++
      if (days) run()
    },
    { immediate: true }
  )
  return () => {
    stopWatching()
    clearTimeout(timer)
    generation++
  }
}
