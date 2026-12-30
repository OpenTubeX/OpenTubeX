<template>
  <div class="allPlatformsSearch">
    <FtLoader v-if="state.loading && state.results.length === 0" />
    <template v-else>
      <!-- A platform that fails leaves the results of the others -->
      <FtStatusMessage
        v-for="{ source, error } in failedSources"
        :key="source.id"
        compact
        role="alert"
        v-bind="platformErrorAppearance(error)"
        :message="canPassBrowserCheck(error) ? t('Platforms.Browser Check', { platform: source.name }) : t('Platforms.Load Error', { platform: source.name })"
      >
        <PlatformRetryButton
          :error="error"
          @retry="search.retry(source.id)"
        />
      </FtStatusMessage>
      <PlatformResultList
        :results="visibleResults"
      />
      <!-- Slow platforms add their results after those of the others -->
      <p
        v-if="pendingNames !== '' && !state.loading"
        class="searchStatus"
        role="status"
      >
        {{ t('Search Filters.Still Searching', { platforms: pendingNames }) }}
      </p>
      <FtAutoLoadNextPageWrapper
        v-if="state.hasMore || state.loading"
        :key="autoLoadRevision"
        :loading="state.loading"
        @load-next-page="search.loadMore()"
      />
      <FtStatusMessage
        v-else-if="state.pending.length === 0 && failedSources.length === 0 && visibleResults.length === 0"
        role="status"
        tone="neutral"
        :icon="['fas', 'magnifying-glass']"
        :message="t('Channel.Your search results have returned 0 results')"
      />
      <p
        v-else-if="state.pending.length === 0 && visibleResults.length > 0"
        class="searchStatus"
        role="status"
      >
        {{ t('Search Filters.There are no more results for this search') }}
      </p>
    </template>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, provide, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtAutoLoadNextPageWrapper from '../FtAutoLoadNextPageWrapper.vue'
import FtLoader from '../FtLoader/FtLoader.vue'
import FtStatusMessage from '../FtStatusMessage/FtStatusMessage.vue'
import PlatformResultList from '../PlatformResultList/PlatformResultList.vue'
import PlatformRetryButton from '../PlatformRetryButton/PlatformRetryButton.vue'

import store from '../../store/index'
import { useAutoLoadRevision } from '../../composables/useAutoLoadRevision'
import { useOwnRoute } from '../../composables/useOwnRoute'
import { getLocalMissingVideoMetadata } from '../../helpers/api/local'
import { applyVideoMetadata } from '../../helpers/api/missing-video-metadata'
import { withoutWatchedDiscoveryVideos } from '../../helpers/history'
import { canPassBrowserCheck, platformErrorAppearance } from '../../helpers/platformFetch'
import { withoutLowViewSearchResults } from '../../helpers/search-minimum-views'
import { getSearchSources } from '../../helpers/searchPlatforms'
import { createSearchSources } from '../../helpers/searchSources'
import { platformBadgesKey } from '../../helpers/subscribedBadges'
import { useTabContext } from '../../tabs/TabContext'
import { createMergedSearch } from '../../../platforms/mergedSearch'
import { YOUTUBE } from '../../../searchSettings.js'

const props = defineProps({
  query: {
    type: String,
    required: true
  },
  /** @type {import('vue').PropType<'videos' | 'channels' | 'playlists'>} */
  type: {
    type: String,
    required: true
  }
})

const { t, locale } = useI18n()
const { isTabPresented } = useTabContext()
const isOwnRoute = useOwnRoute()

provide(platformBadgesKey, true)

const availableSources = computed(() => getSearchSources(store.getters, t))
const includedIds = computed(() => availableSources.value.map(({ id }) => id).filter(id => !store.getters.getSearchExcludedSources.includes(id)))
/** The sources the search on screen started with */
const searchedIds = shallowRef([])
// Without those left out or turned off since, such as podcasts together with the RSS feeds
const sources = computed(() => availableSources.value.filter(({ id }) => searchedIds.value.includes(id) && includedIds.value.includes(id)))

/** @type {import('vue').ShallowRef<import('../../../platforms/mergedSearch').MergedSearchState>} */
const state = shallowRef({ results: [], loading: true, pending: [], errors: new Map(), hasMore: false, progress: 0 })
/** What YouTube's results lack and was looked up since, by video ID */
const metadata = shallowRef(new Map())
/** @type {ReturnType<typeof createMergedSearch>} */
let search
/** @type {AbortController | null} */
let controller = null
/** Whether YouTube's results come from the backend used before */
let isOutdated = false

function startSearch() {
  isOutdated = false
  controller?.abort()
  controller = new AbortController()
  const { signal } = controller
  let resultCount = 0
  searchedIds.value = includedIds.value
  metadata.value = new Map()
  search = createMergedSearch({
    sources: createSearchSources(searchedIds.value, props.query, props.type).map(({ id, search }) => ({
      id,
      // Those get no more requests, also when a failed one is tried again
      search: async (continuation, signal) => sources.value.some(source => source.id === id)
        ? await search(continuation, signal)
        : { results: [], continuation: null }
    })),
    signal,
    onChange(next) {
      state.value = next
      // Users of an Invidious instance or Yattee server don't contact YouTube for it
      fillMissingMetadata(next.results.slice(resultCount).flatMap(result => result.kind === 'youtube' && result.local ? [result.data] : []), signal)
      resultCount = next.results.length
    }
  })
  state.value = { results: [], loading: false, pending: [], errors: new Map(), hasMore: false, progress: 0 }
  search.loadMore()
}

/**
 * @param {object[]} videos
 * @param {AbortSignal} signal
 */
async function fillMissingMetadata(videos, signal) {
  if (videos.length === 0) return
  const found = await getLocalMissingVideoMetadata(videos)
  if (found.size > 0 && !signal.aborted) metadata.value = new Map([...metadata.value, ...found])
}

watch(() => JSON.stringify([props.query, props.type, store.getters.getShowFamilyFriendlyOnly]), startSearch, { immediate: true })
// Searches open in other tabs keep their sources, as nobody asked to send them to another one
watch(() => JSON.stringify([includedIds.value, store.getters.getPeerTubeSearchServer]), () => {
  if (isTabPresented?.value !== false) startSearch()
})
// A hidden search drops what it still loads, and starts again once it shows
watch([() => store.getters.getBackendPreference, () => isTabPresented?.value !== false && isOwnRoute()], ([backend, shown], [previousBackend]) => {
  if (backend !== previousBackend && searchedIds.value.includes(YOUTUBE)) {
    controller?.abort()
    isOutdated = true
  }
  if (shown && isOutdated) startSearch()
})
onBeforeUnmount(() => controller?.abort())

/** The settings that hide videos from YouTube's search hide them here too */
const visibleResults = computed(() => {
  const { results } = state.value
  const videos = applyVideoMetadata(results.flatMap(result => result.kind === 'youtube' ? [result.data] : []), metadata.value)
  const shown = new Set(withoutLowViewSearchResults(withoutWatchedDiscoveryVideos(videos, store.getters), store.getters.getSearchMinimumViews))
  let index = 0
  return results.flatMap(result => {
    if (result.kind !== 'youtube') return [result]
    const data = videos[index++]
    if (!shown.has(data)) return []
    return [data === result.data ? result : { ...result, data }]
  })
})

const failedSources = computed(() => sources.value.flatMap(source => state.value.errors.has(source.id)
  ? [{ source, error: state.value.errors.get(source.id) }]
  : []))
const pendingNames = computed(() => new Intl.ListFormat([locale.value, 'en'], { type: 'conjunction' })
  .format(sources.value.filter(({ id }) => state.value.pending.includes(id)).map(({ name }) => name)))

const autoLoadRevision = useAutoLoadRevision(() => state.value.progress)
</script>

<style scoped src="../PlatformSearchResults/PlatformSearchResults.css" />
