// @ts-check

/**
 * The filters that searches of several platforms share. `routes.js` tells
 * which of them each platform takes, and the platform modules translate them.
 */

/** @type {readonly import('./types.js').PlatformSearchSort[]} */
export const SEARCH_SORTS = Object.freeze(/** @type {const} */ (['relevance', 'popularity', 'date']))

/** @type {readonly import('./types.js').PlatformSearchTime[]} */
export const SEARCH_TIMES = Object.freeze(/** @type {const} */ (['today', 'week', 'month', 'year']))

/** YouTube's lengths, which platforms that filter by any length use too */
export const SEARCH_DURATIONS = Object.freeze(['under_three_mins', 'three_to_twenty_mins', 'over_twenty_mins'])

/** @type {Record<string, string>} */
const DURATION_RANGES = { under_three_mins: '-3', three_to_twenty_mins: '3-20', over_twenty_mins: '20-' }
/** @type {Record<string, number>} */
const TIME_DAYS = { today: 1, week: 7, month: 30, year: 365 }
const DAY_MS = 86_400_000

/**
 * The minutes that a length filter covers. Lengths besides YouTube's are named
 * by them, such as `-2`, `2-10` and `10-`.
 * @param {string | undefined} duration
 * @returns {{ min?: number, max?: number } | null} null for no filter
 */
export function searchDurationMinutes(duration) {
  if (!duration) return null
  const match = /^(\d*)-(\d*)$/.exec(DURATION_RANGES[duration] ?? duration)
  if (!match || (!match[1] && !match[2])) return null
  return {
    ...(match[1] ? { min: Number(match[1]) } : {}),
    ...(match[2] ? { max: Number(match[2]) } : {})
  }
}

/**
 * When the period that an upload date filter covers began.
 * @param {string | undefined} time
 * @param {number} [now]
 * @returns {number | null} ms since 1970, or null for no filter
 */
export function searchTimeStart(time, now = Date.now()) {
  return time && Object.hasOwn(TIME_DAYS, time) ? now - TIME_DAYS[time] * DAY_MS : null
}
