// @ts-check
import {
  addNotificationHistoryEntries,
  addRecordedNotification,
  applyNotificationDismissals,
  areNotificationDismissalsEqual,
  getDismissedNotificationEntries,
  markNotificationHistoryRead,
  mergeNotificationDismissals,
  normalizeNotificationDismissals,
  normalizeNotificationHistory,
  recordNotificationDismissals,
  removeNotificationHistoryEntry
} from '../notificationHistory.js'
import { showsInAppNotifications, showsSystemNotifications } from '../notificationModes.js'
import { readJsonState } from './readJsonState.js'
import { createSerialQueue } from '../serialQueue.js'
import { writeFileAtomic } from './writeFileAtomic.js'

/**
 * @typedef {import('../notificationHistory.js').NotificationHistoryEntry} NotificationHistoryEntry
 * @typedef {import('../notificationHistory.js').NotificationDismissals} NotificationDismissals
 * @typedef {{ entries: NotificationHistoryEntry[], dismissals: NotificationDismissals }} NotificationHistoryState
 */

/**
 * @param {string} file
 * @param {unknown} value
 */
function writeJson(file, value) {
  return writeFileAtomic(file, JSON.stringify(value), { mode: 0o600 })
}

/**
 * Keeps the past system notifications for the in-app notification list. It
 * records them even when the system cannot show them, and keeps what was read
 * or removed for other devices.
 * @param {{
 *   file: string,
 *   dismissalsFile: string,
 *   onChange: (entries: NotificationHistoryEntry[]) => void,
 *   onDismissalsChange?: () => void,
 *   onStale?: (entries: NotificationHistoryEntry[]) => void
 * }} options `onDismissalsChange` reports dismissals made here, and `onStale`
 * the unread entries that were read or removed, whose system notifications are outdated.
 */
export function createNotificationHistory({ file, dismissalsFile, onChange, onDismissalsChange, onStale }) {
  /** @type {NotificationHistoryState | null} */
  let state = null
  const enqueue = createSerialQueue()
  const unsaved = { entries: false, dismissals: false }
  /** @type {Promise<void> | null} */
  let loaded = null

  // Every caller shares the first read, so a slow one cannot replace newer entries.
  function load() {
    loaded ??= Promise.all([
      readJsonState(file, 'notification history', Array.isArray),
      readJsonState(dismissalsFile, 'notification dismissals', saved => Array.isArray(/** @type {{ dismissals?: unknown } | undefined} */ (saved)?.dismissals))
    ])
      .then(([entries, dismissals]) => {
        state = { entries: normalizeNotificationHistory(entries), dismissals: normalizeNotificationDismissals(dismissals) }
      }, error => {
        // Retry on the next use instead of saving over files that could not be read.
        loaded = null
        throw error
      })
    return loaded.then(() => /** @type {NotificationHistoryState} */ (state))
  }

  /**
   * @param {(state: NotificationHistoryState) => NotificationHistoryState & { since?: NotificationHistoryEntry[] }} update returns
   * the same arrays and objects for unchanged parts, and with `since` the entries to find dismissed ones among
   * @param {boolean} [local] whether the change dismisses notifications here
   */
  function change(update, local = false) {
    return enqueue(async () => {
      const current = await load()
      const { since = current.entries, ...next } = update(current)
      const entriesChanged = next.entries !== current.entries
      const dismissalsChanged = next.dismissals !== current.dismissals
      // The state already shows a change whose write failed, so the next change saves it again.
      const writeEntries = entriesChanged || unsaved.entries
      const writeDismissals = dismissalsChanged || unsaved.dismissals
      if (!writeEntries && !writeDismissals) return
      state = next
      if (entriesChanged) {
        onChange(next.entries)
        const stale = getDismissedNotificationEntries(since, next.entries)
        if (stale.length > 0) onStale?.(stale)
      }
      if (local && dismissalsChanged) onDismissalsChange?.()
      unsaved.entries = writeEntries
      unsaved.dismissals = writeDismissals
      if (writeEntries) {
        await writeJson(file, next.entries)
        unsaved.entries = false
      }
      if (writeDismissals) {
        await writeJson(dismissalsFile, next.dismissals)
        unsaved.dismissals = false
      }
    }).catch(error => console.error('Failed to save the notification history', error))
  }

  return {
    list: () => enqueue(load).then(current => current.entries),
    /**
     * @param {import('../notificationHistory.js').NotificationHistoryInput & { createdAt?: number }} entry
     * @returns {Promise<NotificationHistoryEntry | null | undefined>} the saved entry, already read when
     * another device read it, null when another device removed it, or undefined when it could not be saved
     */
    add: entry => {
      /** @type {NotificationHistoryEntry | null | undefined} */
      let added
      return change(current => {
        const withEntry = addNotificationHistoryEntries(current.entries, [entry])
        const created = withEntry.find(item => !current.entries.includes(item))
        if (!created) return current
        const entries = applyNotificationDismissals(withEntry, current.dismissals)
        added = entries.find(item => item.id === created.id) ?? null
        // Entries that made room for the new one were not dismissed.
        return added ? { ...current, entries, since: withEntry } : current
      }).then(() => added)
    },
    /**
     * Adds news the app showed itself, unless the history already holds it.
     * @param {import('../notificationHistory.js').NotificationHistoryInput} notification
     */
    record: notification => change(current => {
      const entries = addRecordedNotification(current.entries, notification)
      // Entries that made room for the new one were not dismissed.
      return { ...current, entries, since: entries }
    }),
    /** @param {string} [id] Omit to mark every entry read. */
    markRead: id => change(current => {
      const entries = markNotificationHistoryRead(current.entries, id)
      const read = current.entries.filter(entry => !entry.read && (id === undefined || entry.id === id))
      return {
        entries,
        dismissals: recordNotificationDismissals(current.dismissals, read, { removed: false, through: id === undefined })
      }
    }, true),
    /** @param {string} id */
    remove: id => change(current => ({
      entries: removeNotificationHistoryEntry(current.entries, id),
      dismissals: recordNotificationDismissals(current.dismissals, current.entries.filter(entry => entry.id === id), { removed: true })
    }), true),
    clear: () => change(current => current.entries.length === 0
      ? current
      : { entries: [], dismissals: recordNotificationDismissals(current.dismissals, current.entries, { removed: true, through: true }) }, true),
    getDismissals: () => enqueue(load).then(current => current.dismissals),
    /**
     * Adds the dismissals of other devices and applies them.
     * @param {unknown} remote
     * @returns {Promise<NotificationDismissals>} the combined dismissals
     */
    mergeDismissals: remote => change(current => {
      const merged = mergeNotificationDismissals(current.dismissals, normalizeNotificationDismissals(remote))
      const dismissals = areNotificationDismissalsEqual(merged, current.dismissals) ? current.dismissals : merged
      return { entries: applyNotificationDismissals(current.entries, dismissals), dismissals }
    }).then(load).then(current => current.dismissals)
  }
}

/**
 * @typedef {{ on: (event: string, listener: (details?: { reason?: string }) => void) => unknown, once: (event: string, listener: () => void) => unknown, close: () => void }} LinkedNotification
 */

/**
 * Keeps system notifications in step with their entries: opening or
 * dismissing one, or pressing one of its buttons, marks its entry read, and reading or removing the entry closes it.
 * @param {(id: string) => unknown} markRead
 * @param {NodeJS.Platform} [platform]
 */
export function createSystemNotificationLinks(markRead, platform = process.platform) {
  /** @type {Map<string, LinkedNotification>} */
  const links = new Map()
  return {
    /**
     * @param {NotificationHistoryEntry} entry
     * @param {LinkedNotification} notification
     */
    link(entry, notification) {
      links.set(entry.id, notification)
      const open = () => {
        links.delete(entry.id)
        markRead(entry.id)
      }
      notification.once('click', open)
      notification.once('action', open)
      notification.on('close', details => {
        // Windows also reports notifications that time out into the action
        // center, where closing them still removes them. macOS only reports
        // dismissals, while Linux also reports expired ones without a reason.
        const dismissed = details?.reason ? details.reason === 'userCanceled' : platform === 'darwin'
        if (!dismissed || links.get(entry.id) !== notification) return
        links.delete(entry.id)
        markRead(entry.id)
      })
    },
    /** @param {NotificationHistoryEntry[]} entries */
    close(entries) {
      for (const { id } of entries) {
        const notification = links.get(id)
        links.delete(id)
        notification?.close()
      }
    }
  }
}

/**
 * @typedef {import('../notificationModes.js').NotificationMode} NotificationMode
 */

/**
 * Decides how each notification reaches the user. With both, a focused app
 * window shows it in the app instead of the system, and the bell keeps it.
 * In-app only also keeps it in the bell, and shows it in a focused window, or
 * else in a visible one, as the system shows nothing.
 * Notifications other devices dismissed stay silent.
 * @template Window
 * @template {LinkedNotification} SystemNotification
 * @param {{
 *   history: Pick<ReturnType<typeof createNotificationHistory>, 'add' | 'list'>,
 *   getMode: () => NotificationMode,
 *   getForegroundWindow: () => Window | null,
 *   getVisibleWindow?: () => Window | null,
 *   showInApp: (window: Window, entry: NotificationHistoryEntry) => void,
 *   link?: (entry: NotificationHistoryEntry, notification: SystemNotification) => void
 * }} options
 */
export function createNotifier({ history, getMode, getForegroundWindow, getVisibleWindow, showInApp, link }) {
  /**
   * @param {{ title: string, body: string, thumbnail?: string, createdAt?: number, target: import('../notificationHistory.js').NotificationHistoryTarget | null, isWanted?: () => boolean, hasToast?: boolean, showSystemNotification: (isWanted: () => boolean) => void | SystemNotification | Promise<void | SystemNotification> }} notification
   * `isWanted` tells whether it is still to be shown, which can change while the entry is saved or the thumbnail loads,
   * and `hasToast` that the windows show a toast for it on their own
   */
  return async function notify({ title, body, thumbnail, createdAt, target, isWanted = () => true, hasToast = false, showSystemNotification }) {
    const mode = getMode()
    if (mode === 'off') return
    /** @type {NotificationHistoryEntry | null | undefined} */
    let entry
    if (showsInAppNotifications(mode) && target) {
      entry = await history.add({ title, body, thumbnail, createdAt, ...target })
      if (entry === null || entry?.read || !isWanted()) return
      // The mode may have changed while the entry was saved.
      const currentMode = getMode()
      const window = showsInAppNotifications(currentMode) && entry &&
        (getForegroundWindow() ?? (showsSystemNotifications(currentMode) ? null : getVisibleWindow?.() ?? null))
      if (window && entry) {
        if (!hasToast) showInApp(window, entry)
        return
      }
    }
    if (hasToast && getForegroundWindow()) return
    // Without a window in use, in-app only leaves the notification to the bell.
    if (!showsSystemNotifications(getMode())) return
    // Called again once a thumbnail loaded, as the mode may have changed meanwhile
    const notification = await showSystemNotification(() => showsSystemNotifications(getMode()) && isWanted())
    if (!entry || !notification || !link) return
    // The entry may have been read or removed while its thumbnail loaded.
    const current = (await history.list()).find(item => item.id === entry.id)
    if (current && !current.read) link(entry, notification)
    else notification.close()
  }
}
