<template>
  <div class="platformSearch">
    <FtLoader v-if="loading && results.length === 0" />
    <template v-else>
      <FtStatusMessage
        v-if="error"
        role="alert"
        :compact="results.length > 0"
        v-bind="platformErrorAppearance(error.cause)"
        :message="canPassBrowserCheck(error.cause) ? t('Platforms.Browser Check', { platform: platform.name }) : t('Platforms.Load Error', { platform: platform.name })"
      >
        <!-- Later pages try again with their next page button, unless a check fails them -->
        <PlatformRetryButton
          v-if="results.length === 0 || canPassBrowserCheck(error.cause)"
          :error="error.cause"
          variant="filled"
          theme="primary"
          @retry="search(error.more)"
        />
      </FtStatusMessage>
      <PlatformResultList
        appear
        :results="results"
      />
      <!-- After a failed page, the button tries again -->
      <FtAutoLoadNextPageWrapper
        v-if="continuation !== null"
        :key="`${searchKey}:${autoLoadRevision}`"
        :loading="loading"
        :paused="error !== null"
        @load-next-page="loadMore"
      >
        <div
          class="getNextPage"
          role="button"
          tabindex="0"
          @click="loadMore"
          @keydown.enter.space.prevent="loadMore"
        >
          <FtIcon :icon="['fas', 'magnifying-glass']" /> {{ t('Search Filters.Fetch more results') }}
        </div>
      </FtAutoLoadNextPageWrapper>
      <p
        v-else-if="error === null"
        class="searchStatus"
        role="status"
      >
        {{ t('Search Filters.There are no more results for this search') }}
      </p>
    </template>
  </div>
</template>

<script setup>
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { FtIcon } from '@opentubex/icons'

import FtAutoLoadNextPageWrapper from '../FtAutoLoadNextPageWrapper.vue'
import FtStatusMessage from '../FtStatusMessage/FtStatusMessage.vue'
import FtLoader from '../FtLoader/FtLoader.vue'
import PlatformResultList from '../PlatformResultList/PlatformResultList.vue'
import PlatformRetryButton from '../PlatformRetryButton/PlatformRetryButton.vue'

import store from '../../store/index'
import { canPassBrowserCheck, getPlatformFetch, platformErrorAppearance } from '../../helpers/platformFetch'
import { useAutoLoadRevision } from '../../composables/useAutoLoadRevision'
import { appendPlatformResults } from '../../../platforms/results'

const props = defineProps({
  /** @type {import('vue').PropType<import('../../../platforms/types').Platform>} */
  platform: {
    type: Object,
    required: true
  },
  query: {
    type: String,
    required: true
  },
  /** @type {import('vue').PropType<import('../../../platforms/types').PlatformSearchType>} */
  type: {
    type: String,
    required: true
  },
  /**
   * The filters that the platform takes for the type
   * @type {import('vue').PropType<Pick<import('../../../searchSettings').SearchSettings, 'prioritize' | 'time' | 'duration'>>}
   */
  filters: {
    type: Object,
    default: () => ({ prioritize: 'relevance', time: '', duration: '' })
  }
})

const { t } = useI18n()

/** @type {import('vue').ShallowRef<import('../../../platforms/types').PlatformResult[]>} */
const results = shallowRef([])
const continuation = ref(/** @type {string | null} */ (null))
const loading = ref(false)
/** What failed the last page, and whether it was a later one */
const error = shallowRef(/** @type {{ cause: unknown, more: boolean } | null} */ (null))
let generation = 0

/** The filters, and the options the user chose for the platform's searches, such as the server that searches PeerTube */
const searchOptions = computed(() => ({
  ...props.platform.searchOptions?.(store.getters),
  sort: props.filters.prioritize,
  time: props.filters.time,
  duration: props.filters.duration
}))
const searchKey = computed(() => JSON.stringify([props.platform.id, props.query, props.type, searchOptions.value]))

/**
 * @param {boolean} more whether to load the next page
 */
async function search(more) {
  const current = ++generation
  loading.value = true
  error.value = null
  if (!more) {
    results.value = []
    continuation.value = null
  }
  try {
    const page = await props.platform.search(getPlatformFetch(props.platform.id), props.query, props.type, more ? continuation.value : null, undefined, searchOptions.value)
    if (current !== generation) return
    results.value = more ? appendPlatformResults(results.value, page.results) : page.results
    continuation.value = page.continuation
  } catch (searchError) {
    if (current !== generation) return
    console.error('Failed to search', searchError)
    error.value = { cause: searchError, more }
  } finally {
    if (current === generation) loading.value = false
  }
}

const autoLoadRevision = useAutoLoadRevision(() => continuation.value)

function loadMore() {
  if (!loading.value && continuation.value !== null) search(true)
}

watch(searchKey, () => search(false), { immediate: true })
</script>

<style scoped src="./PlatformSearchResults.css" />
