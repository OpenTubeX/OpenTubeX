import store from '../store/index'
import { isWithinQuietHours } from '../../newUploadNotifications'
import { parseTimeOfDay } from './digitalWellbeing'

/**
 * The quiet hours of the digital wellbeing settings, during which
 * notifications about new uploads and feed items make no sound, or null
 * @returns {{ start: number, end: number } | null}
 */
export function getNotificationQuietHours() {
  return store.getters.getBedtimeSilenceNotifications
    ? { start: parseTimeOfDay(store.getters.getBedtimeStart), end: parseTimeOfDay(store.getters.getBedtimeEnd) }
    : null
}

/** Whether notifications about new uploads and feed items make no sound now */
export function isNotificationQuietTime() {
  return isWithinQuietHours(getNotificationQuietHours() ?? undefined)
}
