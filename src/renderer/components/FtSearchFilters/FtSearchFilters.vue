<template>
  <FtPrompt
    theme="slim"
    fixed-layout
    card-class="searchFiltersCard"
    initial-focus=".filterChipInput:checked"
    @click="hideSearchFilters"
  >
    <template #label="{ labelId }">
      <h2
        :id="labelId"
        class="center"
      >
        {{ t('Search Filters.Search Filters') }}
      </h2>
    </template>

    <div class="filterGroups">
      <FtFilterChips
        v-for="group in groups"
        :key="group.name"
        v-model="models[group.name].value"
        :multiple="group.multiple"
        :title="group.title"
        :labels="group.labels"
        :values="group.values"
        :icons="group.icons"
        class="searchFilterGroup"
      />
    </div>
    <!-- YouTube takes the most filters. Room for them on every platform keeps
         the dialog in place when the platform changes. -->
    <template
      v-if="platform !== YOUTUBE"
      #reserve
    >
      <div class="filterGroups">
        <FtFilterChips
          v-for="group in getFilterGroups(YOUTUBE, YOUTUBE_DEFAULTS.type)"
          :key="group.name"
          :model-value="YOUTUBE_DEFAULTS[group.name]"
          :multiple="group.multiple"
          :title="group.title"
          :labels="group.labels"
          :values="group.values"
          :icons="group.icons"
        />
      </div>
    </template>
    <template #footer>
      <FtButtonGroup>
        <FtButton
          class="resetFiltersButton"
          :label="t('Search Filters.Clear Filters')"
          :icon="['fas', 'arrow-rotate-left']"
          :disabled="!hasSearchFilters(settings)"
          @click="clearFilters"
        />
        <FtButton
          :label="t('Close')"
          :icon="['fas', 'xmark']"
          background-color="null"
          text-color="null"
          @click="hideSearchFilters"
        />
      </FtButtonGroup>
    </template>
  </FtPrompt>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import FtFilterChips from '../FtFilterChips/FtFilterChips.vue'
import FtPrompt from '../FtPrompt/FtPrompt.vue'
import FtButton from '../FtButton/FtButton.vue'
import FtButtonGroup from '../FtButtonGroup/FtButtonGroup.vue'

import store from '../../store/index'
import { getSearchDurationLabel, getSearchFilterLabels, SEARCH_TYPE_ICONS } from '../../helpers/searchFilterLabels'
import { getSearchPlatformIcon, getSearchPlatformName, getSearchPlatforms, getSearchSources } from '../../helpers/searchPlatforms'
import { getSearchFilterTabId } from '../../../search-history'
import {
  ALL_PLATFORMS,
  changeSearchSettings,
  defaultSearchSettings,
  fitSearchSettings,
  getSearchFilters,
  getSearchTypes,
  hasSearchFilters,
  YOUTUBE
} from '../../../searchSettings.js'
import { SEARCH_TIMES } from '../../../platforms/searchFilters.js'

const { t, locale } = useI18n()
const tabId = getSearchFilterTabId(store.getters.getPresentedTabId)

const FEATURE_VALUES = [
  'live',
  '4k',
  'hd',
  'subtitles',
  'creative_commons',
  '360',
  'vr180',
  '3d',
  'hdr',
  'location',
]

const FEATURE_ICONS = [
  ['fas', 'tower-broadcast'],
  ['fas', '4k'],
  ['fas', 'hd'],
  ['fas', 'closed-captioning'],
  ['fas', 'creative-commons'],
  ['fas', '360'],
  ['fas', 'vr180'],
  ['fas', '3d'],
  ['fas', 'hdr'],
  ['fas', 'location-dot']
]

const YOUTUBE_DEFAULTS = defaultSearchSettings(YOUTUBE)

const PRIORITIZE_ICONS = {
  relevance: ['fas', 'bullseye'],
  popularity: ['fas', 'fire'],
  date: ['fas', 'clock']
}

const labels = computed(() => getSearchFilterLabels(t))

/** @type {import('vue').ComputedRef<import('../../../searchSettings.js').SearchSettings>} */
const settings = computed(() => store.getters.getSearchSettings(tabId))

/** @param {import('../../../searchSettings.js').SearchSettings} value */
function save(value) {
  store.commit('setSearchSettings', { tabId, value })
}

/** @param {'prioritize' | 'time' | 'type' | 'duration' | 'features'} name */
function filterModel(name) {
  return computed({
    get: () => settings.value[name],
    set: value => save(changeSearchSettings(settings.value, { [name]: value }))
  })
}

const platforms = computed(() => getSearchPlatforms(store.getters.getDisabledPlatforms))
const platform = computed({
  get: () => settings.value.platform,
  set: value => {
    save(fitSearchSettings(settings.value, value))
    store.commit('setLastSearchPlatform', value)
  }
})

// Yattee servers ignore the feature filters
const supportsFeatureFilters = computed(() => store.getters.getBackendPreference !== 'yattee')

/** What a search of all platforms can include */
const sources = computed(() => getSearchSources(store.getters, t))
const includedSources = computed({
  get: () => sources.value.map(({ id }) => id).filter(id => !store.getters.getSearchExcludedSources.includes(id)),
  // Sources that aren't offered now, such as platforms the user turned off, stay excluded
  set: included => store.dispatch('updateSearchExcludedSources', [
    ...store.getters.getSearchExcludedSources.filter(id => !sources.value.some(source => source.id === id)),
    ...sources.value.map(({ id }) => id).filter(id => !included.includes(id))
  ])
})

const models = {
  platform,
  type: filterModel('type'),
  includedSources,
  duration: filterModel('duration'),
  time: filterModel('time'),
  prioritize: filterModel('prioritize'),
  features: filterModel('features')
}

/**
 * The filters to show for a platform and type. The ones that fewer platforms
 * take come later, so that the others keep their place when the platform changes.
 * @param {string} platform
 * @param {string} type
 * @returns {{ name: keyof typeof models, title: string, values: readonly string[], labels: string[], icons?: string[][], multiple?: boolean }[]}
 */
function getFilterGroups(platform, type) {
  const types = getSearchTypes(platform)
  const { durations, times, sorts, features } = getSearchFilters(platform, type)
  const groups = []
  if (platforms.value.length > 1) {
    groups.push({
      name: 'platform',
      title: t('Subscriptions.Platforms.Platform'),
      values: platforms.value,
      labels: platforms.value.map(value => getSearchPlatformName(value, t)),
      icons: platforms.value.map(getSearchPlatformIcon)
    })
  }
  if (types.length > 1) {
    groups.push({
      name: 'type',
      title: t('Search Filters.Type.Type'),
      values: types,
      labels: types.map(value => labels.value.type[value]),
      icons: types.map(value => SEARCH_TYPE_ICONS[value])
    })
  }
  if (platform === ALL_PLATFORMS) {
    groups.push({
      name: 'includedSources',
      multiple: true,
      title: t('Search Filters.Included Platforms'),
      values: sources.value.map(source => source.id),
      labels: sources.value.map(source => source.name),
      icons: sources.value.map(source => source.icon)
    })
  }
  if (durations.length > 0) {
    groups.push({
      name: 'duration',
      title: t('Search Filters.Duration.Duration'),
      values: ['', ...durations],
      labels: [t('Search Filters.Duration.All Durations'), ...durations.map(value => getSearchDurationLabel(value, t, locale.value))]
    })
  }
  if (times) {
    groups.push({
      name: 'time',
      title: t('Search Filters.Time.Time'),
      values: ['', ...SEARCH_TIMES],
      labels: [t('Search Filters.Time.Any Time'), ...SEARCH_TIMES.map(value => labels.value.time[value])]
    })
  }
  if (sorts.length > 1) {
    groups.push({
      name: 'prioritize',
      title: t('Search Filters.Prioritize.Prioritize'),
      values: sorts,
      labels: sorts.map(value => labels.value.prioritize[value]),
      icons: sorts.map(value => PRIORITIZE_ICONS[value])
    })
  }
  if (features && supportsFeatureFilters.value) {
    groups.push({
      name: 'features',
      multiple: true,
      title: t('Search Filters.Features.Features'),
      values: FEATURE_VALUES,
      labels: FEATURE_VALUES.map(value => labels.value.features[value]),
      icons: FEATURE_ICONS
    })
  }
  return groups
}

const groups = computed(() => getFilterGroups(settings.value.platform, settings.value.type))

function hideSearchFilters() {
  store.dispatch('hideSearchFilters')
}

function clearFilters() {
  save(defaultSearchSettings(platform.value))
}
</script>

<style scoped src="./FtSearchFilters.css" />
