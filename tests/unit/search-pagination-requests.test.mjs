import assert from 'node:assert/strict'
import { markRaw } from 'vue'
import { usesInvidiousApi } from '../../src/apiBackends.js'
import { applyVideoMetadata } from '../../src/renderer/helpers/api/missing-video-metadata.js'
import { withoutLowViewSearchResults } from '../../src/renderer/helpers/search-minimum-views.js'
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
}).addToSessionSearchHistory`, { searchFiltersMatch: () => true, MAX_SESSION_SEARCHES: 30, markRaw })

function deferred () {
  let resolve, reject
  const promise = new Promise((_resolve, _reject) => {
    resolve = _resolve
    reject = _reject
  })
  return { promise, resolve, reject }
}

function createSearch (backend, { searchResults = [], missingMetadata = async () => new Map(), ytDlpSearch = null, accountSearch = null, incognito = false, minimumViews = 0, continuationPages = null, searchContinuation = null, searchError = null } = {}) {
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
    searchSucceeded: { value: true },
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
    failedRetry: { value: null },
    retryingWith: { value: null },
    account: { key: 'first account' }
  }
  const continuation = (...args) => {
    requests.push(args)
    if (continuationPages) return Promise.resolve(continuationPages[requests.length - 1])
    assert.ok(requests.length <= 2, 'a superseded request must not trigger a fallback')
    return requests.length === 1 ? previous.promise : current.promise
  }
  const { checkSearchCache, nextPage, retryAuthenticatedSearch, loadMoreIfFewVisible } = vm.runInNewContext(`
    let searchRequestId = 0
    ${handlers}
    ;({ checkSearchCache, nextPage, retryAuthenticatedSearch, loadMoreIfFewVisible })
  `, {
    ...state,
    processedQuery: { get value () { return state.query.value.trim() } },
    sessionSearchHistory: { value: history },
    minimumViews: { value: minimumViews },
    platform: { value: undefined },
    visibleResults: { get value () { return withoutLowViewSearchResults(state.shownResults.value, minimumViews) } },
    searchPlatform: { value: 'youtube' },
    backendPreference: { value: backend },
    backendFallback: { value: !searchError },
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
    searchWithYouTubeAccount: accountSearch,
    resultsAccount: null,
    getCurrentYouTubeAccount: () => state.account,
    getYouTubeChannelKey: account => account?.key ?? null,
    isRetryingAuthenticated: { get value () { return state.retryingWith.value !== null } },
    authenticatedRetries: { value: [{ method: 'account' }, { method: 'cookies' }] },
    localFallbackSignal: (_options, signal) => signal,
    preferredApiSignal: (_options, signal) => signal,
    requestLocalWithFallback: (_options, signal, request) => request(signal),
    getLocalSearchResults: async (query, _settings, _safetyMode, _signal, spellCorrection) => {
      localSearches.push({ query, spellCorrection })
      if (searchError) throw searchError
      return {
        results: searchResults,
        continuationData: searchContinuation,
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
  return { state, history, previous, current, requests, errors, notices, updatedChannels, localSearches, select, nextPage, retryAuthenticatedSearch, loadMoreIfFewVisible, result }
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
  await search.retryAuthenticatedSearch('cookies')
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

test('searches with the YouTube account, continues its pages and keeps its results out of the cache', async () => {
  const requests = []
  const pages = {
    '': { results: [{ type: 'video', videoId: 'first' }], continuation: 'second page' },
    'second page': { results: [{ type: 'video', videoId: 'second' }], continuation: null }
  }
  const search = createSearch('local', {
    accountSearch: async (query, params, continuation) => {
      requests.push([query, params, continuation])
      if (continuation === 'failing page') throw new Error('Account search failed')
      return pages[continuation ?? '']
    }
  })
  search.state.query.value = 'restricted search'
  search.select('restricted search')
  await new Promise(setImmediate)
  const historyLength = search.history.length

  await search.retryAuthenticatedSearch('account')
  assert.deepEqual(requests, [['restricted search', 'encoded filters', null]], 'the search keeps its filters')
  assert.equal(search.state.apiUsed.value, 'youtube-account')
  assert.equal(search.state.hasMoreResults.value, true)

  await search.nextPage()
  assert.deepEqual(requests.at(-1), ['restricted search', 'encoded filters', 'second page'])
  assert.deepEqual(search.state.shownResults.value.map(result => result.videoId), ['first', 'second'])
  assert.equal(search.state.hasMoreResults.value, false)
  assert.equal(search.history.length, historyLength, 'account results stay out of the shared cache')

  // A failed page keeps the results, and retrying continues where it failed.
  search.state.nextPageRef.value = 'failing page'
  search.state.hasMoreResults.value = true
  await search.nextPage()
  assert.equal(search.state.failedRetry.value, 'account')
  assert.equal(search.state.hasMoreResults.value, false)
  assert.deepEqual(search.state.shownResults.value.map(result => result.videoId), ['first', 'second'])
  await search.retryAuthenticatedSearch('account')
  assert.deepEqual(requests.at(-1), ['restricted search', 'encoded filters', 'failing page'])
  assert.equal(search.state.retryingWith.value, null)
})

test('does not continue account results as another sign-in, and starts over with it', async () => {
  const requests = []
  const search = createSearch('local', {
    accountSearch: async (query, params, continuation, account) => {
      requests.push([continuation, account.key])
      // Like the account API, which refuses a sign-in that ended
      if (account !== search.state.account) throw new Error('Not signed in to the YouTube account that started this')
      return { results: [{ type: 'video', videoId: `${account.key} ${continuation ?? 'first page'}` }], continuation: 'next page' }
    }
  })
  search.state.query.value = 'restricted search'
  search.select('restricted search')
  await new Promise(setImmediate)
  await search.retryAuthenticatedSearch('account')

  search.state.account = { key: 'second account' }
  await search.nextPage()
  assert.deepEqual(requests.at(-1), ['next page', 'first account'], 'the next page keeps the sign-in of the results')
  assert.equal(search.state.failedRetry.value, 'account')

  await search.retryAuthenticatedSearch('account')
  assert.deepEqual(requests.at(-1), [null, 'second account'])
  assert.deepEqual(search.state.shownResults.value.map(result => result.videoId), ['second account first page'])
  await search.nextPage()
  assert.deepEqual(requests.at(-1), ['next page', 'second account'])
})

for (const method of ['account', 'cookies']) {
  test(`drops a local page still loading when ${method} results replace the local ones`, async () => {
    const authenticated = [{ type: 'video', videoId: 'authenticated' }]
    const search = createSearch('local', {
      searchResults: [{ type: 'video', videoId: 'local' }],
      searchContinuation: 'local continuation',
      accountSearch: async () => ({ results: authenticated, continuation: null }),
      ytDlpSearch: async () => ({ results: authenticated, hasMoreResults: false })
    })
    search.state.query.value = 'restricted search'
    search.select('restricted search')
    await new Promise(setImmediate)
    const historyLength = search.history.length

    const localPage = search.nextPage()
    assert.equal(search.state.isLoadingMore.value, true)
    await search.retryAuthenticatedSearch(method)
    assert.equal(search.state.isLoadingMore.value, false, 'the dropped page no longer blocks loading more')
    search.previous.resolve(search.result('stale local page'))
    await localPage

    assert.deepEqual(search.state.shownResults.value.map(result => result.videoId), ['authenticated'])
    assert.equal(search.state.isLoadingMore.value, false)
    assert.equal(search.history.length, historyLength, 'authenticated results stay out of the shared cache')
  })
}

for (const method of ['account', 'cookies']) {
  test(`loads no local page while ${method} results are pending, and resumes loading more after them`, async () => {
    const authenticated = deferred()
    const search = createSearch('local', {
      searchResults: [{ type: 'video', videoId: 'local' }],
      searchContinuation: 'local continuation',
      accountSearch: () => authenticated.promise.then(results => ({ results, continuation: 'account continuation' })),
      ytDlpSearch: () => authenticated.promise.then(results => ({ results, hasMoreResults: true }))
    })
    search.state.query.value = 'restricted search'
    search.select('restricted search')
    await new Promise(setImmediate)
    const failedPage = search.nextPage()
    search.previous.reject(new Error('Pagination failed'))
    await failedPage
    assert.equal(search.state.nextPageFailed.value, true)

    const retry = search.retryAuthenticatedSearch(method)
    await search.nextPage()
    assert.equal(search.requests.length, 1, 'no local page loads while the authenticated results are pending')
    authenticated.resolve([{ type: 'video', videoId: 'authenticated' }])
    await retry

    assert.deepEqual(search.state.shownResults.value.map(result => result.videoId), ['authenticated'])
    assert.equal(search.state.nextPageFailed.value, false, 'the replaced results\' failed page no longer pauses loading more')
  })
}

test('treats an empty first page from the YouTube account as a failure', async () => {
  const search = createSearch('local', { accountSearch: async () => ({ results: [], continuation: null }) })
  search.select('restricted search')
  await new Promise(setImmediate)
  await search.retryAuthenticatedSearch('account')
  assert.equal(search.state.failedRetry.value, 'account')
  assert.equal(search.state.apiUsed.value, 'local')
})

test('loads further pages when the minimum views hide most results, up to a limit', async () => {
  const videos = (prefix, count, viewCount) => Array.from({ length: count }, (_, index) => ({ type: 'video', videoId: `${prefix}${index}`, viewCount }))
  const page = (prefix, count, viewCount) => ({ results: videos(prefix, count, viewCount), continuationData: `${prefix} continuation` })

  const filled = createSearch('local', {
    minimumViews: 1000,
    searchResults: videos('first', 20, 10),
    searchContinuation: 'first continuation',
    continuationPages: [page('low', 20, 999), page('high', 6, 1000), page('more', 6, 5000), page('unused', 20, 5000)]
  })
  filled.select('obscure search')
  await new Promise(setImmediate)
  assert.equal(filled.requests.length, 3, 'stops once enough results show')
  assert.equal(filled.state.isLoadingMore.value, false)

  // A load the user starts needs enough new results too.
  const exhausted = createSearch('local', {
    minimumViews: 1000,
    searchResults: videos('first', 20, 5000),
    searchContinuation: 'first continuation',
    continuationPages: Array.from({ length: 10 }, (_, index) => page(`low${index}-`, 20, 10))
  })
  exhausted.select('obscure search')
  await new Promise(setImmediate)
  assert.equal(exhausted.requests.length, 0, 'a full first page needs no more')
  await exhausted.nextPage()
  assert.equal(exhausted.requests.length, 5, 'gives up after the page limit')
  assert.equal(exhausted.state.isLoadingMore.value, false)
  assert.equal(exhausted.state.hasMoreResults.value, true, 'the user can still load more')
})

test('the minimum views hide only videos with a known lower count', () => {
  const results = [
    { type: 'video', videoId: 'low', viewCount: 999 },
    { type: 'video', videoId: 'enough', viewCount: 1000 },
    { type: 'video', videoId: 'unknown', viewCount: null },
    { type: 'video', videoId: 'unparsed', viewCount: NaN },
    { type: 'video', videoId: 'invidious-unknown', viewCount: -1 },
    { type: 'video', videoId: 'live', viewCount: 3, liveNow: true },
    { type: 'video', videoId: 'premiere', viewCount: 0, isUpcoming: true },
    { type: 'channel', id: 'channel' },
    { type: 'playlist', playlistId: 'playlist', viewCount: 1 }
  ]
  assert.deepEqual(withoutLowViewSearchResults(results, 1000).map(result => result.videoId ?? result.id ?? result.playlistId),
    ['enough', 'unknown', 'unparsed', 'invidious-unknown', 'live', 'premiere', 'channel', 'playlist'])
  assert.equal(withoutLowViewSearchResults(results, 0), results)
})

test('a failed search does not load more pages of the previous one', async () => {
  const search = createSearch('local', {
    minimumViews: 1000,
    searchError: new Error('Search failed'),
    continuationPages: [{ results: [], continuationData: null }]
  })
  search.select('previous search')
  await new Promise(setImmediate)
  search.state.nextPageRef.value = 'previous search continuation'
  const requestCount = search.requests.length

  search.select('failing search')
  await new Promise(setImmediate)
  assert.equal(search.state.shownResults.value.map(result => result.id).join(','), 'previous search')
  assert.equal(search.requests.length, requestCount)
  assert.equal(search.state.searchSucceeded.value, false, 'the page offers no continuation of the failed query')
  // Raising the minimum afterwards fills nothing either.
  search.loadMoreIfFewVisible()
  await new Promise(setImmediate)
  assert.equal(search.requests.length, requestCount)
})

const regionDataCounter = utilsSource.match(/^let regionDataRequest = 0$/m)[0]
const regionDataStart = utilsSource.indexOf('  async getRegionData (')
const regionDataAction = utilsSource.slice(regionDataStart, utilsSource.indexOf('\n  },\n', regionDataStart) + 4)

test('region names from an earlier locale never replace those of a later one', async () => {
  const responses = new Map()
  const context = vm.createContext({
    process: { env: { GEOLOCATION_NAMES: ['de-DE', 'en-US'] } },
    createStaticDataURL: path => path,
    // Each locale's request finishes when the test resolves it.
    fetch: url => new Promise(resolve => responses.set(url, countries => resolve({ json: async () => countries }))),
  })
  const { getRegionData } = vm.runInContext(`${regionDataCounter};\n({\n${regionDataAction}\n})`, context)
  const state = {}
  const commit = (type, value) => { state[type] = value }

  const earlier = getRegionData({ commit }, 'de-DE')
  const later = getRegionData({ commit }, 'en-US')
  responses.get('/static/geolocations/en-US.json')({ names: ['Germany'], codes: ['DE'] })
  await later
  responses.get('/static/geolocations/de-DE.json')({ names: ['Deutschland'], codes: ['XX'] })
  await earlier

  assert.deepEqual(state.setRegionNames, ['Germany'])
  assert.deepEqual(state.setRegionValues, ['DE'])
})
