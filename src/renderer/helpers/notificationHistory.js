import { getFeedItemNotificationTarget, getUploadTarget, isLiveNotificationAbout, isNotificationAboutRoute } from '../../notificationHistory'
import { parseLiveChannel } from '../../liveNotificationTargets'
import { showsInAppNotifications } from '../../notificationModes'
import { isAndroidBackgroundRenderer } from './androidBackgroundSync'
import { cancelAndroidUploadNotifications, takeAndroidUploadNotifications } from './androidSubscriptionRefresh'
import { capacitorNotificationHistory } from './capacitorNotificationHistory'
import { getExternalMediaHistoryId } from './externalMediaHistory'
import { isHistoryEntryWatched } from './history'
import { collectFiredCapacitorReminders } from './liveReminders'
import { getMediumVideoThumbnailUrl, openInternalPath, showToast } from './utils'
import i18n from '../i18n/index'
import store from '../store/index'

/** Only the desktop and mobile apps show system notifications. */
export const supportsNotificationHistory = !!process.env.IS_NATIVE

export const notificationHistory = process.env.IS_ELECTRON
  ? window.ftElectron.notificationHistory
  : capacitorNotificationHistory

export const NOTIFICATION_KIND_ICONS = {
  'live-reminder': ['fas', 'tower-broadcast'],
  live: ['fas', 'tower-broadcast'],
  video: ['fas', 'video'],
  short: ['fas', 'film'],
  post: ['fas', 'message'],
  'video-removed': ['fas', 'link-slash'],
  'comment-reply': ['fas', 'reply'],
  'comment-heart': ['fas', 'heart'],
  'comment-like': ['fas', 'thumbs-up'],
  'feed-item': ['fas', 'rss'],
  'download-started': ['fas', 'download'],
  'download-completed': ['fas', 'download'],
  'download-failed': ['fas', 'circle-exclamation'],
  'app-update': ['fas', 'arrows-rotate'],
  'sync-blocked': ['fas', 'triangle-exclamation'],
  'youtube-signed-out': ['fas', 'circle-user'],
  'youtube-subscriptions': ['fas', 'subscriptions'],
  'twitch-signed-out': ['fab', 'twitch'],
  'twitch-follows': ['fab', 'twitch'],
  'odysee-signed-out': ['fab', 'odysee'],
  'odysee-follows': ['fab', 'odysee'],
  'tool-update-failed': ['fas', 'circle-exclamation'],
  'tool-outdated': ['fas', 'triangle-exclamation'],
  'channels-inactive': ['fas', 'clock'],
  'feeds-inactive': ['fas', 'rss']
}

/**
 * Whether notifications may show thumbnails. Toasts and system notifications
 * cannot blur images, so blurred thumbnails leave them out too.
 */
export function notificationThumbnailsAllowed() {
  return store.getters.getThumbnailPreference !== 'hidden' && !store.getters.getBlurThumbnails
}

/**
 * The thumbnail for a notification about a video, following the thumbnail
 * settings. Some videos lack the default maximum resolution image, so this
 * uses the medium one, which is large enough for notifications.
 * @param {string} videoId
 * @returns {string | null}
 */
export function getNotificationThumbnailUrl(videoId) {
  if (!notificationThumbnailsAllowed()) return null
  return getMediumVideoThumbnailUrl(videoId, store.getters)
}

/**
 * The thumbnail field of a notification about a video, empty with hidden thumbnails.
 * @param {string} videoId
 */
export function withThumbnail(videoId) {
  const thumbnail = getNotificationThumbnailUrl(videoId)
  return thumbnail ? { thumbnail } : {}
}

// These notifications show the title of what they lead to as their body.
const BODY_IS_TITLE_KINDS = new Set(['video', 'short', 'live', 'feed-item'])

/**
 * The title for a tab opened from the entry, which keeps it while unloaded.
 * @param {import('../../notificationHistory').NotificationHistoryEntry} entry
 * @returns {string | undefined}
 */
export function getNotificationTabTitle(entry) {
  return BODY_IS_TITLE_KINDS.has(entry.kind) ? entry.body || undefined : undefined
}

/**
 * Keeps news the app shows only as a toast in the bell, without a system
 * notification. The bell already holding it, for example because several
 * tabs report the same news, keeps it once.
 * @param {import('../../notificationHistory').NotificationHistoryInput} notification
 */
export function recordNotification(notification) {
  // Android's hidden renderer cannot update the app's bell.
  if (!supportsNotificationHistory || isAndroidBackgroundRenderer || !showsInAppNotifications(store.getters.getNotificationMode)) return
  Promise.resolve(notificationHistory.record(notification))
    .catch(error => console.error('Failed to record a notification', error))
}

/**
 * @param {(entry: import('../../notificationHistory').NotificationHistoryEntry) => boolean} matches
 * @param {(id: string) => unknown} update
 * @param {{ inBackground?: boolean }} [options] whether Android's hidden renderer
 *   updates them too, which only knows the entries that the app collected
 */
async function updateNotifications(matches, update, { inBackground = false } = {}) {
  if (!supportsNotificationHistory || (isAndroidBackgroundRenderer && !inBackground)) return
  try {
    const entries = await notificationHistory.list()
    await Promise.all(entries.filter(matches).map(entry => update(entry.id)))
  } catch (error) {
    console.error('Failed to update the notification history', error)
  }
}

/**
 * Removes the entries about news that no longer applies, like an installed update.
 * @param {(entry: import('../../notificationHistory').NotificationHistoryEntry) => boolean} isOver
 */
export function removeOverNotifications(isOver) {
  return updateNotifications(isOver, id => notificationHistory.remove(id))
}

/**
 * Marks the unread entries about news the user has seen read, also on other devices.
 * @param {(entry: import('../../notificationHistory').NotificationHistoryEntry) => boolean} isSeen
 */
function markSeenNotificationsRead(isSeen) {
  return updateNotifications(entry => !entry.read && isSeen(entry), id => notificationHistory.markRead(id))
}

/**
 * The history record of the video or feed item that an entry announces.
 * @param {import('../../notificationHistory').NotificationHistoryTarget} entry
 * @returns {string | null}
 */
export function getNotificationHistoryId(entry) {
  if (entry.kind === 'feed-item') return getExternalMediaHistoryId(entry.query?.url)
  const videoId = entry.path.match(/^\/watch\/([\w-]{11})$/)?.[1]
  return videoId && isNotificationAboutRoute(entry, entry.path) ? videoId : null
}

/**
 * Marking videos as watched leaves nothing to announce about them.
 * @param {string[]} historyIds
 */
export function removeWatchedVideoNotifications(historyIds) {
  const watched = new Set(historyIds)
  // Android's hidden renderer finishes what the app didn't get to before it closed.
  return updateNotifications(entry => watched.has(getNotificationHistoryId(entry) ?? ''), id => notificationHistory.remove(id), { inBackground: true })
}

/** @param {string} videoId */
export function markVideoNotificationsRead(videoId) {
  return markSeenNotificationsRead(entry => isNotificationAboutRoute(entry, `/watch/${videoId}`))
}

/** @param {string} postId */
export function markPostNotificationsRead(postId) {
  return markSeenNotificationsRead(entry => isNotificationAboutRoute(entry, `/post/${postId}`))
}

/** @param {string} url the page of the live stream that opened, on another platform */
export function markLiveStreamNotificationsRead(url) {
  const channel = parseLiveChannel(url)
  return channel ? markSeenNotificationsRead(entry => isLiveNotificationAbout(entry, channel)) : Promise.resolve()
}

/**
 * Opening or marking items of RSS feeds as seen sees their news.
 * @param {string[]} urls the items' links
 */
export function markFeedItemNotificationsRead(urls) {
  const shown = new Set(urls)
  if (shown.size === 0) return Promise.resolve()
  return markSeenNotificationsRead(entry => entry.kind === 'feed-item' && shown.has(entry.query?.url ?? ''))
}

/**
 * Android adds the notifications of a hidden app to the history once it shows
 * again, which then reads those of the announced feed items seen meanwhile.
 * @param {string[]} urls the announced items' links
 */
export function markAnnouncedFeedItemNotificationsRead(urls) {
  if (!process.env.IS_CAPACITOR || process.env.IS_IOS || urls.length === 0) return
  capacitorNotificationHistory.markTargetsRead(urls.flatMap(url => getFeedItemNotificationTarget(url) ?? []))
}

/**
 * Marking feed entries as seen sees their news.
 * @param {{ videoIds?: string[], postIds?: string[], liveStreams?: { platform: string, id: string }[] }} seen
 * `liveStreams` are those on other platforms
 */
export function markFeedNotificationsRead({ videoIds = [], postIds = [], liveStreams = [] }) {
  const paths = new Set([...videoIds.map(id => `/watch/${id}`), ...postIds.map(id => `/post/${id}`)])
  // Streams on different platforms can have the same ID
  const streams = new Set(liveStreams.map(({ platform, id }) => `${platform}:${id}`))
  if (paths.size === 0 && streams.size === 0) return Promise.resolve()
  return markSeenNotificationsRead(entry => paths.has(entry.path)
    ? isNotificationAboutRoute(entry, entry.path)
    : entry.kind === 'live' && entry.path === '/external-media' &&
      streams.has(`${parseLiveChannel(entry.query?.url)?.platform}:${entry.query?.stream}`))
}

/**
 * Opening a page in a background tab sees its news, though the page waits for
 * the tab to be selected, or loaded in the first place.
 * @param {string} path
 * @param {Record<string, unknown>} [query]
 */
export function markBackgroundTabNotificationsRead(path, query) {
  return markSeenNotificationsRead(entry => isNotificationAboutRoute(entry, path, query))
}

/**
 * Removes the news about downloads that were played, removed, or retried.
 * @param {number[]} downloadIds
 */
export function removeDownloadNotifications(downloadIds) {
  // With system notifications only, no entry leads to the one Android shows.
  if (process.env.IS_ANDROID) {
    cancelAndroidUploadNotifications(downloadIds.map(id => ({ feedType: 'download-completed', id: String(id) })))
      .catch(error => console.error('Failed to remove the notifications of downloads', error))
  }
  const ids = new Set(downloadIds.map(String))
  return removeOverNotifications(entry => entry.kind.startsWith('download-') && ids.has(entry.query?.downloadId ?? ''))
}

/**
 * @param {string} section
 * @returns {{ path: string, query: Record<string, string> }}
 */
export function getSettingsNotificationTarget(section) {
  return { path: '/settings', query: { section } }
}

/** @type {((tagName: string | undefined) => void) | null} */
let showUpdate = null

/** @param {typeof showUpdate} handler shows the update an entry announces */
export function setUpdateNotificationHandler(handler) {
  showUpdate = handler
}

/**
 * Opens the entry's view, or its page in a new tab, so it does not replace
 * the page in use.
 * @param {import('../../notificationHistory').NotificationHistoryEntry} entry
 */
export function openNotificationEntry(entry) {
  if (!entry.read) notificationHistory.markRead(entry.id)
  if (entry.path === '/downloads') {
    store.dispatch('showSettingsWindow', 'downloads')
  } else if (entry.path === '/settings') {
    const section = entry.query?.section ?? null
    store.commit('setSettingsWindowSection', section && entry.query?.subpage ? { section, subpage: entry.query.subpage } : section)
    store.dispatch('showSettingsWindow')
  } else if (entry.path === '/update') {
    showUpdate?.(entry.query?.version)
  } else {
    // A toast can be opened while settings cover the page it navigates.
    store.dispatch('hideSettingsWindow')
    openInternalPath({
      path: entry.path,
      query: entry.query,
      title: getNotificationTabTitle(entry),
      doCreateNewTab: true
    })
  }
}

/**
 * Shows a notification that arrived while the app is in use.
 * @param {import('../../notificationHistory').NotificationHistoryEntry} entry
 */
export function showInAppNotification(entry) {
  showToast({
    message: i18n.global.t('Display Label', { label: entry.title, value: entry.body }),
    icon: NOTIFICATION_KIND_ICONS[entry.kind],
    // The entry may predate hiding or blurring thumbnails.
    image: notificationThumbnailsAllowed() ? entry.thumbnail ?? null : null,
    // Notifications the user turned on stay when only important ones are shown.
    important: true,
    // Longer than ordinary toasts so the title can be read before it goes.
    time: 10_000,
    action: () => openNotificationEntry(entry)
  })
}

let collecting = null
let collectAgain = false

/**
 * The hidden Android renderer can mark videos as watched before the app
 * collects the notifications whose buttons did that.
 * @param {import('../../notificationHistory').NotificationHistoryTarget[]} targets
 */
async function removeHandledWatchedNotifications(targets) {
  const historyIds = targets.flatMap(target => getNotificationHistoryId(target) ?? [])
  if (historyIds.length === 0) return
  try {
    await store.dispatch('ensureHistoryEntries', historyIds)
  } catch (error) {
    console.error('Failed to read the history of opened notifications', error)
    return
  }
  const watched = historyIds.filter(id => isHistoryEntryWatched(store.getters.getHistoryCacheById[id]))
  if (watched.length > 0) await removeWatchedVideoNotifications(watched)
}

async function collectOnce() {
  collectFiredCapacitorReminders()
  const { notifications, dismissed } = await takeAndroidUploadNotifications()
  const additions = notifications.flatMap(({ feedType, id, live, title, body, createdAt, inApp, thumbnail }) => {
    const target = getUploadTarget(feedType, id, live === true)
    return target && typeof title === 'string' && typeof body === 'string' && Number.isFinite(createdAt)
      ? [{ title, body, createdAt, ...target, thumbnail, inApp: inApp === true }]
      : []
  })
  const inApp = new Set(additions.filter(addition => addition.inApp).map(({ path, createdAt }) => `${path} ${createdAt}`))
  const entries = capacitorNotificationHistory.add(additions)
  // Android records system notifications the user opened or dismissed after
  // showing them, so their entries exist by now.
  const handled = dismissed.flatMap(({ feedType, id, live }) => getUploadTarget(feedType, id, live === true) ?? [])
  if (handled.length > 0) {
    capacitorNotificationHistory.markTargetsRead(handled)
    await removeHandledWatchedNotifications(handled)
  }
  // Notifications may have changed mode while Android handed the uploads over.
  if (!showsInAppNotifications(store.getters.getNotificationMode)) return
  for (const entry of entries) {
    // Read entries were dismissed on another device.
    if (!entry.read && inApp.has(`${entry.path} ${entry.createdAt}`)) showInAppNotification(entry)
  }
}

/**
 * Adds the notifications the mobile system showed without the app, such as
 * reminders and uploads found by closed-app refreshes, shows the uploads
 * Android left to the app because it was visible, and marks the ones the
 * user opened or dismissed in the system read.
 */
export function collectNotificationHistory() {
  if (!process.env.IS_CAPACITOR) return Promise.resolve()
  if (collecting) {
    // Android may have queued more since the running pass took its queue.
    collectAgain = true
    return collecting
  }
  collecting = (async () => {
    do {
      collectAgain = false
      await collectOnce()
    } while (collectAgain)
  })()
    .catch(error => console.error('Failed to collect shown notifications', error))
    .finally(() => { collecting = null })
  return collecting
}
