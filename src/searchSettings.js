// @ts-check
import { findPlatformMetadata } from './platforms/routes.js'
import { SEARCH_DURATIONS } from './platforms/searchFilters.js'

/**
 * The platform a search runs on and its filters. Tabs, the addresses of result
 * pages and the search history keep them.
 * @typedef {{ platform: string, prioritize: string, time: string, type: string, duration: string, features: string[] }} SearchSettings
 */

export const YOUTUBE = 'youtube'
/** Searches every platform the user uses at once */
export const ALL_PLATFORMS = 'all'

const YOUTUBE_TYPES = ['all', 'video', 'shorts', 'channel', 'playlist', 'movie']
/** Types of YouTube searches whose results the other filters apply to */
const YOUTUBE_FILTERED_TYPES = ['all', 'video', 'movie']
const NOT_ALLOWED_FOR_MOVIES_FEATURES = ['live', 'subtitles', '3d', 'creative_commons']
const ALL_PLATFORMS_TYPES = ['videos', 'channels', 'playlists']
/** What platforms name differently @type {Record<string, string>} */
const TYPE_KINDS = { video: 'videos', tracks: 'videos', channel: 'channels', playlist: 'playlists' }

/**
 * @param {string} platform
 * @returns {readonly string[]} the types of results it searches for, the default first
 */
export function getSearchTypes(platform) {
  if (platform === YOUTUBE) return YOUTUBE_TYPES
  if (platform === ALL_PLATFORMS) return ALL_PLATFORMS_TYPES
  return findPlatformMetadata(platform)?.searchTypes ?? []
}

/**
 * The type of a platform that finds what another platform's type does, such as
 * SoundCloud's tracks for videos.
 * @param {string} platform
 * @param {string} type
 * @returns {string | undefined}
 */
export function findSearchType(platform, type) {
  const kind = (/** @type {string} */ value) => TYPE_KINDS[value] ?? value
  const types = getSearchTypes(platform)
  return types.includes(type) ? type : types.find(value => kind(value) === kind(type))
}

/**
 * The filters that a platform takes for a type of results.
 * @param {string} platform
 * @param {string} type
 * @returns {{ sorts: readonly string[], times: boolean, durations: readonly string[], features: boolean }}
 */
export function getSearchFilters(platform, type) {
  if (platform === YOUTUBE) return { sorts: ['relevance', 'popularity'], times: true, durations: SEARCH_DURATIONS, features: true }
  const filters = findPlatformMetadata(platform)?.searchFilters?.[/** @type {import('./platforms/types.js').PlatformSearchType} */ (type)]
  return { sorts: filters?.sorts ?? [], times: filters?.times === true, durations: filters?.durations ?? [], features: false }
}

/**
 * @param {string} platform
 * @returns {SearchSettings} a search without filters
 */
export function defaultSearchSettings(platform) {
  return { platform, prioritize: 'relevance', time: '', type: getSearchTypes(platform)[0] ?? '', duration: '', features: [] }
}

/**
 * The settings for a search on a platform, with those of the filters that it
 * takes too. A type that isn't a filter, as it's the default one, stays the default.
 * @param {Partial<SearchSettings>} settings
 * @param {string} [platform]
 * @returns {SearchSettings}
 */
export function fitSearchSettings(settings, platform = settings.platform ?? YOUTUBE) {
  const from = settings.platform ?? YOUTUBE
  const complete = { ...defaultSearchSettings(from), ...settings, platform, features: [...settings.features ?? []] }
  // YouTube's own come from the address or the history, which can hold ones that YouTube dropped
  if (platform === YOUTUBE && from === YOUTUBE) return complete
  const isDefaultType = complete.type === getSearchTypes(from)[0]
  const type = (isDefaultType ? undefined : findSearchType(platform, complete.type)) ?? getSearchTypes(platform)[0] ?? ''
  const { sorts, times, durations, features } = getSearchFilters(platform, type)
  return {
    platform,
    prioritize: sorts.includes(complete.prioritize) ? complete.prioritize : 'relevance',
    time: times ? complete.time : '',
    type,
    duration: durations.includes(complete.duration) ? complete.duration : '',
    features: features ? complete.features : []
  }
}

/**
 * Changes a filter, and the ones that can't be combined with it.
 * @param {SearchSettings} settings
 * @param {Partial<Omit<SearchSettings, 'platform'>>} change
 * @returns {SearchSettings}
 */
export function changeSearchSettings(settings, change) {
  const next = { ...settings, ...change }
  if (next.platform !== YOUTUBE) return fitSearchSettings(next)
  if (change.type === 'shorts') {
    next.duration = ''
  } else if (change.type === 'channel' || change.type === 'playlist') {
    next.time = ''
    next.duration = ''
    next.features = []
  } else if (change.type === 'movie') {
    next.features = next.features.filter(feature => !NOT_ALLOWED_FOR_MOVIES_FEATURES.includes(feature))
  }
  const needsFilteredType = change.time || change.duration || (change.features?.length ?? 0) > 0
  if (needsFilteredType && !YOUTUBE_FILTERED_TYPES.includes(next.type)) next.type = 'all'
  if (change.features?.some(feature => NOT_ALLOWED_FOR_MOVIES_FEATURES.includes(feature))) next.type = 'all'
  return next
}

/**
 * @param {SearchSettings} settings
 * @returns {boolean} whether a search has filters, which the platform itself isn't
 */
export function hasSearchFilters(settings) {
  return settings.prioritize !== 'relevance' || settings.time !== '' || settings.duration !== '' ||
    settings.type !== getSearchTypes(settings.platform)[0] || settings.features.length > 0
}

/**
 * The query of a result page's address.
 * @param {SearchSettings} settings
 */
export function getSearchRouteQuery({ platform, prioritize, time, type, duration, features }) {
  return { prioritize, time, type, duration, features: [...features], platform }
}

/**
 * Reads the settings from the query of a result page's address.
 * @param {Record<string, string | string[] | null | undefined>} query
 * @param {string} [defaultPlatform] for addresses that don't name the platform
 * @returns {SearchSettings}
 */
export function getSearchSettingsFromRouteQuery(query, defaultPlatform = YOUTUBE) {
  const read = (/** @type {string} */ name) => typeof query[name] === 'string' ? { [name]: query[name] } : {}
  const { features } = query
  const settings = /** @type {Partial<SearchSettings>} */ ({
    ...read('prioritize'),
    ...read('time'),
    ...read('type'),
    ...read('duration'),
    // A single feature is a string after a page refresh
    features: typeof features === 'string' ? [features] : (features ?? [])
  })
  const platform = typeof query.platform === 'string' ? query.platform : defaultPlatform
  // Addresses from before other platforms had filters hold YouTube's, whichever platform they name
  const isYouTubeType = settings.type !== undefined && !getSearchTypes(platform).includes(settings.type)
  return fitSearchSettings({ ...settings, platform: isYouTubeType ? YOUTUBE : platform }, platform)
}
