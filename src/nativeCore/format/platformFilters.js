// @ts-check
// The filters of live streams and videos that platforms with categories offer.
import { iconName } from './icons.js'
import { locale, t } from './text.js'

/** @param {string} sort */
function sortChoice(sort) {
  switch (sort) {
    case 'viewers_ascending': return { value: sort, label: t('Platforms.Sort.Viewers Ascending'), icon: 'arrow-down-short-wide' }
    case 'started': return { value: sort, label: t('Platforms.Sort.Started'), icon: 'clock' }
    case 'relevance': return { value: sort, label: t('Platforms.Sort.Relevance'), icon: 'thumbs-up' }
    case 'published': return { value: sort, label: t('Platforms.Sort.Published'), icon: 'clock' }
    case 'views': return { value: sort, label: t('Platforms.Sort.Views'), icon: 'arrow-down-wide-short' }
    case 'top_day': return { value: sort, label: t('Platforms.Sort.Top Day'), icon: 'fire' }
    case 'top_week': return { value: sort, label: t('Platforms.Sort.Top Week'), icon: 'fire' }
    case 'top_month': return { value: sort, label: t('Platforms.Sort.Top Month'), icon: 'fire' }
    case 'top_all': return { value: sort, label: t('Platforms.Sort.Top All'), icon: 'fire' }
    default: return { value: sort, label: t('Platforms.Sort.Viewers'), icon: 'arrow-down-wide-short' }
  }
}

/** @param {string} type */
function typeLabel(type) {
  switch (type) {
    case 'archive': return t('Platforms.Video Type.Archive')
    case 'highlight': return t('Platforms.Video Type.Highlight')
    default: return t('Platforms.Video Type.Upload')
  }
}

/** Languages by their names in the app's language, the one for all others last. @param {string[]} codes */
function languageChoices(codes) {
  const names = new Intl.DisplayNames([locale(), 'en'], { type: 'language' })
  const named = codes.filter(code => code !== 'other')
    // ICU doesn't name American Sign Language in every locale.
    .map(code => ({ value: code, label: code === 'ase' ? t('Platforms.American Sign Language') : names.of(code) ?? code }))
    .sort((a, b) => a.label.localeCompare(b.label, locale()))
  return codes.includes('other') ? [...named, { value: 'other', label: t('Platforms.Other Language') }] : named
}

/**
 * The filters that count: only the values that the list takes.
 * @param {any} platform
 * @param {any} options what the list offers, none without filters
 * @param {{ sort?: string, type?: string, languages?: string[], tags?: string[] }} chosen
 */
export function platformFilters(platform, options, { sort, type, languages = [], tags = [] }) {
  if (!options) return {}
  return {
    sort: options.sorts.includes(sort) ? sort : options.defaultSort,
    ...(options.types?.includes(type) ? { type } : {}),
    languages: languages.filter(language => platform.filterLanguages?.includes(language)),
    tags: options.tags ? tags : [],
  }
}

/** @param {any} platform @param {any} options @param {any} filters the result of {@link platformFilters} */
export function describePlatformFilters(platform, options, filters) {
  if (!options) return null
  return {
    sort: filters.sort,
    defaultSort: options.defaultSort,
    sorts: options.sorts.map(sortChoice),
    type: filters.type ?? '',
    types: options.types ? [{ value: '', label: t('Platforms.Video Type.All') }, ...options.types.map((/** @type {string} */ type) => ({ value: type, label: typeLabel(type) }))] : [],
    languages: filters.languages,
    languageChoices: platform.filterLanguages ? languageChoices(platform.filterLanguages) : [],
    allLanguages: t('Platforms.All Languages'),
    tags: filters.tags,
    canSearchTags: options.tags === true && typeof platform.searchStreamTags === 'function',
  }
}

/** @param {string} tab */
export function platformTab(tab) {
  switch (tab) {
    case 'live': return { id: tab, label: t('Global.Live'), icon: iconName(['fas', 'tower-broadcast']) }
    case 'tracks': return { id: tab, label: t('Platforms.Tracks'), icon: iconName(['fas', 'music']) }
    case 'clips': return { id: tab, label: t('Subscriptions.Platforms.Clips'), icon: iconName(['fas', 'film']) }
    case 'playlists': return { id: tab, label: t('Platforms.Playlists'), icon: iconName(['fas', 'list']) }
    default: return { id: tab, label: t('Global.Videos'), icon: iconName(['fas', 'video']) }
  }
}
