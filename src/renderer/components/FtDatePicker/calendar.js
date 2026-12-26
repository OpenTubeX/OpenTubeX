// @ts-check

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
