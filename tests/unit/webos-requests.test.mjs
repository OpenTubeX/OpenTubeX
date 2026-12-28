import assert from 'node:assert/strict'
import test from 'node:test'

import { loadModule } from '../helpers/load-module.mjs'

test('the webOS app asks its service for YouTube\'s answers, and other servers directly', async () => {
  const calls = []
  const window = {
    fetch: async (input, init) => {
      calls.push([input, init])
      return new Response('x', { headers: { 'x-opentubex-url': 'https://r2.googlevideo.com/x' } })
    }
  }
  await loadModule('src/renderer/helpers/webosRequests.js', {
    process: { env: { IS_WEBOS: true } },
    location: new URL('http://127.0.0.1:18918/'),
    window,
  })

  const response = await window.fetch(new Request('https://r1.googlevideo.com/x?y=1', {
    method: 'POST', body: 'abc', headers: { range: 'bytes=0-1' }
  }))
  // Playback continues at the video server that answered.
  assert.equal(response.url, 'https://r2.googlevideo.com/x')
  const [path, init] = calls[0]
  assert.equal(path, '/youtube/r1.googlevideo.com/x?y=1')
  assert.equal(init.method, 'POST')
  assert.equal(new TextDecoder().decode(init.body), 'abc')
  assert.equal(init.headers.get('range'), 'bytes=0-1')

  await window.fetch('https://www.youtube.com/', { redirect: 'manual' })
  assert.equal(calls[1][1].headers.get('x-opentubex-redirect'), 'manual')

  for (const other of ['static/a.json', 'https://sync.opentubex.org/health', 'https://notyoutube.com/', 'blob:https://www.youtube.com/1']) {
    const options = {}
    await window.fetch(other, options)
    assert.deepEqual(calls.at(-1), [other, options])
  }
})
