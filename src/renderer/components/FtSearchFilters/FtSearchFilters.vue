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
        {{ title }}
      </h2>
    </template>

    <div class="filterGroups">
      <FtFilterChips
        v-model="typeValue"
        :title="$t('Search Filters.Type.Type')"
        :labels="typeLabels"
        :values="TYPE_VALUES"
        :icons="TYPE_ICONS"
        class="searchFilterGroup"
      />
      <FtFilterChips
        v-model="durationValue"
        :title="$t('Search Filters.Duration.Duration')"
        :labels="durationLabels"
        :values="DURATION_VALUES"
        class="searchFilterGroup"
      />
      <FtFilterChips
        v-model="timeValue"
        :title="$t('Search Filters.Time.Time')"
        :labels="timeLabels"
        :values="TIME_VALUES"
        class="searchFilterGroup"
      />
      <FtFilterChips
        v-if="supportsFeatureFilters"
        v-model="featuresValue"
        multiple
        :title="$t('Search Filters.Features.Features')"
        :labels="featureLabels"
        :values="FEATURE_VALUES"
        :icons="FEATURE_ICONS"
        class="searchFilterGroup"
      />
      <FtFilterChips
        v-model="prioritizeValue"
        :title="$t('Search Filters.Prioritize.Prioritize')"
        :labels="prioritizeLabels"
        :values="PRIORITIZE_VALUES"
        :icons="PRIORITIZE_ICONS"
        class="searchFilterGroup"
      />
    </div>
    <template #footer>
      <FtButtonGroup>
        <FtButton
          class="resetFiltersButton"
          :label="$t('Search Filters.Clear Filters')"
          :icon="['fas', 'arrow-rotate-left']"
          :disabled="!searchFilterValueChanged"
          @click="clearFilters"
        />
        <FtButton
          :label="$t('Close')"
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
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtFilterChips from '../FtFilterChips/FtFilterChips.vue'
import FtPrompt from '../FtPrompt/FtPrompt.vue'
import FtButton from '../FtButton/FtButton.vue'
import FtButtonGroup from '../FtButtonGroup/FtButtonGroup.vue'

import store from '../../store/index'
import { getSearchFilterTabId } from '../../../search-history'

const { t } = useI18n()
const tabId = getSearchFilterTabId(store.getters.getPresentedTabId)

const PRIORITIZE_VALUES = [
  'relevance',
  'popularity'
]

const TIME_VALUES = [
  '',
  'today',
  'week',
  'month',
  'year'
]

const TYPE_VALUES = [
  'all',
  'video',
  'shorts',
  'channel',
  'playlist',
  'movie'
]

const DURATION_VALUES = [
  '',
  'under_three_mins',
  'three_to_twenty_mins',
  'over_twenty_mins'
]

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

const TYPE_ICONS = [
  ['fas', 'layer-group'],
  ['fas', 'video'],
  ['fas', 'smartphone'],
  ['fas', 'circle-user'],
  ['fas', 'list'],
  ['fas', 'film']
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

const PRIORITIZE_ICONS = [
  ['fas', 'bullseye'],
  ['fas', 'fire']
]

const NOT_ALLOWED_FOR_MOVIES_FEATURES = [
  'live',
  'subtitles',
  '3d',
  'creative_commons'
]

const title = computed(() => t('Search Filters.Search Filters'))

const prioritizeLabels = computed(() => [
  t('Search Filters.Prioritize.Most Relevant'),
  t('Search Filters.Prioritize.Popularity')
])

const timeLabels = computed(() => [
  t('Search Filters.Time.Any Time'),
  t('Search Filters.Time.Today'),
  t('Search Filters.Time.This Week'),
  t('Search Filters.Time.This Month'),
  t('Search Filters.Time.This Year')
])

const typeLabels = computed(() => [
  t('Search Filters.Type.All Types'),
  t('Search Filters.Type.Videos'),
  t('Global.Shorts'),
  t('Search Filters.Type.Channels'),
  t('Playlists'),
  t('Search Filters.Type.Movies')
])

const durationLabels = computed(() => [
  t('Search Filters.Duration.All Durations'),
  t('Search Filters.Duration.< 3 minutes'),
  t('Search Filters.Duration.3 - 20 minutes'),
  t('Search Filters.Duration.> 20 minutes')
])

const featureLabels = computed(() => [
  t('Search Filters.Features.Live'),
  t('Search Filters.Features.4K'),
  t('Search Filters.Features.HD'),
  t('Search Filters.Features.Subtitles'),
  t('Search Filters.Features.Creative Commons'),
  t('Search Filters.Features.360 Video'),
  t('Search Filters.Features.VR180'),
  t('Search Filters.Features.3D'),
  t('Search Filters.Features.HDR'),
  t('Search Filters.Features.Location'),
])

const searchSettings = store.getters.getSearchSettings(tabId)

// Yattee servers ignore the feature filters
const supportsFeatureFilters = computed(() => store.getters.getBackendPreference !== 'yattee')

/** @type {import('vue').Ref<'relevance' | 'popularity'>} */
const prioritizeValue = ref(searchSettings.prioritize)

watch(prioritizeValue, (value) => {
  store.commit('setSearchPrioritize', { tabId, value })
})

/** @type {import('vue').Ref<'' | 'today' | 'week' | 'month' | 'year'>} */
const timeValue = ref(searchSettings.time)

watch(timeValue, (value) => {
  if (timeValue.value !== '' && !isVideoOrMovieOrAll(typeValue.value)) {
    typeValue.value = 'all'
  }

  store.commit('setSearchTime', { tabId, value })
})

/** @type {import('vue').Ref<'all' | 'video' | 'shorts' | 'channel' | 'playlist' | 'movie'>} */
const typeValue = ref(searchSettings.type)

watch(typeValue, (value) => {
  if (value === 'shorts') {
    durationValue.value = ''
  } else if (value === 'channel' || value === 'playlist') {
    timeValue.value = ''
    durationValue.value = ''
    if (featuresValue.value.length > 0) {
      featuresValue.value = []
    }
  } else if (value === 'movie') {
    if (featuresValue.value.length > 0) {
      featuresValue.value = featuresValue.value.filter(e => !NOT_ALLOWED_FOR_MOVIES_FEATURES.includes(e))
    }
  }

  store.commit('setSearchType', { tabId, value })
})

/** @type {import('vue').Ref<'' | 'under_three_mins' | 'three_to_twenty_mins' | 'over_twenty_mins'>} */
const durationValue = ref(searchSettings.duration)

watch(durationValue, (value) => {
  if (value !== '' && !isVideoOrMovieOrAll(typeValue.value)) {
    typeValue.value = 'all'
  }

  store.commit('setSearchDuration', { tabId, value })
})

/** @type {import('vue').Ref<('hd' | 'subtitles' | 'creative_commons' | '3d' | 'live' | '4k' | '360' | 'location' | 'hdr' | 'vr180')[]>} */
const featuresValue = ref([...searchSettings.features])

watch(featuresValue, (values) => {
  if (values.length > 0 && (!isVideoOrMovieOrAll(typeValue.value) || NOT_ALLOWED_FOR_MOVIES_FEATURES.some(item => values.includes(item)))) {
    typeValue.value = 'all'
  }

  store.commit('setSearchFeatures', { tabId, value: [...values] })
}, { deep: true })

const searchFilterValueChanged = computed(() => {
  return prioritizeValue.value !== PRIORITIZE_VALUES[0] ||
    timeValue.value !== TIME_VALUES[0] ||
    typeValue.value !== TYPE_VALUES[0] ||
    durationValue.value !== DURATION_VALUES[0] ||
    featuresValue.value.length > 0
})

watch(searchFilterValueChanged, (value) => {
  store.commit('setSearchFilterValueChanged', { tabId, value })
})

function hideSearchFilters() {
  store.dispatch('hideSearchFilters')
}

/**
 * @param {'all' | 'video' | 'channel' | 'playlist' | 'movie'} type
 */
function isVideoOrMovieOrAll(type) {
  return type === 'video' || type === 'movie' || type === 'all'
}

function clearFilters() {
  prioritizeValue.value = PRIORITIZE_VALUES[0]
  timeValue.value = TIME_VALUES[0]
  typeValue.value = TYPE_VALUES[0]
  durationValue.value = DURATION_VALUES[0]
  featuresValue.value = []
}

</script>

<style scoped src="./FtSearchFilters.css" />
