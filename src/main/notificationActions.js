// @ts-check
import { getNotificationActions } from '../notificationHistory.js'

/**
 * @typedef {import('../notificationHistory.js').NotificationAction} NotificationAction
 * @typedef {{ action: NotificationAction, text: string, playlistId: string | null }} QueuedNotificationAction
 * @typedef {{ labels: Partial<Record<NotificationAction, string>>, playlistId: string | null, scope: string | null }} NotificationButtons
 *   the translated labels, the playlist that `playlist` saves to, and the data scope of the window's profile
 */

/** @param {unknown} value */
const stringOrNull = value => typeof value === 'string' ? value : null

/**
 * The buttons of system notifications about videos. A window runs what they
 * do, as it loads the video's details, and takes the queued actions once it
 * listens, so one that is still starting misses none. Windows can show
 * profiles with separate data, so an action waits for a window that shows the
 * data its button was made for.
 * @param {object} options
 * @param {() => Promise<void>} options.notifyWindows tells the windows that actions are queued, and opens one if there is none
 * @param {() => object | null | undefined} options.getLastUsedWindow the sender of the window whose buttons new notifications show
 */
export function createNotificationActions({ notifyWindows, getLastUsedWindow }) {
  /** @type {WeakMap<object, NotificationButtons>} */
  const buttonsByWindow = new WeakMap()
  /** @type {NotificationButtons | null} Kept for notifications without a window */
  let current = null
  /** @type {(QueuedNotificationAction & { scope: string | null })[]} */
  const queued = []
  /** @type {WeakMap<object, typeof queued[number]>} what each window runs */
  const running = new WeakMap()

  function updateCurrent() {
    const window = getLastUsedWindow()
    current = (window && buttonsByWindow.get(window)) || current
  }

  return {
    /**
     * @param {object} window the sender
     * @param {any} value
     */
    configure(window, value) {
      const labels = Object.entries(value?.labels ?? {}).filter(([, label]) => typeof label === 'string' && label !== '')
      const buttons = {
        labels: Object.fromEntries(labels.map(([action, label]) => [action, label.slice(0, 200)])),
        playlistId: stringOrNull(value?.playlistId),
        scope: stringOrNull(value?.scope)
      }
      buttonsByWindow.set(window, buttons)
      current ??= buttons
      updateCurrent()
    },

    /**
     * Keeps the buttons of the window the user switched to, as it can close
     * before the next notification.
     * @param {object} window the sender
     */
    use(window) {
      current = buttonsByWindow.get(window) ?? current
    },

    /**
     * A window runs one action at a time, so this also tells that its last one ran.
     * @param {object} window the sender
     * @param {unknown} scope the data scope that the window shows, or undefined while it can't run any
     * @returns {QueuedNotificationAction | null} the next action for it to run, which no other window gets
     */
    take(window, scope) {
      running.delete(window)
      const index = queued.findIndex(entry => entry.scope === scope)
      if (index === -1) return null
      const [entry] = queued.splice(index, 1)
      running.set(window, entry)
      const { action, text, playlistId } = entry
      return { action, text, playlistId }
    },

    /**
     * Queues the action of a window that closed or reloaded while running it again.
     * @param {object} window the sender
     * @returns {boolean} whether it ran one
     */
    release(window) {
      const entry = running.get(window)
      if (!entry) return false
      running.delete(window)
      queued.unshift(entry)
      return true
    },

    /**
     * @param {import('../notificationHistory.js').NotificationHistoryTarget | null} target what the notification leads to
     * @returns {{ label: string, run: () => void }[]}
     */
    getButtons(target) {
      updateCurrent()
      if (current === null) return []
      const { labels, playlistId, scope } = current
      const { actions, text } = getNotificationActions(target)
      return actions.flatMap(action => {
        const label = labels[action]
        return label
          ? [{
              label,
              run() {
                queued.push({ action, text, playlistId, scope })
                notifyWindows().catch(error => console.error('Failed to run a notification action', error))
              }
            }]
          : []
      })
    }
  }
}
