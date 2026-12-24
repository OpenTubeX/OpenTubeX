import assert from 'node:assert/strict'
import test from 'node:test'
import { createIOSMediaTransport, getIOSMediaElementUrl } from '../../src/renderer/helpers/player/iosMediaTransport.js'

function fixture(overrides = {}) {
  const prepared = []; const aborted = []; const fetched = []
  let fetchAborts = 0
  class Operation {
    constructor(promise, abort) { this.promise = promise; this.abort = abort }
  }
  const shaka = {
    util: {
      AbortableOperation: Operation,
      Error: Object.assign(class extends Error {}, {
        Severity: { RECOVERABLE: 1 }, Category: { NETWORK: 1 }, Code: { OPERATION_ABORTED: 7001 }
      })
    },
    net: {
      HttpFetchPlugin: {
        parse: (url, request) => {
          fetched.push({ url, request })
          return new Operation(Promise.resolve({ uri: url, headers: { 'x-opentubex-media-url': 'https://rr2.googlevideo.com/final/index.m3u8' }, data: new Uint8Array([1, 2]).buffer }), async () => { fetchAborts++ })
        }
      }
    }
  }
  const native = {
    prepare: async options => { prepared.push(options); return { requestId: `request-${prepared.length}` } },
    abort: async ({ requestId }) => { aborted.push(requestId) },
    ...overrides
  }
  return { request: createIOSMediaTransport(shaka, native), prepared, aborted, fetched, get fetchAborts() { return fetchAborts } }
}
const manifest = 'https://manifest.googlevideo.com/api/manifest/hls_variant/file/index.m3u8'
const get = { method: 'GET', headers: { Range: 'bytes=0-99' } }

test('iOS HLS uses streamed native GET with headers and restores the final manifest URL', async () => {
  const f = fixture()
  const response = await f.request(manifest, get, 0).promise
  assert.equal(f.prepared[0].method, 'GET')
  assert.equal(f.prepared[0].url, manifest)
  assert.equal(f.prepared[0].headers.Range, 'bytes=0-99')
  assert.equal(f.fetched[0].url, '/_opentubex_sabr/request-1')
  assert.equal(response.uri, 'https://rr2.googlevideo.com/final/index.m3u8')
  assert.equal(response.originalUri, manifest)
  assert.equal(response.headers['x-opentubex-media-url'], undefined)
  assert.equal(response.data.byteLength, 2)
})

test('retries prepare fresh native requests instead of reusing consumed stream URLs', async () => {
  const f = fixture()
  await f.request(manifest, get, 0).promise
  await f.request(manifest, get, 0).promise
  assert.deepEqual(f.fetched.map(r => r.url), ['/_opentubex_sabr/request-1', '/_opentubex_sabr/request-2'])
})

test('aborting while prepare is pending releases the native request without starting fetch', async () => {
  let release
  const f = fixture({ prepare: () => new Promise(resolve => { release = resolve }) })
  const operation = f.request(manifest, get, 0)
  const rejected = assert.rejects(operation.promise)
  await operation.abort()
  release({ requestId: 'pending' })
  await rejected
  assert.deepEqual(f.aborted, ['pending'])
  assert.equal(f.fetched.length, 0)
})

test('active stream abortion reaches both WebKit and native transport', async () => {
  const f = fixture()
  const operation = f.request(manifest, get, 0)
  await operation.promise
  await operation.abort()
  assert.equal(f.fetchAborts, 1)
  assert.deepEqual(f.aborted, ['request-1'])
})

test('unrelated hosts, HTTP and non-GET media requests keep the standard transport', async () => {
  const f = fixture()
  for (const url of ['https://example.org/video', 'https://googlevideo.com.attacker.invalid/video', 'http://rr1.googlevideo.com/video', 'https://user:password@rr1.googlevideo.com/video',
    'https://euc1.playlist.ttvnw.net.attacker.invalid/v1/playlist/session.m3u8', 'https://euc1.playlist.ttvnw.net/v1/segment/session.ts',
    'https://d1example.cloudfront.net.attacker.invalid/key_channel_1/chunked/index-dvr.m3u8', 'https://d1example.cloudfront.net/key_channel_1/other/index-dvr.m3u8',
    'https://d1example.cloudfront.net/key_channel_1/chunked/../../other.m3u8',
    'https://playback.live-video.net.attacker.invalid/api/video/v1/example.m3u8', 'https://a1b2.us-west-2.playback.live-video.net/other/example.m3u8',
    'https://web.kick.com.attacker.invalid/api/v1/stream/manifest.m3u8', 'https://web.kick.com/api/v1/channels/1/videos']) {
    await f.request(url, get, 0).promise
  }
  await f.request(manifest, { ...get, method: 'POST' }, 0).promise
  assert.equal(f.prepared.length, 0)
  assert.equal(f.fetched.length, 14)
})

test('Twitch live playlists and recordings, which reject WebKit\'s origin, use the native transport', async () => {
  const f = fixture()
  const urls = ['https://euc1.playlist.ttvnw.net/v1/playlist/session.m3u8', 'https://d1example.cloudfront.net/key_channel_1/chunked/index-dvr.m3u8',
    'https://d1example.cloudfront.net/key_channel_1/720p60/12-muted.ts', 'https://d1example.cloudfront.net/channel/123/key_channel_1/chunked/init-0.mp4']
  for (const url of urls) await f.request(url, get, 0).promise
  await f.request('https://euc1.playlist.ttvnw.net:443/v1/playlist/session.m3u8', get, 0).promise
  assert.deepEqual(f.prepared.map(request => request.url), [...urls, urls[0]])
})

test('the main playlists of Kick, which reject WebKit\'s origin, use the native transport', async () => {
  const f = fixture()
  const urls = ['https://a1b2.us-west-2.playback.live-video.net/api/video/v1/us-west-2.1234.channel.example.m3u8?token=a.b', 'https://web.kick.com/api/v1/stream/manifest.m3u8?token=a.b']
  for (const url of urls) await f.request(url, get, 0).promise
  assert.deepEqual(f.prepared.map(request => request.url), urls)
})

test('failed native requests report the stream URL instead of the local one', async () => {
  const error = new Error('HTTP 403')
  error.data = [null, 403]
  const failing = createIOSMediaTransport({
    util: { AbortableOperation: class { constructor(promise) { this.promise = promise } }, Error },
    net: { HttpFetchPlugin: {} }
  }, { prepare: async () => ({ requestId: 'refused' }), abort: async () => {} }, (url) => {
    error.data[0] = url
    return { promise: Promise.reject(error) }
  })
  const stream = 'https://rr1.googlevideo.com/videoplayback?itag=247&c=VISIONOS'
  await assert.rejects(failing(stream, get, 0).promise, error)
  assert.equal(error.data[0], stream)
})

test('legacy googlevideo streams play from the native media scheme, other sources stay direct', async () => {
  const registered = []
  const registerMedia = async formats => {
    registered.push(...formats)
    return formats.map((_, index) => `capacitor://localhost/_opentubex_media/media-${index}`)
  }
  const stream = 'https://rr1.googlevideo.com/videoplayback?itag=18&c=VISIONOS'
  assert.equal(await getIOSMediaElementUrl(stream, registerMedia), 'capacitor://localhost/_opentubex_media/media-0')
  assert.equal(registered[0].url, stream)
  assert.match(registered[0].http_headers['User-Agent'], /Mozilla/)

  const proxied = 'https://invidious.example/latest_version?id=abc&itag=18&local=true'
  assert.equal(await getIOSMediaElementUrl(proxied, registerMedia), proxied)
  assert.equal(registered.length, 1)
})
