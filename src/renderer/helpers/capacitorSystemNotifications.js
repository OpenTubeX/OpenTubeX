import { LocalNotifications } from '@capacitor/local-notifications'
import { REMINDER_EARLY_MS, parseNotificationKey } from '../../notificationHistory.js'
import { isAndroidBackgroundRenderer, suppressAndroidNotifications } from './androidBackgroundSync.js'
import { cancelAndroidUploadNotifications } from './androidSubscriptionRefresh.js'
import { getAndroidLiveNotification, parseLiveChannel } from '../../liveNotificationTargets.js'
import { readStoredJson } from './deviceStorage.js'

const UPLOAD_FEED_TYPES = { video: 'videos', live: 'live', short: 'shorts', post: 'posts' }

/**
 * @param {string} kind
 * @returns {kind is 'comment-reply' | 'comment-heart' | 'comment-like'}
 */
const isCommentKind = kind => kind === 'comment-reply' || kind === 'comment-heart' || kind === 'comment-like'

/**
 * The same ID for the same text, so a notification can be found again.
 * @param {string} text
 */
export function getLocalNotificationId(text) {
  let hash = 0x811c9dc5
  for (const character of text) {
    hash ^= character.codePointAt(0)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 1
}

/**
 * The ID of the system notification for a live stream of another platform on
 * iOS, where the app announces streams itself.
 * @param {string} platform
 * @param {string} streamId
 */
export function getLiveStreamLocalNotificationId(platform, streamId) {
  return getLocalNotificationId(`${platform}:${streamId}`)
}

/**
 * The ID of the system notification for a new item of an RSS feed on iOS,
 * where the app announces the items itself.
 * @param {string} url the item's link
 */
export function getFeedItemLocalNotificationId(url) {
  return getLocalNotificationId(`feed-item:${url}`)
}

/**
 * The ID of the system notification for a reply to a watched comment, or a
 * heart or like milestone on the account's.
 * @param {'comment-reply' | 'comment-heart' | 'comment-like'} kind
 * @param {string} commentId the reply's, or the hearted or liked comment's
 * @param {string} [likes] the milestone of a like notification
 */
export function getCommentLocalNotificationId(kind, commentId, likes = undefined) {
  return getLocalNotificationId(likes === undefined ? `${kind}:${commentId}` : `${kind}:${commentId}:${likes}`)
}

/**
 * Removes the shown notifications of these reminders. Android may deliver
 * inexact alarms well after their time, so reminders already in the history can
 * still be waiting for theirs. Reminders for another premiere of the same video stay.
 * @param {Map<string, number>} dueTimes when each video's reminder was due
 */
async function closeReminders(dueTimes) {
  const now = Date.now()
  const { notifications } = await LocalNotifications.getAll()
  const reminders = notifications.filter(({ extra, schedule }) => {
    const due = dueTimes.get(extra?.videoId)
    const at = new Date(schedule?.at ?? Number.NaN).getTime()
    // A later premiere is due after the entry. Delivered notifications may come without their schedule.
    return due !== undefined && (Number.isNaN(at) || at <= due + REMINDER_EARLY_MS)
  })
  const overdue = reminders.filter(({ schedule }) => new Date(schedule?.at ?? Number.NaN).getTime() <= now)
  await Promise.all([
    reminders.length > 0 && LocalNotifications.removeDeliveredNotificationsById({ ids: reminders.map(({ id }) => id) }),
    overdue.length > 0 && LocalNotifications.cancel({ notifications: overdue.map(({ id }) => ({ id })) })
  ])
}

/**
 * The notification Android shows for a target, which announces uploads,
 * live streams of other platforms, replies, hearts, likes, RSS feed items, and finished downloads alike, or null
 * for other news.
 * @param {{ kind: string, path: string, query?: Record<string, string> }} target
 * @returns {{ feedType: string, id: string } | null}
 */
function getAndroidNotification({ kind, path, query }) {
  const id = path.split('/').at(-1)
  const commentId = isCommentKind(kind) ? query?.commentId : undefined
  if (commentId) return { feedType: kind, id: kind === 'comment-like' ? `${id}/${commentId}/${query?.likes}` : `${id}/${commentId}` }
  const liveChannel = path === '/external-media' ? parseLiveChannel(query?.url) : null
  if (liveChannel && query?.stream) return getAndroidLiveNotification(liveChannel.platform, liveChannel.login, query.stream)
  if (kind === 'feed-item' && query?.url) return { feedType: 'rss', id: query.url }
  if ((kind === 'download-completed' || kind === 'download-failed') && query?.downloadId) return { feedType: kind, id: query.downloadId }
  return kind in UPLOAD_FEED_TYPES ? { feedType: UPLOAD_FEED_TYPES[kind], id } : null
}

/**
 * Tells Android which notifications were read or removed, here or on another
 * device, so it leaves them out and removes the shown ones, also while the app is closed.
 * @param {import('../../notificationHistory').NotificationDismissals} dismissals
 */
export function suppressDismissedAndroidNotifications({ readThrough, clearedThrough, dismissals }) {
  if (!process.env.IS_ANDROID) return
  const dismissed = dismissals.flatMap(({ key }) => {
    const target = parseNotificationKey(key)
    return (target && getAndroidNotification(target)) ?? []
  })
  // Marking all read or clearing records no key for each notification.
  suppressAndroidNotifications({ dismissed, dismissedThrough: Math.max(readThrough, clearedThrough) })
}

const DEFERRED_REMINDERS_KEY = 'opentubex-deferred-reminder-closes'
const DEFERRED_REMINDER_LIMIT = 200

/** @returns {{ kind: string, path: string, createdAt: number }[]} */
function readDeferredReminders() {
  const value = readStoredJson(DEFERRED_REMINDERS_KEY)
  return Array.isArray(value) ? value : []
}

/** @param {import('../../notificationHistory').NotificationHistoryEntry[]} entries */
function deferReminderCloses(entries) {
  const reminders = entries.filter(entry => entry.kind === 'live-reminder')
    .map(({ kind, path, createdAt }) => ({ kind, path, createdAt }))
  if (reminders.length === 0) return
  localStorage.setItem(DEFERRED_REMINDERS_KEY,
    JSON.stringify([...readDeferredReminders(), ...reminders].slice(-DEFERRED_REMINDER_LIMIT)))
}

/** Removes the reminders that were read or removed while the app was closed. */
export async function closeDeferredReminders() {
  const reminders = readDeferredReminders()
  // Kept for the next opening when the plugin fails.
  if (reminders.length === 0 || !await closeCapacitorSystemNotifications(reminders)) return
  const remaining = readDeferredReminders().slice(reminders.length)
  if (remaining.length > 0) localStorage.setItem(DEFERRED_REMINDERS_KEY, JSON.stringify(remaining))
  else localStorage.removeItem(DEFERRED_REMINDERS_KEY)
}

/**
 * Removes the system notifications of entries that were read or removed.
 * @param {import('../../notificationHistory').NotificationHistoryEntry[]} entries
 * @returns {Promise<boolean>} false when removing them failed
 */
export async function closeCapacitorSystemNotifications(entries) {
  if (!process.env.IS_CAPACITOR) return true
  if (isAndroidBackgroundRenderer) {
    // This renderer lacks the notification plugins. Android removes the
    // notifications it showed once told of the dismissals, and the app removes
    // the reminders when it opens.
    deferReminderCloses(entries)
    return true
  }
  /** @type {Map<string, number>} */
  const reminders = new Map()
  const uploads = []
  /** @type {number[]} replies, hearts, likes, live streams of other platforms, and feed items that iOS announced itself */
  const localIds = []
  for (const entry of entries) {
    const { kind, path, query, createdAt } = entry
    const commentId = isCommentKind(kind) ? query?.commentId : undefined
    const liveChannel = path === '/external-media' ? parseLiveChannel(query?.url) : null
    if (kind === 'live-reminder') reminders.set(path.split('/').at(-1), createdAt)
    else if (commentId && process.env.IS_IOS) localIds.push(getCommentLocalNotificationId(kind, commentId, query?.likes))
    else if (liveChannel && query?.stream && process.env.IS_IOS) localIds.push(getLiveStreamLocalNotificationId(liveChannel.platform, query.stream))
    else if (kind === 'feed-item' && query?.url && process.env.IS_IOS) localIds.push(getFeedItemLocalNotificationId(query.url))
    else {
      const notification = getAndroidNotification(entry)
      if (notification) uploads.push(notification)
    }
  }
  try {
    await Promise.all([
      reminders.size > 0 && closeReminders(reminders),
      uploads.length > 0 && cancelAndroidUploadNotifications(uploads),
      localIds.length > 0 && LocalNotifications.removeDeliveredNotificationsById({ ids: localIds })
    ])
    return true
  } catch (error) {
    console.error('Failed to remove system notifications', error)
    return false
  }
}
