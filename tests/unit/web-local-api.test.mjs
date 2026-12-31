import assert from 'node:assert/strict'
import test from 'node:test'

import { loadModule } from '../helpers/load-module.mjs'
import { loadLocalApi } from '../helpers/local-api.mjs'

/** The setting getters of the web build, with or without the local API */
async function loadGetters(supportsLocalApi) {
  const process = { env: { SUPPORTS_LOCAL_API: supportsLocalApi } }
  return (await loadModule('src/renderer/store/modules/settings.js', { process })).default.getters
}

test('the web build requests YouTube without cookies or a script User-Agent', async () => {
  const requests = []
  const { localApiFetch } = await loadLocalApi({
    process: { env: { SUPPORTS_LOCAL_API: true } },
    warmLocalVisitorData: () => {},
    fetchFromBackend: async (input, init) => {
      requests.push({ input, init })
      return new Response('{}')
    }
  })

  const request = new Request('https://www.youtube.com/youtubei/v1/browse', {
    method: 'POST',
    headers: { 'user-agent': 'com.google.android.youtube/1.0', 'x-goog-visitor-id': 'visitor' }
  })
  // youtubei.js passes its headers both on the request and in init
  await localApiFetch(request, { headers: request.headers, credentials: 'include' })
  await localApiFetch('https://www.youtube.com/sw.js_data')

  for (const { init } of requests) {
    assert.equal(init.credentials, 'omit')
    assert.equal(init.headers.has('user-agent'), false)
  }
  assert.equal(requests[0].init.headers.get('x-goog-visitor-id'), 'visitor')
})

test('the web build only offers Invidious instances that allow CORS, even with the local API', async () => {
  const { default: invidious } = await loadModule('src/renderer/store/modules/invidious.js', {
    process: { env: { SUPPORTS_LOCAL_API: true } },
    fetch: async () => ({
      json: async () => [
        { url: 'https://cors.example', cors: true },
        { url: 'https://no-cors.example', cors: false }
      ]
    })
  }, { shallow: true })
  let instances
  await invidious.actions.fetchInvidiousInstancesFromFile({ commit: (_name, list) => { instances = list } })

  assert.deepEqual(instances, ['https://cors.example'])
})

test('a saved local API preference falls back to Invidious while the web app has no local API', async () => {
  const withoutLocalApi = await loadGetters(false)
  const withLocalApi = await loadGetters(true)

  assert.equal(withoutLocalApi.getBackendPreference({ backendPreference: 'local' }), 'invidious')
  assert.equal(withoutLocalApi.getBackendPreference({ backendPreference: 'yattee' }), 'yattee')
  assert.equal(withLocalApi.getBackendPreference({ backendPreference: 'local' }), 'local')
})

test('original titles are not looked up from YouTube while only Invidious may be used', async () => {
  const getters = { true: await loadGetters(true), false: await loadGetters(false) }
  const avoidTranslation = (supportsLocalApi, backendPreference, backendFallback) =>
    getters[supportsLocalApi].getAvoidTranslation({ avoidTranslation: 'entire_app', backendFallback }, { getBackendPreference: backendPreference })

  assert.equal(avoidTranslation(true, 'invidious', false), 'disabled')
  assert.equal(avoidTranslation(false, 'invidious', true), 'disabled')
  assert.equal(avoidTranslation(true, 'invidious', true), 'entire_app')
  assert.equal(avoidTranslation(true, 'local', false), 'entire_app')
})
