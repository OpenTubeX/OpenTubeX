import { LocalNotifications } from '@capacitor/local-notifications'

import store from '../store/index'
import { showsInAppNotifications, showsSystemNotifications } from '../../notificationModes'
import { deliverAndroidNotification } from './androidBackgroundSync.js'
import { isAppHidden } from './appVisibility'
import { capacitorNotificationHistory } from './capacitorNotificationHistory'
import { showInAppNotification } from './notificationHistory'
import { isNotificationQuietTime } from './notificationQuietHours'

/**
 * Shows a notification about new feed content in the mobile apps, such as an
 * RSS feed item or a live stream, as the notification mode says, silently
 * during quiet hours. Android shows it like an upload, or leaves it to the
 * visible app, which adds it to the history. iOS adds it to the history, and
 * shows it in the app while that is visible, otherwise as a system
 * notification unless notifications show only in the app.
 * @param {object} notification
 * @param {{ title: string, body: string, thumbnail?: string }} notification.content
 * @param {{ kind: string, path: string, query: Record<string, string> }} notification.target the content's route in the history
 * @param {{ feedType: string, id: string, live?: true }} notification.android how Android identifies it
 * @param {{ id: number, extra: Record<string, unknown> }} notification.ios the system notification's ID, and how a tap finds the target
 * @param {() => boolean} notification.isWanted whether it is still to be shown, which can change during the checks
 */
export async function deliverMobileFeedNotification({ content, target, android, ios, isWanted }) {
  if (!isWanted()) return
  if (process.env.IS_ANDROID) {
    await deliverAndroidNotification({
      ...android,
      ...content,
      silent: isNotificationQuietTime,
      history: showsInAppNotifications(store.getters.getNotificationMode),
      system: showsSystemNotifications(store.getters.getNotificationMode)
    })
    return
  }
  // Checked first, as the system suspends hidden apps, also during the check,
  // so the app may be visible again once it returns
  const granted = (await LocalNotifications.checkPermissions()).display === 'granted'
  if (showsInAppNotifications(store.getters.getNotificationMode)) {
    const [entry] = capacitorNotificationHistory.add([{ ...content, ...target }])
    // Read on another device already
    if (!entry || entry.read) return
    if (!isAppHidden()) {
      showInAppNotification(entry)
      return
    }
  }
  if (!granted || !isWanted() || !showsSystemNotifications(store.getters.getNotificationMode)) return
  // After the checks, during which quiet time can begin
  const silent = isNotificationQuietTime()
  await LocalNotifications.schedule({
    notifications: [{
      id: ios.id,
      title: content.title,
      body: content.body,
      // Shown right away, so it needs no exact alarm, which the system would ask the user to allow
      isExactNotification: false,
      // iOS plays no sound for notifications that name none, and during quiet
      // hours adds them to the list without lighting up the screen
      ...(silent ? { interruptionLevel: /** @type {const} */ ('passive') } : {}),
      extra: ios.extra
    }]
  })
}
