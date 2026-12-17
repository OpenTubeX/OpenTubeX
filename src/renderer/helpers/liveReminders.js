import { LocalNotifications } from '@capacitor/local-notifications'
import { getLiveReminderTarget } from '../../notificationHistory.js'
import { showsInAppNotifications, showsSystemNotifications } from '../../notificationModes.js'
import { capacitorNotificationHistory } from './capacitorNotificationHistory.js'
import { isAppHidden } from './appVisibility.js'

const STORAGE_KEY = 'opentubex-capacitor-live-reminders'
// Whether the system schedule is paused because notifications are off or show only in the app.
const PAUSED_STORAGE_KEY = 'opentubex-capacitor-live-reminders-paused'
const CHANNEL_ID = 'live-reminders'
// Lets iOS report dismissed reminders, like Android does.
const ACTION_TYPE_ID = 'live-reminder'
const listeners = new Set()
/** @type {import('../../notificationModes.js').NotificationMode} */
let notificationMode = 'both'
// Whether the settings applied the mode, before which it is only the default.
let notificationModeApplied = false

export const supportsLiveReminders = Boolean(process.env.IS_NATIVE)

/** Every stored reminder, including those that are due. */
function readStoredReminders() {
  let records
  try {
    records = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
  } catch {
    return []
  }
  return Array.isArray(records)
    ? records.filter(record => (
        typeof record?.videoId === 'string' &&
        Number.isInteger(record.notificationId) &&
        Number.isFinite(record.startTimestamp)
      ))
    : []
}

/**
 * Returns the reminders that have yet to fire. The system shows the others
 * without the app, so they move to the notification history here.
 * @param {import('../../notificationModes.js').NotificationMode} [mode] the mode they fired in
 */
function readCapacitorReminders(mode = notificationMode) {
  const valid = readStoredReminders()
  const now = Date.now()
  const pending = valid.filter(record => record.startTimestamp > now)
  if (pending.length < valid.length) {
    recordFiredReminders(valid.filter(record => record.startTimestamp <= now), mode)
    writeCapacitorReminders(pending)
  }
  return pending
}

function writeCapacitorReminders(records) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(records))
}

function hasNotificationText(record) {
  return typeof record.notificationTitle === 'string' && typeof record.notificationBody === 'string'
}

function recordFiredReminders(records, mode = notificationMode) {
  // Without system alarms, as while System only waits for the permission, the history is all that keeps them.
  if (!showsInAppNotifications(mode) && (mode === 'off' || !isPaused())) return []
  const recordable = records.filter(hasNotificationText)
  const entries = capacitorNotificationHistory.add(recordable.map(record => ({
    title: record.notificationTitle,
    body: record.notificationBody,
    thumbnail: record.thumbnail,
    createdAt: record.startTimestamp,
    ...getLiveReminderTarget(record.videoId)
  })))
  // The history leaves out reminders another device removed and adds the ones
  // it read as read, and the system may not have delivered their alarms yet.
  const unread = new Set(entries.filter(entry => !entry.read).map(entry => entry.path))
  const dismissed = recordable.filter(record => !unread.has(getLiveReminderTarget(record.videoId).path))
  if (dismissed.length > 0) {
    LocalNotifications.cancel({ notifications: dismissed.map(record => ({ id: record.notificationId })) })
      .catch(error => console.error('Failed to cancel reminders dismissed on another device', error))
  }
  return entries
}

/** Moves the reminders the system has shown since the app last checked to the notification history. */
export function collectFiredCapacitorReminders() {
  if (process.env.IS_CAPACITOR) readCapacitorReminders()
}

function notificationIdForVideo(videoId, records) {
  const existing = records.find(record => record.videoId === videoId)
  if (existing) return existing.notificationId

  let id = 0x811c9dc5
  for (const character of videoId) {
    id ^= character.codePointAt(0)
    id = Math.imul(id, 0x01000193)
  }
  id = id >>> 1
  const usedIds = new Set(records.map(record => record.notificationId))
  while (usedIds.has(id)) id = (id + 1) & 0x7fffffff
  return id
}

async function scheduleSystemReminder(record) {
  await LocalNotifications.cancel({ notifications: [{ id: record.notificationId }] })
  await LocalNotifications.schedule({
    notifications: [{
      id: record.notificationId,
      title: record.notificationTitle,
      body: record.notificationBody,
      channelId: CHANNEL_ID,
      actionTypeId: ACTION_TYPE_ID,
      isExactNotification: false,
      foreground: true,
      schedule: {
        at: new Date(record.startTimestamp),
        allowWhileIdle: true,
      },
      extra: { videoId: record.videoId },
    }]
  })
}

function isPaused() {
  return localStorage.getItem(PAUSED_STORAGE_KEY) === 'true'
}

let modeChange = Promise.resolve()

/**
 * Applies the notification mode to the reminders the system schedules. Turning
 * notifications off, or showing them only in the app, pauses them; turning
 * system notifications on again schedules them again.
 * @param {import('../../notificationModes.js').NotificationMode} mode
 */
export function applyCapacitorNotificationMode(mode) {
  const previous = notificationMode
  if (process.env.IS_CAPACITOR && notificationModeApplied && previous !== mode) {
    // The reminders that expired in the previous mode move to the history as it says,
    // before reads in the new mode, such as during the permission request, remove them.
    try {
      readCapacitorReminders(previous)
    } catch (error) {
      console.error('Failed to collect fired reminders', error)
    }
  }
  notificationMode = mode
  notificationModeApplied = true
  if (!process.env.IS_CAPACITOR) return Promise.resolve()
  // One change at a time, so turning notifications off waits for a resume to
  // finish scheduling and then cancels everything it scheduled.
  modeChange = modeChange.then(() => applyPausedState(mode, previous))
    .catch(error => console.error('Failed to apply the notification mode', error))
  return modeChange
}

/**
 * @param {import('../../notificationModes.js').NotificationMode} mode
 * @param {import('../../notificationModes.js').NotificationMode} previous
 */
async function applyPausedState(mode, previous) {
  const paused = !showsSystemNotifications(mode)
  // Turning system notifications on asks for the permission that off and in-app only never needed.
  /** @type {boolean | undefined} */
  let granted
  if (!paused && !showsSystemNotifications(previous)) {
    granted = await requestNotificationPermission()
      .catch(error => console.error('Failed to request the notification permission', error)) === true
  }
  // Pausing always cancels, since a resume that failed partway can leave alarms scheduled.
  if (paused || isPaused()) {
    let pending
    if (mode === 'off' || previous === 'off') {
      // Reminders that expired while notifications were off never fired, so they leave without a history entry.
      pending = readStoredReminders().filter(record => record.startTimestamp > Date.now())
      writeCapacitorReminders(pending)
    } else {
      // In-app only fires them in the app, so the expired ones move to the history.
      pending = readCapacitorReminders()
    }
    try {
      if (paused) {
        // Reminders are the only scheduled notifications. Cancelling every pending one also
        // covers alarms that are overdue but undelivered, whose records may be gone.
        const { notifications } = await LocalNotifications.getPending()
        // Reminders that expired while notifications were off stay without an entry.
        if (showsInAppNotifications(mode) && previous !== 'off') {
          await recordOverdueAlarms(notifications).catch(error => console.error('Failed to record overdue reminders', error))
        }
        if (notifications.length > 0) await LocalNotifications.cancel({ notifications: notifications.map(({ id }) => ({ id })) })
      } else if (pending.length > 0) {
        granted ??= (await LocalNotifications.checkPermissions()).display === 'granted'
        if (granted) for (const record of pending) await scheduleSystemReminder(record)
      }
      // Saved only once the system accepted the change, so a failed one is tried again, as is
      // one without the permission, so the next start schedules the reminders once it is granted.
      if (paused || pending.length === 0 || granted) localStorage.setItem(PAUSED_STORAGE_KEY, String(paused))
    } catch (error) {
      console.error('Failed to update the live reminder schedule', error)
    }
  }
  armForegroundReminders()
}

/**
 * Moves the alarms that are due but the system has yet to deliver, as inexact
 * alarms can be late, to the history, since cancelling them leaves the app to show them.
 * @param {import('@capacitor/local-notifications').PendingLocalNotificationSchema[]} notifications
 */
async function recordOverdueAlarms(notifications) {
  const overdue = notifications.filter(({ title, body, schedule, extra }) => (
    typeof extra?.videoId === 'string' && typeof title === 'string' && typeof body === 'string' &&
    new Date(schedule?.at ?? Number.NaN).getTime() <= Date.now()
  ))
  if (overdue.length === 0) return
  // Their records may have moved to the history already, at their time or, shown
  // by the app, shortly before. Earlier entries are about an earlier premiere.
  const recorded = (await capacitorNotificationHistory.list()).filter(entry => entry.kind === 'live-reminder')
  capacitorNotificationHistory.add(overdue
    .map(({ title, body, schedule, extra }) => ({
      title,
      body,
      createdAt: new Date(schedule.at).getTime(),
      ...getLiveReminderTarget(extra.videoId)
    }))
    .filter(entry => !recorded.some(item => item.path === entry.path && item.createdAt >= entry.createdAt - FOREGROUND_LEAD_MS)))
}

// While the app is visible with notifications in the app, it shows reminders
// itself shortly before the system would, and cancels the system's. For
// reminders without a system alarm, as with in-app only, it follows its records.
// Generous, since a busy page runs its timers late.
const FOREGROUND_LEAD_MS = 3000
const MAX_TIMER_DELAY_MS = 2_147_483_647
/** @type {Map<number, { timer: ReturnType<typeof setTimeout>, at: number, notification: import('@capacitor/local-notifications').LocalNotificationSchema }>} */
const foregroundTimers = new Map()
/** @type {((entry: import('../../notificationHistory').NotificationHistoryEntry) => void) | null} */
let showForegroundReminder = null

// Android keeps Chromium visible during background playback.
function isAppVisible() {
  return !isAppHidden()
}

let armGeneration = 0
// Alarms already shown, so the timer and a late system delivery show each only once.
// Scheduling a reminder again clears its ID.
const handledAlarms = new Set()

// Follows the system's scheduled alarms. Once an alarm's time passed, the
// plugin cannot tell whether it was delivered, so the received handler covers
// alarms the system delivers late.
async function armForegroundReminders() {
  const generation = ++armGeneration
  const now = Date.now()
  for (const { timer, at, notification } of foregroundTimers.values()) {
    clearTimeout(timer)
    // A due timer that has yet to run shows its reminder now, before a reminder
    // without an alarm leaves the records below. Hidden, it stays for the bell.
    if (at <= now) showReminderInApp(notification)
  }
  foregroundTimers.clear()
  if (!showForegroundReminder || !showsInAppNotifications(notificationMode) || !isAppVisible()) return
  /** @type {{ notification: import('@capacitor/local-notifications').LocalNotificationSchema, lead: number }[]} */
  let pending
  try {
    const alarms = showsSystemNotifications(notificationMode)
      ? (await LocalNotifications.getAll({ state: 'SCHEDULED' })).notifications
      : []
    const alarmIds = new Set(alarms.map(({ id }) => id))
    pending = [
      ...alarms.map(notification => ({ notification, lead: FOREGROUND_LEAD_MS })),
      // In-app only, or a missing permission, leaves reminders without an alarm.
      ...readStoredReminders()
        .filter(record => record.startTimestamp > Date.now() && !alarmIds.has(record.notificationId))
        .map(record => ({
          notification: {
            id: record.notificationId,
            title: record.notificationTitle,
            body: record.notificationBody,
            schedule: { at: new Date(record.startTimestamp) },
            extra: { videoId: record.videoId },
          },
          lead: 0,
        })),
    ]
  } catch (error) {
    console.error('Failed to read scheduled reminders', error)
    return
  }
  if (generation !== armGeneration) return
  for (const { notification, lead } of pending) {
    const at = new Date(notification.schedule?.at ?? Number.NaN).getTime() - lead
    if (typeof notification.extra?.videoId !== 'string' || !Number.isFinite(at) || handledAlarms.has(notification.id)) continue
    const delay = at - Date.now()
    if (delay > MAX_TIMER_DELAY_MS) continue
    foregroundTimers.set(notification.id, { timer: setTimeout(() => showReminderInApp(notification), Math.max(0, delay)), at, notification })
  }
}

/** @param {number} id */
function clearForegroundTimer(id) {
  clearTimeout(foregroundTimers.get(id)?.timer)
  foregroundTimers.delete(id)
}

function showsRemindersInApp() {
  return showForegroundReminder !== null && showsInAppNotifications(notificationMode) && isAppVisible()
}

/** @param {import('@capacitor/local-notifications').LocalNotificationSchema} notification */
async function showReminderInApp({ id, title, body, extra }) {
  foregroundTimers.delete(id)
  if (!showsRemindersInApp() || handledAlarms.has(id)) return
  handledAlarms.add(id)
  let entry
  try {
    entry = await takeFiredReminderEntry(extra.videoId, Date.now(), { title, body })
  } catch (error) {
    // Without an entry, the system notification is the only way to show the reminder.
    handledAlarms.delete(id)
    console.error('Failed to record a reminder shown in the app', error)
    return
  }
  // The system shows reminders the app no longer can, and the bell keeps the entry.
  // Without an entry the app has nothing to show, so the system notification stays,
  // unless another device removed the reminder.
  if (entry === undefined || (entry && !showsRemindersInApp())) {
    handledAlarms.delete(id)
    return
  }
  await LocalNotifications.cancel({ notifications: [{ id }] })
    .catch(error => console.error('Failed to cancel a reminder shown in the app', error))
  emitUpdated(extra.videoId, false)
  // Read entries were dismissed on another device.
  if (!entry || entry.read) return
  if (showsRemindersInApp()) {
    showForegroundReminder(entry)
  } else if (showsSystemNotifications(notificationMode)) {
    // The app left the screen while the alarm was cancelled, so the system shows it after all.
    handledAlarms.delete(id)
    await scheduleSystemReminder({
      notificationId: id,
      notificationTitle: title,
      notificationBody: body,
      startTimestamp: Date.now() + 1000,
      videoId: extra.videoId,
    }).catch(error => console.error('Failed to show a reminder the app could not', error))
  }
}

/**
 * Moves a reminder the app shows itself to the history. Reading the reminders
 * after they are due may have moved it already, so that entry is reused.
 * Null when another device removed it.
 * @param {string} videoId
 * @param {number} due
 * @param {{ title?: string, body?: string }} [notification] the system notification, for reminders without a record
 */
async function takeFiredReminderEntry(videoId, due, notification = {}) {
  const stored = readStoredReminders()
  const record = stored.find(item => item.videoId === videoId)
  if (record) {
    // Recorded first, so a failed history write keeps the reminder.
    const [entry] = recordFiredReminders([{ ...record, startTimestamp: Math.min(record.startTimestamp, due) }])
    writeCapacitorReminders(stored.filter(item => item !== record))
    return entry ?? (showsInAppNotifications(notificationMode) && hasNotificationText(record) ? null : undefined)
  }
  if (!showsInAppNotifications(notificationMode)) return undefined
  const target = getLiveReminderTarget(videoId)
  const existing = (await capacitorNotificationHistory.list())
    .find(item => item.kind === 'live-reminder' && item.path === target.path)
  if (existing || typeof notification.title !== 'string' || typeof notification.body !== 'string') return existing
  return capacitorNotificationHistory.add([{ title: notification.title, body: notification.body, createdAt: due, ...target }])[0] ?? null
}

function emitUpdated(videoId, scheduled) {
  for (const listener of listeners) listener(videoId, scheduled)
}

async function requestNotificationPermission() {
  let status = await LocalNotifications.checkPermissions()
  // Only prompt while the system still allows it; a denied permission would
  // otherwise be requested again by every automatic sync of remote reminders.
  if (status.display === 'prompt' || status.display === 'prompt-with-rationale') {
    status = await LocalNotifications.requestPermissions()
  }
  return status.display === 'granted'
}

async function scheduleReminder(reminder) {
  // A reschedule keeps the alarm ID, so the timer for the old time must not show
  // the reminder and cancel the new alarm. Changes arm the timers again.
  const existing = readStoredReminders().find(item => item.videoId === reminder.videoId)
  if (existing) clearForegroundTimer(existing.notificationId)
  // The premiere may have started before the reminder was toggled or while the
  // permission prompt was open, and a past start cannot be scheduled. A reminder
  // being rescheduled would otherwise still fire at its old time.
  const started = async () => {
    if (reminder.startTimestamp > Date.now()) return false
    await cancelReminder(reminder.videoId)
    return true
  }
  // Synced reminders are kept while the system schedules none, and scheduled once it does again.
  // Off and in-app only pause them even when cancelling the earlier alarms failed and left the pause unsaved.
  const paused = !showsSystemNotifications(notificationMode)
  if (await started() || (!paused && !await requestNotificationPermission()) || await started()) return false

  const records = readCapacitorReminders()
  const record = { ...reminder, notificationId: notificationIdForVideo(reminder.videoId, records) }
  handledAlarms.delete(record.notificationId)
  if (!paused) await scheduleSystemReminder(record)
  else localStorage.setItem(PAUSED_STORAGE_KEY, 'true')
  // Read again, since the app may have shown another reminder meanwhile and removed its record.
  writeCapacitorReminders([
    ...readStoredReminders().filter(item => item.videoId !== reminder.videoId),
    record,
  ])
  emitUpdated(reminder.videoId, true)
  return true
}

/**
 * @template T
 * @param {() => Promise<T>} task
 */
function afterModeChange(task) {
  const result = modeChange.then(task)
  modeChange = result.then(() => {}, () => {})
  return result
}

/** @param {string} videoId */
async function cancelReminder(videoId) {
  // Includes due reminders, since queued work can delay this past the start and the system may not have delivered it yet.
  const record = readStoredReminders().find(item => item.videoId === videoId)
  if (record) {
    // Before waiting, so the timer cannot show the reminder being cancelled.
    clearForegroundTimer(record.notificationId)
    await LocalNotifications.cancel({ notifications: [{ id: record.notificationId }] })
  }
  writeCapacitorReminders(readCapacitorReminders().filter(item => item.videoId !== videoId))
  emitUpdated(videoId, false)
  return record !== undefined
}

const capacitorLiveReminder = {
  async get(videoId) {
    const records = readCapacitorReminders()
    writeCapacitorReminders(records)
    return records.find(record => record.videoId === videoId) ?? null
  },

  async list() {
    const records = readCapacitorReminders()
      .sort((left, right) => left.startTimestamp - right.startTimestamp)
    writeCapacitorReminders(records)
    return records
  },

  /**
   * Runs between mode changes, so turning notifications off also cancels a
   * reminder that was being scheduled meanwhile.
   */
  schedule(reminder) {
    return afterModeChange(() => scheduleReminder(reminder))
  },
  /** Runs between mode changes, so a resume cannot schedule the reminder again. */
  cancel(videoId) {
    return afterModeChange(() => cancelReminder(videoId))
  },
  onUpdated(listener) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
}

const unavailableLiveReminder = {
  async get() { return null },
  async list() { return [] },
  async schedule() { return false },
  async cancel() { return false },
  onUpdated() { return () => {} },
}

export const liveReminder = process.env.IS_ELECTRON
  ? window.ftElectron.liveReminder
  : process.env.IS_CAPACITOR ? capacitorLiveReminder : unavailableLiveReminder

/**
 * @param {(videoId: string) => void} openVideo
 * @param {(entry: import('../../notificationHistory').NotificationHistoryEntry) => void} showInApp
 *   shows a reminder that arrives while the app is in use
 * @param {(action: import('@capacitor/local-notifications').ActionPerformed) => void} onOtherAction
 *   handles the actions on the app's other notifications. The system holds the
 *   actions from before the app started for the first listener only, this one.
 */
export async function initializeCapacitorLiveReminderActions(openVideo, showInApp, onOtherAction) {
  if (!process.env.IS_CAPACITOR) return () => {}

  await LocalNotifications.registerActionTypes({ types: [{ id: ACTION_TYPE_ID, actions: [], iosCustomDismissAction: true }] })
    .catch(error => console.error('Failed to register the reminder notification type', error))
  // Taps and dismissals, including the ones from before the app started.
  const actionHandle = await LocalNotifications.addListener(
    'localNotificationActionPerformed',
    (action) => {
      const { actionId, notification } = action
      const videoId = notification?.extra?.videoId
      if (typeof videoId !== 'string') {
        onOtherAction(action)
        return
      }
      // The action can arrive before the app moved the reminder to the history.
      readCapacitorReminders()
      capacitorNotificationHistory.markTargetsRead([getLiveReminderTarget(videoId)])
      if (actionId !== 'dismiss') openVideo(videoId)
    }
  )
  const receivedHandle = await LocalNotifications.addListener(
    'localNotificationReceived',
    async ({ id, extra }) => {
      const videoId = extra?.videoId
      if (typeof videoId !== 'string') return
      const due = Date.now()
      if (notificationMode === 'system' || (notificationMode === 'both' && !isAppVisible())) {
        // The system notification stays, including for deliveries Android
        // reports while the app is in the background.
        readCapacitorReminders()
        emitUpdated(videoId, false)
        return
      }
      // The app is in use, so it shows the reminder instead of the system.
      const removeDelivered = () => LocalNotifications.removeDeliveredNotifications({ notifications: [{ id, title: '', body: '' }] })
        .catch(error => console.error('Failed to remove a delivered reminder', error))
      if (handledAlarms.has(id)) {
        await removeDelivered()
        return
      }
      handledAlarms.add(id)
      let entry
      try {
        entry = await takeFiredReminderEntry(videoId, due)
      } catch (error) {
        // Keep the system notification when the app cannot record the reminder.
        handledAlarms.delete(id)
        console.error('Failed to record a delivered reminder', error)
        return
      }
      // Without an entry to show in the app, the system notification stays,
      // unless another device removed the reminder. It also stays for an unread
      // reminder when the app left the screen while the history was read.
      if (showsSystemNotifications(notificationMode) && (entry === undefined || (entry && !entry.read && !isAppVisible()))) {
        handledAlarms.delete(id)
        emitUpdated(videoId, false)
        return
      }
      await removeDelivered()
      try {
        readCapacitorReminders()
      } catch (error) {
        console.error('Failed to collect fired reminders', error)
      }
      emitUpdated(videoId, false)
      // Read entries were dismissed on another device.
      if (entry && !entry.read && showsRemindersInApp()) showInApp(entry)
    }
  )

  showForegroundReminder = showInApp
  const removeUpdateListener = capacitorLiveReminder.onUpdated(armForegroundReminders)
  document.addEventListener('visibilitychange', armForegroundReminders)
  armForegroundReminders()

  return () => {
    actionHandle.remove()
    receivedHandle.remove()
    removeUpdateListener()
    document.removeEventListener('visibilitychange', armForegroundReminders)
    showForegroundReminder = null
    armForegroundReminders()
  }
}
