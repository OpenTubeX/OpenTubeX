import assert from 'node:assert/strict'
import test from 'node:test'
import { hasConfiguredRestrictedPlaybackAuthentication } from '../../src/renderer/helpers/restricted-playback.js'
import { loadModule } from '../helpers/load-module.mjs'
import { setUpComponent } from '../helpers/mount-component.mjs'

const getters = { getYtDlpPlaybackAuthMode: 'file', getYtDlpPlaybackCookiesPath: '/private/yt-dlp-cookies.txt' }

async function searchSupport(env, settings = getters, lite = false) {
  const { supportsCookieSearch, cookiesConfigured } = await setUpComponent('src/renderer/views/SearchPage/SearchPage.vue', {
    stand: {
      process: { env },
      supportsYtDlp: !!(env.IS_ELECTRON || env.IS_CAPACITOR) && !lite,
      store: { getters: settings },
      hasConfiguredRestrictedPlaybackAuthentication: (settings, supported) => hasConfiguredRestrictedPlaybackAuthentication(settings, supported, !!env.IS_CAPACITOR)
    },
  })
  return { supportsCookieSearch, configured: cookiesConfigured.value }
}

test('Android search offers the cookie retry with a saved session', async () => {
  const result = await searchSupport({ IS_CAPACITOR: true })
  assert.equal(result.supportsCookieSearch, true, 'Android must support the search notice cookie retry')
  assert.equal(result.configured, true, 'A saved Android session must enable the retry')
})

async function adapter(settings, extract) {
  const { ytDlp } = await loadModule('src/renderer/helpers/ytDlp.js', {
    process: { env: { IS_CAPACITOR: true, IS_ANDROID: true } },
    registerPluginOnce: () => ({ extract }),
    store: { getters: settings },
  })
  return ytDlp
}

test('Android cookie search uses the saved session, filters and requested page', async () => {
  const entries = Array.from({ length: 20 }, () => ({ id: 'dQw4w9WgXcQ', title: 'Authenticated search result' }))
  const bridge = await adapter(getters, async request => {
    assert.equal(request.cookies, getters.getYtDlpPlaybackCookiesPath)
    const args = request.args
    assert.equal(args.includes('--ignore-config'), false)
    assert.equal(args.includes('--'), false)
    assert.ok(args.includes('--flat-playlist'))
    assert.ok(args.includes('--dump-single-json'))
    assert.equal(args[args.indexOf('--playlist-start') + 1], '21')
    assert.equal(args[args.indexOf('--playlist-end') + 1], '40')
    const url = new URL(args.at(-1))
    assert.equal(url.origin, 'https://www.youtube.com')
    assert.equal(url.pathname, '/results')
    assert.equal(url.searchParams.get('search_query'), 'age restricted search')
    assert.equal(url.searchParams.get('sp'), 'test=')
    assert.equal(request.externalMedia, false)
    return { stdout: JSON.stringify({ entries }) }
  })
  const result = await bridge.ytDlpSearch('age restricted search', 'test%3D', 2)
  assert.equal(result.results.length, 20)
  assert.equal(result.results[0].title, 'Authenticated search result')
  assert.equal(result.hasMoreResults, true)
})

test('Android cookie search rejects unavailable authentication and invalid requests before extraction', async t => {
  const extract = t.mock.fn(() => assert.fail('Unexpected native extraction'))
  for (const settings of [{}, { getYtDlpPlaybackAuthMode: 'browser' }, { ...getters, getYtDlpPlaybackCookiesPath: '' }]) {
    const result = await (await adapter(settings, extract)).ytDlpSearch('query')
    assert.ok(result.error)
    assert.equal(extract.mock.callCount(), 0)
  }
  for (const args of [[''], ['x'.repeat(101)], ['query', '', 0]]) {
    const result = await (await adapter(getters, extract)).ytDlpSearch(...args)
    assert.ok(result.error)
    assert.equal(extract.mock.callCount(), 0)
  }
})

test('Android enriches incomplete playlist cards with the saved session and preserves complete cards', async () => {
  const requested = []
  const thumbnail = 'https://i.ytimg.com/playlist.jpg'
  const bridge = await adapter(getters, async ({ args, cookies, timeoutMs }) => {
    assert.equal(cookies, getters.getYtDlpPlaybackCookiesPath)
    const url = new URL(args.at(-1))
    if (url.pathname === '/results') {
      return {
        stdout: JSON.stringify({
          entries: [
            { id: 'PLmissing', ie_key: 'YoutubeTab', title: 'Missing metadata' },
            { id: 'PLcount', ie_key: 'YoutubeTab', title: 'Missing count', thumbnails: [{ url: 'https://i.ytimg.com/search.jpg' }] },
            { id: 'PLcomplete', ie_key: 'YoutubeTab', title: 'Complete', playlist_count: 0, thumbnails: [{ url: thumbnail }] }
          ]
        })
      }
    }
    assert.equal(url.origin, 'https://www.youtube.com')
    assert.equal(url.pathname, '/playlist')
    assert.ok(timeoutMs > 0 && timeoutMs <= 10_000, 'Native metadata extraction must use the remaining time budget')
    assert.equal(args[args.indexOf('--playlist-start') + 1], '1')
    assert.equal(args[args.indexOf('--playlist-end') + 1], '1')
    requested.push(url.searchParams.get('list'))
    return { stdout: JSON.stringify({ playlist_count: 10, entries: [{ id: 'dQw4w9WgXcQ' }], thumbnails: [{ url: thumbnail }] }) }
  })
  const response = await bridge.ytDlpSearch('query', '', 2)
  assert.equal(response.results[0].videoCount, 10)
  assert.equal(response.results[0].thumbnail, thumbnail)
  assert.equal(response.results[1].videoCount, 10)
  assert.equal(response.results[1].thumbnail, 'https://i.ytimg.com/search.jpg')
  assert.equal(response.results[2].videoCount, 0)
  assert.deepEqual(requested, ['PLmissing', 'PLcount'])
})

test('Android retains playlist search results when optional metadata cannot be loaded', async () => {
  const bridge = await adapter(getters, async ({ args }) => {
    if (new URL(args.at(-1)).pathname === '/playlist') throw new Error('Unavailable playlist')
    return { stdout: JSON.stringify({ entries: [{ id: 'PLunavailable', ie_key: 'YoutubeTab', title: 'Unavailable metadata' }] }) }
  })
  const response = await bridge.ytDlpSearch('query')
  assert.equal(response.results[0].title, 'Unavailable metadata')
  assert.equal(response.results[0].videoCount, undefined)
})

test('Android bounds optional playlist metadata waits and leaves queued lookups untouched', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let lookups = 0
  const bridge = await adapter(getters, async ({ args }) => {
    if (new URL(args.at(-1)).pathname === '/playlist') {
      lookups++
      return new Promise(() => {})
    }
    return {
      stdout: JSON.stringify({
        entries: Array.from({ length: 20 }, (_, index) => ({
          id: `PL${index}`, ie_key: 'YoutubeTab', title: `Playlist ${index}`
        }))
      })
    }
  })
  const pending = bridge.ytDlpSearch('query')
  await new Promise(setImmediate)
  assert.equal(lookups, 2)
  t.mock.timers.tick(10_000)
  const response = await pending
  assert.equal(response.results.length, 20)
  assert.equal(lookups, 2)
})

test('Android cookie search reports extraction and malformed-response failures', async () => {
  for (const extract of [async () => { throw new Error('Search failed') }, async () => ({ stdout: '{}' })]) {
    const result = await (await adapter(getters, extract)).ytDlpSearch('query')
    assert.ok(result.error)
  }
})
