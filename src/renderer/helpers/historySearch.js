import { runCooperatively, runSynchronously } from './cooperativeTask.js'
import { fuzzyTextScore, normalizeSearchText } from './textSearch.js'

/**
 * Yields between records while collecting matches in history order.
 * @template {{title?: string, author?: string}} T
 * @param {T[]} videos
 * @param {string} query
 * @param {boolean} [caseSensitive]
 * @param {string} [locale]
 * @returns {Generator<void, T[], void>}
 */
function * filterVideoSteps(videos, query, caseSensitive = false, locale = 'en-US') {
  const normalize = caseSensitive ? value => value : value => normalizeSearchText(value, locale)
  const tokens = normalize(query).trim().split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return videos

  const matches = []
  for (const video of videos) {
    yield
    const fields = caseSensitive ? [video.title, video.author].filter(value => typeof value === 'string') : normalizedFields(video, locale)
    // Fuzzy matching costs far more, so it only runs when no field contains the term
    if (tokens.every(token => fields.some(field => field.includes(token)) ||
      (!caseSensitive && fields.some(field => Number.isFinite(fuzzyTextScore(token, field)))))) matches.push(video)
  }
  return matches
}

/** @type {WeakMap<object, { title: unknown, author: unknown, locale: string, fields: string[] }>} */
const normalizedFieldCache = new WeakMap()

/**
 * The normalized title and channel of a record, kept for the next search, as
 * each keystroke searches the whole history again.
 * @param {{ title?: string, author?: string }} video
 * @param {string} locale
 * @returns {string[]}
 */
function normalizedFields(video, locale) {
  const cached = normalizedFieldCache.get(video)
  if (cached !== undefined && cached.title === video.title && cached.author === video.author && cached.locale === locale) return cached.fields
  const fields = [video.title, video.author]
    .filter(value => typeof value === 'string')
    .map(value => normalizeSearchText(value, locale))
  normalizedFieldCache.set(video, { title: video.title, author: video.author, locale, fields })
  return fields
}

/**
 * Matches every search term across the title and channel, preserving history order.
 * Case-sensitive searches use literal tokens so fuzzy edits cannot ignore case.
 * @template {{title?: string, author?: string}} T
 * @param {T[]} videos
 * @param {string} query
 * @param {boolean} [caseSensitive]
 * @param {string} [locale]
 * @returns {T[]}
 */
export function filterVideosWithQuery(videos, query, caseSensitive, locale) {
  return runSynchronously(filterVideoSteps(videos, query, caseSensitive, locale))
}

/**
 * Runs the same search in cooperative batches; returns null when cancelled.
 * @template {{title?: string, author?: string}} T
 * @param {T[]} videos
 * @param {string} query
 * @param {boolean} [caseSensitive]
 * @param {string} [locale]
 * @param {() => boolean} [isCancelled]
 * @returns {Promise<T[] | null>}
 */
export function filterVideosWithQueryAsync(videos, query, caseSensitive, locale, isCancelled) {
  return runCooperatively(filterVideoSteps(videos, query, caseSensitive, locale), isCancelled)
}
