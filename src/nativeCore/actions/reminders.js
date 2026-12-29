// @ts-check
// Reminders of premieres and scheduled streams, which cards and menus show and set.
import { shallowReactive } from 'vue'
import store from '../../renderer/store/index'
import { liveReminder, supportsLiveReminders } from '../../renderer/helpers/liveReminders'
import { withThumbnail } from '../../renderer/helpers/notificationHistory'
import { getPreferredVideoTitle } from '../../renderer/helpers/original-text.js'
import { getUpcomingPremiereTimestamp } from '../../renderer/helpers/subscription-entries.js'
import { withTimeoutFallback } from '../../sharedUtils.js'
import { t } from '../format/text.js'
import { ERROR_TOAST_ICON, showToast } from './toasts.js'

const TITLE_TIMEOUT_MS = 5000

/** Whether each video that was on screen has a reminder. @type {Map<string, boolean>} */
const active = shallowReactive(new Map())
/** The start for which each video was looked up. @type {Map<string, number>} */
const synced = new Map()
/** The last sync, toggle or outside change of each video, such as on its watch page, which earlier syncs give way to. @type {Map<string, symbol>} */
const lastChange = new Map()

if (supportsLiveReminders) {
  liveReminder.onUpdated((/** @type {string} */ videoId, /** @type {boolean} */ scheduled) => {
    lastChange.set(videoId, Symbol(videoId))
    active.set(videoId, scheduled)
  })
}

/** @param {string} videoId */
export function hasReminder(videoId) {
  return active.get(videoId) === true
}

/** @param {any} video @param {string} title @param {number} startTimestamp */
async function createReminder(video, title, startTimestamp) {
  const { videoId } = video
  // Close to the start, a lookup of the original title could outlast it.
  if (store.getters.getAvoidTranslation === 'entire_app' && startTimestamp - Date.now() > TITLE_TIMEOUT_MS) {
    title = await withTimeoutFallback(getPreferredVideoTitle(videoId, video.title), TITLE_TIMEOUT_MS, null) ?? title
  }
  return {
    videoId,
    startTimestamp,
    notificationTitle: t('Video.Scheduled video starting'),
    notificationBody: t('Video.Live notification body', { videoTitle: title }),
    ...withThumbnail(videoId),
  }
}

/**
 * Finds out whether a video on screen has a reminder, which moves with its start.
 * @param {any} video
 * @param {string} title
 */
export async function syncReminder(video, title) {
  const { videoId } = video
  const start = getUpcomingPremiereTimestamp(video)
  if (!supportsLiveReminders || start == null || start <= Date.now() || synced.get(videoId) === start) return
  synced.set(videoId, start)
  const change = Symbol(videoId)
  lastChange.set(videoId, change)
  try {
    const reminder = await liveReminder.get(videoId)
    const moved = reminder !== null && reminder.startTimestamp !== start ? await createReminder(video, title, start) : null
    // Scheduling it now would bring back a reminder that was cancelled during the title lookup.
    if (lastChange.get(videoId) !== change) return
    active.set(videoId, moved === null ? reminder !== null : await liveReminder.schedule(moved))
  } catch (error) {
    synced.delete(videoId)
    console.error('Failed to load a live stream reminder', error)
  }
}

/** @param {any} video @param {string} title @param {string | null} image */
export async function toggleReminder(video, title, image) {
  const { videoId } = video
  const notify = (/** @type {string} */ message, /** @type {string[]} */ icon) => showToast({ message, image, icon })
  lastChange.set(videoId, Symbol(videoId))
  try {
    if (await liveReminder.get(videoId) !== null) {
      await liveReminder.cancel(videoId)
      active.set(videoId, false)
      notify(t('Video.Notification cancelled'), ['fas', 'calendar-days'])
      return
    }
    const start = getUpcomingPremiereTimestamp(video)
    if (start == null) return
    const scheduled = await liveReminder.schedule(await createReminder(video, title, start))
    active.set(videoId, scheduled)
    if (scheduled) notify(t('Video.Notification enabled'), ['fas', 'calendar-days'])
    else notify(t('Video.Notification unavailable'), ERROR_TOAST_ICON)
  } catch (error) {
    console.error('Failed to update live stream reminder', error)
    notify(t('Video.Notification unavailable'), ERROR_TOAST_ICON)
  }
}
