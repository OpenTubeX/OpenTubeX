import assert from 'node:assert/strict'
import test from 'node:test'
import { setUpComponent } from '../helpers/mount-component.mjs'

for (const outcome of ['resolve', 'reject']) {
  test(`a ${outcome}d request for a region changed while loading is discarded and refetched`, async () => {
    const requests = []
    const commits = []
    const toasts = []
    const region = { value: 'DE' }
    const errorMessages = { value: { gaming: null, music: null, sports: null, podcasts: null } }
    const { getTrendingInfo } = await setUpComponent('src/renderer/views/Trending/Trending.vue', {
      stand: {
        region,
        sessionStorage: { getItem: () => null },
        currentTab: { value: 'gaming' },
        isLoading: { value: { gaming: false, music: false, sports: false, podcasts: false } },
        errorMessages,
        isBackendSupported: { value: true },
        store: { getters: { getTrendingCacheForRegion: () => ({}) }, commit: (name, payload) => commits.push({ name, payload }) },
        getLocalTrending: (requestedRegion, category) => new Promise((resolve, reject) => {
          requests.push({ requestedRegion, category, resolve, reject })
        }),
        nextTick: () => {},
        showApiErrorToast: (...args) => toasts.push(args),
        console: { error: () => {} }
      }
    })

    getTrendingInfo()
    region.value = 'US'
    if (outcome === 'resolve') {
      requests[0].resolve(['stale'])
    } else {
      requests[0].reject(new Error('stale'))
    }
    await new Promise(resolve => setImmediate(resolve))

    assert.deepEqual(commits, [])
    assert.equal(errorMessages.value.gaming, null)
    assert.equal(toasts.length, 0)
    assert.deepEqual(requests.map(({ requestedRegion, category }) => [requestedRegion, category]), [['DE', 'gaming'], ['US', 'gaming']])

    requests[1].resolve(['current'])
    await new Promise(resolve => setImmediate(resolve))
    const { payload } = commits.find(({ name }) => name === 'setTrendingCache')
    assert.deepEqual([payload.value[0], payload.page, payload.region], ['current', 'gaming', 'US'])
  })
}
