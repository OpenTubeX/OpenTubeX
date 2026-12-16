import { createInternetConnectivity, createInternetProbe, INTERNET_CHECK_URL } from '../../src/renderer/helpers/internetConnectivity.js'
import assert from 'node:assert/strict'
import test from 'node:test'
import { createNetworkRecovery, isRecoverableNetworkError } from '../../src/renderer/helpers/networkRecovery.js'

const flush = async () => { for (let i = 0; i < 50; i++) await Promise.resolve() }
function setup(t, online = true) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const events = new EventTarget()
  const states = []
  const recovery = createNetworkRecovery({ eventTarget: events, isOnline: () => online, onChange: state => states.push(state) })
  t.after(() => recovery.dispose())
  return { recovery, states, connect(value) { online = value; events.dispatchEvent(new Event(value ? 'online' : 'offline')) } }
}

test('all callers wait offline and one request per origin verifies recovery before the queue resumes', async t => {
  const { recovery, states, connect } = setup(t, false)
  let calls = 0
  const requests = Array.from({ length: 20 }, () => recovery.run('https://www.youtube.com', async () => { calls++; return 'ok' }))
  await flush()
  assert.equal(calls, 0)
  assert.equal(states.at(-1), 'offline')
  connect(true)
  assert.deepEqual(await Promise.all(requests), Array(20).fill('ok'))
  assert.equal(states.at(-1), 'restored')
  t.mock.timers.tick(3000)
  assert.equal(states.at(-1), 'online')
})

test('a stalled route pauses concurrent requests, probes with backoff, and resumes after a real response', async t => {
  const { recovery, states } = setup(t)
  let fail = true
  let calls = 0
  const task = async () => { calls++; if (fail) throw new TypeError('Failed to fetch'); return 42 }
  const first = recovery.run('https://www.youtube.com', task)
  await flush()
  const second = recovery.run('https://www.youtube.com', task)
  await flush()
  assert.equal(calls, 1)
  assert.equal(states.at(-1), 'online')
  t.mock.timers.tick(5000)
  await flush()
  assert.equal(calls, 2)
  fail = false
  t.mock.timers.tick(10000)
  await flush()
  assert.deepEqual(await Promise.all([first, second]), [42, 42])
  assert.equal(states.at(-1), 'online')
})

test('a request with a fallback fails at once when only its server is unreachable, but waits out an outage', async t => {
  const { recovery, connect } = setup(t)
  let fail = true
  const task = async () => { if (fail) throw new TypeError('Failed to fetch'); return 'ok' }
  // Requests without a fallback still wait for the server.
  let settled = false
  const other = recovery.run('https://invidious.example', task).finally(() => { settled = true })
  await flush()
  assert.equal(settled, false)
  // Even while the origin waits for its next attempt
  await assert.rejects(recovery.run('https://invidious.example', task, { failOver: true }), { name: 'TypeError' })

  // The other backend can't answer while the internet is down either.
  connect(false)
  const duringOutage = recovery.run('https://invidious.example', task, { failOver: true })
  await flush()
  fail = false
  connect(true)
  t.mock.timers.tick(5000)
  assert.deepEqual(await Promise.all([duringOutage, other]), ['ok', 'ok'])
})

test('a request with a fallback that waited out an outage fails once the internet is back but its server is not', async t => {
  const { recovery, connect } = setup(t, false)
  let fail = true
  const task = async () => { if (fail) throw new TypeError('Failed to fetch'); return 'ok' }
  const withoutFallback = recovery.run('https://invidious.example', task)
  await flush()
  const withFallback = recovery.run('https://invidious.example', task, { failOver: true })
  const rejected = assert.rejects(withFallback, { name: 'TypeError' })
  await flush()
  connect(true)
  await rejected
  fail = false
  t.mock.timers.tick(60000)
  assert.equal(await withoutFallback, 'ok')
})

test('an answer to a request with a fallback ends the backoff of later requests without one', async t => {
  const { recovery } = setup(t)
  let fail = true
  let calls = 0
  const task = async () => { calls++; if (fail) throw new TypeError('Failed to fetch'); return 'ok' }
  // A cancelled probe leaves its origin marked as failed while another request keeps it alive
  const controller = new AbortController()
  const probe = assert.rejects(recovery.run('https://invidious.example', task, { signal: controller.signal }), { name: 'AbortError' })
  await flush()
  let releaseHeld
  const held = recovery.run('https://invidious.example', async () => { await new Promise(resolve => { releaseHeld = resolve }); return 'held' }, { failOver: true })
  await flush()
  controller.abort()
  await probe
  fail = false
  assert.equal(await recovery.run('https://invidious.example', task, { failOver: true }), 'ok')
  calls = 0
  // Without waiting for a backoff
  assert.equal(await recovery.run('https://invidious.example', task), 'ok')
  assert.equal(calls, 1)
  releaseHeld()
  assert.equal(await held, 'held')
})

test('an answer to a request with a fallback ends the wait of a probe in its backoff', async t => {
  const { recovery } = setup(t)
  let fail = true
  let calls = 0
  const task = async () => { calls++; if (fail) throw new TypeError('Failed to fetch'); return 'ok' }
  const waiting = recovery.run('https://invidious.example', task)
  await flush()
  const following = recovery.run('https://invidious.example', task)
  await flush()
  fail = false
  assert.equal(await recovery.run('https://invidious.example', task, { failOver: true }), 'ok')
  // Without waiting for the probe's backoff
  assert.deepEqual(await Promise.all([waiting, following]), ['ok', 'ok'])
  assert.equal(calls, 4)
})

test('an unavailable optional host does not block other services or mistake their responses for its recovery', async t => {
  const { recovery, states } = setup(t)
  const controller = new AbortController()
  const failed = recovery.run('https://optional.example', async () => { throw new TypeError('Failed to fetch') }, { signal: controller.signal })
  const rejected = assert.rejects(failed, { name: 'AbortError' })
  await flush()
  assert.equal(await recovery.run('https://www.youtube.com', async () => 'ok'), 'ok')
  assert.equal(states.at(-1), 'online')
  controller.abort()
  await rejected
})

test('cancelling the probe releases other callers and does not retry a cancelled request', async t => {
  const { recovery, connect } = setup(t, false)
  const controller = new AbortController()
  let cancelledCalls = 0
  const first = recovery.run('https://www.youtube.com', async () => { cancelledCalls++ }, { signal: controller.signal })
  const rejected = assert.rejects(first, { name: 'AbortError' })
  const second = recovery.run('https://www.youtube.com', async () => 'ok')
  controller.abort()
  await rejected
  connect(true)
  assert.equal(await second, 'ok')
  assert.equal(cancelledCalls, 0)
})

for (const error of [Object.assign(new Error('HTTP 404'), { status: 404 }), new SyntaxError('Invalid JSON'), Object.assign(new Error('certificate'), { code: 'SSLHandshakeException' })]) {
  test(`${error.message} is not retried as an outage`, async t => {
    const { recovery, states } = setup(t)
    await assert.rejects(recovery.run('https://www.youtube.com', async () => { throw error }), error)
    assert.deepEqual(states, ['online'])
  })
}

test('non-idempotent operations wait offline but are never automatically replayed', async t => {
  const { recovery, connect, states } = setup(t, false)
  let calls = 0
  const pending = recovery.run('https://example.com', async () => { calls++; throw new TypeError('Failed to fetch') }, { retry: false })
  const rejected = assert.rejects(pending, { message: 'Failed to fetch' })
  await flush()
  assert.equal(calls, 0)
  connect(true)
  await rejected
  t.mock.timers.tick(60000)
  await flush()
  assert.equal(calls, 1)
  assert.equal(states.includes('restored'), true, 'the online event restores the device status independently of a failed write')
})

async function loadAppNetwork(t, fetch, nativeRequest, options = {}, localNetworkAccess) {
  const { readFile } = await import('node:fs/promises')
  const { default: vm } = await import('node:vm')
  const { BROKEN_CONNECTION_ERROR, classifyRequestFailure } = await import('../../src/renderer/helpers/api/requestDiagnostics.js')
  const { createAbortError } = await import('../../src/renderer/helpers/api/requestErrors.js')
  const { waitForRequest } = await import('../../src/renderer/helpers/api/requestWait.js')
  const window = new EventTarget()
  window.fetch = fetch
  const context = vm.createContext({
    createInternetConnectivity,
    createInternetProbe,
    INTERNET_CHECK_URL,
    isAppHidden: () => false,
    options,
    window,
    navigator: { onLine: true },
    location: { href: 'https://localhost/', origin: 'https://localhost' },
    process: { env: { IS_IOS: false, IS_CAPACITOR: !!localNetworkAccess, IS_ANDROID: !!localNetworkAccess } },
    ensureAndroidLocalNetworkAccess: localNetworkAccess,
    BROKEN_CONNECTION_ERROR,
    classifyRequestFailure,
    createAbortError,
    waitForRequest,
    CapacitorHttp: { request: nativeRequest },
    registerPlugin: () => ({ request: nativeRequest, abort: async () => {} }),
    registerPluginOnce: () => ({ request: nativeRequest, abort: async () => {} }),
    crypto: globalThis.crypto,
    AbortController,
    AbortSignal,
    DOMException,
    EventTarget,
    CustomEvent,
    Request,
    Response,
    Headers,
    URL,
    URLSearchParams,
    setTimeout,
    clearTimeout,
  })
  for (const file of ['networkRecovery.js', 'api/capacitor-http.js']) {
    const source = (await readFile(new URL(`../../src/renderer/helpers/${file}`, import.meta.url), 'utf8'))
      .replace(/^import .* from .*\n/gm, '').replace(/^export /gm, '')
    vm.runInContext(source, context)
  }
  vm.runInContext('installNetworkFetch(options); globalThis.nativeFetch = capacitorHttpFetch; globalThis.recovery = appRecovery;', context)
  t.after(() => context.recovery.dispose())
  return context
}

test('a pending WebView request keeps its combined abort signal alive', async t => {
  // WebKit drops an AbortSignal.any() result that only a pending fetch refers
  // to, and the fetch then ignores its timeout and cancellation.
  const { setFlagsFromString } = await import('node:v8')
  const { runInNewContext } = await import('node:vm')
  setFlagsFromString('--expose-gc')
  const gc = runInNewContext('gc')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const signals = []
  const app = await loadAppNetwork(t, (input, init) => {
    signals.push(new WeakRef(init.signal))
    return new Promise(() => {})
  })
  app.window.fetch('https://service.example/data').catch(() => {})
  await flush()
  for (let i = 0; i < 3; i++) {
    gc()
    await new Promise(resolve => setImmediate(resolve))
  }
  assert.equal(signals.length, 1)
  assert.ok(signals[0].deref(), 'the request signal was collected while its fetch was pending')
})

test('an interrupted chat response body preserves the session and later permanent errors remain actionable', async () => {
  const { readFile } = await import('node:fs/promises')
  const { default: vm } = await import('node:vm')
  const source = await readFile(new URL('../../src/renderer/components/WatchVideoLiveChat/WatchVideoLiveChat.vue', import.meta.url), 'utf8')
  const start = source.indexOf('function handleError(error) {')
  const end = source.indexOf('\n}', start) + '\n}'.length
  let body
  const response = new Response(new ReadableStream({ start(controller) { body = controller } }))
  const reading = response.json().catch(error => error)
  body.error(new TypeError('Failed to fetch'))
  const error = await reading
  let ended = false
  const hasError = { value: false }
  const handleError = vm.runInNewContext(`${source.slice(start, end)}\nhandleError`, {
    isRecoverableNetworkError,
    handleEnd: () => { ended = true },
    console: { error() {} },
    hasError,
    chatFailed: { value: false },
    errorMessage: { value: '' },
    isLoading: { value: false }
  })
  handleError(error)
  assert.equal(ended, false, 'a body-read network failure must leave the session available for its next poll')
  assert.equal(hasError.value, false, 'loaded messages must remain visible')
  handleError(Object.assign(new Error('HTTP 404'), { status: 404 }))
  assert.equal(ended, true)
  assert.equal(hasError.value, true)
})

for (const endpoint of ['get_live_chat', 'get_live_chat_replay']) {
  for (const transport of ['browser', 'native']) {
    test(`${transport} ${endpoint} polling survives an in-flight disconnect and resumes after reconnecting`, async t => {
      let requests = 0
      let rejectRequest
      const request = () => {
        requests++
        if (requests === 1) return new Promise((_resolve, reject) => { rejectRequest = reject })
        return transport === 'browser'
          ? Promise.resolve(new Response('chat recovered'))
          : Promise.resolve({ status: 200, data: 'chat recovered', headers: {} })
      }
      const app = await loadAppNetwork(t, request, request, { corsDisabled: true })
      const fetch = transport === 'browser' ? app.window.fetch : app.nativeFetch
      const pending = fetch(`https://www.youtube.com/youtubei/v1/live_chat/${endpoint}`, {
        method: 'POST', body: JSON.stringify({ continuation: 'loaded-chat' })
      })
      let outcome = 'pending'
      pending.then(() => { outcome = 'resolved' }, () => { outcome = 'rejected' })
      await flush()
      assert.equal(requests, 1)
      app.navigator.onLine = false
      app.window.dispatchEvent(new Event('offline'))
      rejectRequest(transport === 'browser'
        ? new TypeError('Failed to fetch')
        : Object.assign(new Error('Read timed out'), { code: 'SocketTimeoutException' }))
      await flush()
      assert.equal(outcome, 'pending', 'a failed read must wait for reconnect instead of ending the chat session')
      app.navigator.onLine = true
      app.window.dispatchEvent(new Event('online'))
      assert.equal(await (await pending).text(), 'chat recovered')
      assert.equal(requests, 2)
    })
  }
}

test('native API and WebView requests share recovery, including an unreported route outage', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let fail = true
  let nativeCalls = 0
  let webCalls = 0
  const app = await loadAppNetwork(t,
    async () => { webCalls++; return new Response('web') },
    async () => {
      nativeCalls++
      if (fail) throw Object.assign(new Error('Read timed out'), { code: 'SocketTimeoutException' })
      return { status: 200, data: 'native', headers: {} }
    })
  const native = app.nativeFetch('https://www.youtube.com/feeds/videos.xml')
  await flush()
  const web = app.window.fetch('https://www.youtube.com/oembed')
  await flush()
  assert.equal(webCalls, 0)
  assert.equal(app.recovery.state, 'online')
  fail = false
  t.mock.timers.tick(5000)
  await flush()
  assert.equal(await (await native).text(), 'native')
  assert.equal(await (await web).text(), 'web')
  assert.equal(nativeCalls, 2)
  assert.equal(app.recovery.state, 'online')
})

test('a browser CORS failure checks only GrapheneOS without a native website probe', async t => {
  let nativeCalls = 0
  const checkedUrls = []
  const app = await loadAppNetwork(t,
    async input => {
      if (input === INTERNET_CHECK_URL) {
        checkedUrls.push(input)
        return new Response(null, { status: 204 })
      }
      throw new TypeError('Failed to fetch')
    },
    async () => { nativeCalls++; return { status: 404, data: '', headers: {} } },
    { checkInternet: true })
  await assert.rejects(app.window.fetch('https://www.youtube.com/oembed'), { message: 'Failed to fetch' })
  assert.equal(app.recovery.state, 'online')
  assert.equal(nativeCalls, 0)
  assert.deepEqual(checkedUrls, [INTERNET_CHECK_URL, INTERNET_CHECK_URL])
})

test('a stream server that stops answering is awaited while the internet check still succeeds', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let reachable = false
  const probes = []
  const app = await loadAppNetwork(t, async (input, init) => {
    if (input === INTERNET_CHECK_URL) return new Response(null, { status: 204 })
    probes.push({ input, method: init.method, mode: init.mode, credentials: init.credentials })
    if (!reachable) throw new TypeError('Failed to fetch')
    return new Response(null, { status: 204 })
  }, undefined, { checkInternet: true })
  await flush()
  const origin = 'https://rr1---sn-abc.googlevideo.com'
  let settled = false
  const waiting = app.waitUntilReachable(`${origin}/generate_204`, new AbortController().signal).then(unreachable => {
    settled = true
    return unreachable
  })
  await flush()
  assert.equal(settled, false, 'a browser CORS heuristic must not end the wait')
  assert.deepEqual([...app.recovery.waitingOrigins], [origin])
  assert.equal(app.recovery.state, 'online')
  assert.deepEqual(probes, [{ input: `${origin}/generate_204`, method: 'HEAD', mode: 'no-cors', credentials: 'omit' }])
  // Another player's wait follows the pending probe before its own succeeds
  const following = app.waitUntilReachable(`${origin}/generate_204`, new AbortController().signal)

  reachable = true
  t.mock.timers.tick(5000)
  assert.equal(await waiting, true, 'a server that did not answer at first was unreachable')
  assert.equal(await following, true, 'a wait behind another probe was for an unreachable server')
  assert.equal(probes.length, 3)
  assert.deepEqual([...app.recovery.waitingOrigins], [])

  const controller = new AbortController()
  reachable = false
  const cancelled = assert.rejects(app.waitUntilReachable(`${origin}/generate_204`, controller.signal), { name: 'AbortError' })
  await flush()
  controller.abort()
  await cancelled
  assert.deepEqual([...app.recovery.waitingOrigins], [])
})

test('a blocked internet check does not stop waiting for a stream server that answers', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const app = await loadAppNetwork(t, async input => {
    if (input === INTERNET_CHECK_URL) throw new TypeError('Failed to fetch')
    return new Response(null, { status: 204 })
  }, undefined, { checkInternet: true })
  await flush()
  assert.equal(app.recovery.state, 'offline')
  assert.equal(await app.waitUntilReachable('https://rr1---sn-abc.googlevideo.com/generate_204', new AbortController().signal), false,
    'a server that answers at once was reachable all along')
})

test('the connection timeout stops after headers and does not abort streaming video bodies', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let signal
  const app = await loadAppNetwork(t, async (input, init) => { signal = init.signal; return new Response('media') })
  const response = await app.window.fetch('https://media.example/video')
  t.mock.timers.tick(60000)
  assert.equal(signal.aborted, false)
  assert.equal(await response.text(), 'media')
})

test('a held long poll with its own deadline neither times out early nor blocks its origin', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let pollSignal
  const app = await loadAppNetwork(t, async (input, init) => {
    if (!String(input).endsWith('/changes')) return new Response('ok')
    pollSignal = init.signal
    return new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)))
  })
  const controller = new AbortController()
  t.after(app.recovery.delegateRequests(controller.signal, { ownDeadline: true }))
  const poll = app.window.fetch('https://sync.example/changes', { signal: controller.signal })
  const rejected = assert.rejects(poll, { name: 'AbortError' })
  await flush()
  t.mock.timers.tick(60000)
  await flush()
  assert.equal(pollSignal.aborted, false)
  assert.equal(await (await app.window.fetch('https://sync.example/history')).text(), 'ok')
  controller.abort()
  await rejected
  assert.equal(app.recovery.state, 'online')
})

test('Electron route failures recover while the OS still reports online', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let fail = true
  const app = await loadAppNetwork(t, async () => {
    if (fail) throw new TypeError('Failed to fetch')
    return new Response('recovered')
  }, undefined, { corsDisabled: true })
  const pending = app.window.fetch('https://www.youtube.com/feeds/videos.xml')
  await flush()
  assert.equal(app.recovery.state, 'online')
  fail = false
  t.mock.timers.tick(5000)
  assert.equal(await (await pending).text(), 'recovered')
  assert.equal(app.recovery.state, 'online')
})

test('Electron fails a redirect loop at once instead of retrying it as a lost route', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let requests = 0
  const lookups = []
  const app = await loadAppNetwork(t, async () => {
    requests++
    throw new TypeError('Failed to fetch')
  }, undefined, {
    corsDisabled: true,
    getRequestError: async url => { lookups.push(url); return 'net::ERR_TOO_MANY_REDIRECTS' }
  })
  const error = await app.window.fetch('https://www.youtube.com').catch(error => error)
  assert.equal(error.name, 'TypeError')
  assert.equal(app.isRecoverableNetworkError(error), false)
  assert.deepEqual(lookups, ['https://www.youtube.com/'])

  // The origin must not queue later requests behind a retry probe.
  const later = app.window.fetch('https://www.youtube.com/later').catch(error => error.name)
  await flush()
  assert.equal(await later, 'TypeError')
  assert.equal(requests, 2)
})

test('Electron still retries a fetch whose network error is a lost connection', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let fail = true
  const app = await loadAppNetwork(t, async () => {
    if (fail) throw new TypeError('Failed to fetch')
    return new Response('recovered')
  }, undefined, { corsDisabled: true, getRequestError: async () => 'net::ERR_CONNECTION_RESET' })
  const pending = app.window.fetch('https://www.youtube.com/feeds/videos.xml')
  await flush()
  fail = false
  t.mock.timers.tick(5000)
  assert.equal(await (await pending).text(), 'recovered')
})

test('a client with its own recovery reaches an origin that is waiting to retry another request', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const inits = new Map()
  const app = await loadAppNetwork(t, async (input, init) => {
    inits.set(String(input), init)
    if (String(input).endsWith('/comments')) throw new TypeError('Failed to fetch')
    return new Response('#EXTM3U')
  }, undefined, { corsDisabled: true })
  app.window.fetch('https://invidious.example/comments').catch(() => {})
  await flush()
  let queuedSettled = false
  app.window.fetch('https://invidious.example/queued.m3u8').finally(() => { queuedSettled = true }).catch(() => {})
  await flush()
  assert.equal(queuedSettled, false, 'the origin queue holds ordinary requests')

  const init = { signal: new AbortController().signal }
  let manifest
  app.withoutNetworkRecovery(() => app.window.fetch('https://invidious.example/master.m3u8', init))
    .then(response => { manifest = response })
  await flush()
  assert.equal(await manifest?.text(), '#EXTM3U')
  assert.equal(inits.get('https://invidious.example/master.m3u8'), init, 'keeps the caller signal without the header deadline')

  app.window.fetch('https://invidious.example/later.m3u8').catch(() => {})
  await flush()
  assert.equal(inits.has('https://invidious.example/later.m3u8'), false, 'later requests use the queue again')
})

test('a bypassed HTTPS response confirms reachability while the internet check is blocked', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const app = await loadAppNetwork(t, async input => {
    if (input === INTERNET_CHECK_URL || String(input).startsWith('https://service.example/')) {
      throw new TypeError('Failed to fetch')
    }
    return new Response('segment')
  }, undefined, { checkInternet: true, corsDisabled: true })
  app.window.fetch('https://service.example/data').catch(() => {})
  await flush()
  assert.equal(app.recovery.state, 'offline')

  // A POST, like a SABR request, cannot come from the HTTP cache
  const response = await app.withoutNetworkRecovery(() => app.window.fetch('https://media.example/segment', { method: 'POST' }))
  assert.equal(await response.text(), 'segment')
  await flush()
  assert.notEqual(app.recovery.state, 'offline')
})

test('a failed bypassed request checks whether the internet is still reachable', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let reachable = true
  const app = await loadAppNetwork(t, async input => {
    if (!reachable) throw new TypeError('Failed to fetch')
    return new Response(input === INTERNET_CHECK_URL ? null : 'segment', { status: input === INTERNET_CHECK_URL ? 204 : 200 })
  }, undefined, { checkInternet: true, corsDisabled: true })
  await flush()
  assert.equal(app.recovery.state, 'online')

  reachable = false
  const error = await app.withoutNetworkRecovery(() => app.window.fetch('https://media.example/segment')).catch(error => error)
  assert.equal(error.name, 'TypeError')
  await flush()
  assert.equal(app.recovery.state, 'offline')
})

test('delegated subscription transport retains browser CORS classification', async t => {
  const app = await loadAppNetwork(t, async () => { throw new TypeError('Failed to fetch') }, undefined)
  const controller = new AbortController()
  const release = app.recovery.delegateRequests(controller.signal)
  t.after(release)
  const error = await app.window.fetch('https://invidious.example/feed/channel/test', { signal: controller.signal }).catch(error => error)
  const { default: vm } = await import('node:vm')
  app.requestError = error
  assert.equal(vm.runInContext('isRecoverableNetworkError(requestError)', app), false)
  assert.equal(app.recovery.state, 'online')
})

for (const transport of ['native', 'browser']) {
  test(`${transport} fetch rejects malformed URLs asynchronously`, async t => {
    const unexpectedRequest = () => assert.fail('malformed input must not reach the transport')
    const app = await loadAppNetwork(t, unexpectedRequest, unexpectedRequest)
    const fetch = transport === 'native' ? app.nativeFetch : app.window.fetch
    let pending
    assert.doesNotThrow(() => { pending = fetch('https://[') })
    assert.equal(typeof pending.catch, 'function')
    await assert.rejects(pending, { name: 'TypeError' })
  })
}

test('device reconnection clears the banner while an optional service keeps retrying', async t => {
  const { recovery, states, connect } = setup(t)
  const controller = new AbortController()
  let calls = 0
  const pending = recovery.run('https://optional.example', async () => {
    calls++
    throw new TypeError('Failed to fetch')
  }, { signal: controller.signal })
  const rejected = assert.rejects(pending, { name: 'AbortError' })
  await flush()
  connect(false)
  assert.equal(recovery.state, 'offline')
  connect(true)
  await flush()
  assert.equal(recovery.state, 'restored')
  assert.equal(calls, 2)
  t.mock.timers.tick(3000)
  assert.equal(recovery.state, 'online')
  t.mock.timers.tick(7000)
  await flush()
  assert.equal(calls, 3, 'the failed service still retries after the banner clears')
  assert.deepEqual(states, ['online', 'offline', 'restored', 'online'])
  controller.abort()
  await rejected
})

test('LAN without internet pauses startup work and recovers without an OS online event', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let reachable = false
  let probes = 0
  let calls = 0
  const recovery = createNetworkRecovery({
    eventTarget: new EventTarget(),
    isOnline: () => true,
    checkInternet: async () => { probes++; return reachable },
  })
  t.after(() => recovery.dispose())
  const pending = recovery.run('managed-tools', async () => { calls++; return 'downloaded' })
  await flush()
  assert.equal(recovery.state, 'offline')
  assert.equal(calls, 0)
  assert.equal(probes, 1)
  reachable = true
  t.mock.timers.tick(5000)
  await flush()
  assert.equal(await pending, 'downloaded')
  assert.equal(recovery.state, 'restored')
})

test('app resume detects a router losing internet without polling while healthy', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let reachable = true
  const visibilityTarget = new EventTarget()
  const recovery = createNetworkRecovery({
    eventTarget: new EventTarget(),
    isOnline: () => true,
    visibilityTarget,
    checkInternet: async () => reachable,
  })
  t.after(() => recovery.dispose())
  await flush()
  assert.equal(recovery.state, 'online')
  reachable = false
  t.mock.timers.tick(60000)
  await flush()
  assert.equal(recovery.state, 'online', 'healthy connections do not poll')
  visibilityTarget.dispatchEvent(new Event('visibilitychange'))
  await flush()
  assert.equal(recovery.state, 'offline')
})

test('the installed fetch checks internet outside its own queue and resumes startup after WAN recovery', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let reachable = false
  let requests = 0
  const probes = []
  const app = await loadAppNetwork(t, async (input, init) => {
    if (input === INTERNET_CHECK_URL) {
      probes.push(input)
      assert.equal(init.method, 'HEAD')
      if (!reachable) throw new TypeError('Failed to fetch')
      return new Response(null, { status: 204 })
    }
    requests++
    if (!reachable) throw new TypeError('Failed to fetch')
    return new Response('startup')
  }, undefined, { checkInternet: true, corsDisabled: true })
  const pending = app.window.fetch('https://api.github.com/startup')
  await flush()
  assert.equal(app.recovery.state, 'offline')
  assert.equal(requests, 1)
  assert.deepEqual(probes, [INTERNET_CHECK_URL])
  reachable = true
  t.mock.timers.tick(5000)
  assert.equal(await (await pending).text(), 'startup')
  assert.equal(requests, 2)
  assert.equal(app.recovery.state, 'restored')
})

test('a failed request checks reachability and pauses every origin on a WAN outage', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let reachable = true
  const app = await loadAppNetwork(t, async input => {
    if (!reachable) throw new TypeError('Failed to fetch')
    return new Response(input === INTERNET_CHECK_URL ? null : 'recovered', { status: input === INTERNET_CHECK_URL ? 204 : 200 })
  }, undefined, { checkInternet: true, corsDisabled: true })
  await flush()
  reachable = false
  const pending = app.window.fetch('https://service.example/data')
  await flush()
  assert.equal(app.recovery.state, 'offline')
  reachable = true
  t.mock.timers.tick(5000)
  assert.equal(await (await pending).text(), 'recovered')
})

test('a caller can cancel while the shared startup internet probe is still pending', async t => {
  const recovery = createNetworkRecovery({
    eventTarget: new EventTarget(),
    isOnline: () => true,
    checkInternet: () => new Promise(() => {})
  })
  t.after(() => recovery.dispose())
  const controller = new AbortController()
  const pending = recovery.run('test', () => assert.fail('Cancelled task ran'), { signal: controller.signal })
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
})

test('a saved opt-out sends no startup probes and remains cancellable when later enabled', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let probes = 0
  const app = await loadAppNetwork(t, async input => {
    if (input === INTERNET_CHECK_URL) { probes++; throw new TypeError('Failed to fetch') }
    return new Response('data')
  }, undefined, { checkInternet: true, internetChecksEnabled: false })
  assert.equal(await (await app.window.fetch('https://service.example/')).text(), 'data')
  t.mock.timers.tick(3600000)
  await flush()
  assert.equal(probes, 0)
  app.recovery.setInternetChecksEnabled(true)
  await flush()
  assert.equal(app.recovery.state, 'offline')
  const waiting = app.window.fetch('https://service.example/')
  app.recovery.setInternetChecksEnabled(false)
  assert.equal(await (await waiting).text(), 'data')
  assert.equal(app.recovery.state, 'online')
  const count = probes
  t.mock.timers.tick(3600000)
  await flush()
  assert.equal(probes, count)
})

test('Android startup waits for LAN proxy consent before its first connectivity probe', async t => {
  let allow
  let probes = 0
  const permission = new Promise(resolve => { allow = resolve })
  const app = await loadAppNetwork(t, async input => {
    if (input === INTERNET_CHECK_URL) { probes++; return new Response(null, { status: 204 }) }
    return new Response('startup')
  }, undefined, { checkInternet: true }, async ({ url }) => {
    assert.equal(url, INTERNET_CHECK_URL)
    await permission
  })
  const pending = app.window.fetch('https://service.example/startup')
  await flush()
  try { assert.equal(probes, 0) } finally { allow() }
  assert.equal(await (await pending).text(), 'startup')
  assert.equal(probes, 1)
})

test('denied startup proxy access blocks the probe and can recover after consent', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let granted = false
  let probes = 0
  const permissionRequests = []
  const app = await loadAppNetwork(t, async () => {
    probes++
    return new Response(null, { status: 204 })
  }, undefined, { checkInternet: true }, async ({ requestPermission }) => {
    permissionRequests.push(requestPermission)
    if (!granted) throw Object.assign(new Error('Permission denied'), { code: 'LOCAL_ACCESS_DENIED' })
  })
  await flush()
  assert.equal(probes, 0)
  assert.equal(app.recovery.state, 'offline')
  t.mock.timers.tick(5000)
  await flush()
  assert.deepEqual(permissionRequests, [true, false], 'Background retries must not prompt again after denial')
  granted = true
  assert.equal(await app.recovery.checkConnection(), true)
  assert.equal(probes, 1)
})

test('disabled Android connectivity checks send neither probes nor permission checks', async t => {
  const unexpected = () => assert.fail('Saved opt-out must be honored before preflight')
  const app = await loadAppNetwork(t, unexpected, undefined,
    { checkInternet: true, internetChecksEnabled: false }, unexpected)
  await flush()
  assert.equal(app.recovery.state, 'online')
})

test('a blocked connectivity probe neither blocks reachable services nor keeps the app offline', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let requests = 0
  const app = await loadAppNetwork(t, async input => {
    if (input === INTERNET_CHECK_URL) throw new TypeError('Failed to fetch')
    requests++
    return new Response('ok')
  }, undefined, { checkInternet: true, corsDisabled: true })
  assert.equal(await (await app.window.fetch('https://www.youtube.com/youtubei/v1/browse', { method: 'POST' })).text(), 'ok')
  assert.equal(app.recovery.state, 'restored', 'a real response proves internet access')
  assert.equal(await (await app.window.fetch('https://invidious.example/api')).text(), 'ok')
  assert.equal(requests, 2)
})

test('a local, plain HTTP, or possibly cached response does not clear an internet outage', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const cacheModes = []
  const app = await loadAppNetwork(t, async (input, init) => {
    if (input === INTERNET_CHECK_URL) throw new TypeError('Failed to fetch')
    cacheModes.push(init?.cache)
    return new Response('ok')
  }, async () => ({ status: 200, headers: {}, data: 'native', url: 'https://www.youtube.com/watch' }), { checkInternet: true, corsDisabled: true })
  for (const url of ['https://192.168.1.20:3000/api', 'https://[fd00::1]/api', 'https://[::ffff:127.0.0.1]/api', 'https://nas.local/api', 'https://localhost:8080/api', 'http://portal.example/']) {
    assert.equal(await (await app.window.fetch(url, { method: 'POST' })).text(), 'ok')
    assert.equal(app.recovery.state, 'offline', url)
  }
  // A read the caller allows from the HTTP cache can succeed without the network
  await app.withoutNetworkRecovery(() => app.window.fetch('https://i.ytimg.com/vi/a/default.jpg', { cache: 'force-cache' }))
  assert.equal(app.recovery.state, 'offline')
  // The app's own files may come from the web build's offline cache
  await app.window.fetch('https://localhost/static/locales/en-US.json')
  assert.equal(cacheModes.at(-1), undefined)
  assert.equal(app.recovery.state, 'offline')
  // A self-hosted server's Invidious API on the app's origin still revalidates
  await app.window.fetch('https://localhost/api/v1/trending')
  assert.equal(cacheModes.at(-1), 'no-cache')
  // A default read must reach the server during the outage, so it proves reachability
  await app.window.fetch('https://api.github.com/repos/OpenTubeX/OpenTubeX/releases')
  assert.equal(cacheModes.at(-1), 'no-cache')
  assert.equal(app.recovery.state, 'restored')
})

test('a native response proves internet access because native HTTP keeps no cache', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const app = await loadAppNetwork(t, async () => { throw new TypeError('Failed to fetch') },
    async () => ({ status: 200, headers: {}, data: 'native', url: 'https://www.youtube.com/watch' }), { checkInternet: true, corsDisabled: true })
  await flush()
  assert.equal(app.recovery.state, 'offline')
  assert.equal(await (await app.nativeFetch('https://www.youtube.com/watch')).text(), 'native')
  assert.equal(app.recovery.state, 'restored')
})

test('a wait-only task does not end an internet outage when the probe fails', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const recovery = createNetworkRecovery({ eventTarget: new EventTarget(), isOnline: () => true, checkInternet: async () => false })
  t.after(() => recovery.dispose())
  let done = false
  recovery.run('managed-tools', async () => { done = true }).catch(() => {})
  await flush()
  t.mock.timers.tick(60000)
  await flush()
  assert.equal(done, false)
  assert.equal(recovery.state, 'offline')
})

test('with a blocked probe, requests recover from a WAN outage on their own backoff', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let wan = true
  const app = await loadAppNetwork(t, async input => {
    if (input === INTERNET_CHECK_URL || !wan) throw new TypeError('Failed to fetch')
    return new Response('ok')
  }, undefined, { checkInternet: true, corsDisabled: true })
  await app.window.fetch('https://www.youtube.com/youtubei/v1/browse', { method: 'POST' })
  wan = false
  const pending = app.window.fetch('https://www.youtube.com/next')
  await flush()
  wan = true
  t.mock.timers.tick(5000)
  assert.equal(await (await pending).text(), 'ok')
  assert.notEqual(app.recovery.state, 'offline')
})

test('with a blocked probe, healthy responses do not wake a failed service before its backoff', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let failedAttempts = 0
  const app = await loadAppNetwork(t, async input => {
    if (input === INTERNET_CHECK_URL) throw new TypeError('Failed to fetch')
    if (input.startsWith('https://unavailable.example/')) {
      failedAttempts++
      throw new TypeError('Failed to fetch')
    }
    return new Response('ok')
  }, undefined, { checkInternet: true, corsDisabled: true })
  await app.window.fetch('https://www.youtube.com/youtubei/v1/browse', { method: 'POST' })
  await flush()
  const controller = new AbortController()
  const pending = app.window.fetch('https://unavailable.example/data', { signal: controller.signal }).catch(error => error.name)
  await flush()
  const attempts = failedAttempts
  for (let i = 0; i < 3; i++) await app.window.fetch('https://www.youtube.com/youtubei/v1/next', { method: 'POST' })
  await flush()
  assert.equal(failedAttempts, attempts)
  assert.notEqual(app.recovery.state, 'offline')
  controller.abort()
  assert.equal(await pending, 'AbortError')
})

test('waiting origins are reported and Retry now ends the backoff of a waiting probe', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const events = new EventTarget()
  const waiting = []
  const recovery = createNetworkRecovery({ eventTarget: events, isOnline: () => true, onWaitingChange: origins => waiting.push(origins) })
  t.after(() => recovery.dispose())
  let fail = true
  let calls = 0
  const request = recovery.run('https://www.youtube.com', async () => { calls++; if (fail) throw new TypeError('Failed to fetch'); return 'ok' })
  await flush()
  assert.equal(calls, 1)
  assert.deepEqual(recovery.waitingOrigins, ['https://www.youtube.com'])
  assert.deepEqual(waiting, [['https://www.youtube.com']])
  recovery.retryNow()
  await flush()
  assert.equal(calls, 2, 'Retry now must not wait for the 5 s backoff')
  fail = false
  recovery.retryNow()
  await flush()
  assert.equal(await request, 'ok')
  assert.equal(calls, 3)
  assert.deepEqual(recovery.waitingOrigins, [])
  assert.deepEqual(waiting.at(-1), [])
})

test('Retry now during a probe attempt skips the next backoff', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const recovery = createNetworkRecovery({ eventTarget: new EventTarget(), isOnline: () => true })
  t.after(() => recovery.dispose())
  const attempts = []
  const request = recovery.run('https://www.youtube.com', () => new Promise((resolve, reject) => attempts.push({ resolve, reject })))
  await flush()
  attempts[0].reject(new TypeError('Failed to fetch'))
  await flush()
  t.mock.timers.tick(5000)
  await flush()
  assert.equal(attempts.length, 2)
  let retried = false
  recovery.retryNow().then(() => { retried = true })
  attempts[1].reject(new TypeError('Failed to fetch'))
  await flush()
  assert.equal(attempts.length, 3, 'the attempt after Retry now starts without its 10 s backoff')
  assert.equal(retried, false, 'Retry now ends with the attempt it started, not the one in progress')
  attempts[2].reject(new TypeError('Failed to fetch'))
  await flush()
  assert.equal(retried, true)
  retried = false
  recovery.retryNow().then(() => { retried = true })
  await flush()
  attempts[3].resolve('ok')
  assert.equal(await request, 'ok')
  await flush()
  assert.equal(retried, true)
})

test('Retry now ends at once while the device is offline', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let online = true
  const recovery = createNetworkRecovery({ eventTarget: new EventTarget(), isOnline: () => online })
  t.after(() => recovery.dispose())
  let calls = 0
  const controller = new AbortController()
  const request = recovery.run('https://www.youtube.com', async () => { calls++; throw new TypeError('Failed to fetch') }, { signal: controller.signal })
  request.catch(() => {})
  await flush()
  online = false
  let retried = false
  recovery.retryNow().then(() => { retried = true })
  await flush()
  assert.equal(calls, 1)
  assert.equal(retried, true, 'a retry that cannot start must not keep its button busy')
  controller.abort()
})
