// @ts-check
// The filters of a search and its results. The search field is part of shell/search.js.
import store from '../../renderer/store/index'
import {
  ALL_PLATFORMS,
  changeSearchSettings,
  defaultSearchSettings,
  fitSearchSettings,
  getSearchFilters,
  getSearchRouteQuery,
  getSearchSettingsFromRouteQuery,
  getSearchTypes,
  hasSearchFilters,
  YOUTUBE,
} from '../../searchSettings.js'
import { SEARCH_TIMES } from '../../platforms/searchFilters'
import { getActiveSearchFilters, getSearchDurationLabel, getSearchFilterLabels, SEARCH_TYPE_ICONS } from '../../renderer/helpers/searchFilterLabels'
import { getSearchPlatformIcon, getSearchPlatformName, getSearchPlatforms, getSearchSources } from '../../renderer/helpers/searchPlatforms'
import { decode } from '../../renderer/helpers/unloadedTabTitles'
import { iconName } from '../format/icons.js'
import { routeText } from '../format/routes.js'
import { locale, t } from '../format/text.js'
import { createEverywhereSearch, createPlatformSearch } from '../pages/platformSearch.js'
import { definePage } from '../pages/registry.js'
import { createYouTubeSearch } from '../pages/youTubeSearch.js'

const FEATURES = /** @type {const} */ ([
  ['live', 'tower-broadcast'], ['4k', '4k'], ['hd', 'hd'], ['subtitles', 'closed-captioning'], ['creative_commons', 'creative-commons'],
  ['360', '360'], ['vr180', 'vr180'], ['3d', '3d'], ['hdr', 'hdr'], ['location', 'location-dot'],
])
/** @type {Record<string, string>} */
const SORT_ICONS = { relevance: 'bullseye', popularity: 'fire', date: 'clock' }

/** The query of a route text, with repeated names as lists. @param {string} route */
function routeQuery(route) {
  /** @type {Record<string, string | string[]>} */
  const query = {}
  for (const [name, value] of new URLSearchParams(route.split('?')[1]?.split('#')[0] ?? '')) {
    const before = query[name]
    query[name] = before === undefined ? value : Array.isArray(before) ? [...before, value] : [before, value]
  }
  return query
}

/** The search that a route shows. @param {string} route such as `/search/cats?platform=youtube` */
function searchOfRoute(route) {
  const query = routeQuery(route)
  return {
    query: decode(route.split('?')[0].split('/').filter(Boolean)[1] ?? '').trim(),
    settings: getSearchSettingsFromRouteQuery(query, store.getters.getLastSearchPlatform),
    spellCorrection: query.spellCorrection !== 'false',
  }
}

const settingsOf = (/** @type {string} */ tab) => store.getters.getSearchSettings(tab)
/** @param {string} tab @param {any} value */
const saveSettings = (tab, value) => store.commit('setSearchSettings', { tabId: tab, value })

const resultsPage = definePage({
  name: 'search',
  // An address that names the same search in other words is still the same page.
  identity: (/** @type {any} */ { route }) => searchOfRoute(route),
  create(/** @type {{ page: string, route: string, tab: string, incognito?: boolean }} */ { route, tab, incognito = false }, page) {
    const { query, settings, spellCorrection } = searchOfRoute(route)
    const listId = `${page.id}/results`
    // The tab's filter button and next search go on from the search on screen.
    saveSettings(tab, settings)
    if (store.getters.getRememberSearchHistory && !incognito) {
      store.dispatch('updateSearchHistoryEntry', { query, lastUpdatedAt: Date.now(), searchSettings: { ...settings, features: [...settings.features] } })
    }
    const { platform } = settings
    const results = /** @type {any} */ (platform === YOUTUBE
      ? createYouTubeSearch({ query, settings, spellCorrection, incognito }, listId, page.shown)
      : platform === ALL_PLATFORMS
        ? createEverywhereSearch({ query, type: settings.type, incognito }, listId, page.shown)
        : createPlatformSearch({ platform, query, type: settings.type, filters: settings, incognito }, listId))
    /** @param {string} text @param {boolean} corrected @param {any} [filters] */
    const routeTo = (text, corrected, filters = settings) => routeText({
      path: `/search/${encodeURIComponent(text)}`,
      query: { ...getSearchRouteQuery(filters), ...(corrected ? {} : { spellCorrection: 'false' }) },
    })
    /** The search without one of its filters. @param {{ name: string, value: string }} filter */
    const routeWithout = ({ name, value }) => routeTo(query, spellCorrection, fitSearchSettings({
      ...settings,
      [name]: name === 'features'
        ? settings.features.filter((/** @type {string} */ feature) => feature !== value)
        : /** @type {any} */ (defaultSearchSettings(platform))[name],
    }))
    return {
      state() {
        const platforms = getSearchPlatforms(store.getters.getDisabledPlatforms)
        const { correction, ...state } = results.state()
        return {
          query,
          platform,
          platforms: platforms.length > 1
            ? platforms.map(value => ({
                value,
                label: getSearchPlatformName(value, t),
                icon: iconName(getSearchPlatformIcon(value)),
                route: routeText({ path: `/search/${encodeURIComponent(query)}`, query: getSearchRouteQuery(fitSearchSettings(settings, value)) }),
              }))
            : [],
          hasFilters: hasSearchFilters(settings),
          activeFilters: getActiveSearchFilters(settings, getSearchFilterLabels(t), t, locale())
            .map(filter => ({ label: filter.label, route: routeWithout(filter) })),
          ...state,
          correction: correction && {
            ...correction,
            route: routeTo(correction.query, true),
            originalRoute: correction.originalQuery ? routeTo(correction.originalQuery, false) : undefined,
          },
        }
      },
      update() { saveSettings(tab, settings) },
      retry: results.retry,
      retryWith: results.retryWith,
    }
  },
})

/** The filters that fit the platform and type. Those of fewer platforms come later, so the others keep their place. @param {any} settings */
function filterGroups(settings) {
  const { getters } = store
  const { platform, type } = settings
  const labels = /** @type {any} */ (getSearchFilterLabels(t))
  const platforms = getSearchPlatforms(getters.getDisabledPlatforms)
  const types = getSearchTypes(platform)
  const { durations, times, sorts, features } = /** @type {any} */ (getSearchFilters(platform, type))
  const sources = getSearchSources(getters, t)
  return [
    platforms.length > 1 && {
      name: 'platform',
      title: t('Subscriptions.Platforms.Platform'),
      values: [platform],
      options: platforms.map(value => ({ value, label: getSearchPlatformName(value, t), icon: iconName(getSearchPlatformIcon(value)) })),
    },
    types.length > 1 && {
      name: 'type',
      title: t('Search Filters.Type.Type'),
      values: [type],
      options: types.map(value => ({ value, label: labels.type[value], icon: iconName(/** @type {any} */ (SEARCH_TYPE_ICONS)[value]) })),
    },
    platform === ALL_PLATFORMS && {
      name: 'includedSources',
      multiple: true,
      title: t('Search Filters.Included Platforms'),
      values: sources.map(({ id }) => id).filter(id => !getters.getSearchExcludedSources.includes(id)),
      options: sources.map(({ id, name, icon }) => ({ value: id, label: name, icon: iconName(icon) })),
    },
    durations.length > 0 && {
      name: 'duration',
      title: t('Search Filters.Duration.Duration'),
      values: [settings.duration],
      options: [{ value: '', label: t('Search Filters.Duration.All Durations') }, ...durations.map((/** @type {string} */ value) => ({ value, label: getSearchDurationLabel(value, t, locale()) }))],
    },
    times && {
      name: 'time',
      title: t('Search Filters.Time.Time'),
      values: [settings.time],
      options: [{ value: '', label: t('Search Filters.Time.Any Time') }, ...SEARCH_TIMES.map(value => ({ value, label: labels.time[value] }))],
    },
    sorts.length > 1 && {
      name: 'prioritize',
      title: t('Search Filters.Prioritize.Prioritize'),
      values: [settings.prioritize],
      options: sorts.map((/** @type {string} */ value) => ({ value, label: labels.prioritize[value], icon: SORT_ICONS[value] })),
    },
    // Yattee servers ignore the feature filters.
    features && getters.getBackendPreference !== 'yattee' && {
      name: 'features',
      multiple: true,
      title: t('Search Filters.Features.Features'),
      values: settings.features,
      options: FEATURES.map(([value, icon]) => ({ value, label: labels.features[value], icon })),
    },
  ].filter(Boolean)
}

export const searchSlices = {
  /** @see createYouTubeSearch */
  'search.page': resultsPage.slice,
  /** @param {{ tab: string }} input */
  'search.filters': ({ tab }) => ({ groups: filterGroups(settingsOf(tab)), canClear: hasSearchFilters(settingsOf(tab)) }),
}

export const searchApi = {
  /**
   * Changes a filter of the tab's next search. `values` are all chosen ones of a filter that takes several.
   * @param {{ tab: string, name: string, values: string[] }} input
   */
  'search.setFilter': async ({ tab, name, values }) => {
    const settings = settingsOf(tab)
    if (name === 'platform') {
      saveSettings(tab, fitSearchSettings(settings, values[0]))
      store.commit('setLastSearchPlatform', values[0])
    } else if (name === 'includedSources') {
      const offered = getSearchSources(store.getters, t).map(({ id }) => id)
      // Sources that are not offered now, such as platforms the user turned off, stay excluded.
      await store.dispatch('updateSearchExcludedSources', [
        ...store.getters.getSearchExcludedSources.filter((/** @type {string} */ id) => !offered.includes(id)),
        ...offered.filter(id => !values.includes(id)),
      ])
    } else {
      saveSettings(tab, changeSearchSettings(settings, { [name]: name === 'features' ? values : values[0] }))
    }
  },
  /** @param {{ tab: string }} input */
  'search.clearFilters': ({ tab }) => saveSettings(tab, defaultSearchSettings(settingsOf(tab).platform)),
  /** @param {{ platform: string }} input */
  'search.rememberPlatform': ({ platform }) => store.commit('setLastSearchPlatform', platform),
  /** Searches again after a failure. @param {{ page: string, source?: string }} input */
  'search.retry': input => resultsPage.get(input).retry(input.source),
  /** Searches as a signed-in user. @param {{ page: string, method: 'account' | 'cookies' }} input */
  'search.retryWith': input => resultsPage.get(input).retryWith?.(input.method),
}
