// @ts-check
// The texts that lists show, in the interface language and the formats of the settings.
import i18n from '../../renderer/i18n/index'
import store from '../../renderer/store/index'
import { formatDate, formatDateTime } from '../../renderer/helpers/dateFormat.js'
import { formatNumber, formatSubscriberCount, formatViewCount, getRelativeTimeFromDate } from '../../renderer/helpers/utils'
import { isRoundedNumber } from '../../renderer/helpers/viewCounts.js'
import { currentTime } from './clock.js'

export { formatDurationAsTimestamp } from '../../renderer/helpers/durationFormat'
export { formatNumber }

/** @type {(key: string, ...args: any[]) => string} */
export const t = /** @type {any} */ (i18n.global.t)

export function locale() {
  return String(i18n.global.locale.value ?? 'en-US')
}

const DATE = /** @type {const} */ ({ year: 'numeric', month: 'numeric', day: 'numeric' })

/** @param {number | Date} time */
export function dateText(time) {
  return formatDate(time, locale(), store.getters.getDateFormat, DATE)
}

/**
 * @param {number | Date} time
 * @param {boolean} [seconds]
 */
export function dateTimeText(time, seconds = false) {
  return formatDateTime(time, locale(), store.getters.getDateFormat, DATE,
    { hour: 'numeric', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}) }, store.getters.getTimeFormat)
}

/** Such as `3 days ago`, which keeps counting while the list is open. */
export function relativeText(/** @type {number} */ time) {
  return getRelativeTimeFromDate(time, false, true, currentTime())
}

/**
 * @param {unknown} value
 * @returns {number | null}
 */
export function toNumber(value) {
  const number = typeof value === 'string' && value !== '' ? Number(value) : value
  return typeof number === 'number' && Number.isFinite(number) ? number : null
}

/** @param {number} count */
export function viewsText(count) {
  return t('Global.Counts.View Count', { count: formatViewCount(count, store.getters.getShortenViewCounts) }, count)
}

/** @param {number} count */
export function watchingText(count) {
  return t('Global.Counts.Watching Count', { count: formatViewCount(count, store.getters.getShortenViewCounts) }, count)
}

/** @param {number} count */
export function subscribersText(count) {
  return t('Global.Counts.Subscriber Count', { count: formatSubscriberCount(count) }, count)
}

/** @param {number} count */
function compactCount(count) {
  return formatNumber(count, isRoundedNumber(count) ? { notation: 'compact' } : undefined)
}

/** @param {number} count @param {string} [suffix] follows the number, such as `+` when there are more */
export function videosText(count, suffix = '') {
  return t('Global.Counts.Video Count', { count: compactCount(count) + suffix }, count)
}

/** @param {number} count */
export function channelsText(count) {
  return t('Global.Counts.Channel Count', { count: compactCount(count) }, count)
}

/**
 * How far something was watched, in whole percent. Playback saves its position
 * every few seconds, which would otherwise send the lists that show it again.
 * @param {number} share 1 for all of it
 */
export function progressPercent(share) {
  return share > 0 ? Math.min(100, Math.max(1, Math.round(share * 100))) : 0
}
