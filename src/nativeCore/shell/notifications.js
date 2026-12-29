// @ts-check
// The notification center's entries, see FtNotificationCenter.vue.
import { effectScope, ref, shallowRef } from 'vue'
import { useEarlyHistoryEntries } from '../../renderer/composables/useEarlyHistoryEntries'
import { addAndroidNotificationsQueuedListener } from '../../renderer/helpers/androidSubscriptionRefresh'
import { capacitorNotificationHistory } from '../../renderer/helpers/capacitorNotificationHistory'
import { getExternalMediaHistoryId } from '../../renderer/helpers/externalMediaHistory'
import { getHistoryEntryProgress } from '../../renderer/helpers/history'
import { initializeCapacitorLiveReminderActions } from '../../renderer/helpers/liveReminders'
import { collectNotificationHistory, getNotificationTabTitle, NOTIFICATION_KIND_ICONS, openNotificationEntry, showInAppNotification } from '../../renderer/helpers/notificationHistory'
import { getRelativeTimeFromDate } from '../../renderer/helpers/utils'
import store from '../../renderer/store/index'
import { getLocalNotificationTarget, VIEW_NOTIFICATION_PATHS } from '../../notificationHistory'
import { holdClock, now } from '../format/clock.js'
import { progressPercent } from '../format/text.js'
import { iconName } from './app.js'
import { openYoutubeLink } from './links.js'

/** @typedef {import('../../notificationHistory').NotificationHistoryEntry} Entry */

const history = /** @type {any} */ (capacitorNotificationHistory)

const entries = shallowRef(/** @type {Entry[]} */ ([]))
/** How often unread notifications came in, which the bell shows. */
const arrivals = ref(0)
/**
 * Changes that the history has not confirmed yet. The list shows them right
 * away, and updates that were already on their way don't undo them.
 */
const pendingReads = new Set()
const pendingRemovals = new Set()

/** @param {Entry[]} value */
function setEntries(value) {
  entries.value = value
    .filter(entry => !pendingRemovals.has(entry.id))
    .map(entry => !entry.read && pendingReads.has(entry.id) ? { ...entry, read: true } : entry)
}

/** @param {Set<string>} pending @param {string[]} ids @param {() => Promise<unknown>} save */
async function change(pending, ids, save) {
  ids.forEach(id => pending.add(id))
  setEntries(entries.value)
  try {
    await save()
    ids.forEach(id => pending.delete(id))
  } catch (error) {
    console.error('Failed to update the notification history', error)
    // The list would keep showing a change that was not saved.
    ids.forEach(id => pending.delete(id))
    setEntries(await history.list())
  }
}

/** @param {any} entry @returns {string | null} the history record of what the notification is about */
function historyId(entry) {
  if (entry.kind === 'feed-item') return getExternalMediaHistoryId(entry.query?.url)
  return entry.kind === 'video' || entry.kind === 'short' ? entry.path.match(/^\/watch\/([\w-]{11})$/)?.[1] ?? null : null
}

export const notificationSlices = {
  'shell.unread': () => ({
    count: entries.value.length,
    unread: entries.value.filter(entry => !entry.read).length,
    arrivals: arrivals.value,
  }),
  'shell.notifications': { open: () => ({ read: list, close: holdClock() }) },
}

/**
 * The page that an entry opens, in a form that menus of links know, or null for
 * a view of the app, such as the downloads.
 * @param {Entry} entry
 */
function pageUrl({ path, query }) {
  if (VIEW_NOTIFICATION_PATHS.includes(path)) return null
  const postId = path.match(/^\/post\/([\w-]+)$/)?.[1]
  return postId ? `https://www.youtube.com/post/${postId}` : `${location.href.split('#')[0]}#${path}?${new URLSearchParams(query)}`
}

/** The history keeps 100 entries at most. */
function list() {
  const showsThumbnails = store.getters.getThumbnailPreference !== 'hidden'
  return entries.value.map(entry => {
    const id = historyId(entry)
    return {
      id: entry.id,
      icon: iconName(/** @type {any} */ (NOTIFICATION_KIND_ICONS)[entry.kind]) ?? 'bell',
      title: entry.title,
      body: entry.body,
      time: getRelativeTimeFromDate(entry.createdAt, true, true, now.value),
      read: entry.read,
      thumbnail: showsThumbnails ? entry.thumbnail ?? null : null,
      url: pageUrl(entry),
      pageTitle: getNotificationTabTitle(entry) ?? null,
      progress: id ? progressPercent(getHistoryEntryProgress(store.getters.getHistoryCacheById[id])) / 100 : 0,
    }
  })
}

export async function startNotifications() {
  effectScope(true).run(() => useEarlyHistoryEntries(() => entries.value.map(historyId)))
  setEntries(await history.list())
  history.onUpdated((/** @type {Entry[]} */ next) => {
    const known = new Set(entries.value.map(entry => entry.id))
    if (next.some(entry => !entry.read && !known.has(entry.id))) arrivals.value++
    setEntries(next)
  })
  addAndroidNotificationsQueuedListener(collectNotificationHistory)
    .catch((/** @type {unknown} */ error) => console.error('Failed to listen for queued notifications', error))
  await initializeCapacitorLiveReminderActions(
    (/** @type {string} */ videoId) => openYoutubeLink(`https://www.youtube.com/watch?v=${videoId}`, { newTab: true }),
    showInAppNotification,
    ({ actionId, notification }) => {
      const target = getLocalNotificationTarget(notification?.extra)
      if (!target) return
      history.markTargetsRead([target])
      if (actionId !== 'dismiss') openNotificationEntry(/** @type {any} */ ({ ...target, read: true }))
    }
  )
  collectNotificationHistory()
  document.addEventListener('visibilitychange', () => collectNotificationHistory())
}

export const notificationApi = {
  /** @param {{ id?: string }} input one entry, or all of them */
  'shell.markNotificationRead': ({ id }) => {
    const ids = id ? [id] : entries.value.filter(entry => !entry.read).map(entry => entry.id)
    return change(pendingReads, ids, () => history.markRead(id))
  },
  /** @param {{ id: string }} input */
  'shell.removeNotification': ({ id }) => change(pendingRemovals, [id], () => history.remove(id)),
  'shell.clearNotifications': () => change(pendingRemovals, entries.value.map(entry => entry.id), () => history.clear()),
  'shell.collectNotifications': () => collectNotificationHistory(),
  /** @param {{ id: string }} input */
  'shell.openNotification': ({ id }) => {
    const entry = entries.value.find(candidate => candidate.id === id)
    if (entry) openNotificationEntry(entry)
  },
}
