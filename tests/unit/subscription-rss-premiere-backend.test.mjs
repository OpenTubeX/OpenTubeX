import assert from 'node:assert/strict'
import test from 'node:test'

import { usesInvidiousApi } from '../../src/apiBackends.js'
import { parseRssUpcomingInfo } from '../../src/renderer/helpers/api/feed-rss.js'
import { loadModule } from '../helpers/load-module.mjs'

async function lookUp(backend, { supportsLocalApi = true, invidiousVideo = null } = {}) {
  const requests = []
  const { fetchRssVideoUpcomingInfoUncached } = await loadModule('src/renderer/helpers/subscriptions.js', {
    process: { env: { SUPPORTS_LOCAL_API: supportsLocalApi } },
    store: { getters: { getBackendPreference: backend, getApiServerUrl: 'https://invidious.example' } },
    usesInvidiousApi,
    parseRssUpcomingInfo,
    invidiousFetch: async url => {
      requests.push(url)
      return { ok: true, json: async () => invidiousVideo }
    },
    localApiFetch: async url => {
      requests.push(url)
      return { ok: true, text: async () => '"isUpcoming":true,"scheduledStartTime":"1800000000"' }
    },
  }, { shallow: true })
  return { requests, info: fetchRssVideoUpcomingInfoUncached('abc') }
}

test('RSS premiere checks stay on the selected Invidious-compatible server', async () => {
  for (const [backend, supportsLocalApi] of [['invidious', true], ['yattee', true], ['local', false]]) {
    const upcoming = await lookUp(backend, { supportsLocalApi, invidiousVideo: { videoId: 'abc', isUpcoming: true, premiereTimestamp: 1_800_000_000 } })
    assert.deepEqual({ ...await upcoming.info }, { isUpcoming: true, premiereDate: new Date(1_800_000_000_000) })
    assert.deepEqual(upcoming.requests, ['https://invidious.example/api/v1/videos/abc'])

    const published = await lookUp(backend, { supportsLocalApi, invidiousVideo: { videoId: 'abc', isUpcoming: false } })
    assert.deepEqual({ ...await published.info }, { isUpcoming: false })

    const failed = await lookUp(backend, { supportsLocalApi, invidiousVideo: { error: 'Video unavailable' } })
    assert.deepEqual({ ...await failed.info }, { isUpcoming: false, failed: true })
  }
})

test('RSS premiere checks use the YouTube watch page with the local API', async () => {
  const { requests, info } = await lookUp('local')
  assert.equal((await info).isUpcoming, true)
  assert.deepEqual(requests, ['https://www.youtube.com/watch?v=abc'])
})
