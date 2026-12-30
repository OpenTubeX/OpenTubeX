import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { nextTick, reactive, ref } from 'vue'

import { loadModule } from '../helpers/load-module.mjs'
import { mountComponent } from '../helpers/mount-component.mjs'

test('changing the backend or family friendly results drops searches cached under the other setting', async () => {
  const { sideEffectHandlers } = await loadModule('src/renderer/store/modules/settings.js')
  for (const [setting, value] of [['showFamilyFriendlyOnly', true], ['backendPreference', 'invidious']]) {
    const commits = []
    sideEffectHandlers[setting]({ commit: (name, value) => commits.push([name, [...value]]) }, value)
    assert.deepEqual(commits, [['setSessionSearchHistory', []]], setting)
  }
})

test('enabling family friendly results searches again instead of keeping unrestricted results', async () => {
  for (const apiUsed of ['local', 'invidious', 'yt-dlp']) {
    const searches = []
    const getters = reactive({ getShowFamilyFriendlyOnly: true })
    const { bindings } = await mountComponent('src/renderer/views/SearchPage/SearchPage.vue', {
      stand: {
        checkSearchCache: ({ query }) => searches.push(query),
        onMounted() {},
        store: { getters },
        useOwnRoute: () => () => true,
        useRouter() {},
        useRoute: () => ({ query: {}, params: { query: 'query' } }),
      },
    })
    bindings.apiUsed.value = apiUsed
    bindings.query.value = 'query'
    getters.getShowFamilyFriendlyOnly = false
    await nextTick()
    assert.deepEqual(searches, [], apiUsed)
    getters.getShowFamilyFriendlyOnly = true
    await nextTick()
    assert.deepEqual(searches, ['query'], apiUsed)
  }
})

test('an open search moves to a new backend, but a hidden one drops its requests and waits until it shows', async () => {
  const searches = []
  const metadataRequests = []
  const caches = []
  const request = backend => {
    const { promise, resolve } = Promise.withResolvers()
    searches.push({ backend, resolve })
    return promise
  }
  const isTabPresented = ref(true)
  const getters = reactive({ getBackendPreference: 'local', getSessionSearchHistory: [], getSearchMinimumViews: 0, getSubscribedChannelIdSet: new Set() })
  await mountComponent('src/renderer/views/SearchPage/SearchPage.vue', {
    stand: {
      store: { getters, commit: name => { if (name === 'addToSessionSearchHistory') caches.push(getters.getBackendPreference) } },
      useOwnRoute: () => () => true,
      useRouter() {},
      useRoute: () => ({ query: { platform: 'youtube' }, params: { query: 'query' } }),
      useTabContext: () => ({ tabId: 'tab', isTabPresented }),
      requestLocalWithFallback: () => request('local'),
      getInvidiousSearchResults: () => request('invidious'),
      getLocalMissingVideoMetadata: async results => {
        metadataRequests.push(results)
        return new Map()
      },
    },
  })
  const backends = () => searches.map(({ backend }) => backend)
  const local = { results: [{ type: 'video', videoId: 'video' }], continuationData: null }

  getters.getBackendPreference = 'invidious'
  await nextTick()
  assert.deepEqual(backends(), ['local', 'invidious'])
  getters.getBackendPreference = 'local'
  await nextTick()
  assert.deepEqual(backends(), ['local', 'invidious', 'local'])

  isTabPresented.value = false
  getters.getBackendPreference = 'invidious'
  await nextTick()
  // Also after a change back, which cleared the cache that the search would have filled.
  getters.getBackendPreference = 'local'
  await nextTick()
  searches[2].resolve(local)
  await setImmediate()
  assert.equal(searches.length, 3)
  assert.deepEqual([metadataRequests, caches], [[], []])

  isTabPresented.value = true
  await nextTick()
  assert.deepEqual(backends(), ['local', 'invidious', 'local', 'local'])
  searches[3].resolve(local)
  await setImmediate()
  assert.deepEqual([metadataRequests.length, caches], [1, ['local']])
})

test('a search of all platforms moves to a new backend, but only with YouTube and once it shows', async () => {
  for (const sourceId of ['youtube', 'peertube']) {
    const signals = []
    const isTabPresented = ref(false)
    const getters = reactive({ getBackendPreference: 'local', getSearchExcludedSources: [], getSubscribedChannelIdSet: new Set() })
    await mountComponent('src/renderer/components/AllPlatformsSearchResults/AllPlatformsSearchResults.vue', {
      props: { query: 'query', type: 'videos' },
      stand: {
        store: { getters },
        useOwnRoute: () => () => true,
        useTabContext: () => ({ tabId: 'tab', isTabPresented }),
        getSearchSources: () => [{ id: sourceId, name: sourceId }],
        createSearchSources: ids => ids.map(id => ({ id, search() {} })),
        createMergedSearch({ signal }) {
          signals.push(signal)
          return { loadMore() {} }
        },
      },
    })
    const usesYouTube = sourceId === 'youtube'
    getters.getBackendPreference = 'invidious'
    await nextTick()
    assert.deepEqual(signals.map(({ aborted }) => aborted), [usesYouTube], sourceId)
    isTabPresented.value = true
    await nextTick()
    assert.deepEqual(signals.map(({ aborted }) => aborted), usesYouTube ? [true, false] : [false], sourceId)
  }
})
