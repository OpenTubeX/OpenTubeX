// @ts-check
import { getNotificationActions } from '../notificationHistory.js'

/**
 * @typedef {import('../notificationHistory.js').NotificationAction} NotificationAction
 * @typedef {{ action: NotificationAction, text: string }} QueuedNotificationAction
 */

/**
 * The buttons of system notifications about videos. A window runs what they
 * do, as it loads the video's details, and takes the queued actions once it
 * listens, so one that is still starting misses none.
 * @param {() => Promise<void>} notifyWindow tells a window that actions are queued, and opens one if there is none
 */
export function createNotificationActions(notifyWindow) {
  /** @type {Partial<Record<NotificationAction, string>>} The translated labels, empty until a window told them */
  let labels = {}
  /** @type {QueuedNotificationAction[]} */
  let queued = []

  return {
    /** @param {unknown} value the labels by action, from a window */
    configure(value) {
      const entries = Object.entries(value ?? {}).filter(([, label]) => typeof label === 'string' && label !== '')
      labels = Object.fromEntries(entries.map(([action, label]) => [action, label.slice(0, 200)]))
    },

    /** @returns {QueuedNotificationAction[]} the actions to run, which no other window gets */
    take() {
      const actions = queued
      queued = []
      return actions
    },

    /**
     * @param {import('../notificationHistory.js').NotificationHistoryTarget | null} target what the notification leads to
     * @returns {{ label: string, run: () => void }[]}
     */
    getButtons(target) {
      const { actions, text } = getNotificationActions(target)
      return actions.flatMap(action => {
        const label = labels[action]
        return label
          ? [{
              label,
              run() {
                queued.push({ action, text })
                notifyWindow().catch(error => console.error('Failed to run a notification action', error))
              }
            }]
          : []
      })
    }
  }
}
