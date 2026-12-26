import { registerPluginOnce } from './capacitorPlugins.js'
import { isAppHidden } from './appVisibility.js'
import { withTimeoutFallback } from '../../sharedUtils.js'
import { showsInAppNotifications, showsSystemNotifications } from '../../notificationModes.js'

// Android freezes a hidden app. While a hold is active, the native side keeps
// the app and its WebView running so a sync or RSS refresh can finish out of view.
const BackgroundSync = process.env.IS_ANDROID
  ? registerPluginOnce('BackgroundSync')
  : null

/**
 * @typedef {'sync' | 'commentReplies' | 'twitchLive'} PeriodicBackgroundTask
 * `twitchLive` checks the live streams of every platform. Android keeps the
 * names of the enabled tasks, so it keeps the name from when Twitch was the only one.
 */

/** @type {Map<PeriodicBackgroundTask, boolean>} */
const enabledTasks = new Map()
/** @type {(() => Promise<unknown>)[]} */
const periodicTasks = []
/** @type {(() => Promise<boolean>) | null} */
let notificationSync = null
/** @type {Promise<boolean> | null} */
let notificationSyncRun = null
let notificationSyncedAt = Number.NEGATIVE_INFINITY
// Checks that run together share one sync.
const NOTIFICATION_SYNC_REUSE_MS = 60_000
// Long enough for a large library; the notifications show anyway once it passed.
const NOTIFICATION_SYNC_TIMEOUT_MS = 2 * 60_000

/**
 * Whether this page is the hidden renderer that the periodic job loads to run
 * the background tasks while the app is closed, rather than the app.
 */
export const isAndroidBackgroundRenderer = Boolean(BackgroundSync) && 'OpenTubeXBackgroundSync' in window

/**
 * Why the hidden renderer was loaded: by the periodic job, by the system share
 * menu to run only the actions it queued, or to sync only before Android shows
 * new notifications.
 * @returns {'periodic' | 'share' | 'notifications'}
 */
export function androidBackgroundRendererReason() {
  const reason = window.OpenTubeXBackgroundSync.reason()
  return reason === 'share' || reason === 'notifications' ? reason : 'periodic'
}

/**
 * Tells the periodic job that the hidden renderer's tasks ended.
 * @param {boolean} [synced] false when it was loaded to sync before notifications and did not
 */
export function finishAndroidBackgroundTasks(synced = true) {
  return BackgroundSync.finishHiddenSync({ synced })
}

/** @returns {() => void} Releases the hold. */
export function holdAndroidBackgroundWork() {
  if (!BackgroundSync) return () => {}
  const hold = BackgroundSync.begin().catch(error => {
    console.error('Failed to keep Android background work running', error)
    return null
  })
  return () => {
    hold.then(result => result && BackgroundSync.end(result)).catch(error => {
      console.error('Failed to release Android background work', error)
    })
  }
}

/**
 * Turns a task of the periodic job on or off. The job runs while the app is
 * hidden or closed, as long as any task is on.
 * @param {PeriodicBackgroundTask} task
 * @param {boolean} enabled
 */
export function setPeriodicBackgroundTask(task, enabled) {
  if (!BackgroundSync || enabledTasks.get(task) === enabled) return
  enabledTasks.set(task, enabled)
  BackgroundSync.setEnabled({ task, enabled }).catch(error => {
    // Sent again with the next call
    if (enabledTasks.get(task) === enabled) enabledTasks.delete(task)
    console.error('Failed to schedule an Android background task', error)
  })
}

/**
 * Runs a task whenever the periodic job wakes the hidden app. The job keeps the
 * app running until every task has finished.
 * @param {() => Promise<unknown>} task
 */
export function onPeriodicBackgroundTask(task) {
  if (!BackgroundSync) return
  if (periodicTasks.length === 0) {
    BackgroundSync.addListener('sync', ({ id, beforeNotifications }) => {
      // Android found notifications to show and waits for this sync alone.
      if (beforeNotifications) {
        syncBeforeAndroidNotifications().then(synced => BackgroundSync.end({ id, synced }).catch(() => {}))
        return
      }
      Promise.allSettled(periodicTasks.map(run => Promise.resolve().then(run).catch(error => {
        console.error('Android background task failed', error)
      }))).finally(() => BackgroundSync.end({ id }).catch(() => {}))
    })
  }
  periodicTasks.push(task)
}

/**
 * Sets how the app syncs before it shows notifications out of view.
 * @param {() => Promise<boolean>} sync resolves to whether it synced
 */
export function setAndroidNotificationSync(sync) {
  notificationSync = sync
}

/** Records a sync that ran without this helper, which notifications found soon after can rely on. */
export function markAndroidNotificationsSynced() {
  if (!notificationSyncRun) notificationSyncedAt = Date.now()
}

/**
 * Brings what other devices read, removed or watched before a hidden app shows
 * notifications, which the live sync no longer delivers once the app is hidden.
 * Resolves once the sync ended, failed, was skipped or took too long.
 * @returns {Promise<boolean>} whether it synced, now or within the last minute
 */
export function syncBeforeAndroidNotifications() {
  if (!notificationSync) return Promise.resolve(false)
  if (notificationSyncRun) return notificationSyncRun
  if (Date.now() - notificationSyncedAt < NOTIFICATION_SYNC_REUSE_MS) return Promise.resolve(true)
  const run = notificationSync
  const synced = withTimeoutFallback(Promise.resolve().then(run).then(synced => synced === true, error => {
    console.error('Failed to sync before showing notifications', error)
    return false
  }), NOTIFICATION_SYNC_TIMEOUT_MS, false)
  notificationSyncRun = synced.then(done => {
    notificationSyncRun = null
    // A sync that failed, was skipped or took too long leaves the next check to try again.
    if (done) notificationSyncedAt = Date.now()
    return done
  })
  return notificationSyncRun
}

/**
 * Shows a notification that a check found, or leaves it to the visible app,
 * as the notification mode says. With a history, the app adds it there.
 * @param {{
 *   feedType: 'twitch' | 'comment-reply' | 'comment-heart' | 'comment-like' | 'rss',
 *   id: string,
 *   title: string,
 *   body: string,
 *   thumbnail?: string | null,
 *   live?: boolean,
 *   silent?: () => boolean,
 *   mode: () => import('../../notificationModes.js').NotificationMode,
 *   isWanted?: () => boolean
 * }} notification `silent` tells whether it is quiet time, `mode` the
 * notification mode and `isWanted` whether it is still to be shown, which can
 * all change during the sync
 */
export async function deliverAndroidNotification({ silent, mode, isWanted, ...notification }) {
  // The visible app is kept current by the live sync.
  if (isAndroidBackgroundRenderer || isAppHidden()) await syncBeforeAndroidNotifications()
  if (isWanted?.() === false) return
  const current = mode()
  await BackgroundSync.deliverNotification({
    ...notification,
    silent: silent?.() === true,
    history: showsInAppNotifications(current),
    system: showsSystemNotifications(current)
  })
}

/**
 * Leaves out the notifications the user already read, removed or watched,
 * also on another device, and removes the shown ones. Each list replaces the
 * one sent before; an omitted list stays. `dismissedThrough` comes with the
 * dismissals: every notification shown until then was read or removed.
 * `watched` holds the videos in the history, and `finished` the ones of them that
 * count as watched, which automatic downloads skip.
 * @param {{ dismissed?: { feedType: string, id: string }[], dismissedThrough?: number, watched?: string[], finished?: string[] }} suppressed
 */
export async function suppressAndroidNotifications(suppressed) {
  try {
    await BackgroundSync?.suppressNotifications(suppressed)
  } catch (error) {
    console.error('Failed to update the suppressed Android notifications', error)
  }
}

/**
 * @param {() => void} callback Runs when the app window loses focus, for example
 * when the user opens recents, where they can swipe the app away.
 */
export function onAndroidWindowBlur(callback) {
  if (BackgroundSync) window.addEventListener('opentubex:android-window-blur', callback)
}
