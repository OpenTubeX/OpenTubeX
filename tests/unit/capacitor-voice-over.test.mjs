import assert from 'node:assert/strict'
import test from 'node:test'

import { loadModule } from '../helpers/load-module.mjs'

async function nativeFetch(request) {
  const { capacitorVoiceOverFetch } = await loadModule('src/renderer/helpers/api/capacitor-voice-over.js', {
    registerPluginOnce: () => ({ request }),
  })
  return capacitorVoiceOverFetch
}

test('native translation preserves binary protobuf request and response bytes', async () => {
  const bytes = Uint8Array.from([0, 127, 128, 255, 195, 169])
  const fetch = await nativeFetch(async options => {
    assert.deepEqual(Buffer.from(options.body, 'base64'), Buffer.from(bytes))
    assert.equal(options.method, 'POST')
    assert.equal(options.headers['content-type'], 'application/x-protobuf')
    assert.equal(options.headersOnly, false)
    return { status: 200, headers: { 'content-type': 'application/x-protobuf' }, body: options.body }
  })
  const response = await fetch('https://api.browser.yandex.ru/session/create', {
    method: 'POST', body: new Blob([bytes]), headers: { 'content-type': 'application/x-protobuf' },
  })
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), bytes)
})

test('audio validation requests headers without transferring media through the bridge', async () => {
  const fetch = await nativeFetch(async options => {
    assert.equal(options.headersOnly, true)
    return { status: 302, headers: { location: 'https://strm.yandex.net/final' }, body: '' }
  })
  const response = await fetch('https://strm.yandex.net/audio', { headers: { Range: 'bytes=0-0' }, redirect: 'manual' })
  assert.equal(response.status, 302)
  assert.equal(response.headers.get('location'), 'https://strm.yandex.net/final')
})
