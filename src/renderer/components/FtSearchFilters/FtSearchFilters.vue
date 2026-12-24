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
        v-if="platforms.length > 1"
        v-model="platform"
        :title="t('Subscriptions.Platforms.Platform')"
        :labels="platforms.map(value => getSearchPlatformName(value, t))"
        :values="platforms"
        :icons="platforms.map(getSearchPlatformIcon)"
        class="searchFilterGroup"
      />
      <FtFilterChips
        v-if="platform === ALL_PLATFORMS"
        v-model="includedSources"
        multiple
        :title="t('Search Filters.Included Platforms')"
        :labels="sources.map(source => source.name)"
        :values="sources.map(source => source.id)"
        :icons="sources.map(source => source.icon)"
        class="searchFilterGroup"
      />
      <FtFilterChips
        v-if="types.length > 1"
        v-model="type"
        :title="t('Search Filters.Type.Type')"
        :labels="types.map(value => labels.type[value])"
        :values="types"
        :icons="types.map(value => SEARCH_TYPE_ICONS[value])"
        class="searchFilterGroup"
      />
      <FtFilterChips
        v-if="filters.durations.length > 0"
        v-model="duration"
        :title="t('Search Filters.Duration.Duration')"
        :labels="durationLabels"
        :values="['', ...filters.durations]"
        class="searchFilterGroup"
      />
      <FtFilterChips
        v-if="filters.times"
        v-model="time"
        :title="t('Search Filters.Time.Time')"
        :labels="[t('Search Filters.Time.Any Time'), ...SEARCH_TIMES.map(value => labels.time[value])]"
        :values="['', ...SEARCH_TIMES]"
        class="searchFilterGroup"
      />
      <FtFilterChips
        v-if="filters.features && supportsFeatureFilters"
        v-model="features"
        multiple
        :title="t('Search Filters.Features.Features')"
        :labels="FEATURE_VALUES.map(value => labels.features[value])"
        :values="FEATURE_VALUES"
        :icons="FEATURE_ICONS"
        class="searchFilterGroup"
      />
      <FtFilterChips
        v-if="filters.sorts.length > 1"
        v-model="prioritize"
        :title="t('Search Filters.Prioritize.Prioritize')"
        :labels="filters.sorts.map(value => labels.prioritize[value])"
        :values="filters.sorts"
        :icons="filters.sorts.map(value => PRIORITIZE_ICONS[value])"
        class="searchFilterGroup"
      />
    </div>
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
  hasSearchFilters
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

const prioritize = filterModel('prioritize')
const time = filterModel('time')
const type = filterModel('type')
const duration = filterModel('duration')
const features = filterModel('features')

const platforms = computed(() => getSearchPlatforms(store.getters.getDisabledPlatforms))
const platform = computed({
  get: () => settings.value.platform,
  set: value => {
    save(fitSearchSettings(settings.value, value))
    store.commit('setLastSearchPlatform', value)
  }
})

const types = computed(() => getSearchTypes(platform.value))
const filters = computed(() => getSearchFilters(platform.value, type.value))
const durationLabels = computed(() => [
  t('Search Filters.Duration.All Durations'),
  ...filters.value.durations.map(value => getSearchDurationLabel(value, t, locale.value))
])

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

function hideSearchFilters() {
  store.dispatch('hideSearchFilters')
}

function clearFilters() {
  save(defaultSearchSettings(platform.value))
}
</script>

<style scoped src="./FtSearchFilters.css" />
