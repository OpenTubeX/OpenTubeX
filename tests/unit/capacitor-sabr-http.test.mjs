import assert from 'node:assert/strict'
import test from 'node:test'

import { capacitorHttpFetch } from '../../src/renderer/helpers/api/capacitor-http.js'
import { loadModule } from '../helpers/load-module.mjs'

async function metadataUserAgent(t) {
  let userAgent
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    userAgent = new Request(input, init).headers.get('user-agent')
    return new Response('{}')
  })
  await capacitorHttpFetch('https://www.youtube.com/youtubei/v1/player')
  return userAgent
}

async function load(prepare, stand = {}) {
  const { capacitorSabrFetch } = await loadModule('src/renderer/helpers/api/capacitor-sabr-http.js', {
    registerPluginOnce: () => ({ prepare, abort: async () => {} }),
    location: { origin: 'https://localhost' },
    fetch: async () => new Response(Uint8Array.of(1, 2, 3)),
    ...stand,
  })
  return capacitorSabrFetch
}

test('SABR transport resolves against the WebView even with an opaque URL origin', async () => {
  let requested
  const fetchSabr = await load(async () => ({ requestId: 'ios-request' }), {
    location: { origin: 'null' },
    fetch: async url => { requested = url; return new Response('stream') },
  })
  const response = await fetchSabr('https://example.googlevideo.com/videoplayback', { body: Uint8Array.of(1) })
  await response.text()
  assert.equal(requested, '/_opentubex_sabr/ios-request')
})

test('Android SABR uses the same browser identity as its YouTube metadata request', async t => {
  const userAgent = await metadataUserAgent(t)
  let prepared
  const fetchSabr = await load(async request => {
    prepared = request
    return { requestId: 'sabr-request' }
  })
  const headers = new Headers({ 'content-type': 'application/x-protobuf' })
  const response = await fetchSabr('https://example.googlevideo.com/videoplayback', {
    body: Uint8Array.of(4, 5, 6), headers,
  })
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), Uint8Array.of(1, 2, 3))
  assert.equal(prepared.headers['user-agent'], userAgent,
    'the native HTTP stack must not replace the WEB identity with its Android default')
  assert.equal(prepared.headers['content-type'], 'application/x-protobuf')
  assert.equal(headers.has('user-agent'), false, 'caller headers must stay unchanged')
})

test('Android SABR preserves an explicit client user agent', async () => {
  let prepared
  const fetchSabr = await load(async request => {
    prepared = request
    return { requestId: 'sabr-request' }
  })
  const response = await fetchSabr('https://example.googlevideo.com/videoplayback', {
    body: Uint8Array.of(1), headers: { 'User-Agent': 'explicit-client' },
  })
  await response.arrayBuffer()
  assert.equal(prepared.headers['user-agent'], 'explicit-client')
})
