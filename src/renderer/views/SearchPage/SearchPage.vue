<template>
  <div>
    <FtLoader
      v-if="isLoading"
      :fullscreen="true"
    />
    <FtCard
      v-else
      class="card"
    >
      <div class="titleRow">
        <h2 class="pageTitle">
          <FtIcon
            :icon="['fas', 'magnifying-glass']"
            class="headingIcon"
          />
          {{ t("Search Filters.Search Results") }}
        </h2>
        <div
          v-if="enabledPlatforms.length > 0"
          class="searchControls"
        >
          <div
            ref="platformControl"
            class="searchControl"
            @focusout="restorePlatformFocus"
          >
            <FtSelect
              :placeholder="t('Subscriptions.Platforms.Platform')"
              :value="searchPlatform"
              :select-names="searchPlatformNames"
              :select-values="searchPlatformValues"
              :option-icons="searchPlatformIcons"
              :icon="['fas', 'globe']"
              @change="changeSearchPlatform"
            />
            <!-- Narrow headers show the platform by its icon -->
            <FtIconButton
              ref="platformButton"
              class="searchControlButton"
              dropdown-class="searchPlatformMenu"
              :title="t('Subscriptions.Platforms.Platform')"
              :icon="searchPlatformIcons[searchPlatformValues.indexOf(searchPlatform)]"
              theme="secondary"
              dropdown-portal
              :dropdown-options="platformOptions"
              :mobile-actions="toMobileActions(platformOptions, changeSearchPlatform)"
              @click="changeSearchPlatform"
            />
          </div>
          <div
            v-if="platform && platform.searchTypes.length > 1"
            ref="typeControl"
            class="searchControl"
            @focusout="restoreTypeFocus"
          >
            <FtSelect
              :placeholder="t('Search Filters.Type.Type')"
              :value="platformSearchType"
              :select-names="platform.searchTypes.map(value => platformSearchTypeLabels[value])"
              :select-values="platform.searchTypes"
              :option-icons="platform.searchTypes.map(value => PLATFORM_SEARCH_TYPE_ICONS[value])"
              :icon="['fas', 'filter']"
              @change="changeSearchType"
            />
            <FtIconButton
              ref="typeButton"
              class="searchControlButton"
              dropdown-class="searchTypeMenu"
              :title="t('Search Filters.Type.Type')"
              :icon="PLATFORM_SEARCH_TYPE_ICONS[platformSearchType]"
              theme="secondary"
              dropdown-portal
              :dropdown-options="typeOptions"
              :mobile-actions="toMobileActions(typeOptions, changeSearchType)"
              @click="changeSearchType"
            />
          </div>
        </div>
      </div>
      <PlatformSearchResults
        v-if="platform"
        :platform="platform"
        :query="processedQuery"
        :type="platformSearchType"
      />
      <template v-else>
        <div
          v-if="searchCorrection"
          class="searchCorrection"
          :class="{ centered: visibleResults.length === 0 }"
          role="status"
        >
          <I18nT
            v-if="searchCorrection.type === 'didYouMean'"
            keypath="Search Filters.Did you mean"
            tag="p"
            scope="global"
          >
            <template #query>
              <RouterLink :to="getSearchRoute(searchCorrection.correctedQuery, true)">
                <strong>{{ searchCorrection.correctedQuery }}</strong>
              </RouterLink>
            </template>
          </I18nT>
          <template v-else>
            <I18nT
              :keypath="searchCorrection.type === 'showingResultsFor' ? 'Search Filters.Showing results for' : 'Search Filters.Including results for'"
              tag="p"
              scope="global"
            >
              <template #query>
                <strong>{{ searchCorrection.correctedQuery }}</strong>
              </template>
            </I18nT>
            <I18nT
              v-if="searchCorrection.canSearchOriginal"
              :keypath="searchCorrection.type === 'showingResultsFor' ? 'Search Filters.Search instead for' : 'Search Filters.Search only for'"
              tag="p"
              scope="global"
            >
              <template #query>
                <RouterLink :to="getSearchRoute(processedQuery, false)">
                  {{ processedQuery }}
                </RouterLink>
              </template>
            </I18nT>
          </template>
        </div>
        <div
          v-if="searchNotice"
          class="searchNotice"
          role="status"
        >
          <h3>{{ searchNotice.title }}</h3>
          <p>{{ searchNotice.body }}</p>
          <template v-if="searchNotice.requiresAuthentication && !showFamilyFriendlyOnly">
            <p v-if="supportsCookieSearch && !cookiesConfigured && !canSearchWithAccount">
              {{ t('Video.Configure Restricted Playback Cookies Hint') }}
            </p>
            <div
              v-if="authenticatedRetries.length > 0"
              class="searchRetryActions"
            >
              <FtButton
                v-for="retry in authenticatedRetries"
                :key="retry.method"
                :label="retry.label"
                :icon="retry.icon"
                :disabled="isRetryingAuthenticated"
                @click="retryAuthenticatedSearch(retry.method)"
              />
            </div>
            <FtLoader
              v-if="isRetryingAuthenticated"
              :label="t('Search Filters[&quot;Fetching results. Please wait&quot;]')"
            />
          </template>
        </div>
        <FtStatusMessage
          v-if="failedRetry"
          compact
          class="authenticatedSearchFailed"
          role="alert"
          :message="failedRetry === 'account' ? t('Search Filters.Account Search Failed') : t('Search Filters.Cookie Search Failed')"
        />
        <FtElementList
          appear
          :data="visibleResults"
        />
        <!-- Recheck visibility when results are appended or replaced. -->
        <FtAutoLoadNextPageWrapper
          v-if="hasMoreResults && searchSucceeded"
          :key="autoLoadMore ? paginationRevision : 0"
          :loading="isLoadingMore"
          :paused="nextPageFailed"
          @load-next-page="nextPage"
        >
          <div
            class="getNextPage"
            role="button"
            tabindex="0"
            @click="nextPage"
            @keydown.enter.space.prevent="nextPage"
          >
            <FtIcon :icon="['fas', 'magnifying-glass']" /> {{ t("Search Filters.Fetch more results") }}
          </div>
        </FtAutoLoadNextPageWrapper>
        <FtStatusMessage
          v-else-if="showsEmptySearch"
          class="searchStatus"
          role="status"
          tone="neutral"
          :icon="['fas', 'magnifying-glass']"
          :message="t('Channel.Your search results have returned 0 results')"
          :description="isEmptyLocalSearch && !showFamilyFriendlyOnly ? t('Search Filters.Possible Age Restriction Hint') : ''"
        >
          <template v-if="showRetryWithoutNotice">
            <FtButton
              v-for="(retry, index) in authenticatedRetries"
              :key="retry.method"
              :label="retry.label"
              :icon="retry.icon"
              :variant="index === 0 ? 'filled' : ''"
              :theme="index === 0 ? 'primary' : ''"
              :disabled="isRetryingAuthenticated"
              @click="retryAuthenticatedSearch(retry.method)"
            />
          </template>
        </FtStatusMessage>
        <p
          v-else-if="searchSucceeded && !searchNotice && !failedRetry && !isRetryingAuthenticated"
          class="searchEnd"
          role="status"
        >
          {{ t('Search Filters.There are no more results for this search') }}
        </p>
        <template v-if="!showsEmptySearch">
          <p
            v-if="isEmptyLocalSearch && !searchNotice && !showFamilyFriendlyOnly && !isRetryingAuthenticated"
            class="searchHint"
          >
            {{ t('Search Filters.Possible Age Restriction Hint') }}
          </p>
          <div
            v-if="showRetryWithoutNotice"
            class="searchRetryActions"
          >
            <FtButton
              v-for="retry in authenticatedRetries"
              :key="retry.method"
              :label="retry.label"
              :icon="retry.icon"
              :disabled="isRetryingAuthenticated"
              @click="retryAuthenticatedSearch(retry.method)"
            />
          </div>
        </template>
        <FtLoader
          v-if="isRetryingAuthenticated && !searchNotice && !isLoadingMore"
          :label="t('Search Filters[&quot;Fetching results. Please wait&quot;]')"
        />
      </template>
    </FtCard>
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, onBeforeUnmount, onMounted, provide, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { Translation as I18nT, useI18n } from 'vue-i18n'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { useOwnRoute } from '../../composables/useOwnRoute'

import FtLoader from '../../components/FtLoader/FtLoader.vue'
import FtCard from '../../components/ft-card/ft-card.vue'
import FtButton from '../../components/FtButton/FtButton.vue'
import FtStatusMessage from '../../components/FtStatusMessage/FtStatusMessage.vue'
import FtElementList from '../../components/FtElementList/FtElementList.vue'
import FtAutoLoadNextPageWrapper from '../../components/FtAutoLoadNextPageWrapper.vue'
import FtSelect from '../../components/FtSelect/FtSelect.vue'
import FtIconButton from '../../components/FtIconButton/FtIconButton.vue'
import PlatformSearchResults from '../../components/PlatformSearchResults/PlatformSearchResults.vue'

import store from '../../store'
import { usesInvidiousApi } from '../../../apiBackends'
import { invidiousFallbackSignal, requestLocalWithFallback } from '../../helpers/api/fallback'

import {
  getInvidiousApiErrorMessage,
  showInvidiousFallbackToast,
  searchFiltersMatch,
  showApiErrorToast,
  showToast,
} from '../../helpers/utils'
import {
  extractLocalCacheableSearchContinuation,
  getLocalMissingVideoMetadata,
  getLocalSearchContinuation,
  getLocalSearchResults
} from '../../helpers/api/local'
import { applyVideoMetadata } from '../../helpers/api/missing-video-metadata'
import { withoutWatchedDiscoveryVideos } from '../../helpers/history'
import { withoutLowViewSearchResults } from '../../helpers/search-minimum-views'
import { getInvidiousSearchResults } from '../../helpers/api/invidious'
import { SEARCH_CHAR_LIMIT } from '../../../constants'
import { getSearchSettingsFromRouteQuery } from '../../../search-history'
import { useIncognitoTab, useTabContext, useTabLifecycle, useTabTitle } from '../../tabs/TabContext'
import { ytDlp } from '../../helpers/ytDlp'
import { hasConfiguredRestrictedPlaybackAuthentication } from '../../helpers/restricted-playback'
import { getYouTubeChannelKey, isSignedInToYouTube } from '../../helpers/youtube-account-state'
import { getCurrentYouTubeAccount, searchWithYouTubeAccount } from '../../helpers/api/youtube-account'
import { supportsYtDlp } from '../../helpers/ytDlpCapabilities'
import { getPlatform, PLATFORM_ICONS } from '../../../platforms/index'
import { enabledPlatforms, isPlatformEnabled } from '../../helpers/enabledPlatforms'
import { subscribedBadgesKey } from '../../helpers/subscribedBadges'
import { useSwappedSelectFocus } from '../../composables/useSwappedSelectFocus'

const { t } = useI18n()
const route = useRoute()
const isOwnRoute = useOwnRoute(route)
const router = useRouter()

// Results of subscribed and followed channels stand out among the others
provide(subscribedBadgesKey, true)

const SEARCH_PLATFORM_STORAGE_KEY = 'searchPlatform'
// The last platform searched stays selected for later searches
const searchPlatform = computed(() => {
  const requested = route.query.platform ?? localStorage.getItem(SEARCH_PLATFORM_STORAGE_KEY)
  return isPlatformEnabled(requested) ? requested : 'youtube'
})
const searchPlatformValues = computed(() => ['youtube', ...enabledPlatforms.value.map(platform => platform.id)])
const searchPlatformNames = computed(() => ['YouTube', ...enabledPlatforms.value.map(platform => platform.name)])
const searchPlatformIcons = computed(() => [['fab', 'youtube'], ...enabledPlatforms.value.map(platform => PLATFORM_ICONS[platform.id])])
// Searches on YouTube have none
const platform = computed(() => getPlatform(searchPlatform.value))

const platformSearchTypeLabels = computed(() => ({
  videos: t('Search Filters.Type.Videos'),
  tracks: t('Platforms.Tracks'),
  channels: t('Search Filters.Type.Channels'),
  playlists: t('Platforms.Playlists'),
  categories: t('Platforms.Categories')
}))
// The type stays selected for later searches on platforms that have it
const selectedPlatformSearchType = ref('')
const platformSearchType = computed(() => platform.value?.searchTypes.includes(selectedPlatformSearchType.value)
  ? selectedPlatformSearchType.value
  : platform.value?.searchTypes[0] ?? '')

const PLATFORM_SEARCH_TYPE_ICONS = {
  videos: ['fas', 'video'],
  tracks: ['fas', 'music'],
  channels: ['fas', 'circle-user'],
  playlists: ['fas', 'list'],
  categories: ['fas', 'shapes']
}

const platformOptions = computed(() => searchPlatformValues.value.map((value, index) => ({
  label: searchPlatformNames.value[index],
  value,
  icon: searchPlatformIcons.value[index],
  active: value === searchPlatform.value
})))
const typeOptions = computed(() => (platform.value?.searchTypes ?? []).map(value => ({
  label: platformSearchTypeLabels.value[value],
  value,
  icon: PLATFORM_SEARCH_TYPE_ICONS[value],
  active: value === platformSearchType.value
})))

/**
 * The phone sheet's rows for the options of an icon button
 * @param {{ label: string, value: string, icon: string[], active: boolean }[]} options
 * @param {(value: string) => void} change
 */
function toMobileActions(options, change) {
  return options.map(({ label, value, icon, active }) => ({
    label,
    icon: active ? ['fas', 'check'] : icon,
    type: 'radio',
    checked: active,
    enabled: true,
    run: () => change(value)
  }))
}

const restorePlatformFocus = useSwappedSelectFocus(useTemplateRef('platformControl'), useTemplateRef('platformButton'), 'searchPlatformMenu')
const restoreTypeFocus = useSwappedSelectFocus(useTemplateRef('typeControl'), useTemplateRef('typeButton'), 'searchTypeMenu')

/**
 * @param {string} type
 */
function changeSearchType(type) {
  selectedPlatformSearchType.value = type
}

/**
 * @param {string} platform
 */
function changeSearchPlatform(platform) {
  localStorage.setItem(SEARCH_PLATFORM_STORAGE_KEY, platform)
  router.replace({ query: { ...route.query, platform }, state: { preserveScroll: true } })
}
const { tabId: injectedTabId } = useTabContext()
const tabId = injectedTabId ?? 'web'
const setTabTitle = useTabTitle()

const isLoading = ref(false)
const isLoadingMore = ref(false)
// A failed continuation waits for the user to retry, so auto-loading cannot loop.
const nextPageFailed = ref(false)
// A failed search keeps showing the previous one's results, which must not
// continue as the new query.
const searchSucceeded = ref(true)
const autoLoadMore = computed(() => store.getters.getGeneralAutoLoadMorePaginatedItemsEnabled)
const hasMoreResults = ref(true)
const apiUsed = ref('local')
const localSearchCompleted = ref(false)
const searchSettings = ref({})
const searchPage = ref(1)
/** @type {import('vue').ShallowRef<import('youtubei.js').YT.Search | string | null>} */
const nextPageRef = shallowRef(null)
const shownResults = shallowRef([])
const paginationRevision = ref(0)
const searchNotice = shallowRef(null)
/** @type {import('vue').ShallowRef<import('../../helpers/search-correction').SearchCorrection | null>} */
const searchCorrection = shallowRef(null)
const spellCorrection = ref(true)
const searchParams = ref('')
/** @type {import('vue').Ref<'account' | 'cookies' | null>} the authenticated search loading */
const retryingWith = ref(null)
const isRetryingAuthenticated = computed(() => retryingWith.value !== null)
/** @type {import('vue').Ref<'account' | 'cookies' | null>} the authenticated search that failed last */
const failedRetry = ref(null)
const supportsCookieSearch = supportsYtDlp && !process.env.IS_IOS
const cookiesConfigured = computed(() => hasConfiguredRestrictedPlaybackAuthentication(store.getters, supportsCookieSearch))
let searchRequestId = 0

// The sign-in and channel that found the account results, which their next pages need.
// Kept out of reactive state, as it contains the sign-in token.
let resultsAccount = null
const canSearchWithAccount = computed(() => !!process.env.SUPPORTS_LOCAL_API && isSignedInToYouTube(store.getters))
/** The ways to search again as a signed-in user, for results YouTube hides from others */
const authenticatedRetries = computed(() => [
  ...(canSearchWithAccount.value
    ? [{ method: 'account', label: t('Video.Retry With YouTube Account'), icon: ['fas', 'circle-user'] }]
    : []),
  ...(supportsCookieSearch && cookiesConfigured.value
    ? [{ method: 'cookies', label: t('Video.Try With Configured Cookies'), icon: ['fas', 'cookie'] }]
    : [])
])

// A search finishing after the page closed must not fill caches or start
// missing metadata requests for results nobody sees.
onBeforeUnmount(() => {
  searchRequestId++
  abortSearchRequest()
})

const query = ref('')
const processedQuery = computed(() => query.value.trim())
/** @type {import('vue').ComputedRef<number>} */
const minimumViews = computed(() => store.getters.getSearchMinimumViews)
const visibleResults = computed(() => withoutLowViewSearchResults(
  withoutWatchedDiscoveryVideos(shownResults.value, store.getters),
  minimumViews.value
))
/** Whether the search found nothing, which the empty state explains with its hint and retry */
const showsEmptySearch = computed(() => searchSucceeded.value && visibleResults.value.length === 0 &&
  !searchNotice.value && !failedRetry.value && !isRetryingAuthenticated.value)

/** @type {import('vue').ComputedRef<any[]>} */
const sessionSearchHistory = computed(() => store.getters.getSessionSearchHistory)

/** @type {import('vue').ComputedRef<'local' | 'invidious' | 'yattee'>} */
const backendPreference = computed(() => store.getters.getBackendPreference)

/** @type {import('vue').ComputedRef<boolean>} */
const backendFallback = computed(() => store.getters.getBackendFallback)

/** @type {import('vue').ComputedRef<boolean>} */
const showFamilyFriendlyOnly = computed(() => store.getters.getShowFamilyFriendlyOnly)

const isEmptyLocalSearch = computed(() => localSearchCompleted.value && apiUsed.value === 'local' && shownResults.value.length === 0)

// YouTube sometimes returns no usable results without an age-confirmation notice.
const showRetryWithoutNotice = computed(() => authenticatedRetries.value.length > 0 &&
  !showFamilyFriendlyOnly.value && !searchNotice.value &&
  (failedRetry.value !== null || isEmptyLocalSearch.value))

/** @type {import('vue').ComputedRef<boolean>} */
const isIncognitoTab = useIncognitoTab()
const rememberSearchHistory = computed(() => store.getters.getRememberSearchHistory && !isIncognitoTab.value)

function restoreActiveSearchFilters(settings) {
  store.commit('setSearchPrioritize', { tabId, value: settings.prioritize })
  store.commit('setSearchTime', { tabId, value: settings.time })
  store.commit('setSearchType', { tabId, value: settings.type })
  store.commit('setSearchDuration', { tabId, value: settings.duration })
  store.commit('setSearchFeatures', { tabId, value: [...settings.features] })
  store.commit('setSearchFilterValueChanged', {
    tabId,
    value: settings.prioritize !== 'relevance' ||
    settings.time !== '' ||
    settings.type !== 'all' ||
    settings.duration !== '' ||
    settings.features.length > 0
  })
}

function getRouteSearchSettings() {
  return getSearchSettingsFromRouteQuery(route.query)
}

/**
 * @param {string} searchQuery
 * @param {boolean} useSpellCorrection
 */
function getSearchRoute(searchQuery, useSpellCorrection) {
  const { spellCorrection: _, ...filters } = route.query
  return {
    path: `/search/${encodeURIComponent(searchQuery)}`,
    query: useSpellCorrection ? filters : { ...filters, spellCorrection: 'false' }
  }
}

watch(shownResults, () => {
  paginationRevision.value++
})

watch(minimumViews, () => loadMoreIfFewVisible())

// Also searches YouTube once the platform searched is no longer used
watch([route, searchPlatform], () => {
  if (!isOwnRoute()) {
    // Results for the search the page is leaving are no longer shown
    searchRequestId++
    return
  }
  const query_ = route.params.query.trim()
  const searchSettings = getRouteSearchSettings()

  const payload = {
    query: query_,
    options: {},
    searchSettings: searchSettings,
    spellCorrection: route.query.spellCorrection !== 'false'
  }

  query.value = query_
  restoreActiveSearchFilters(searchSettings)

  setTabTitle(processedQuery.value)
  checkSearchCache(payload)
}, { deep: true })

// Android keeps a search page mounted for Back. Showing it again changes no
// route, so give the tab's shared filters back to the search on screen.
useTabLifecycle({
  afterNavigate: () => restoreActiveSearchFilters(getRouteSearchSettings())
})

watch(showFamilyFriendlyOnly, (enabled) => {
  // Replace unrestricted results and ignore responses still loading for them,
  // the setting cleared the search cache before this runs
  if (enabled) {
    checkSearchCache({
      query: processedQuery.value,
      options: {},
      searchSettings: getRouteSearchSettings(),
      spellCorrection: route.query.spellCorrection !== 'false'
    })
  }
})

onMounted(() => {
  query.value = route.params.query
  setTabTitle(processedQuery.value)

  searchSettings.value = getRouteSearchSettings()
  restoreActiveSearchFilters(searchSettings.value)

  const payload = {
    query: processedQuery.value,
    options: {},
    searchSettings: searchSettings.value,
    spellCorrection: route.query.spellCorrection !== 'false'
  }

  checkSearchCache(payload)
})

function updateSearchHistoryEntry(searchSettings) {
  const persistentSearchHistoryPayload = {
    query: processedQuery.value,
    lastUpdatedAt: Date.now(),
    searchSettings: {
      prioritize: searchSettings.prioritize,
      time: searchSettings.time,
      type: searchSettings.type,
      duration: searchSettings.duration,
      features: [...searchSettings.features]
    }
  }

  store.dispatch('updateSearchHistoryEntry', persistentSearchHistoryPayload)
}

function checkSearchCache(payload) {
  searchRequestId++
  abortSearchRequest()
  // Other platforms search on their own
  if (searchPlatform.value !== 'youtube') {
    isLoading.value = false
    return
  }
  localSearchCompleted.value = false
  searchNotice.value = null
  searchCorrection.value = null
  spellCorrection.value = payload.spellCorrection ?? true
  searchParams.value = ''
  // Cached local results don't restore a page, so start Invidious pagination over.
  searchPage.value = 1
  failedRetry.value = null
  retryingWith.value = null
  isLoadingMore.value = false
  nextPageFailed.value = false

  if (payload.query.length > SEARCH_CHAR_LIMIT) {
    isLoading.value = false
    shownResults.value = []
    nextPageRef.value = null
    hasMoreResults.value = false
    searchSucceeded.value = true
    console.warn(`Search character limit is: ${SEARCH_CHAR_LIMIT}`)
    showToast({
      message: t('Search character limit', { searchCharacterLimit: SEARCH_CHAR_LIMIT }),
      icon: ['fas', 'circle-exclamation'],
    })
    return
  }

  const sameSearch = sessionSearchHistory.value.filter((search) => {
    return search.query === payload.query && searchFiltersMatch(payload.searchSettings, search.searchSettings) &&
      (search.spellCorrection ?? true) === spellCorrection.value
  })

  if (sameSearch.length > 0) {
    // No loading effect needed here, only rendered result update
    replaceShownResults(sameSearch[0])
    // The minimum views can have changed since the results were cached.
    loadMoreIfFewVisible()
  } else {
    // Show loading effect coz there will be network request(s)
    isLoading.value = true
    hasMoreResults.value = true
    searchSettings.value = payload.searchSettings
    searchSucceeded.value = false

    const requestId = searchRequestId
    const search = backendPreference.value === 'local'
      ? performSearchLocal(payload)
      : performSearchInvidious(payload, { resetSearchPage: true })
    // A failed search keeps the previous results and their continuation.
    search.then(found => {
      if (found && requestId === searchRequestId) loadMoreIfFewVisible()
    })
  }

  if (rememberSearchHistory.value) {
    updateSearchHistoryEntry(payload.searchSettings)
  }
}

/**
 * Regular tabs reuse cached searches, so incognito ones stay out. Their pages keep paginating from their own state.
 * @param {object} payload
 */
function cacheSearch(payload) {
  if (!isIncognitoTab.value) store.commit('addToSessionSearchHistory', payload)
}

// Cancels the local search that a newer one or leaving the page replaced.
let searchAbortController = null

function abortSearchRequest() {
  searchAbortController?.abort()
  searchAbortController = null
}

/** @returns {Promise<boolean | undefined>} whether results were found */
async function performSearchLocal(payload) {
  isLoading.value = true
  const requestId = searchRequestId
  searchAbortController = new AbortController()

  try {
    const response = await requestLocalWithFallback({ backend: backendPreference.value, fallback: backendFallback.value }, searchAbortController.signal, signal => getLocalSearchResults(
      payload.query,
      payload.searchSettings,
      showFamilyFriendlyOnly.value,
      signal,
      spellCorrection.value
    ))
    if (requestId !== searchRequestId) return
    const { results, continuationData } = response
    searchNotice.value = response.searchNotice
    searchCorrection.value = response.searchCorrection
    searchParams.value = response.searchParams

    apiUsed.value = 'local'
    localSearchCompleted.value = true

    shownResults.value = results
    searchSucceeded.value = true
    nextPageRef.value = continuationData
    hasMoreResults.value = results.length > 0 && continuationData != null

    isLoading.value = false

    const historyPayload = {
      query: payload.query,
      data: shownResults.value,
      searchSettings: searchSettings.value,
      nextPageRef: nextPageRef.value ? extractLocalCacheableSearchContinuation(nextPageRef.value) : null,
      hasMoreResults: hasMoreResults.value,
      searchNotice: searchNotice.value,
      searchCorrection: searchCorrection.value,
      searchParams: searchParams.value,
      spellCorrection: spellCorrection.value,
      apiUsed: apiUsed.value
    }

    cacheSearch(historyPayload)

    updateSubscriptionDetails(results)
    fillMissingMetadata(payload.query, results)
    return true
  } catch (err) {
    if (requestId !== searchRequestId) return
    console.error(err)

    const errorMessage = t('Local API Error (Click to copy)')
    showApiErrorToast(errorMessage, err)

    if (backendPreference.value === 'local' && backendFallback.value) {
      showToast({ message: t('Falling back to Invidious API'), icon: ['fas', 'right-left'] })
      return await performSearchInvidious(payload)
    } else {
      isLoading.value = false
    }
  }
}

async function fillMissingMetadata(query, results) {
  const requestId = searchRequestId
  const resultsApi = apiUsed.value
  const metadata = await getLocalMissingVideoMetadata(results)
  // Authenticated results replace local ones without a new request ID.
  if (metadata.size === 0 || requestId !== searchRequestId || apiUsed.value !== resultsApi) return

  shownResults.value = applyVideoMetadata(shownResults.value, metadata)
  // Counts that arrive late can hide results the page counted as shown.
  loadMoreIfFewVisible()
  // Account-derived results stay out of the shared cache.
  if (resultsApi !== 'local') return
  cacheSearch({
    query,
    data: shownResults.value,
    searchSettings: searchSettings.value,
    spellCorrection: spellCorrection.value,
    apiUsed: apiUsed.value
  })
}

/**
 * Continues the results of the same method, or replaces the others.
 * @param {'account' | 'cookies'} method
 */
async function retryAuthenticatedSearch(method) {
  if (isRetryingAuthenticated.value || showFamilyFriendlyOnly.value ||
    !authenticatedRetries.value.some(retry => retry.method === method)) return
  // Results of another sign-in or channel start over
  const continues = method === 'account'
    ? apiUsed.value === 'youtube-account' &&
      getYouTubeChannelKey(resultsAccount) === getYouTubeChannelKey(getCurrentYouTubeAccount())
    : apiUsed.value === 'yt-dlp'
  if (!continues) {
    // The authenticated results replace the others, so a page still loading for those is dropped
    searchRequestId++
    isLoadingMore.value = false
  }
  const requestId = searchRequestId
  if (method === 'account') {
    await performSearchWithAccount(continues ? nextPageRef.value : null)
  } else {
    if (!continues) searchPage.value = 1
    await performSearchWithCookies()
  }
  if (requestId === searchRequestId) loadMoreIfFewVisible()
}

/**
 * @param {string | null} continuation the next page of earlier results from the account
 */
async function performSearchWithAccount(continuation) {
  if (showFamilyFriendlyOnly.value) return
  const requestId = searchRequestId
  retryingWith.value = 'account'
  failedRetry.value = null
  const account = continuation ? resultsAccount : getCurrentYouTubeAccount()
  try {
    const response = await searchWithYouTubeAccount(processedQuery.value, searchParams.value, continuation, account)
    if (requestId !== searchRequestId || showFamilyFriendlyOnly.value) return
    if (!continuation && response.results.length === 0) {
      throw new Error('The YouTube account search returned no results')
    }
    searchNotice.value = null
    // A failed page of the replaced results no longer pauses loading more
    if (!continuation) nextPageFailed.value = false
    shownResults.value = continuation ? shownResults.value.concat(response.results) : response.results
    searchSucceeded.value = true
    apiUsed.value = 'youtube-account'
    resultsAccount = account
    nextPageRef.value = response.continuation
    hasMoreResults.value = response.results.length > 0 && response.continuation !== null
    // Account-derived results stay in this tab and do not enter the shared cache.
    updateSubscriptionDetails(response.results)
    fillMissingMetadata(processedQuery.value, response.results)
  } catch (error) {
    if (requestId === searchRequestId) {
      console.error(error)
      failedRetry.value = 'account'
      if (continuation) hasMoreResults.value = false
    }
  } finally {
    if (requestId === searchRequestId) retryingWith.value = null
  }
}

async function performSearchWithCookies() {
  if (showFamilyFriendlyOnly.value) return
  const requestId = searchRequestId
  const page = searchPage.value
  retryingWith.value = 'cookies'
  failedRetry.value = null
  try {
    const response = await ytDlp.ytDlpSearch(processedQuery.value, searchParams.value, page)
    if (requestId !== searchRequestId || showFamilyFriendlyOnly.value) return
    if (!response || response.error || (page === 1 && response.results.length === 0)) {
      throw new Error('Authenticated search failed')
    }
    searchNotice.value = null
    if (page === 1) nextPageFailed.value = false
    shownResults.value = page === 1 ? response.results : shownResults.value.concat(response.results)
    searchSucceeded.value = true
    apiUsed.value = 'yt-dlp'
    hasMoreResults.value = response.hasMoreResults
    nextPageRef.value = null
    searchPage.value++
    // Account-derived results stay in this tab and do not enter the shared cache.
    updateSubscriptionDetails(response.results)
    fillMissingMetadata(processedQuery.value, response.results)
  } catch {
    if (requestId === searchRequestId) {
      failedRetry.value = 'cookies'
      if (page > 1) hasMoreResults.value = false
    }
  } finally {
    if (requestId === searchRequestId) retryingWith.value = null
  }
}

async function getNextpageLocal(payload) {
  const requestId = searchRequestId
  try {
    const { results, continuationData } = await getLocalSearchContinuation(payload.options.nextPageRef)
    if (requestId !== searchRequestId) return

    nextPageRef.value = continuationData
    hasMoreResults.value = results.length > 0 && continuationData != null

    apiUsed.value = 'local'

    shownResults.value = shownResults.value.concat(results)
    const historyPayload = {
      query: payload.query,
      data: shownResults.value,
      searchSettings: searchSettings.value,
      nextPageRef: nextPageRef.value ? extractLocalCacheableSearchContinuation(nextPageRef.value) : null,
      hasMoreResults: hasMoreResults.value,
      spellCorrection: spellCorrection.value,
      apiUsed: apiUsed.value
    }

    cacheSearch(historyPayload)

    updateSubscriptionDetails(results)
    fillMissingMetadata(payload.query, results)
  } catch (err) {
    if (requestId !== searchRequestId) return
    console.error(err)

    const errorMessage = t('Local API Error (Click to copy)')
    showApiErrorToast(errorMessage, err)
    // Another backend can only start over at its first page, which would
    // replace the loaded results, so keep them and let the user retry.
    nextPageFailed.value = true
  }
}

/** @returns {Promise<boolean | undefined>} whether results were found */
async function performSearchInvidious(payload, options = { resetSearchPage: false }) {
  const requestId = searchRequestId
  if (options.resetSearchPage) {
    searchPage.value = 1
  }

  if (searchPage.value === 1) {
    isLoading.value = true
  }

  try {
    // Only the first page falls back
    const signal = searchPage.value === 1 ? invidiousFallbackSignal({ backend: backendPreference.value, fallback: backendFallback.value }) : undefined
    const { results, rawResultsCount } = await getInvidiousSearchResults(payload.query, searchPage.value, payload.searchSettings, signal)
    if (requestId !== searchRequestId) return
    // An empty response is a failure; returning would leave the search loading.
    if (!results) throw new Error('Invidious returned no search results')

    // A page can contain only result types the app doesn't show, with more pages after it.
    hasMoreResults.value = rawResultsCount > 0

    apiUsed.value = 'invidious'
    // A local correction notice doesn't apply to Invidious results, e.g. after a failed local continuation.
    searchCorrection.value = null

    if (searchPage.value !== 1) {
      shownResults.value = shownResults.value.concat(results)
    } else {
      shownResults.value = results
    }
    searchSucceeded.value = true

    isLoading.value = false

    searchPage.value++

    const historyPayload = {
      query: payload.query,
      data: shownResults.value,
      searchSettings: searchSettings.value,
      searchPage: searchPage.value,
      hasMoreResults: hasMoreResults.value,
      searchNotice: searchNotice.value,
      searchCorrection: null,
      searchParams: searchParams.value,
      spellCorrection: spellCorrection.value,
      apiUsed: apiUsed.value
    }

    cacheSearch(historyPayload)

    updateSubscriptionDetails(results)
    return true
  } catch (err) {
    if (requestId !== searchRequestId) return
    console.error(err)

    const errorMessage = getInvidiousApiErrorMessage(backendPreference.value)
    showApiErrorToast(errorMessage, err)

    if (searchPage.value > 1) {
      // Keep the loaded results; see getNextpageLocal.
      nextPageFailed.value = true
    } else if (process.env.SUPPORTS_LOCAL_API && usesInvidiousApi(backendPreference.value) && backendFallback.value) {
      showInvidiousFallbackToast(backendPreference.value)
      return await performSearchLocal(payload)
    } else {
      isLoading.value = false
    }
  }
}

// The minimum views setting can hide most of a page, so a load continues with
// further pages until it shows enough new results, up to a limit.
const MINIMUM_NEW_VISIBLE_RESULTS = 10
const MAX_PAGES_PER_LOAD = 5

/**
 * @param {number} visibleBefore the number of results shown before the load
 */
function needsMoreVisibleResults(visibleBefore) {
  return minimumViews.value > 0 && !platform.value && searchSucceeded.value && hasMoreResults.value && !nextPageFailed.value && !isLoading.value &&
    visibleResults.value.length - visibleBefore < MINIMUM_NEW_VISIBLE_RESULTS
}

function loadMoreIfFewVisible() {
  if (!isLoadingMore.value && needsMoreVisibleResults(0)) loadMoreResults(0)
}

function nextPage() {
  return loadMoreResults(visibleResults.value.length)
}

/**
 * @param {number} visibleBefore
 */
async function loadMoreResults(visibleBefore) {
  // A page of the results that a pending authenticated search replaces would mix into its own
  if (isLoadingMore.value || isRetryingAuthenticated.value) {
    return
  }

  const requestId = searchRequestId
  isLoadingMore.value = true
  try {
    for (let pages = 1; pages <= MAX_PAGES_PER_LOAD; pages++) {
      nextPageFailed.value = false
      await loadNextPage()
      if (requestId !== searchRequestId || !needsMoreVisibleResults(visibleBefore)) break
    }
  } finally {
    if (requestId === searchRequestId) isLoadingMore.value = false
  }
}

async function loadNextPage() {
  const payload = {
    query: processedQuery.value,
    searchSettings: searchSettings.value,
    options: {
      nextPageRef: nextPageRef.value
    }
  }

  if (apiUsed.value === 'yt-dlp') {
    await performSearchWithCookies()
  } else if (apiUsed.value === 'youtube-account') {
    await performSearchWithAccount(nextPageRef.value)
  } else if (apiUsed.value === 'local') {
    if (nextPageRef.value !== null) {
      await getNextpageLocal(payload)
    } else {
      showToast({ message: t('Search Filters.There are no more results for this search'), icon: ['fas', 'magnifying-glass'] })
    }
  } else {
    await performSearchInvidious(payload)
  }
}

function replaceShownResults(history) {
  query.value = history.query
  shownResults.value = history.data
  searchSucceeded.value = true
  searchSettings.value = history.searchSettings
  apiUsed.value = history.apiUsed
  localSearchCompleted.value = history.apiUsed === 'local'
  searchNotice.value = history.searchNotice ?? null
  searchCorrection.value = history.searchCorrection ?? null
  searchParams.value = history.searchParams ?? ''
  nextPageRef.value = history.nextPageRef ?? null
  hasMoreResults.value = history.hasMoreResults ?? (
    history.apiUsed === 'local' ? nextPageRef.value !== null : true
  )

  if (typeof (history.searchPage) !== 'undefined') {
    searchPage.value = history.searchPage
  }

  // This is kept in case there is some race condition
  isLoading.value = false
}

/**
 * @param {any[]} results
 */
function updateSubscriptionDetails(results) {
  /** @type {Set<string>} */
  const subscribedChannelIds = store.getters.getSubscribedChannelIdSet

  const channels = []

  for (const result of results) {
    if (result.type !== 'channel' || !subscribedChannelIds.has(result.id ?? result.authorId)) {
      continue
    }

    if (result.dataSource === 'local') {
      channels.push({
        channelId: result.id,
        // Keep the saved name until the channel card resolves its original name.
        channelName: store.getters.getAvoidTranslation === 'entire_app' && !result.isGame ? undefined : result.name,
        channelThumbnailUrl: result.thumbnail.replace(/^\/\//, 'https://'),
        channelHandle: result.handle
      })
    } else {
      channels.push({
        channelId: result.authorId,
        channelName: result.author,
        // Yattee servers can return channels without avatars
        channelThumbnailUrl: result.authorThumbnails[0]?.url.replace(/^\/\//, 'https://'),
        channelHandle: result.channelHandle
      })
    }
  }

  if (channels.length === 1) {
    store.dispatch('updateSubscriptionDetails', channels[0])
  } else if (channels.length > 1) {
    store.dispatch('batchUpdateSubscriptionDetails', channels)
  }
}
</script>

<style scoped src="./SearchPage.css" />
