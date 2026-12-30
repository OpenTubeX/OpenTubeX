<template>
  <div>
    <FtCard class="card">
      <div class="titleRow">
        <h2 class="pageTitle">
          <FtIcon
            :icon="['fas', 'magnifying-glass']"
            class="headingIcon"
          />
          {{ t("Search Filters.Search Results") }}
        </h2>
        <div
          class="searchControls"
        >
          <div
            v-if="searchPlatformValues.length > 1"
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
              :mobile-actions="platformMobileActions"
              @click="changeSearchPlatform"
            />
          </div>
          <!-- Where the filter button of the search bar is hidden -->
          <FtIconButton
            class="searchControlButton searchFiltersButton"
            :class="{ filterChanged: hasSearchFilters(pageSettings), alwaysShown: alwaysShowFiltersButton }"
            :title="t('Search Filters.Search Filters')"
            :icon="['fas', 'filter']"
            theme="secondary"
            @click="store.dispatch('showSearchFilters')"
          />
        </div>
      </div>
      <ul
        v-if="activeFilters.length > 0"
        class="activeFilters"
        :aria-label="t('Search Filters.Search Filters')"
      >
        <li
          v-for="(filter, index) in activeFilters"
          :key="`${filter.name}:${filter.value}`"
        >
          <button
            type="button"
            class="activeFilter"
            :aria-label="`${t('Search Bar.Remove')} ${filter.label}`"
            :title="`${t('Search Bar.Remove')} ${filter.label}`"
            @click="removeFilter(filter, index)"
          >
            <span>{{ filter.label }}</span>
            <FtIcon
              class="activeFilterIcon"
              :icon="['fas', 'xmark']"
            />
          </button>
        </li>
      </ul>
      <AllPlatformsSearchResults
        v-if="searchPlatform === ALL_PLATFORMS"
        :query="processedQuery"
        :type="pageSettings.type"
      />
      <PlatformSearchResults
        v-else-if="platform"
        :platform="platform"
        :query="processedQuery"
        :type="pageSettings.type"
        :filters="pageSettings"
      />
      <FtLoader v-else-if="isLoading" />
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
          :key="autoLoadRevision"
          :loading="isLoadingMore"
          :paused="nextPageFailed"
          @load-next-page="nextPage"
        />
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
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, shallowRef, useTemplateRef, watch } from 'vue'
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
import AllPlatformsSearchResults from '../../components/AllPlatformsSearchResults/AllPlatformsSearchResults.vue'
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
import { isRendered } from '../../helpers/rendered'
import { canHideMostSearchResults, getVisibleSearchResults } from '../../helpers/visibleSearchResults'
import { getInvidiousSearchResults } from '../../helpers/api/invidious'
import { SEARCH_CHAR_LIMIT } from '../../../constants'
import { ALL_PLATFORMS, defaultSearchSettings, fitSearchSettings, getSearchRouteQuery, getSearchSettingsFromRouteQuery, hasSearchFilters, YOUTUBE } from '../../../searchSettings.js'
import { useIncognitoTab, useTabContext, useTabLifecycle, useTabTitle } from '../../tabs/TabContext'
import { ytDlp } from '../../helpers/ytDlp'
import { hasConfiguredRestrictedPlaybackAuthentication } from '../../helpers/restricted-playback'
import { getYouTubeChannelKey, isSignedInToYouTube } from '../../helpers/youtube-account-state'
import { getCurrentYouTubeAccount, searchWithYouTubeAccount } from '../../helpers/api/youtube-account'
import { supportsYtDlp } from '../../helpers/ytDlpCapabilities'
import { getPlatform } from '../../../platforms/index'
import { getAvailableSearchSettings, getSearchPlatformIcon, getSearchPlatformName, getSearchPlatforms } from '../../helpers/searchPlatforms'
import { getActiveSearchFilters, getSearchFilterLabels } from '../../helpers/searchFilterLabels'
import { subscribedBadgesKey } from '../../helpers/subscribedBadges'
import { useAutoLoadRevision } from '../../composables/useAutoLoadRevision'
import { useSortMenu } from '../../composables/useSortMenu'
import { useSwappedSelectFocus } from '../../composables/useSwappedSelectFocus'

const { t, locale } = useI18n()
const route = useRoute()
const isOwnRoute = useOwnRoute(route)
const router = useRouter()

// Results of subscribed and followed channels stand out among the others
provide(subscribedBadgesKey, true)

// Addresses from outside the app don't name the platform. They search the one
// the user last chose, and keep it when another one is chosen later.
const defaultPlatform = store.getters.getLastSearchPlatform
/**
 * The search on screen, which stays while the page fades out for the next one
 * @type {import('vue').ComputedRef<import('../../../searchSettings').SearchSettings>}
 */
const pageSettings = computed(previous => previous && !isOwnRoute()
  ? previous
  : getAvailableSearchSettings(getSearchSettingsFromRouteQuery(route.query, defaultPlatform), store.getters.getDisabledPlatforms))
const searchPlatform = computed(() => pageSettings.value.platform)
const searchPlatformValues = computed(() => getSearchPlatforms(store.getters.getDisabledPlatforms))
const searchPlatformNames = computed(() => searchPlatformValues.value.map(value => getSearchPlatformName(value, t)))
const searchPlatformIcons = computed(() => searchPlatformValues.value.map(getSearchPlatformIcon))
// Searches on YouTube, and on all platforms, have none
const platform = computed(() => getPlatform(searchPlatform.value))
const alwaysShowFiltersButton = computed(() => store.getters.getHideSearchBar || store.getters.getTvLayout)

const { options: platformOptions, mobileActions: platformMobileActions } = useSortMenu(searchPlatformValues, searchPlatformNames, searchPlatform, changeSearchPlatform, searchPlatformIcons)

const restorePlatformFocus = useSwappedSelectFocus(useTemplateRef('platformControl'), useTemplateRef('platformButton'), 'searchPlatformMenu')

/**
 * @param {string} platform
 */
function changeSearchPlatform(platform) {
  store.commit('setLastSearchPlatform', platform)
  router.replace({
    query: { ...route.query, ...getSearchRouteQuery(fitSearchSettings(pageSettings.value, platform)) },
    state: { preserveScroll: true }
  })
}

const filterLabels = computed(() => getSearchFilterLabels(t))
const activeFilters = computed(() => getActiveSearchFilters(pageSettings.value, filterLabels.value, t, locale.value))
let removingFilter = false

/**
 * Searches again without a filter. Back returns to the search with it, like
 * after changing the filters in their dialog.
 * @param {{ name: string, value: string }} filter
 * @param {number} index
 */
async function removeFilter({ name, value }, index) {
  // Until the address changes, another removal would bring this filter back
  if (removingFilter) return
  removingFilter = true
  const settings = pageSettings.value
  const removed = name === 'features'
    ? settings.features.filter(feature => feature !== value)
    : defaultSearchSettings(settings.platform)[name]
  try {
    await router.push({
      path: route.path,
      query: { ...route.query, ...getSearchRouteQuery(fitSearchSettings({ ...settings, [name]: removed })) }
    })
  } finally {
    removingFilter = false
  }
  await nextTick()
  // The focused chip is gone, or hidden on Android, which opens another page
  // and keeps this one for Back. So look for the next one on screen.
  const focused = document.activeElement
  if (focused !== document.body && isRendered(focused)) return
  const visible = selector => [...document.querySelectorAll(selector)].filter(element => isRendered(element))
  const chips = visible('.activeFilter')
  const target = chips[Math.min(index, chips.length - 1)] ?? visible('.searchFiltersButton button, .navFilterButton')[0]
  target?.focus({ preventScroll: true })
}

const { tabId, isTabPresented } = useTabContext()
const setTabTitle = useTabTitle()

const isLoading = ref(false)
const isLoadingMore = ref(false)
// A failed continuation waits for the user to retry, so auto-loading cannot loop.
const nextPageFailed = ref(false)
// A failed search keeps showing the previous one's results, which must not
// continue as the new query.
const searchSucceeded = ref(true)
const hasMoreResults = ref(true)
const apiUsed = ref('local')
const localSearchCompleted = ref(false)
const searchSettings = ref({})
const searchPage = ref(1)
/** @type {import('vue').ShallowRef<import('youtubei.js').YT.Search | string | null>} */
const nextPageRef = shallowRef(null)
const shownResults = shallowRef([])
const autoLoadRevision = useAutoLoadRevision(() => shownResults.value)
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
onBeforeUnmount(dropPendingRequests)

const query = ref('')
const processedQuery = computed(() => query.value.trim())
const canHideMostResults = computed(() => canHideMostSearchResults(store.getters, searchSettings.value.type))
const visibleResults = computed(() => getVisibleSearchResults(shownResults.value, store.getters, searchSettings.value.type))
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

/** The tab's filter button and next search go on from the search on screen */
function restoreActiveSearchFilters() {
  store.commit('setSearchSettings', { tabId, value: pageSettings.value })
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

watch([() => store.getters.getSearchMinimumViews, () => store.getters.getHideSearchShorts], () => loadMoreIfFewVisible())

// Null while the page is left. Naming the platform in the address, and other
// changes to it that leave the search the same, don't search again.
const searchKey = computed(() => isOwnRoute()
  ? JSON.stringify([route.params.query.trim(), route.query.spellCorrection !== 'false', pageSettings.value])
  : null)

watch(searchKey, (key) => {
  if (key === null) {
    // Results for the search the page is leaving are no longer shown
    searchRequestId++
    return
  }

  query.value = route.params.query.trim()
  restoreActiveSearchFilters()

  setTabTitle(processedQuery.value)
  search()
})

// Android keeps a search page mounted for Back. Showing it again changes no
// route, so give the tab's shared filters back to the search on screen.
useTabLifecycle({
  afterNavigate: restoreActiveSearchFilters
})

/**
 * Replaces results that a setting made outdated and ignores responses still
 * loading for them. The setting cleared the search cache before this runs.
 */
function restartSearch() {
  // A failed search would keep them
  shownResults.value = []
  nextPageRef.value = null
  search()
}

watch(showFamilyFriendlyOnly, (enabled) => {
  if (enabled) restartSearch()
})

// The preferred backend when the search started, or null once it changed
let searchBackend = null
let checksWhenShown = false

const isShown = computed(() => (isTabPresented?.value ?? true) && isOwnRoute())

// A hidden page drops what it still loads, and searches again once it shows
watch([backendPreference, isShown], ([backend, shown], [previousBackend]) => {
  if (backend !== previousBackend) {
    dropPendingRequests()
    searchBackend = null
  }
  if (!shown) return
  if (searchBackend === null) restartSearch()
  else if (checksWhenShown) loadMoreIfFewVisible()
})

onMounted(() => {
  query.value = route.params.query
  setTabTitle(processedQuery.value)

  searchSettings.value = pageSettings.value
  restoreActiveSearchFilters()
  // So the page searches the same platform again after a restart
  if (route.query.platform === undefined) {
    router.replace({ query: { ...route.query, platform: searchPlatform.value }, state: { preserveScroll: true } })
  }

  search()
})

/** Searches for the page's query with its settings */
function search() {
  checkSearchCache({
    query: processedQuery.value,
    options: {},
    searchSettings: pageSettings.value,
    spellCorrection: route.query.spellCorrection !== 'false'
  })
}

function updateSearchHistoryEntry(searchSettings) {
  const persistentSearchHistoryPayload = {
    query: processedQuery.value,
    lastUpdatedAt: Date.now(),
    searchSettings: { ...searchSettings, features: [...searchSettings.features] }
  }

  store.dispatch('updateSearchHistoryEntry', persistentSearchHistoryPayload)
}

function checkSearchCache(payload) {
  dropPendingRequests()
  searchBackend = backendPreference.value
  // Other platforms search on their own
  if (searchPlatform.value !== YOUTUBE) {
    isLoading.value = false
    if (rememberSearchHistory.value) updateSearchHistoryEntry(payload.searchSettings)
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
    // The settings that hide results can have changed since the results were cached.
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
  // Results of the previous backend can arrive just before the page drops its requests
  if (!isIncognitoTab.value && backendPreference.value === searchBackend) store.commit('addToSessionSearchHistory', payload)
}

// Cancels the local search that a newer one or leaving the page replaced.
let searchAbortController = null

function dropPendingRequests() {
  searchRequestId++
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

  const visibleBefore = visibleResults.value.length
  shownResults.value = applyVideoMetadata(shownResults.value, metadata)
  // Counts that arrive late can hide results the page counted as shown.
  if (visibleResults.value.length < visibleBefore) loadMoreIfFewVisible()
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
  if (method === 'cookies' && !continues) searchPage.value = 1
  await performAuthenticatedSearch(method, method === 'account' && continues ? nextPageRef.value : null)
  if (requestId === searchRequestId) loadMoreIfFewVisible()
}

/**
 * @param {'account' | 'cookies'} method
 * @param {string | null} [continuation] the next page of earlier results from the account
 */
async function performAuthenticatedSearch(method, continuation = null) {
  if (showFamilyFriendlyOnly.value) return
  const requestId = searchRequestId
  const usesAccount = method === 'account'
  const account = continuation ? resultsAccount : getCurrentYouTubeAccount()
  const page = searchPage.value
  const firstPage = usesAccount ? !continuation : page === 1
  retryingWith.value = method
  failedRetry.value = null
  try {
    const response = usesAccount
      ? await searchWithYouTubeAccount(processedQuery.value, searchParams.value, continuation, account)
      : await ytDlp.ytDlpSearch(processedQuery.value, searchParams.value, page)
    if (requestId !== searchRequestId || showFamilyFriendlyOnly.value) return
    if (!response || response.error || (firstPage && response.results.length === 0)) {
      throw new Error(response?.error ?? `The ${usesAccount ? 'YouTube account' : 'cookie'} search returned no results`)
    }
    searchNotice.value = null
    searchCorrection.value = null
    // A failed page of the replaced results no longer pauses loading more
    if (firstPage) nextPageFailed.value = false
    shownResults.value = firstPage ? response.results : shownResults.value.concat(response.results)
    searchSucceeded.value = true
    if (usesAccount) {
      apiUsed.value = 'youtube-account'
      resultsAccount = account
      nextPageRef.value = response.continuation
      hasMoreResults.value = response.results.length > 0 && response.continuation !== null
    } else {
      apiUsed.value = 'yt-dlp'
      nextPageRef.value = null
      hasMoreResults.value = response.hasMoreResults
      searchPage.value++
    }
    // Account-derived results stay in this tab and do not enter the shared cache.
    updateSubscriptionDetails(response.results)
    fillMissingMetadata(processedQuery.value, response.results)
  } catch (error) {
    if (requestId === searchRequestId) {
      console.error(error)
      failedRetry.value = method
      if (!firstPage) hasMoreResults.value = false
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

// The minimum views and hidden Shorts can take most of a page, so a load continues with
// further pages until it shows enough new results, up to a limit.
const MINIMUM_NEW_VISIBLE_RESULTS = 10
const MAX_PAGES_PER_LOAD = 5

/**
 * @param {number} visibleBefore the number of results shown before the load
 */
function needsMoreVisibleResults(visibleBefore) {
  return canHideMostResults.value && searchPlatform.value === YOUTUBE && searchSucceeded.value && hasMoreResults.value && !nextPageFailed.value && !isLoading.value &&
    visibleResults.value.length - visibleBefore < MINIMUM_NEW_VISIBLE_RESULTS
}

function loadMoreIfFewVisible() {
  // A hidden page waits with the new backend's search until it shows
  if (searchBackend === null) return
  checksWhenShown = !isShown.value
  if (checksWhenShown) return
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
    await performAuthenticatedSearch('cookies')
  } else if (apiUsed.value === 'youtube-account') {
    await performAuthenticatedSearch('account', nextPageRef.value)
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
