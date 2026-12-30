// @ts-check
import { getNotificationActions } from '../notificationHistory.js'

/**
 * @typedef {import('../notificationHistory.js').NotificationAction} NotificationAction
 * @typedef {{ action: NotificationAction, text: string }} QueuedNotificationAction
 */

/**
 * The buttons of system notifications about videos. A window runs what they
 * do, as it loads the video's details, and takes the queued actions once it
 * listens, so one that is still starting misses none. Windows can show
 * profiles with separate data, so an action waits for a window that shows the
 * data its button was labeled for.
 * @param {() => Promise<void>} notifyWindows tells the windows that actions are queued, and opens one if there is none
 */
export function createNotificationActions(notifyWindows) {
  /** @type {Partial<Record<NotificationAction, string>>} The translated labels, empty until a window told them */
  let labels = {}
  /** @type {string | null} The data scope of the window that told the labels */
  let labeledScope = null
  /** @type {(QueuedNotificationAction & { scope: string | null })[]} */
  let queued = []

  return {
    /**
     * @param {unknown} value the labels by action, from the window used last
     * @param {unknown} scope the data scope of its profile
     */
    configure(value, scope) {
      const entries = Object.entries(value ?? {}).filter(([, label]) => typeof label === 'string' && label !== '')
      labels = Object.fromEntries(entries.map(([action, label]) => [action, label.slice(0, 200)]))
      labeledScope = typeof scope === 'string' ? scope : null
    },

    /**
     * @param {unknown} scope the data scope that the window shows
     * @returns {QueuedNotificationAction[]} the actions for it to run, which no other window gets
     */
    take(scope) {
      const taken = queued.filter(entry => entry.scope === scope)
      queued = queued.filter(entry => entry.scope !== scope)
      return taken.map(({ action, text }) => ({ action, text }))
    },

    /**
     * @param {import('../notificationHistory.js').NotificationHistoryTarget | null} target what the notification leads to
     * @returns {{ label: string, run: () => void }[]}
     */
    getButtons(target) {
      const { actions, text } = getNotificationActions(target)
      const scope = labeledScope
      return actions.flatMap(action => {
        const label = labels[action]
        return label
          ? [{
              label,
              run() {
                queued.push({ action, text, scope })
                notifyWindows().catch(error => console.error('Failed to run a notification action', error))
              }
            }]
          : []
      })
    }
  }
}
