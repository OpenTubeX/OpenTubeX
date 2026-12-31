// @ts-check

/** The periods the Stats page can show, as days or `all` */
export const WATCH_STATS_RANGES = ['7', '14', '30', '90', '365', 'all']

// Longer periods are shown by week, and periods longer than two years by month.
const MAX_DAILY_DAYS = 90
const MAX_WEEKLY_DAYS = 731
// All time shows at least a week, so a new chart still has a line.
const MIN_ALL_TIME_DAYS = 7

/** @param {Date} date */
export function toDateKey(date) {
  return [
    String(date.getFullYear()).padStart(4, '0'),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-')
}

/** @param {string} date */
export function fromDateKey(date) {
  return new Date(`${date}T00:00:00`)
}

/** @param {Date} date */
export function startOfDay(date) {
  const result = new Date(date)
  result.setHours(0, 0, 0, 0)
  return result
}

/** @param {Date} date @param {number} days */
export function addDays(date, days) {
  const result = new Date(date)
  result.setDate(result.getDate() + days)
  return result
}

/**
 * @param {Date} date
 * @param {number} weekStartsOn the first day of the week, 0 for Sunday
 */
export function startOfWeek(date, weekStartsOn) {
  const result = startOfDay(date)
  result.setDate(result.getDate() - (result.getDay() - weekStartsOn + 7) % 7)
  return result
}

/**
 * The watch time of the current week, up to today.
 * @param {Record<string, number>} secondsByDate watch time by date key
 * @param {number} weekStartsOn the first day of the week, 0 for Sunday
 * @param {Date} [now]
 */
export function currentWeekWatchSeconds(secondsByDate, weekStartsOn, now = new Date()) {
  const weekStartKey = toDateKey(startOfWeek(now, weekStartsOn))
  let total = 0
  for (const [date, seconds] of Object.entries(secondsByDate)) {
    if (date >= weekStartKey) total += seconds
  }
  return total
}

/** Calendar days from `start` to `end`, counting both. */
function daysBetween(start, end) {
  const startUtc = Date.UTC(start.getFullYear(), start.getMonth(), start.getDate())
  const endUtc = Date.UTC(end.getFullYear(), end.getMonth(), end.getDate())
  return Math.round((endUtc - startUtc) / 86_400_000) + 1
}

/**
 * @typedef {object} WatchStatsPeriod
 * @property {string} startKey the first day, as a date key
 * @property {string} chartStartKey the first day of the chart's first point, which can be earlier
 * @property {'day' | 'week' | 'month'} unit what each point of the chart covers
 * @property {{ key: string, start: Date }[]} buckets the points, oldest first
 */

/**
 * @param {string} range a WATCH_STATS_RANGES value
 * @param {string[]} dates the days with watch time, as date keys
 * @param {number} weekStartsOn
 * @param {Date} [now]
 * @returns {WatchStatsPeriod}
 */
export function watchStatsPeriod(range, dates, weekStartsOn, now = new Date()) {
  const today = startOfDay(now)
  let start = addDays(today, 1 - (Number(range) || MIN_ALL_TIME_DAYS))
  if (range === 'all') {
    const first = dates.reduce((earliest, date) => date < earliest ? date : earliest, toDateKey(start))
    start = fromDateKey(first)
  }
  const days = daysBetween(start, today)
  const unit = days <= MAX_DAILY_DAYS ? 'day' : days <= MAX_WEEKLY_DAYS ? 'week' : 'month'

  const todayKey = toDateKey(today)
  const buckets = []
  let bucket = unit === 'day' ? start : unit === 'week' ? startOfWeek(start, weekStartsOn) : new Date(start.getFullYear(), start.getMonth(), 1)
  // Compares days, as stepping over a day whose clocks skip midnight leaves the later points at 01:00
  while (toDateKey(bucket) <= todayKey) {
    buckets.push({ key: toDateKey(bucket), start: bucket })
    bucket = unit === 'month' ? new Date(bucket.getFullYear(), bucket.getMonth() + 1, 1) : addDays(bucket, unit === 'week' ? 7 : 1)
  }
  // The chart's first week or month is whole, so that its first point does
  // not drop for lack of earlier days. The totals keep the period's own start.
  return { startKey: toDateKey(start), chartStartKey: buckets[0].key, unit, buckets }
}

/**
 * The bucket of a period that a day belongs to.
 * @param {string} date
 * @param {WatchStatsPeriod['unit']} unit
 * @param {number} weekStartsOn
 */
export function watchStatsBucketKey(date, unit, weekStartsOn) {
  if (unit === 'day') return date
  if (unit === 'month') return `${date.slice(0, 7)}-01`
  return toDateKey(startOfWeek(fromDateKey(date), weekStartsOn))
}

/**
 * Two weeks of weekdays only fit with two or three letters each. In some
 * languages these are the same for most days, such as the article in Arabic,
 * so this takes the shortest form that tells the most days apart.
 * @param {string | string[]} locales
 * @returns {(date: Date) => string}
 */
export function createDayLabels(locales) {
  const { format } = new Intl.DateTimeFormat(locales, { weekday: 'short' })
  // Scripts such as Tamil write one letter with several code units.
  const segmenter = new Intl.Segmenter(locales, { granularity: 'grapheme' })
  const letters = (/** @type {Date} */ date, /** @type {number} */ count) =>
    Array.from(segmenter.segment(format(date)), ({ segment }) => segment).slice(0, count).join('')
  const forms = [
    (/** @type {Date} */ date) => letters(date, 2),
    (/** @type {Date} */ date) => letters(date, 3),
    new Intl.DateTimeFormat(locales, { weekday: 'narrow' }).format,
  ]
  const week = Array.from({ length: 7 }, (_, day) => new Date(2026, 0, 4 + day))
  const distinctDays = (/** @type {(date: Date) => string} */ form) => new Set(week.map(date => form(date))).size
  return forms.reduce((best, form) => distinctDays(form) > distinctDays(best) ? form : best)
}
