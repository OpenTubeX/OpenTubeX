import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

import { createAbortError } from '../../src/renderer/helpers/api/requestErrors.js'
import { waitForRequest } from '../../src/renderer/helpers/api/requestWait.js'
import { BROKEN_CONNECTION_ERROR, classifyRequestFailure } from '../../src/renderer/helpers/api/requestDiagnostics.js'
import { createNetworkRecovery, isReadOnlyRequest } from '../../src/renderer/helpers/networkRecovery.js'
import { createSubscriptionNetworkRecovery, SubscriptionNetworkError } from '../../src/renderer/helpers/subscriptionNetworkRecovery.js'

import {
  capacitorHttpFetch,
  fetchCapacitorAvatarDataUrl
} from '../../src/renderer/helpers/api/capacitor-http.js'

const originalFetch = globalThis.fetch
const originalFileReader = globalThis.FileReader

class TestFileReader {
  readAsDataURL (blob) {
    blob.arrayBuffer().then((buffer) => {
      this.result = `data:${blob.type};base64,${Buffer.from(buffer).toString('base64')}`
      this.onload()
    }, (error) => this.onerror(error))
  }
}

function nativeHttpResponse ({
  status = 200,
  contentType = 'image/jpeg',
  data = '/9j/AA==',
  url = 'https://yt3.ggpht.com/avatar'
} = {}) {
  const response = new Response(Buffer.from(data, 'base64'), {
    status,
    headers: { 'content-type': contentType }
  })
  Object.defineProperty(response, 'url', { value: url })
  return response
}

test.afterEach(() => {
  globalThis.fetch = originalFetch
  globalThis.FileReader = originalFileReader
})

test('passes local API text requests through Capacitor HTTP', async () => {
  let receivedRequest

  globalThis.fetch = async (input, init) => {
    receivedRequest = new Request(input, init)
    const response = new Response(JSON.stringify({ items: ['result'] }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    })
    Object.defineProperty(response, 'url', { value: 'https://www.youtube.com/youtubei/v1/search' })
    return response
  }

  const response = await capacitorHttpFetch('https://www.youtube.com/youtubei/v1/search', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query: 'OpenTubeX' })
  })

  assert.equal(receivedRequest.method, 'POST')
  assert.match(receivedRequest.headers.get('user-agent'), /Chrome\/\d+/)
  assert.doesNotMatch(receivedRequest.headers.get('user-agent'), /Mobile|Android/)
  assert.deepEqual(await receivedRequest.json(), { query: 'OpenTubeX' })
  assert.equal(response.status, 200)
  assert.equal(response.url, 'https://www.youtube.com/youtubei/v1/search')
  assert.deepEqual(await response.json(), { items: ['result'] })
})

test('retries transient Android DNS failures', async () => {
  let attempts = 0
  globalThis.fetch = async () => {
    attempts++
    if (attempts < 3) {
      throw Object.assign(
        new Error('Unable to resolve host "www.youtube.com": No address associated with hostname'),
        { code: 'UnknownHostException' }
      )
    }
    return new Response('ok')
  }

  const response = await capacitorHttpFetch('https://www.youtube.com')

  assert.equal(await response.text(), 'ok')
  assert.equal(attempts, 3)
})

test('preserves an explicitly supplied user agent', async () => {
  let receivedRequest

  globalThis.fetch = async (input, init) => {
    receivedRequest = new Request(input, init)
    return new Response('ok')
  }

  await capacitorHttpFetch('https://www.youtube.com', {
    headers: { 'User-Agent': 'OpenTubeX test client' }
  })

  assert.equal(receivedRequest.headers.get('user-agent'), 'OpenTubeX test client')
})

test('rejects native redirects when redirect mode is error', async () => {
  globalThis.fetch = async () => new Response(null, {
    status: 302,
    headers: { location: 'https://example.com/redirected' }
  })

  await assert.rejects(
    capacitorHttpFetch('https://example.com/original', { redirect: 'error' }),
    { name: 'TypeError', message: 'Redirects are not allowed for this request' }
  )
})

test('accepts a 304 response when redirect mode is error', async () => {
  globalThis.fetch = async () => new Response(null, { status: 304 })

  const response = await capacitorHttpFetch('https://example.com/cached', { redirect: 'error' })

  assert.equal(response.status, 304)
  assert.equal(await response.text(), '')
})

test('rejects non-HTTPS local API requests', async () => {
  await assert.rejects(
    capacitorHttpFetch('http://www.youtube.com/youtubei/v1/search'),
    { name: 'TypeError', message: 'Capacitor local API requests require HTTPS' }
  )
})

test('does not start an already-aborted request', async () => {
  let requestStarted = false
  globalThis.fetch = async () => {
    requestStarted = true
    return new Response()
  }

  const abortController = new AbortController()
  abortController.abort()

  await assert.rejects(
    capacitorHttpFetch('https://www.youtube.com', { signal: abortController.signal }),
    { name: 'AbortError' }
  )
  assert.equal(requestStarted, false)
})

test('uses the abort signal from a Request object', async () => {
  let requestStarted = false
  globalThis.fetch = async () => {
    requestStarted = true
    return new Response()
  }

  const abortController = new AbortController()
  abortController.abort()
  const request = new Request('https://www.youtube.com', {
    signal: abortController.signal,
  })

  await assert.rejects(capacitorHttpFetch(request), { name: 'AbortError' })
  assert.equal(requestStarted, false)
})

test('loads YouTube avatars through Capacitor HTTP as data URLs', async () => {
  let receivedRequest
  globalThis.FileReader = TestFileReader
  globalThis.fetch = async (input, init) => {
    receivedRequest = new Request(input, init)
    return nativeHttpResponse({ url: receivedRequest.url })
  }

  const dataUrl = await fetchCapacitorAvatarDataUrl('https://yt3.ggpht.com/avatar=s88-c-k-c0x00ffffff-no-rj')

  assert.equal(receivedRequest.url, 'https://yt3.ggpht.com/avatar=s88-c-k-c0x00ffffff-no-rj')
  assert.equal(dataUrl, 'data:image/jpeg;base64,/9j/AA==')
})

test('accepts alternate YouTube avatar hosts', async () => {
  const receivedUrls = []
  globalThis.FileReader = TestFileReader
  globalThis.fetch = async (input, init) => {
    const url = new Request(input, init).url
    receivedUrls.push(url)
    return nativeHttpResponse({
      contentType: 'image/webp; charset=binary',
      data: 'UklGRg==',
      url
    })
  }

  assert.equal(
    await fetchCapacitorAvatarDataUrl('https://yt3.googleusercontent.com/avatar'),
    'data:image/webp;base64,UklGRg=='
  )
  assert.equal(
    await fetchCapacitorAvatarDataUrl('https://yt4.ggpht.com/avatar'),
    'data:image/webp;base64,UklGRg=='
  )
  assert.deepEqual(receivedUrls, [
    'https://yt3.googleusercontent.com/avatar',
    'https://yt3.ggpht.com/avatar'
  ])
})

test('does not send unsupported avatar URLs through native HTTP', async () => {
  let requestStarted = false
  globalThis.fetch = async () => {
    requestStarted = true
  }

  assert.equal(await fetchCapacitorAvatarDataUrl('http://yt3.ggpht.com/avatar'), null)
  assert.equal(await fetchCapacitorAvatarDataUrl('https://example.com/avatar'), null)
  assert.equal(await fetchCapacitorAvatarDataUrl('https://yt3.ggpht.com.example.com/avatar'), null)
  assert.equal(await fetchCapacitorAvatarDataUrl('not a URL'), null)
  assert.equal(requestStarted, false)
})

test('recovers proxied images through the selected Invidious instance', async () => {
  let receivedRequest
  const recoverImage = await loadNativeHttp(async options => {
    receivedRequest = options
    return { url: options.url, status: 200, headers: { 'content-type': 'image/jpeg' }, data: '/9j/AA==' }
  }, null, 'fetchCapacitorAvatarDataUrl')

  const url = 'https://invidious.test/proxy/ggpht/banner=s1024'
  assert.equal(await recoverImage(url, 'https://invidious.test/proxy'), 'data:image/jpeg;base64,/9j/AA==')
  assert.equal(receivedRequest.url, url)
  assert.equal(receivedRequest.disableRedirects, true, 'proxy recovery must not redirect outside the chosen instance')
})

test('scopes Invidious image authorization to the selected proxy', async () => {
  const requests = []
  const recoverImage = await loadNativeHttp(async options => {
    requests.push(options)
    return { url: options.url, status: 200, headers: { 'content-type': 'image/jpeg' }, data: '/9j/AA==' }
  }, null, 'fetchCapacitorAvatarDataUrl')
  const authorization = 'Basic dXNlcjpwYXNzd29yZA=='
  assert.ok(await recoverImage('https://invidious.test/ggpht/banner', 'https://invidious.test', authorization))
  assert.equal(requests[0].headers?.Authorization, authorization)
  assert.equal(requests[0].disableRedirects, true)
  assert.ok(await recoverImage('https://yt3.ggpht.com/banner', 'https://invidious.test', authorization))
  assert.equal(requests[1].headers?.Authorization, undefined, 'never send instance credentials to YouTube')
  assert.equal(await recoverImage('https://other.test/ggpht/banner', 'https://invidious.test', authorization), null)
  assert.equal(await recoverImage('https://invidious.test/api/banner', 'https://invidious.test', authorization), null)
  assert.equal(requests.length, 2)
})

test('rejects images outside the selected Invidious proxy path', async () => {
  let requestStarted = false
  globalThis.fetch = async () => { requestStarted = true }
  const instance = 'https://invidious.test/proxy'
  for (const url of [
    'http://invidious.test/proxy/ggpht/banner',
    'https://other.test/proxy/ggpht/banner',
    'https://invidious.test/ggpht/banner',
    'https://invidious.test/proxy/ggpht-not/banner',
    'https://invidious.test/proxy/api/banner'
  ]) {
    assert.equal(await fetchCapacitorAvatarDataUrl(url, instance), null)
  }
  assert.equal(requestStarted, false)
})

test('rejects redirects and invalid responses from the selected Invidious image proxy', async () => {
  globalThis.FileReader = TestFileReader
  for (const response of [
    { url: 'https://other.test/ggpht/banner' },
    { url: 'https://invidious.test/api/banner' },
    { status: 302 },
    { contentType: 'text/html' }
  ]) {
    globalThis.fetch = async () => nativeHttpResponse(response)
    assert.equal(await fetchCapacitorAvatarDataUrl('https://invidious.test/ggpht/banner', 'https://invidious.test'), null)
  }
})

test('rejects invalid native avatar responses', async () => {
  globalThis.FileReader = TestFileReader
  const responses = [
    { status: 404 },
    { contentType: 'text/html', data: 'PGh0bWw+' },
    { contentType: 'image/svg+xml', data: 'PHN2Zz4=' },
    { data: '' },
    { url: 'https://example.com/avatar' }
  ]

  for (const response of responses) {
    globalThis.fetch = async () => nativeHttpResponse(response)

    assert.equal(
      await fetchCapacitorAvatarDataUrl('https://yt3.ggpht.com/avatar'),
      null
    )
  }
})

async function loadNativeHttp(request, ios = null, entryPoint = 'capacitorHttpFetch', preflight, android = { request, abort: async () => {} }) {
  const source = (await readFile(new URL('../../src/renderer/helpers/api/capacitor-http.js', import.meta.url), 'utf8'))
    .replace(/^import .* from .*\n/gm, '')
    .replace(/^export /gm, '')
  const context = vm.createContext({
    CapacitorHttp: { request },
    process: { env: { IS_IOS: ios !== null, IS_CAPACITOR: !!preflight, IS_ANDROID: !!preflight && ios === null } },
    ensureAndroidLocalNetworkAccess: preflight,
    registerPlugin: name => name === 'IOSHttp' ? ios : android,
    registerPluginOnce: name => name === 'IOSHttp' ? ios : android,
    crypto: globalThis.crypto,
    withNetworkRecovery: (input, init, task) => task(init?.signal ?? (input instanceof Request ? input.signal : undefined)),
    isReadOnlyRequest,
    BROKEN_CONNECTION_ERROR,
    createAbortError,
    waitForRequest,
    Request,
    Response,
    Headers,
    URL,
    URLSearchParams,
    setTimeout,
    clearTimeout,
  })
  vm.runInContext(`${source}\nglobalThis.fetchNative = ${entryPoint}`, context)
  return context.fetchNative
}

test('Android checks redirect destinations before a denied LAN connection', async () => {
  const checked = []
  const requested = []
  const fetchNative = await loadNativeHttp(async options => {
    requested.push(options.url)
    return { status: 302, data: '', headers: { Location: 'https://nas.local/health' }, url: options.url }
  }, null, 'capacitorHttpFetch', async ({ url }) => {
    checked.push(url)
    if (url.includes('nas.local')) throw Object.assign(new Error('Denied'), { code: 'LOCAL_ACCESS_DENIED' })
  })
  await assert.rejects(fetchNative('https://sync.example/health'), { code: 'LOCAL_ACCESS_DENIED' })
  assert.deepEqual(checked, ['https://sync.example/health', 'https://nas.local/health'])
  assert.deepEqual(requested, ['https://sync.example/health'])
})

test('Android waits for redirect consent, preserves 307 bodies and strips credentials across origins', async () => {
  const requests = []
  let allow
  const consent = new Promise(resolve => { allow = resolve })
  const fetchNative = await loadNativeHttp(async options => {
    requests.push(structuredClone(options))
    return requests.length === 1
      ? { status: 307, data: '', headers: { location: 'https://nas.local/health' }, url: options.url }
      : { status: 200, data: 'ok', headers: {}, url: options.url }
  }, null, 'capacitorHttpFetch', async ({ url }) => { if (url.includes('nas.local')) await consent })
  const pending = fetchNative('https://sync.example/health', {
    method: 'POST', body: 'payload', headers: { Authorization: 'secret', Cookie: 'session=secret', 'Content-Type': 'text/plain' },
  })
  await new Promise(resolve => setImmediate(resolve))
  try { assert.equal(requests.length, 1) } finally { allow() }
  const response = await pending
  assert.equal(await response.text(), 'ok')
  assert.equal(response.url, 'https://nas.local/health')
  assert.equal(response.redirected, true)
  assert.equal(requests[1].method, 'POST')
  assert.equal(requests[1].data, 'payload')
  assert.equal(requests[1].headers['content-type'], 'text/plain')
  assert.equal(requests[1].headers.authorization, undefined)
  assert.equal(requests[1].headers.cookie, undefined)
  assert.ok(requests.every(options => options.disableRedirects))
})

test('a redirect to HTTP on the same host is upgraded, as YouTube sends for some Shorts watch pages', async () => {
  const requested = []
  const fetchNative = await loadNativeHttp(async options => {
    requested.push(options.url)
    return requested.length === 1
      ? { status: 303, data: '', headers: { Location: 'http://www.youtube.com/shorts/short-id' }, url: options.url }
      : { status: 200, data: 'ok', headers: {}, url: options.url }
  }, null, 'capacitorHttpFetch', async () => {})
  const response = await fetchNative('https://www.youtube.com/watch?v=short-id')
  assert.equal(await response.text(), 'ok')
  assert.deepEqual(requested, ['https://www.youtube.com/watch?v=short-id', 'https://www.youtube.com/shorts/short-id'])

  // Servers that may use HTTP, such as sync servers, keep the redirect target
  requested.length = 0
  await fetchNative('https://www.youtube.com/watch?v=short-id', { allowHttp: true })
  assert.deepEqual(requested, ['https://www.youtube.com/watch?v=short-id', 'http://www.youtube.com/shorts/short-id'])
})

test('iOS follows redirects itself, so an HTTPS request cannot be redirected to HTTP', async () => {
  const requests = []
  const ios = {
    request: async (options) => {
      requests.push(options)
      return { status: 302, data: '', headers: { location: 'http://nas.local/health' }, url: options.url }
    },
    abort: async () => {}
  }
  const fetchNative = await loadNativeHttp(null, ios, 'capacitorHttpFetch', async () => assert.fail('only Android asks for local network access'))
  await assert.rejects(fetchNative('https://sync.example/health'), /require HTTPS/)
  assert.equal(requests.length, 1)
  assert.equal(requests[0].disableRedirects, true)
})

for (const status of [302]) {
  test(`Android follows relative ${status} redirects with GET after POST`, async () => {
    const requests = []
    const fetchNative = await loadNativeHttp(async options => {
      requests.push(structuredClone(options))
      return requests.length === 1
        ? { status, data: '', headers: { location: '../done' }, url: options.url }
        : { status: 200, data: 'ok', headers: {}, url: options.url }
    }, null, 'capacitorHttpFetch', async () => {})
    await fetchNative('https://sync.example/api/submit', { method: 'POST', body: 'payload', headers: { 'content-type': 'text/plain', authorization: 'same-origin' } })
    assert.equal(requests[1].url, 'https://sync.example/done')
    assert.equal(requests[1].method, 'GET')
    assert.equal(requests[1].data, undefined)
    assert.equal(requests[1].headers['content-type'], undefined)
    assert.equal(requests[1].headers.authorization, 'same-origin')
  })
}

test('Android bounds redirect loops and respects manual/error redirect modes', async () => {
  let requests = 0
  const fetchNative = await loadNativeHttp(async options => {
    requests++
    return { status: 302, data: '', headers: { location: '/loop' }, url: options.url }
  }, null, 'capacitorHttpFetch', async () => {})
  await assert.rejects(fetchNative('https://sync.example/loop'), /Too many redirects/)
  assert.equal(requests, 21)
  requests = 0
  assert.equal((await fetchNative('https://sync.example/loop', { redirect: 'manual' })).status, 302)
  await assert.rejects(fetchNative('https://sync.example/loop', { redirect: 'error' }), /Redirects are not allowed/)
  assert.equal(requests, 2)
})

for (const location of ['file:///private', 'https://user:secret@nas.local/health']) {
  test(`Android rejects an unsafe redirect destination: ${location}`, async () => {
    let requests = 0
    const checked = []
    const fetchNative = await loadNativeHttp(async options => {
      requests++
      return { status: 302, data: '', headers: { location }, url: options.url }
    }, null, 'capacitorHttpFetch', async ({ url }) => { checked.push(url) })
    await assert.rejects(fetchNative('https://sync.example/health'), { name: 'TypeError' })
    assert.equal(requests, 1)
    assert.deepEqual(checked, ['https://sync.example/health'])
  })
}

test('bounds native connection and stalled reads while retaining JavaScript cancellation', async () => {
  const requests = []
  const fetchNative = await loadNativeHttp(options => {
    requests.push(options)
    return new Promise(() => {})
  })
  const controller = new AbortController()
  const pending = fetchNative('https://www.youtube.com/watch?v=test', {
    signal: controller.signal,
    nativeTimeoutMs: 15_000,
  })
  const rejected = assert.rejects(pending, { name: 'AbortError' })
  try {
    await Promise.resolve()
    assert.equal(requests.length, 1)
    assert.equal(requests[0].connectTimeout, 15_000)
    assert.equal(requests[0].readTimeout, 15_000)
  } finally {
    controller.abort()
    await rejected
  }
})

for (const timeoutOption of ['readTimeout']) {
  test(`a stalled native ${timeoutOption} releases subscription recovery without a caller timeout`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    let attempts = 0
    const fetchNative = await loadNativeHttp(options => {
      attempts++
      if (attempts > 1) return Promise.resolve({ status: 200, data: 'recovered', headers: {} })
      return new Promise((resolve, reject) => {
        // Android's socket timeout of zero or an omitted timeout waits forever.
        if (options[timeoutOption] > 0) {
          setTimeout(() => reject(Object.assign(new Error('Read timed out'), {
            code: 'SocketTimeoutException'
          })), options[timeoutOption])
        }
      })
    })
    const controller = new AbortController()
    const recovery = createSubscriptionNetworkRecovery({ recovery: createNetworkRecovery({ eventTarget: new EventTarget(), isOnline: () => true }) })
    let body
    const pending = recovery.run(async () => {
      try {
        body = await (await fetchNative('https://www.youtube.com/youtubei/v1/browse', {
          signal: controller.signal
        })).text()
      } catch (error) {
        if (classifyRequestFailure(error) === 'network') throw new SubscriptionNetworkError(error)
        throw error
      }
    })
    const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve() }
    try {
      await flush()
      t.mock.timers.tick(30_000)
      await flush()
      t.mock.timers.tick(5000)
      await flush()
      assert.equal(attempts, 2, 'the timed-out channel must retry instead of holding the queue forever')
      await pending
      assert.equal(body, 'recovered')
    } finally {
      recovery.cancel()
      controller.abort()
      await pending.catch(() => {})
    }
  })
}

test('Android resends read-only requests once after a kept-alive connection broke, but not other POSTs', async () => {
  const requests = []
  const fetchNative = await loadNativeHttp(() => assert.fail('Abortable requests must not use CapacitorHttp'), null,
    'capacitorHttpFetch', async () => {}, {
      request: async options => {
        requests.push(`${options.method} ${new URL(options.url).pathname}`)
        if (requests.length % 2 === 1 || options.url.endsWith('/like/like')) {
          throw Object.assign(new Error('unexpected end of stream on com.android.okhttp.Address@1'), { code: 'IOException' })
        }
        return { status: 200, data: 'ok', headers: {}, url: options.url }
      },
      abort: async () => {}
    })
  const search = await fetchNative('https://www.youtube.com/youtubei/v1/search', { method: 'POST', body: '{}' })
  assert.equal(await search.text(), 'ok')
  await assert.rejects(fetchNative('https://www.youtube.com/youtubei/v1/like/like', { method: 'POST', body: '{}' }),
    { message: /unexpected end of stream/ })
  assert.deepEqual(requests, ['POST /youtubei/v1/search', 'POST /youtubei/v1/search', 'POST /youtubei/v1/like/like'])
  assert.equal(classifyRequestFailure(Object.assign(new Error('unexpected end of stream on Connection{cipherSuite=TLS_AES_128_GCM_SHA256}'), { code: 'IOException' })), 'network')
})

test('Android abort cancels the native API request as well as its JavaScript wait', async () => {
  const requests = []
  const cancelled = []
  const request = options => { requests.push(options); return new Promise(() => {}) }
  const fetchNative = await loadNativeHttp(() => assert.fail('Abortable requests must not use CapacitorHttp'), null,
    'capacitorHttpFetch', async () => {}, { request, abort: async options => { cancelled.push(options.requestId) } })
  const controller = new AbortController()
  const pending = fetchNative('https://www.youtube.com', { signal: controller.signal })
  const rejected = assert.rejects(pending, { name: 'AbortError' })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(requests.length, 1)
  controller.abort()
  await rejected
  assert.equal(typeof requests[0].requestId, 'string')
  assert.deepEqual(cancelled, [requests[0].requestId])
})

test('iOS does not cancel completed requests or launch requests aborted while reading the body', async () => {
  const requests = []
  const cancelled = []
  const request = async options => {
    requests.push(options)
    return { status: 200, data: 'ok', headers: {}, url: options.url }
  }
  const fetchNative = await loadNativeHttp(request, {
    request, abort: async options => { cancelled.push(options.requestId) },
  })
  const complete = new AbortController()
  assert.equal(await (await fetchNative('https://www.youtube.com', { signal: complete.signal })).text(), 'ok')
  complete.abort()
  assert.equal(cancelled.length, 0)
  const early = new AbortController()
  const pending = fetchNative('https://www.youtube.com', { signal: early.signal, body: 'fixture', method: 'POST' })
  early.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  assert.equal(requests.length, 1)
})
