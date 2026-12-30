// @ts-check
// A search on YouTube, from the local API or an Invidious server, and with the
// user's account or cookies for results that YouTube hides from others.
import { computed, onScopeDispose, shallowReactive, shallowRef, watch } from 'vue'
import store from '../../renderer/store/index'
import { usesInvidiousApi } from '../../apiBackends'
import { SEARCH_CHAR_LIMIT } from '../../constants'
import { invidiousFallbackSignal, requestLocalWithFallback } from '../../renderer/helpers/api/fallback'
import { getInvidiousSearchResults } from '../../renderer/helpers/api/invidious'
import { extractLocalCacheableSearchContinuation, getLocalMissingVideoMetadata, getLocalSearchContinuation, getLocalSearchResults } from '../../renderer/helpers/api/local'
import { applyVideoMetadata } from '../../renderer/helpers/api/missing-video-metadata'
import { getCurrentYouTubeAccount, searchWithYouTubeAccount } from '../../renderer/helpers/api/youtube-account'
import { hasConfiguredRestrictedPlaybackAuthentication } from '../../renderer/helpers/restricted-playback'
import { getInvidiousApiErrorMessage, searchFiltersMatch, showApiErrorToast, showInvidiousFallbackToast } from '../../renderer/helpers/utils'
import { canHideMostSearchResults, getVisibleSearchResults } from '../../renderer/helpers/visibleSearchResults'
import { getYouTubeChannelKey, isSignedInToYouTube } from '../../renderer/helpers/youtube-account-state'
import { ytDlp } from '../../renderer/helpers/ytDlp'
import { supportsYtDlp } from '../../renderer/helpers/ytDlpCapabilities'
import { showError, showToast } from '../actions/toasts.js'
import { t } from '../format/text.js'
import { createList, listInfo } from '../lists.js'

// The minimum views and hidden Shorts can take most of a page, so a load goes on until it shows enough new results.
const MINIMUM_NEW_VISIBLE_RESULTS = 10
const MAX_PAGES_PER_LOAD = 5

// The interface puts the query there, which can be a link.
const QUERY_PLACE = { query: '{query}' }

/** Keeps the names and avatars of subscribed channels that a search found up to date. @param {any[]} results */
function updateFoundSubscriptions(results) {
  /** @type {Set<string>} */
  const subscribed = store.getters.getSubscribedChannelIdSet
  const secure = (/** @type {string | undefined} */ url) => url?.replace(/^\/\//, 'https://')
  const channels = results.filter(result => result.type === 'channel' && subscribed.has(result.id ?? result.authorId)).map(result => result.dataSource === 'local'
    ? {
        channelId: result.id,
        // The saved name stays until the original one is known.
        channelName: store.getters.getAvoidTranslation === 'entire_app' && !result.isGame ? undefined : result.name,
        channelThumbnailUrl: secure(result.thumbnail),
        channelHandle: result.handle,
      }
    : {
        channelId: result.authorId,
        channelName: result.author,
        // Yattee servers can return channels without avatars.
        channelThumbnailUrl: secure(result.authorThumbnails?.[0]?.url),
        channelHandle: result.channelHandle,
      })
  if (channels.length === 1) store.dispatch('updateSubscriptionDetails', channels[0])
  else if (channels.length > 1) store.dispatch('batchUpdateSubscriptionDetails', channels)
}

/**
 * @param {{ query: string, settings: any, spellCorrection: boolean, incognito: boolean }} input
 * @param {string} listId
 * @param {import('vue').Ref<boolean>} shown
 */
export function createYouTubeSearch({ query, settings, spellCorrection, incognito }, listId, shown) {
  const { getters } = store
  const results = shallowRef(/** @type {any[]} */ ([]))
  const status = shallowReactive({
    loading: true,
    loadingMore: false,
    moreFailed: false,
    hasMore: true,
    failed: false,
    api: /** @type {'local' | 'invidious' | 'account' | 'cookies'} */ ('local'),
    notice: /** @type {any} */ (null),
    correction: /** @type {any} */ (null),
    retrying: /** @type {'account' | 'cookies' | null} */ (null),
    failedRetry: /** @type {'account' | 'cookies' | null} */ (null),
  })
  const tooLong = query.length > SEARCH_CHAR_LIMIT
  /** @type {any} */
  let continuation = null
  let page = 1
  let params = ''
  let requestId = 0
  /** The sign-in that found the account's results, which their next pages need. @type {any} */
  let account = null
  const controller = new AbortController()
  /** The preferred backend when the search started, or null once it changed. @type {string | null} */
  let searchBackend = null
  let checksWhenShown = false

  const backend = () => ({ backend: getters.getBackendPreference, fallback: getters.getBackendFallback })
  const visible = computed(() => getVisibleSearchResults(results.value, getters, settings.type))
  const list = createList(listId, {
    items: () => visible.value,
    context: { page: 'search', incognito, subscribedBadges: true, canHideVideo: true },
    hasMore: () => status.hasMore && !status.loading,
    async more() {
      await loadMore(visible.value.length)
      if (status.moreFailed) throw new Error(t("User Playlists.SinglePlaylistView['More videos could not be loaded.']"))
    },
  })

  const canUseAccount = () => Boolean(process.env.SUPPORTS_LOCAL_API) && isSignedInToYouTube(getters)
  const canUseCookies = () => supportsYtDlp && hasConfiguredRestrictedPlaybackAuthentication(getters, supportsYtDlp)

  /** Regular searches are cached for the session, incognito ones leave no trace. @param {object} [extra] */
  function cache(extra = {}) {
    // Results of the previous backend can arrive just before the page drops its requests.
    if (incognito || getters.getBackendPreference !== searchBackend) return
    store.commit('addToSessionSearchHistory', {
      query,
      data: results.value,
      searchSettings: settings,
      hasMoreResults: status.hasMore,
      searchNotice: status.notice,
      searchCorrection: status.correction,
      searchParams: params,
      spellCorrection,
      apiUsed: status.api,
      ...extra,
    })
  }

  /** Fills in what results lack, such as view counts, which arrives later. @param {any[]} found */
  async function fillMetadata(found) {
    const request = requestId
    const { api } = status
    const metadata = await getLocalMissingVideoMetadata(found)
    if (metadata.size === 0 || request !== requestId || status.api !== api) return
    const visibleBefore = visible.value.length
    results.value = applyVideoMetadata(results.value, metadata)
    // Counts that arrive late can hide results that counted as shown.
    if (visible.value.length < visibleBefore) loadMoreIfFewVisible()
    // The account's results stay out of the cache.
    if (api === 'local') cache({ nextPageRef: continuation ? extractLocalCacheableSearchContinuation(continuation) : null })
  }

  async function searchLocal() {
    const request = requestId
    status.loading = true
    try {
      const response = /** @type {any} */ (await requestLocalWithFallback(backend(), controller.signal, (/** @type {any} */ signal) =>
        getLocalSearchResults(query, settings, getters.getShowFamilyFriendlyOnly, signal, spellCorrection)))
      if (request !== requestId) return false
      results.value = response.results
      continuation = response.continuationData
      params = response.searchParams
      Object.assign(status, {
        api: 'local',
        notice: response.searchNotice,
        correction: response.searchCorrection,
        hasMore: response.results.length > 0 && continuation != null,
        failed: false,
        loading: false,
      })
      cache({ nextPageRef: continuation ? extractLocalCacheableSearchContinuation(continuation) : null })
      updateFoundSubscriptions(response.results)
      fillMetadata(response.results)
      return true
    } catch (error) {
      if (request !== requestId) return false
      console.error(error)
      showApiErrorToast(t('Local API Error (Click to copy)'), error)
      if (getters.getBackendPreference === 'local' && getters.getBackendFallback) {
        showToast({ message: t('Falling back to Invidious API'), icon: ['fas', 'right-left'] })
        return await searchInvidious()
      }
      Object.assign(status, { loading: false, failed: true, hasMore: false })
      return false
    }
  }

  /** @returns {Promise<boolean>} */
  async function searchInvidious() {
    const request = requestId
    const first = page === 1
    if (first) status.loading = true
    try {
      // Only the first page falls back.
      const signal = first ? invidiousFallbackSignal(backend()) : undefined
      const { results: found, rawResultsCount } = /** @type {any} */ (await getInvidiousSearchResults(query, page, settings, signal))
      if (request !== requestId) return false
      if (!found) throw new Error('Invidious returned no search results')
      results.value = first ? found : results.value.concat(found)
      page++
      // A page can have only results that the app doesn't show, with more pages after it.
      Object.assign(status, { api: 'invidious', hasMore: rawResultsCount > 0, correction: null, failed: false, loading: false })
      cache({ searchPage: page })
      updateFoundSubscriptions(found)
      return true
    } catch (error) {
      if (request !== requestId) return false
      console.error(error)
      showApiErrorToast(getInvidiousApiErrorMessage(getters.getBackendPreference), error)
      if (!first) {
        status.moreFailed = true
      } else if (process.env.SUPPORTS_LOCAL_API && usesInvidiousApi(getters.getBackendPreference) && getters.getBackendFallback) {
        showInvidiousFallbackToast(getters.getBackendPreference)
        return await searchLocal()
      } else {
        Object.assign(status, { loading: false, failed: true, hasMore: false })
      }
      return false
    }
  }

  async function nextLocalPage() {
    const request = requestId
    try {
      const { results: found, continuationData } = /** @type {any} */ (await getLocalSearchContinuation(continuation))
      if (request !== requestId) return
      continuation = continuationData
      results.value = results.value.concat(found)
      status.hasMore = found.length > 0 && continuation != null
      cache({ nextPageRef: continuation ? extractLocalCacheableSearchContinuation(continuation) : null })
      updateFoundSubscriptions(found)
      fillMetadata(found)
    } catch (error) {
      if (request !== requestId) return
      console.error(error)
      showApiErrorToast(t('Local API Error (Click to copy)'), error)
      // Another backend can only start over, which would replace the loaded results.
      status.moreFailed = true
    }
  }

  /** @param {any} token the next page of earlier results */
  async function searchWithAccount(token) {
    const request = requestId
    status.retrying = 'account'
    status.failedRetry = null
    const current = token ? account : getCurrentYouTubeAccount()
    try {
      const response = /** @type {any} */ (await searchWithYouTubeAccount(query, params, token, current))
      if (request !== requestId || getters.getShowFamilyFriendlyOnly) return
      if (!token && response.results.length === 0) throw new Error('The YouTube account search returned no results')
      account = current
      continuation = response.continuation
      showAuthenticated('account', response.results, !token, response.results.length > 0 && response.continuation !== null)
    } catch (error) {
      failAuthenticated('account', request, error, Boolean(token))
    } finally {
      if (request === requestId) status.retrying = null
    }
  }

  async function searchWithCookies() {
    const request = requestId
    const first = page === 1
    status.retrying = 'cookies'
    status.failedRetry = null
    try {
      const response = await ytDlp.ytDlpSearch(query, params, page)
      if (request !== requestId || getters.getShowFamilyFriendlyOnly) return
      if (!response || response.error || (first && response.results.length === 0)) throw new Error('Authenticated search failed')
      page++
      continuation = null
      showAuthenticated('cookies', response.results, first, response.hasMoreResults)
    } catch (error) {
      failAuthenticated('cookies', request, error, !first)
    } finally {
      if (request === requestId) status.retrying = null
    }
  }

  /** Results of an account stay in this page. @param {'account' | 'cookies'} api @param {any[]} found @param {boolean} first @param {boolean} hasMore */
  function showAuthenticated(api, found, first, hasMore) {
    results.value = first ? found : results.value.concat(found)
    Object.assign(status, { api, notice: null, hasMore, failed: false, moreFailed: false, ...(first ? { correction: null } : {}) })
    // A retry loads the page without the list.
    list.state.error = null
    updateFoundSubscriptions(found)
    fillMetadata(found)
  }

  /** @param {'account' | 'cookies'} method @param {number} request @param {unknown} error @param {boolean} more */
  function failAuthenticated(method, request, error, more) {
    if (request !== requestId) return
    console.error(error)
    status.failedRetry = method
    if (more) status.moreFailed = true
  }

  /** Searches again as a signed-in user. @param {'account' | 'cookies'} method */
  async function retryWith(method) {
    if (status.retrying !== null || getters.getShowFamilyFriendlyOnly || !(method === 'account' ? canUseAccount() : canUseCookies())) return
    // Results of another sign-in or channel start over.
    const continues = status.api === method &&
      (method === 'cookies' || getYouTubeChannelKey(account) === getYouTubeChannelKey(getCurrentYouTubeAccount()))
    if (!continues) {
      // These results replace the others, so a page still loading for those is dropped.
      requestId++
      Object.assign(status, { loadingMore: false, moreFailed: false })
      list.restart()
    }
    const request = requestId
    if (method === 'account') {
      await searchWithAccount(continues ? continuation : null)
    } else {
      if (!continues) page = 1
      await searchWithCookies()
    }
    if (request === requestId) loadMoreIfFewVisible()
  }

  /** @param {number} before the results shown before the load */
  const needsMore = before => canHideMostSearchResults(getters, settings.type) && !status.failed && status.hasMore && !status.moreFailed && !status.loading &&
    visible.value.length - before < MINIMUM_NEW_VISIBLE_RESULTS

  function loadMoreIfFewVisible() {
    // A hidden page waits with the new backend's search until it shows.
    if (searchBackend === null) return
    checksWhenShown = !shown.value
    if (checksWhenShown) return
    if (!status.loadingMore && needsMore(0)) loadMore(0)
  }

  /** @param {number} before */
  async function loadMore(before) {
    // A page of the results that a retry replaces would mix into its own.
    if (status.loadingMore || status.retrying !== null) return
    const request = requestId
    status.loadingMore = true
    try {
      for (let pages = 1; pages <= MAX_PAGES_PER_LOAD; pages++) {
        status.moreFailed = false
        if (status.api === 'cookies') await searchWithCookies()
        else if (status.api === 'account') await searchWithAccount(continuation)
        else if (status.api === 'invidious') await searchInvidious()
        else if (continuation !== null) await nextLocalPage()
        else status.hasMore = false
        if (request !== requestId || !needsMore(before)) break
      }
    } finally {
      if (request === requestId) status.loadingMore = false
    }
  }

  async function start() {
    requestId++
    searchBackend = getters.getBackendPreference
    Object.assign(status, { loading: true, failed: false, moreFailed: false, loadingMore: false, notice: null, correction: null, retrying: null, failedRetry: null, hasMore: true })
    list.restart()
    results.value = []
    continuation = null
    page = 1
    if (tooLong) {
      Object.assign(status, { loading: false, hasMore: false })
      showError(t('Search character limit', { searchCharacterLimit: SEARCH_CHAR_LIMIT }))
      return
    }
    const cached = getters.getSessionSearchHistory.find((/** @type {any} */ search) => search.query === query &&
      searchFiltersMatch(settings, search.searchSettings) && (search.spellCorrection ?? true) === spellCorrection)
    if (cached) {
      results.value = cached.data
      continuation = cached.nextPageRef ?? null
      params = cached.searchParams ?? ''
      page = cached.searchPage ?? 1
      Object.assign(status, {
        loading: false,
        api: cached.apiUsed,
        notice: cached.searchNotice ?? null,
        correction: cached.searchCorrection ?? null,
        hasMore: cached.hasMoreResults ?? (cached.apiUsed === 'local' ? continuation !== null : true),
      })
      // The settings that hide results can have changed since the results were cached.
      loadMoreIfFewVisible()
      return
    }
    const request = requestId
    const found = await (getters.getBackendPreference === 'local' ? searchLocal() : searchInvidious())
    if (found && request === requestId) loadMoreIfFewVisible()
  }

  watch([() => getters.getSearchMinimumViews, () => getters.getHideSearchShorts], loadMoreIfFewVisible)
  // These settings clear the cache first. Unrestricted results are replaced.
  watch(() => getters.getShowFamilyFriendlyOnly, enabled => { if (enabled) start() })
  // A hidden page drops what it still loads, and searches again once it shows.
  watch([() => getters.getBackendPreference, shown], ([backend, isShown], [previousBackend]) => {
    if (backend !== previousBackend) {
      requestId++
      searchBackend = null
    }
    if (!isShown) return
    if (searchBackend === null) start()
    else if (checksWhenShown) loadMoreIfFewVisible()
  })
  onScopeDispose(() => {
    requestId++
    controller.abort()
  })
  start()

  return {
    state() {
      const { notice, correction, api } = status
      const retries = [
        ...(canUseAccount() ? [{ id: 'account', label: t('Video.Retry With YouTube Account'), icon: 'circle-user', loading: status.retrying === 'account' }] : []),
        ...(canUseCookies() ? [{ id: 'cookies', label: t('Video.Try With Configured Cookies'), icon: 'cookie', loading: status.retrying === 'cookies' }] : []),
      ]
      const isEmpty = !status.loading && !status.failed && results.value.length === 0
      // YouTube sometimes returns nothing without saying that it wants an age confirmation.
      const offersRetry = !getters.getShowFamilyFriendlyOnly && (notice ? notice.requiresAuthentication === true : status.failedRetry !== null || (isEmpty && api === 'local'))
      return {
        loading: status.loading,
        failed: status.failed,
        correction: correction
          ? {
              kind: correction.type === 'didYouMean' ? 'didYouMean' : correction.type === 'showingResultsFor' ? 'showingResultsFor' : 'includingResultsFor',
              query: correction.correctedQuery,
              label: correction.type === 'didYouMean'
                ? t('Search Filters.Did you mean', QUERY_PLACE)
                : correction.type === 'showingResultsFor' ? t('Search Filters.Showing results for', QUERY_PLACE) : t('Search Filters.Including results for', QUERY_PLACE),
              originalLabel: correction.canSearchOriginal ? (correction.type === 'showingResultsFor' ? t('Search Filters.Search instead for', QUERY_PLACE) : t('Search Filters.Search only for', QUERY_PLACE)) : undefined,
              originalQuery: correction.canSearchOriginal ? query : undefined,
            }
          : null,
        notice: notice ? { title: notice.title, body: notice.body } : null,
        retries: offersRetry ? retries : [],
        retryHint: offersRetry && retries.length === 0
          ? notice ? t('Video.Configure Restricted Playback Cookies Hint') : t('Search Filters.Possible Age Restriction Hint')
          : null,
        retryError: status.failedRetry === 'account' ? t('Search Filters.Account Search Failed') : status.failedRetry === 'cookies' ? t('Search Filters.Cookie Search Failed') : null,
        failedSources: [],
        pending: null,
        end: !status.loading && !status.hasMore && results.value.length > 0 ? t('Search Filters.There are no more results for this search') : null,
        empty: !status.loading && !status.failed && visible.value.length === 0 && !notice && status.failedRetry === null && status.retrying === null
          ? t('Channel.Your search results have returned 0 results')
          : null,
        list: listInfo(list),
      }
    },
    retry: start,
    retryWith,
  }
}
