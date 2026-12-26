import assert from 'node:assert/strict'
import test from 'node:test'

import { loadModules } from '../helpers/load-module.mjs'

const bridge = { calls: 0, fetch: () => new Promise(() => {}) }
const [{ canPassBrowserCheck, getPlatformFetch }, { PlatformBrowserCheckError }] = await loadModules([
  'src/renderer/helpers/platformFetch.js',
  'src/platforms/browserCheck.js',
], {
  appFetch: () => { throw new Error('Unexpected request') },
}, {
  // The mobile bridge loads with a dynamic import
  modules: { 'src/renderer/helpers/ytDlp.js': { fetchMobileRumblePage: url => { bridge.calls++; return bridge.fetch(url) } } },
})

test('stops waiting for a mobile Rumble page once its request aborts', async (t) => {
  const env = process.env
  process.env = { ...env, IS_CAPACITOR: 'true', IS_NATIVE: 'true' }
  t.after(() => { process.env = env })
  const fetch = getPlatformFetch('rumble')
  const url = 'https://rumble.com/c/Example'

  // Aborted while the bridge loads, so it doesn't request the page
  const early = new AbortController()
  const loading = fetch(url, { signal: early.signal })
  early.abort()
  await assert.rejects(loading, { name: 'AbortError' })
  assert.equal(bridge.calls, 0)

  // The bridge can't cancel a page it loads, which never ends here
  const late = new AbortController()
  const waiting = fetch(url, { signal: late.signal })
  while (bridge.calls === 0) await new Promise(resolve => setImmediate(resolve))
  late.abort()
  await assert.rejects(waiting, { name: 'AbortError' })

  bridge.fetch = async () => ({ status: 200, text: '<html></html>' })
  const page = await fetch(url, { signal: new AbortController().signal })
  assert.equal(page.status, 200)
  assert.equal(await page.text(), '<html></html>')

  // Cloudflare's check reaches the platform as the header it answers with
  bridge.fetch = async () => ({ status: 403, text: 'Just a moment...', challenge: true })
  const check = await fetch(url)
  assert.equal(check.status, 403)
  assert.equal(check.headers.get('cf-mitigated'), 'challenge')
})

test('only platforms that load pages in a session offer to pass their browser checks', (t) => {
  const env = process.env
  process.env = { ...env, IS_CAPACITOR: 'true', IS_NATIVE: 'true' }
  t.after(() => { process.env = env })
  assert.notEqual(getPlatformFetch('rumble'), getPlatformFetch('twitch'))
  assert.equal(canPassBrowserCheck(new PlatformBrowserCheckError('rumble', 'https://rumble.com/c/Example')), true)
  // Feeds and other platforms have no browser to pass them in
  assert.equal(canPassBrowserCheck(new PlatformBrowserCheckError('rss', 'https://example.test/feed.xml')), false)
  assert.equal(canPassBrowserCheck(new PlatformBrowserCheckError('twitch', 'https://www.twitch.tv/')), false)
})
