import { Capacitor } from '@capacitor/core'
import { registerPluginOnce } from './capacitorPlugins.js'
import { LocalNotifications } from '@capacitor/local-notifications'
import { createSubscriptionRefreshStartController } from './androidSubscriptionRefreshStart.js'

const SubscriptionRefresh = process.env.IS_ANDROID
  ? registerPluginOnce('SubscriptionRefresh')
  : null

const startController = createSubscriptionRefreshStartController()
const lastSentProgressByStart = new WeakMap()
let batchNotificationsDenied = null

export async function requestAndroidSubscriptionRefreshNotificationPermission() {
  try {
    let current = await LocalNotifications.checkPermissions()
    if (current.display === 'prompt' || current.display === 'prompt-with-rationale') {
      current = await LocalNotifications.requestPermissions()
    }
    return current.display === 'denied'
  } catch (error) {
    console.error('Failed to request subscription refresh notification permission', error)
    return false
  }
}

export async function startAndroidSubscriptionRefresh(refreshId, title, cancelLabel, tab) {
  if (!SubscriptionRefresh) return { acquired: true, notificationsDenied: false }

  let notificationsDenied = false
  const start = startController.begin(refreshId, () => (
    (batchNotificationsDenied === null
      ? requestAndroidSubscriptionRefreshNotificationPermission()
      : Promise.resolve(batchNotificationsDenied))
      .then(denied => {
        notificationsDenied = denied
        return SubscriptionRefresh.start({ title, cancelLabel, tab })
      })
      .then(({ token, acquired }) => acquired ? token : null)
      .catch(error => {
        console.error('Failed to start Android subscription refresh work', error)
        return null
      })
  ))
  if (start === null) return { acquired: false, notificationsDenied: false }

  const token = await start
  return { acquired: token !== null, notificationsDenied }
}

export function updateAndroidSubscriptionRefresh(refreshId, progress) {
  const start = startController.current(refreshId)
  if (!start) return

  const rounded = Math.round(progress)
  if (lastSentProgressByStart.get(start) === rounded) return
  lastSentProgressByStart.set(start, rounded)

  start.then(token => {
    if (!startController.isCurrent(refreshId, start) || token === null) return
    return SubscriptionRefresh.update({ token, progress: rounded })
  }).catch(error => {
    console.error('Failed to update Android subscription refresh work', error)
  })
}

export function finishAndroidSubscriptionRefresh(refreshId) {
  const start = startController.finish(refreshId)
  if (!start) return

  return start.then(token => token === null ? null : SubscriptionRefresh.finish({ token })).catch(error => {
    console.error('Failed to finish Android subscription refresh work', error)
  })
}

export function configureAndroidSubscriptionRefresh(configuration) {
  if (!SubscriptionRefresh) return Promise.resolve()
  return SubscriptionRefresh.configure({ configuration })
}

export function configureAndroidUploadNotifications(configuration) {
  if (!SubscriptionRefresh) return Promise.resolve()
  return SubscriptionRefresh.configureUploadNotifications({ configuration })
}

export function observeAndroidUploads(value) {
  if (!SubscriptionRefresh) return Promise.resolve()
  return SubscriptionRefresh.observeUploads(value)
}

/**
 * Takes the upload notifications Android showed, and the ones the user opened
 * or dismissed, since the last call.
 * @returns {Promise<{
 *   notifications: { feedType: string, id: string, live: boolean, title: string, body: string, createdAt: number }[],
 *   dismissed: { feedType: string, id: string, live: boolean }[]
 * }>}
 */
export async function takeAndroidUploadNotifications() {
  if (!SubscriptionRefresh) return { notifications: [], dismissed: [] }
  const { notifications, dismissed } = await SubscriptionRefresh.takeShownNotifications()
  return {
    notifications: Array.isArray(notifications) ? notifications : [],
    dismissed: Array.isArray(dismissed) ? dismissed : []
  }
}

/**
 * Removes the upload notifications of entries that were read or removed.
 * @param {{ feedType: string, id: string }[]} uploads
 */
export async function cancelAndroidUploadNotifications(uploads) {
  if (SubscriptionRefresh) await SubscriptionRefresh.cancelUploadNotifications({ uploads })
}

/** @returns {Promise<unknown[]>} the comments that the native checks of earlier versions watched */
export async function readLegacyAndroidWatchedComments() {
  if (!SubscriptionRefresh) return []
  const { threads } = await SubscriptionRefresh.readLegacyWatchedComments()
  return threads
}

/** Removes the native checks of earlier versions, with their watched comments and known Twitch streams. */
export async function clearLegacyAndroidNotificationChecks() {
  if (SubscriptionRefresh) await SubscriptionRefresh.clearLegacyNotificationChecks()
}

export async function isAndroidSubscriptionRefreshActive() {
  if (!SubscriptionRefresh) return false
  const { active } = await SubscriptionRefresh.isActive()
  return active === true
}

export function getAndroidSubscriptionRefreshState() {
  if (!SubscriptionRefresh) return Promise.resolve(null)
  return SubscriptionRefresh.getState()
}

export function cancelAndroidSubscriptionRefresh() {
  if (!SubscriptionRefresh) return
  SubscriptionRefresh.cancel().catch(error => {
    console.error('Failed to cancel Android subscription refresh', error)
  })
}

// Each bridge call waits for the UI thread, which is busy while the app draws.
const RESULT_BATCH_SIZE = 100

/**
 * The next pending results of one feed, in the order they were queued. They
 * come again until they are acknowledged.
 * @param {string} [feedType] The feed imported last. Its pending results come
 * first, so each feed's tab shows loading once instead of taking turns with the
 * others when refreshes of different feeds alternate in the backlog.
 * @returns {Promise<object[]>}
 */
export async function getNextAndroidSubscriptionRefreshResults(feedType) {
  if (process.env.IS_ELECTRON) {
    const result = await window.ftElectron.subscriptionAutoRefresh.nextBackgroundResult(feedType)
    return result ? [result] : []
  }
  if (!SubscriptionRefresh) return []
  const { results } = await SubscriptionRefresh.nextPendingResults({ ...(feedType ? { feedType } : {}), limit: RESULT_BATCH_SIZE })
  return Array.isArray(results) ? results : []
}

/**
 * Where to read the payload that Android left out of a pending result, see
 * `readAndroidSubscriptionRefreshPayload`
 * @returns {string | null}
 */
export function getAndroidSubscriptionRefreshPayloadUrl(result) {
  return typeof result.payloadPath === 'string' ? Capacitor.convertFileSrc(result.payloadPath) : null
}

/**
 * @param {string[]} ids
 * @param {string[]} [skippedIds] Results among them to queue again on the next
 * closed-app refresh even if their feeds are unchanged, because they were skipped.
 */
export async function acknowledgeAndroidSubscriptionRefreshResults(ids, skippedIds = []) {
  // Electron completes its results before queuing them, so it never skips one.
  if (process.env.IS_ELECTRON) {
    for (const id of ids) await window.ftElectron.subscriptionAutoRefresh.acknowledgeBackgroundResult(id)
    return
  }
  if (!SubscriptionRefresh || ids.length === 0) return
  const { removed } = await SubscriptionRefresh.acknowledgePendingResults({ ids, skippedIds })
  if (!removed) throw new Error('Unable to acknowledge pending subscription refresh data')
}

/**
 * Closed-app refreshes skip feeds that match their last queued result. Once
 * their cache is cleared, those feeds have to be queued again.
 * @param {string[]} [channelIds] Omit to forget every channel.
 */
export function forgetAndroidSubscriptionRefreshFingerprints(channelIds) {
  if (!SubscriptionRefresh) return Promise.resolve()
  return SubscriptionRefresh.forgetFingerprints(channelIds ? { channelIds } : {})
}

/** Android queued notifications for the visible app, for example from a background refresh. */
export async function addAndroidNotificationsQueuedListener(listener) {
  if (!SubscriptionRefresh) return () => {}
  const handle = await SubscriptionRefresh.addListener('notificationsQueued', listener)
  return () => handle.remove()
}

export async function addAndroidSubscriptionRefreshCancelledListener(listener) {
  if (!SubscriptionRefresh) return () => {}
  const handle = await SubscriptionRefresh.addListener('cancelled', listener)
  return () => handle.remove()
}

export async function withAndroidSubscriptionRefreshBatch(refresh, notification) {
  if (!SubscriptionRefresh) return refresh()
  try {
    // Ask while the activity is available, before the batch can outlive it.
    const notificationsDenied = await requestAndroidSubscriptionRefreshNotificationPermission()
    const { acquired } = await SubscriptionRefresh.beginBatch(notification)
    if (!acquired) return
    batchNotificationsDenied = notificationsDenied
  } catch (error) {
    console.error('Failed to begin Android subscription refresh batch', error)
    return
  }
  try {
    return await refresh()
  } finally {
    try {
      await SubscriptionRefresh.endBatch()
    } finally {
      batchNotificationsDenied = null
    }
  }
}
