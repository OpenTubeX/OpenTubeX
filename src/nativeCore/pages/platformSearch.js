// @ts-check
// Searches of one other platform, and of everything at once.
import { onScopeDispose, shallowReactive, shallowRef, watch } from 'vue'
import store from '../../renderer/store/index'
import { getLocalMissingVideoMetadata } from '../../renderer/helpers/api/local'
import { applyVideoMetadata } from '../../renderer/helpers/api/missing-video-metadata'
import { withoutWatchedDiscoveryVideos } from '../../renderer/helpers/history'
import { getPlatformFetch } from '../../renderer/helpers/platformFetch'
import { withoutLowViewSearchResults } from '../../renderer/helpers/search-minimum-views'
import { getSearchSources } from '../../renderer/helpers/searchPlatforms'
import { createSearchSources } from '../../renderer/helpers/searchSources'
import { getPlatform } from '../../platforms/index'
import { createMergedSearch } from '../../platforms/mergedSearch'
import { appendPlatformResults, platformResultKey } from '../../platforms/results'
import { YOUTUBE } from '../../searchSettings.js'
import { iconName } from '../format/icons.js'
import { locale, t } from '../format/text.js'
import { createList, listInfo } from '../lists.js'
import { platformError, verifyBeforeRetry } from './platformError.js'

const NOTHING = { correction: null, notice: null, retries: [], retryHint: null, retryError: null }

/**
 * @param {{ platform: string, query: string, type: string, filters: { prioritize: string, time: string, duration: string }, incognito: boolean }} input
 * @param {string} listId
 */
export function createPlatformSearch({ platform: platformId, query, type, filters, incognito }, listId) {
  const platform = /** @type {any} */ (getPlatform(platformId))
  const results = shallowRef(/** @type {any[]} */ ([]))
  const status = shallowReactive({ loading: true, continuation: /** @type {string | null} */ (null), error: /** @type {unknown} */ (null) })
  let generation = 0
  const options = () => ({ ...platform.searchOptions?.(store.getters), sort: filters.prioritize, time: filters.time, duration: filters.duration })

  /** @param {boolean} more */
  async function search(more) {
    const current = ++generation
    if (!more) {
      Object.assign(status, { loading: true, continuation: null })
      results.value = []
      list.restart()
    }
    status.error = null
    try {
      const page = await platform.search(getPlatformFetch(platformId), query, type, more ? status.continuation : null, undefined, options())
      if (current !== generation) return
      results.value = more ? appendPlatformResults(results.value, page.results) : page.results
      status.continuation = page.continuation
    } catch (error) {
      if (current !== generation) return
      console.error('Failed to search', error)
      status.error = error
      if (more) throw error
    } finally {
      if (current === generation) status.loading = false
    }
  }
  const list = createList(listId, {
    items: () => results.value,
    key: result => platformResultKey(result),
    context: { page: 'search', incognito, subscribedBadges: true, category: true, canHideVideo: true },
    hasMore: () => status.continuation !== null && !status.loading,
    more: () => search(true),
  })
  // The options can name another server, such as PeerTube's search.
  watch(() => JSON.stringify(options()), () => { search(false) }, { immediate: true })
  onScopeDispose(() => { generation++ })
  return {
    state: () => ({
      ...NOTHING,
      loading: status.loading,
      failed: false,
      failedSources: status.error ? [{ id: platformId, name: platform.name, ...platformError(platformId, status.error) }] : [],
      pending: null,
      end: !status.loading && !status.error && status.continuation === null ? t('Search Filters.There are no more results for this search') : null,
      empty: null,
      list: listInfo(list),
    }),
    async retry() {
      await verifyBeforeRetry(status.error)
      // The list also keeps the error of its next page, until it loads more.
      await (status.continuation === null ? search(false) : list.more())
    },
  }
}

/**
 * @param {{ query: string, type: string, incognito: boolean }} input
 * @param {string} listId
 * @param {import('vue').Ref<boolean>} shown
 */
export function createEverywhereSearch({ query, type, incognito }, listId, shown) {
  const { getters } = store
  const state = shallowRef(/** @type {any} */ ({ results: [], loading: true, pending: [], errors: new Map(), hasMore: false, progress: 0 }))
  /** What YouTube's results lack, by video. */
  const metadata = shallowRef(new Map())
  const searchedIds = shallowRef(/** @type {string[]} */ ([]))
  const included = () => getSearchSources(getters, t).map(source => source.id).filter(id => !getters.getSearchExcludedSources.includes(id))
  // Without those left out or turned off since, such as podcasts together with the RSS feeds.
  const sources = () => getSearchSources(getters, t).filter(({ id }) => searchedIds.value.includes(id) && !getters.getSearchExcludedSources.includes(id))
  /** @type {any} */
  let search = null
  /** @type {AbortController | null} */
  let controller = null
  /** Whether YouTube's results come from the backend used before. */
  let isOutdated = false

  function start() {
    isOutdated = false
    controller?.abort()
    controller = new AbortController()
    const { signal } = controller
    let count = 0
    searchedIds.value = included()
    metadata.value = new Map()
    search = createMergedSearch({
      sources: createSearchSources(searchedIds.value, query, /** @type {any} */ (type)).map(source => ({
        id: source.id,
        // Sources left out meanwhile get no more requests.
        search: async (continuation, sourceSignal) => sources().some(({ id }) => id === source.id) ? await source.search(continuation, sourceSignal) : { results: [], continuation: null },
      })),
      signal,
      onChange(next) {
        state.value = next
        // Users of an Invidious instance or Yattee server don't contact YouTube for it.
        fillMetadata(next.results.slice(count).flatMap((/** @type {any} */ result) => result.kind === 'youtube' && result.local ? [result.data] : []), signal)
        count = next.results.length
      },
    })
    state.value = { results: [], loading: false, pending: [], errors: new Map(), hasMore: false, progress: 0 }
    search.loadMore()
  }

  /** @param {any[]} videos @param {AbortSignal} signal */
  async function fillMetadata(videos, signal) {
    if (videos.length === 0) return
    const found = await getLocalMissingVideoMetadata(videos)
    if (found.size > 0 && !signal.aborted) metadata.value = new Map([...metadata.value, ...found])
  }

  /** The settings that hide videos from YouTube's search hide them here too. */
  function visible() {
    const results = /** @type {any[]} */ (state.value.results)
    const videos = /** @type {any[]} */ (applyVideoMetadata(results.flatMap(result => result.kind === 'youtube' ? [result.data] : []), metadata.value))
    const shown = new Set(withoutLowViewSearchResults(withoutWatchedDiscoveryVideos(videos, getters), getters.getSearchMinimumViews))
    let index = 0
    return results.flatMap(result => {
      if (result.kind !== 'youtube') return [result]
      const data = videos[index++]
      return shown.has(data) ? [data === result.data ? result : { ...result, data }] : []
    })
  }

  const list = createList(listId, {
    items: visible,
    context: { page: 'search', incognito, subscribedBadges: true, platformBadges: true, canHideVideo: true },
    hasMore: () => state.value.hasMore,
    more: async () => { await search?.loadMore() },
  })
  watch(() => JSON.stringify([included(), getters.getPeerTubeSearchServer, getters.getShowFamilyFriendlyOnly]), start, { immediate: true })
  // A hidden page drops what it still loads, and searches again once it shows.
  watch([() => getters.getBackendPreference, shown], ([backend, isShown], [previousBackend]) => {
    if (backend !== previousBackend && searchedIds.value.includes(YOUTUBE)) {
      controller?.abort()
      isOutdated = true
    }
    if (isShown && isOutdated) start()
  })
  onScopeDispose(() => controller?.abort())

  return {
    state() {
      const shown = sources()
      const pending = shown.filter(({ id }) => state.value.pending.includes(id)).map(({ name }) => name)
      const { loading, errors, hasMore, results } = state.value
      // A source that failed first can load again by itself, while the others may have another page.
      const isEmptyAndLoading = results.length === 0 && (loading || (pending.length > 0 && !hasMore))
      return {
        ...NOTHING,
        loading: isEmptyAndLoading,
        failed: false,
        failedSources: shown.flatMap(({ id, name, icon }) => errors.has(id)
          ? [{ id, name, ...platformError(id, errors.get(id), t('Platforms.Load Error', { platform: name })), sourceIcon: iconName(icon) }]
          : []),
        pending: pending.length > 0 && !isEmptyAndLoading
          ? t('Search Filters.Still Searching', { platforms: new Intl.ListFormat([locale(), 'en'], { type: 'conjunction' }).format(pending) })
          : null,
        end: !loading && pending.length === 0 && !hasMore && results.length > 0 ? t('Search Filters.There are no more results for this search') : null,
        empty: !loading && pending.length === 0 && errors.size === 0 && list.entries.value.length === 0 ? t('Channel.Your search results have returned 0 results') : null,
        list: listInfo(list),
      }
    },
    /** @param {string} [source] */
    async retry(source) {
      if (!source) {
        start()
        return
      }
      await verifyBeforeRetry(state.value.errors.get(source))
      search?.retry(source)
    },
  }
}
