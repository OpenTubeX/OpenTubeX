import assert from 'node:assert/strict'
import { usesInvidiousApi } from '../../src/apiBackends.js'
import { applyVideoMetadata } from '../../src/renderer/helpers/api/missing-video-metadata.js'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

const source = readFileSync(new URL('../../src/renderer/views/SearchPage/SearchPage.vue', import.meta.url), 'utf8')
const start = source.indexOf('function checkSearchCache(')
const end = source.indexOf('/**\n * @param {any[]} results', start)
assert.ok(start >= 0 && end > start, 'Update the harness after changing the search handler boundaries')
const handlers = source.slice(start, end)
const utilsSource = readFileSync(new URL('../../src/renderer/store/modules/utils.js', import.meta.url), 'utf8')
const mutationStart = utilsSource.indexOf('  addToSessionSearchHistory (')
const mutationEnd = utilsSource.indexOf('  setShowAddToPlaylistPrompt (', mutationStart)
assert.ok(mutationStart >= 0 && mutationEnd > mutationStart, 'Update the harness after changing the search cache mutation boundaries')
const addToSessionSearchHistory = vm.runInNewContext(`({
  ${utilsSource.slice(mutationStart, mutationEnd)}
}).addToSessionSearchHistory`, { searchFiltersMatch: () => true, MAX_SESSION_SEARCHES: 30 })

function deferred () {
  let resolve, reject
  const promise = new Promise((_resolve, _reject) => {
    resolve = _resolve
    reject = _reject
  })
  return { promise, resolve, reject }
}

function createSearch (backend, { searchResults = [], missingMetadata = async () => new Map(), ytDlpSearch = null, incognito = false } = {}) {
  const previous = deferred()
  const current = deferred()
  const requests = []
  const errors = []
  const notices = []
  const updatedChannels = []
  const localSearches = []
  const searchSettings = { prioritize: 'relevance', time: '', type: 'all', duration: '', features: [] }
  const history = ['previous search', 'cached replacement'].map(query => ({
    query,
    data: [{ id: query }],
    searchSettings,
    nextPageRef: `${query} continuation`,
    searchPage: 2,
    hasMoreResults: true,
    apiUsed: backend
  }))
  const state = {
    query: { value: '' },
    isLoading: { value: false },
    isLoadingMore: { value: false },
    nextPageFailed: { value: false },
    hasMoreResults: { value: true },
    apiUsed: { value: backend },
    localSearchCompleted: { value: false },
    searchSettings: { value: searchSettings },
    searchPage: { value: 1 },
    nextPageRef: { value: null },
    shownResults: { value: [] },
    searchNotice: { value: null },
    searchCorrection: { value: null },
    spellCorrection: { value: true },
    searchParams: { value: '' },
    cookieSearchFailed: { value: false },
    isRetryingWithCookies: { value: false }
  }
  const continuation = (...args) => {
    requests.push(args)
    assert.ok(requests.length <= 2, 'a superseded request must not trigger a fallback')
    return requests.length === 1 ? previous.promise : current.promise
  }
  const { checkSearchCache, nextPage, retrySearchWithCookies } = vm.runInNewContext(`
    let searchRequestId = 0
    ${handlers}
    ;({ checkSearchCache, nextPage, retrySearchWithCookies })
  `, {
    ...state,
    processedQuery: { get value () { return state.query.value.trim() } },
    sessionSearchHistory: { value: history },
    searchPlatform: { value: 'youtube' },
    backendPreference: { value: backend },
    backendFallback: { value: true },
    rememberSearchHistory: { value: false },
    isIncognitoTab: { value: incognito },
    showFamilyFriendlyOnly: { value: false },
    searchFiltersMatch: () => true,
    SEARCH_CHAR_LIMIT: 1000,
    store: {
      commit: (name, payload) => {
        assert.equal(name, 'addToSessionSearchHistory')
        addToSessionSearchHistory({ sessionSearchHistory: history }, payload)
      }
    },
    getLocalSearchContinuation: continuation,
    getLocalMissingVideoMetadata: missingMetadata,
    applyVideoMetadata,
    ytDlp: { ytDlpSearch },
    cookiesConfigured: { value: true },
    getLocalSearchResults: async (query, _settings, _safetyMode, _signal, spellCorrection) => {
      localSearches.push({ query, spellCorrection })
      return {
        results: searchResults,
        continuationData: null,
        searchNotice: null,
        searchCorrection: spellCorrection ? { type: 'showingResultsFor', correctedQuery: `${query} corrected` } : null,
        searchParams: 'encoded filters'
      }
    },
    getInvidiousSearchResults: continuation,
    extractLocalCacheableSearchContinuation: value => value,
    updateSubscriptionDetails: results => updatedChannels.push(results),
    showApiErrorToast: (...args) => notices.push(args),
    showToast: message => notices.push(message),
    showInvidiousFallbackToast: () => notices.push('direct fallback warning'),
    getInvidiousApiErrorMessage: () => 'Invidious API Error (Click to copy)',
    usesInvidiousApi,
    t: text => text,
    console: { error: error => errors.push(error) },
    process: { env: { SUPPORTS_LOCAL_API: true } },
    AbortController
  })
  const select = (query, spellCorrection) => checkSearchCache({ query, searchSettings, options: {}, spellCorrection })
  const result = id => backend === 'local'
    ? { results: [{ id }], continuationData: `${id} continuation` }
    : { results: [{ id }], validResultsCount: 1, rawResultsCount: 1 }
  return { state, history, previous, current, requests, errors, notices, updatedChannels, localSearches, select, nextPage, retrySearchWithCookies, result }
}

for (const backend of ['local', 'invidious']) {
  test(`${backend} keeps the loaded results when a continuation fails`, async () => {
    const search = createSearch(backend)
    search.select('previous search')
    const failedPage = search.nextPage()
    search.previous.reject(new Error('Pagination failed'))
    await failedPage

    assert.equal(search.state.shownResults.value.map(result => result.id).join(','), 'previous search')
    assert.equal(search.state.apiUsed.value, backend)
    assert.equal(search.state.nextPageFailed.value, true, 'automatic loading waits for a retry')
    assert.equal(search.localSearches.length, 0, 'no fallback search replaces the results')

    const retry = search.nextPage()
    assert.equal(search.state.nextPageFailed.value, false)
    search.current.resolve(search.result('next result'))
    await retry
    assert.equal(search.state.shownResults.value.map(result => result.id).join(','), 'previous search,next result')
  })
}

for (const backend of ['local', 'invidious']) {
  for (const outcome of ['success', 'failure']) {
    test(`${backend} ignores a superseded pagination ${outcome} while a cached replacement is loading`, async () => {
      const search = createSearch(backend)
      search.select('previous search')
      const previousPage = search.nextPage()
      search.select('cached replacement')
      const currentPage = search.nextPage()
      assert.equal(search.state.isLoadingMore.value, true)

      if (outcome === 'success') search.previous.resolve(search.result('stale result'))
      else search.previous.reject(new Error('Superseded request failed'))
      await previousPage

      assert.equal(search.state.shownResults.value.map(result => result.id).join(','), 'cached replacement')
      assert.equal(search.state.nextPageRef.value, 'cached replacement continuation')
      assert.equal(search.state.searchPage.value, 2)
      assert.equal(search.state.isLoadingMore.value, true)
      assert.equal(search.history[0].data.length, 1)
      assert.equal(search.history[1].data.length, 1)
      assert.equal(search.requests.length, 2)
      assert.equal(search.errors.length, 0)
      assert.equal(search.notices.length, 0)
      assert.equal(search.updatedChannels.length, 0)

      search.current.resolve(search.result('current result'))
      await currentPage
      assert.equal(search.state.shownResults.value.map(result => result.id).join(','), 'cached replacement,current result')
      assert.equal(search.state.isLoadingMore.value, false)
      assert.equal(search.history[1].data.length, 2)
      assert.equal(search.updatedChannels.length, 1)
      if (backend === 'local') assert.equal(search.state.nextPageRef.value, 'current result continuation')
      else assert.equal(search.state.searchPage.value, 3)
    })
  }
}

test('caches searches with and without spelling correction separately', async () => {
  const search = createSearch('local')
  const correction = { type: 'showingResultsFor', correctedQuery: 'speling corrected' }
  search.select('speling')
  await new Promise(setImmediate)
  assert.deepEqual(search.state.searchCorrection.value, correction)

  search.select('speling', false)
  await new Promise(setImmediate)
  assert.equal(search.state.searchCorrection.value, null)
  assert.deepEqual(search.localSearches, [
    { query: 'speling', spellCorrection: true },
    { query: 'speling', spellCorrection: false }
  ])

  search.select('speling')
  search.select('speling', false)
  assert.equal(search.state.spellCorrection.value, false)
  assert.equal(search.state.searchCorrection.value, null)
  search.select('speling')
  assert.deepEqual(search.state.searchCorrection.value, correction)
  assert.equal(search.localSearches.length, 2)
})

test('incognito searches stay out of the cache that regular tabs reuse', async () => {
  const search = createSearch('local', { incognito: true })
  search.select('private search')
  await new Promise(setImmediate)
  assert.ok(!search.history.some(entry => entry.query === 'private search'))
  // The tab still shows what it found
  assert.equal(search.state.localSearchCompleted.value, true)
})

test('fills metadata that Local search results omit', async () => {
  const dates = deferred()
  const search = createSearch('local', {
    searchResults: [{ type: 'video', videoId: 'topic' }, { type: 'video', videoId: 'dated', published: 1 }],
    missingMetadata: () => dates.promise
  })
  search.select('topic search')
  await new Promise(setImmediate)
  assert.equal(search.state.shownResults.value[0].published, undefined)

  dates.resolve(new Map([['topic', { published: 1577836800000 }]]))
  await new Promise(setImmediate)
  assert.deepEqual(search.state.shownResults.value.map(result => result.published), [1577836800000, 1])
  assert.equal(search.history.at(-1).query, 'topic search')
  assert.equal(search.history.at(-1).data, search.state.shownResults.value)
})

for (const change of ['a different search', 'an authenticated retry']) {
  test(`ignores metadata that arrives after ${change}`, async () => {
    const dates = deferred()
    const search = createSearch('local', {
      searchResults: [{ type: 'video', videoId: 'topic' }],
      missingMetadata: () => dates.promise
    })
    search.select('topic search')
    await new Promise(setImmediate)
    const cached = search.history.at(-1)
    const cachedData = cached.data

    if (change === 'a different search') {
      search.select('cached replacement')
    } else {
      search.state.apiUsed.value = 'yt-dlp'
      search.state.shownResults.value = [{ type: 'video', videoId: 'topic' }]
    }
    const shown = search.state.shownResults.value
    dates.resolve(new Map([['topic', { published: 1577836800000 }]]))
    await new Promise(setImmediate)

    assert.equal(search.state.shownResults.value, shown)
    assert.equal(cached.data, cachedData)
    assert.equal(cachedData[0].published, undefined)
  })
}

test('fills metadata that cookie search results omit without caching them', async () => {
  const metadata = deferred()
  const search = createSearch('local', {
    searchResults: [],
    missingMetadata: () => metadata.promise,
    ytDlpSearch: async () => ({ results: [{ type: 'video', videoId: 'restricted', author: '', authorId: '', viewCount: null }], hasMoreResults: false })
  })
  search.select('restricted search')
  await new Promise(setImmediate)
  const historyLength = search.history.length
  const cached = search.history.at(-1)
  const { data: cachedData, apiUsed: cachedApi } = cached
  await search.retrySearchWithCookies()
  assert.equal(search.state.apiUsed.value, 'yt-dlp')

  metadata.resolve(new Map([['restricted', { viewCount: 42, authorId: 'UC' + 'x'.repeat(22), author: 'Creator' }]]))
  await new Promise(setImmediate)
  assert.deepEqual(search.state.shownResults.value, [
    { type: 'video', videoId: 'restricted', author: 'Creator', authorId: 'UC' + 'x'.repeat(22), viewCount: 42 }
  ])
  assert.equal(search.history.length, historyLength)
  assert.equal(search.history.at(-1), cached)
  assert.equal(cached.data, cachedData)
  assert.equal(cached.apiUsed, cachedApi)
})
