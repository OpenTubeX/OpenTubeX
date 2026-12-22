// @ts-check

/**
 * How notifications reach the user: `both` shows them in the app while it is
 * in use and as system notifications otherwise, `inApp` only in the app,
 * `system` only as system notifications, and `off` not at all.
 * @typedef {'both' | 'inApp' | 'system' | 'off'} NotificationMode
 */

/** @type {readonly NotificationMode[]} */
export const NOTIFICATION_MODES = ['both', 'inApp', 'system', 'off']

/**
 * Whether the bell keeps notifications, and the app shows them while it is in use.
 * @param {unknown} mode
 */
export function showsInAppNotifications(mode) {
  return mode === 'both' || mode === 'inApp'
}

/**
 * Whether notifications can appear as system notifications.
 * @param {unknown} mode
 */
export function showsSystemNotifications(mode) {
  return mode === 'both' || mode === 'system'
}
