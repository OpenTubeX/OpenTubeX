// The webOS app's service answers every page that can reach the TV's own
// address, and holds the address that the library belongs to.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, afterEach, before, mock, test } from 'node:test'
import { gzipSync } from 'node:zlib'

import { createAppServer } from '../../src/webos/service/server.js'
import { loadModule } from '../helpers/load-module.mjs'

const folder = mkdtempSync(path.join(tmpdir(), 'opentubex-webos-'))
const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server.address().port)))

// Stands in for YouTube.
let answerRequest
const received = []
const youtube = http.createServer(async (request, response) => {
  const { method, url, headers } = request
  const parts = []
  for await (const part of request) parts.push(part)
  received.push({ method, url, headers, body: Buffer.concat(parts).toString() })
  answerRequest(request, response)
})
let app
let port

before(async () => {
  writeFileSync(path.join(folder, 'service.js'), 'private')
  const root = mkdtempSync(path.join(folder, 'web-'))
  writeFileSync(path.join(root, 'index.html'), 'app')
  writeFileSync(path.join(root, 'web.0123456789abcdef.js'), 'code')
  app = createAppServer(root)
  port = await listen(app)
  const youtubePort = await listen(youtube)
  mock.method(https, 'request', (url, { method, headers }, onAnswer) => http.request({
    host: '127.0.0.1', port: youtubePort, path: url.pathname + url.search, method, headers: { ...headers, host: url.host },
  }, onAnswer))
})
afterEach(() => received.splice(0))
after(() => {
  mock.restoreAll()
  for (const server of [app, youtube]) {
    server.close()
    server.closeAllConnections()
  }
  rmSync(folder, { recursive: true })
})

// fetch() cleans paths and sets some of these headers itself.
const ask = (requestPath, { headers, body, ...options } = {}) => new Promise((resolve, reject) => {
  http.request({ host: '127.0.0.1', port, path: requestPath, ...options, headers: { 'sec-fetch-site': 'same-origin', ...headers } }, async response => {
    const parts = []
    for await (const part of response) parts.push(part)
    resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(parts) })
  }).on('error', reject).end(body)
})

/** Starts the service with stand-ins for webOS and the server. */
async function loadService() {
  const methods = {}
  const service = { methods, addresses: [], activities: [], completed: [], timers: new Set() }
  await loadModule('src/webos/service/service.js', {
    __dirname: folder,
    Service: class {
      activityManager = {
        create: (_name, onCreated) => { service.activities.push(onCreated) },
        complete: activity => { service.completed.push(activity) },
      }

      register(name, onRequest, onCancel) { methods[name] = { onRequest, onCancel } }
    },
    createAppServer: () => ({
      once() { return this },
      listen(...args) {
        service.addresses.push(args.slice(0, 2))
        args[2]()
      },
    }),
    setTimeout(callback) {
      service.timers.add(callback)
      return callback
    },
    clearTimeout: callback => { service.timers.delete(callback) },
  })
  return service
}

test('the service keeps its address, which the library belongs to', async () => {
  const { methods, addresses } = await loadService()
  const answer = await new Promise(resolve => methods.start.onRequest({ respond: resolve }))
  assert.deepEqual(answer, { returnValue: true, url: 'http://127.0.0.1:18918/frame.html' })
  assert.deepEqual(addresses, [[18918, '127.0.0.1']])
})

test('the service stops after the app closes, also when webOS was slow to keep it awake', async () => {
  const { methods, activities, completed, timers } = await loadService()
  const page = { uniqueToken: 'page', isSubscription: true, respond() {} }
  methods.start.onRequest({ respond() {} })
  methods.keepAlive.onRequest(page)
  assert.equal(activities.length, 1)
  assert.equal(timers.size, 0)

  activities[0]('activity')
  methods.keepAlive.onCancel(page)
  assert.equal(timers.size, 1)
  await Promise.all([...timers].map(callback => callback()))
  assert.deepEqual(completed, ['activity'])
})

test('the service only serves the app\'s own files', async () => {
  assert.equal((await ask('/')).body.toString(), 'app')
  assert.match((await ask('/web.0123456789abcdef.js')).headers['cache-control'], /immutable/)
  for (const requestPath of ['/../service.js', '/..%2Fservice.js', '/%2e%2e/service.js', '/%', '/%00', '/missing']) {
    assert.equal((await ask(requestPath)).status, 404, requestPath)
  }
})

test('the service refuses other websites', async () => {
  // A website that points its own name at 127.0.0.1
  assert.equal((await ask('/', { headers: { host: `example.com:${port}` } })).status, 403)
  assert.equal((await ask('/')).headers['content-security-policy'], "frame-ancestors 'self'")
  assert.equal((await ask('/youtube/www.youtube.com/', { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403)
  assert.equal((await ask('/youtube/www.youtube.com/', { method: 'DELETE' })).status, 405)
  assert.equal(received.length, 0)
})

test('the service only forwards requests to YouTube', async () => {
  answerRequest = (_request, response) => response.end()
  for (const address of ['example.com/', 'youtube.com.example.com/', 'notyoutube.com/', 'www.youtube.com:8080/', 'www.youtube.com@example.com/', 'a:b@www.youtube.com/', '127.0.0.1/', '']) {
    assert.equal((await ask(`/youtube/${address}`)).status, 403, address)
  }
  assert.equal(received.length, 0)
  assert.equal((await ask('/youtube/rr1---sn-x.googlevideo.com/videoplayback')).status, 200)
  assert.equal(received[0].headers.host, 'rr1---sn-x.googlevideo.com')
})

test('the service sends the headers that YouTube expects, and nothing private', async () => {
  const packed = gzipSync('hello')
  answerRequest = (_request, response) => response.writeHead(206, {
    'content-encoding': 'gzip', 'content-range': 'bytes 0-1/2', 'set-cookie': 'a=b',
  }).end(packed)
  const result = await ask('/youtube/www.youtube.com/youtubei/v1/player?x=1', {
    method: 'POST',
    body: '{"a":1}',
    headers: { cookie: 'a=b', authorization: 'x', referer: 'http://127.0.0.1/', 'user-agent': 'Web0S SmartTV', 'x-goog-visitor-id': 'v' },
  })
  const [{ headers, ...request }] = received
  assert.deepEqual(request, { method: 'POST', url: '/youtubei/v1/player?x=1', body: '{"a":1}' })
  assert.doesNotMatch(headers['user-agent'], /Web0S|SmartTV/)
  for (const name of ['cookie', 'authorization', 'sec-fetch-site']) assert.equal(headers[name], undefined, name)
  assert.equal(headers.origin, 'https://www.youtube.com')
  assert.equal(headers.referer, 'https://www.youtube.com/')
  assert.equal(headers['x-youtube-bootstrap-logged-in'], 'false')
  assert.equal(headers['x-goog-visitor-id'], 'v')

  assert.equal(result.status, 206)
  assert.deepEqual(result.body, packed)
  assert.equal(result.headers['content-encoding'], 'gzip')
  assert.equal(result.headers['set-cookie'], undefined)

  await ask('/youtube/www.youtube.com/api/timedtext?v=1')
  assert.equal(received[1].headers.referer, 'https://www.youtube.com/sw.js')
})

test('the service follows redirects between YouTube\'s servers only', async () => {
  answerRequest = (request, response) => request.url === '/a'
    ? response.writeHead(302, { location: 'https://r2.googlevideo.com/b' }).end()
    : response.end('video')
  const result = await ask('/youtube/r1.googlevideo.com/a')
  assert.equal(result.body.toString(), 'video')
  assert.equal(result.headers['x-opentubex-url'], 'https://r2.googlevideo.com/b')
  assert.equal((await ask('/youtube/r1.googlevideo.com/a', { headers: { 'x-opentubex-redirect': 'manual' } })).status, 302)

  answerRequest = (_request, response) => response.writeHead(302, { location: 'https://example.com/' }).end()
  assert.equal((await ask('/youtube/r1.googlevideo.com/a')).status, 502)
})
