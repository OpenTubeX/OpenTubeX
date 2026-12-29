import { searchDurationMinutes } from '../../platforms/searchFilters.js'
import { getSearchTypes } from '../../searchSettings.js'

/**
 * The names of the search filters of YouTube and the other platforms, by their
 * values, which the filters dialog and the search history show.
 * @param {(key: string) => string} t
 */
export function getSearchFilterLabels(t) {
  return {
    prioritize: {
      relevance: t('Search Filters.Prioritize.Most Relevant'),
      popularity: t('Search Filters.Prioritize.Popularity'),
      date: t('Search Filters.Prioritize.Newest'),
    },
    time: {
      today: t('Search Filters.Time.Today'),
      week: t('Search Filters.Time.This Week'),
      month: t('Search Filters.Time.This Month'),
      year: t('Search Filters.Time.This Year'),
    },
    type: {
      all: t('Search Filters.Type.All Types'),
      video: t('Search Filters.Type.Videos'),
      shorts: t('Global.Shorts'),
      channel: t('Search Filters.Type.Channels'),
      playlist: t('Playlists'),
      movie: t('Search Filters.Type.Movies'),
      videos: t('Search Filters.Type.Videos'),
      tracks: t('Platforms.Tracks'),
      channels: t('Search Filters.Type.Channels'),
      playlists: t('Platforms.Playlists'),
      categories: t('Platforms.Categories'),
    },
    features: {
      live: t('Search Filters.Features.Live'),
      '4k': t('Search Filters.Features.4K'),
      hd: t('Search Filters.Features.HD'),
      subtitles: t('Search Filters.Features.Subtitles'),
      creative_commons: t('Search Filters.Features.Creative Commons'),
      360: t('Search Filters.Features.360 Video'),
      vr180: t('Search Filters.Features.VR180'),
      '3d': t('Search Filters.Features.3D'),
      hdr: t('Search Filters.Features.HDR'),
      location: t('Search Filters.Features.Location'),
    },
  }
}

/**
 * The name of a length filter. Those of platforms with their own lengths are
 * named by their minutes, such as "2–10 minutes".
 * @param {string} duration
 * @param {(key: string) => string} t
 * @param {string} locale
 * @returns {string}
 */
export function getSearchDurationLabel(duration, t, locale) {
  switch (duration) {
    case 'under_three_mins': return t('Search Filters.Duration.< 3 minutes')
    case 'three_to_twenty_mins': return t('Search Filters.Duration.3 - 20 minutes')
    case 'over_twenty_mins': return t('Search Filters.Duration.> 20 minutes')
  }
  const minutes = searchDurationMinutes(duration)
  if (!minutes) return duration
  const format = new Intl.NumberFormat([locale, 'en'], { style: 'unit', unit: 'minute', unitDisplay: 'long' })
  if (minutes.min === undefined) return `< ${format.format(minutes.max)}`
  return minutes.max === undefined ? `> ${format.format(minutes.min)}` : format.formatRange(minutes.min, minutes.max)
}

/**
 * The filters that a search has, which its platform isn't, with their names.
 * @param {import('../../searchSettings.js').SearchSettings} settings
 * @param {ReturnType<typeof getSearchFilterLabels>} labels
 * @param {(key: string) => string} t
 * @param {string} locale
 * @returns {{ name: 'prioritize' | 'time' | 'type' | 'duration' | 'features', value: string, label: string }[]}
 */
export function getActiveSearchFilters({ platform, prioritize, time, type, duration, features }, labels, t, locale) {
  return [
    { name: 'prioritize', value: prioritize, label: prioritize !== 'relevance' && labels.prioritize[prioritize] },
    { name: 'time', value: time, label: labels.time[time] },
    { name: 'type', value: type, label: type !== getSearchTypes(platform)[0] && labels.type[type] },
    { name: 'duration', value: duration, label: duration !== '' && getSearchDurationLabel(duration, t, locale) },
    ...features.map(feature => ({ name: 'features', value: feature, label: labels.features[feature] ?? feature })),
  ].filter(({ label }) => label)
}

export const SEARCH_TYPE_ICONS = {
  all: ['fas', 'layer-group'],
  video: ['fas', 'video'],
  shorts: ['fas', 'smartphone'],
  channel: ['fas', 'circle-user'],
  playlist: ['fas', 'list'],
  movie: ['fas', 'film'],
  videos: ['fas', 'video'],
  tracks: ['fas', 'music'],
  channels: ['fas', 'circle-user'],
  playlists: ['fas', 'list'],
  categories: ['fas', 'shapes'],
}
