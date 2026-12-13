// @ts-check

/**
 * @param {string} key a local calendar day as `YYYY-MM-DD`
 * @returns {Date | null} its local midnight, or null for anything else
 */
export function parseDateKey(key) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key ?? '')
  if (match === null) return null
  const [year, month, day] = match.slice(1).map(Number)
  const date = new Date(year, month - 1, day)
  // Also rejects days that roll over into the next month, such as February 30.
  date.setFullYear(year)
  return date.getMonth() === month - 1 && date.getDate() === day ? date : null
}

/**
 * The weekday that starts the locale's weeks, as `Date.getDay()` numbers it.
 * Browsers without week data start weeks on Monday, as ISO 8601 does.
 * @param {string} locale
 * @returns {number}
 */
export function firstDayOfWeek(locale) {
  try {
    const intlLocale = /** @type {Intl.Locale & { getWeekInfo?: () => { firstDay: number }, weekInfo?: { firstDay: number } }} */ (new Intl.Locale(locale))
    // Chromium before 130 and Safari only have the older getter.
    const firstDay = (intlLocale.getWeekInfo?.() ?? intlLocale.weekInfo)?.firstDay
    if (typeof firstDay === 'number' && Number.isInteger(firstDay)) return firstDay % 7
  } catch {
    // An invalid locale tag falls back below.
  }
  return 1
}
