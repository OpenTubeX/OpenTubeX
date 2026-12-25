import assert from 'node:assert/strict'
import { createServer, request as httpRequest } from 'node:http'
import test from 'node:test'
import { gzipSync } from 'node:zlib'
import { EventEmitter } from 'node:events'
import { networkInterfaces } from 'node:os'
import { Readable } from 'node:stream'
import { createCastMediaServer as createMediaServer, fetchCastMedia, MAX_CAST_SUBTITLE_BYTES, resolveCastMediaAddresses, rewriteCastDash, rewriteCastHls } from '../../src/main/castMediaServer.js'
import { isInvidiousInstanceUrl } from '../../src/main/invidiousAuthorization.js'

// Trust only the loopback HTTP fixtures in these unit tests.
function createCastMediaServer(source, address, token, headers, allowed = url => url.hostname === '127.0.0.1') {
  return createMediaServer(source, address, token, headers, async url => await allowed(url) ? [{ address: '127.0.0.1', family: 4 }] : null,
    (url, options) => fetchCastMedia({ request: httpRequest }, url, options))
}

test('authenticated WebVTT is served locally for GET and HEAD without upstream credentials', async t => {
  const media = createMediaServer({ url: 'https://media.test/video', contentType: 'video/mp4' }, '127.0.0.1', 'token',
    () => assert.fail('Inline captions must not request headers'), () => assert.fail('Inline captions must not resolve a destination'),
    () => assert.fail('Inline captions must not fetch upstream'))
  media.setOrigin(await listen(media.server))
  t.after(() => close(media.server))
  const text = 'WEBVTT\n\n00:00.000 --> 00:30.000\nÜbersetzung\n'
  const url = media.register(`data:text/vtt;charset=utf-8,${encodeURIComponent(text)}`, 'text/vtt')
  const response = await fetch(url)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'text/vtt')
  assert.equal(response.headers.get('content-length'), String(Buffer.byteLength(text)))
  assert.equal(await response.text(), text)
  const head = await fetch(url, { method: 'HEAD' })
  assert.equal(head.status, 200)
  assert.equal(head.headers.get('content-length'), String(Buffer.byteLength(text)))
  assert.equal(await head.text(), '')
})

test('SRT captions are served as the WebVTT that receivers read', async t => {
  const { promise: largeReleased, resolve: releaseLarge } = Promise.withResolvers()
  const upstream = createServer(async (request, response) => {
    if (request.url === '/refused?fmt=srt') return response.writeHead(404).end()
    if (request.url === '/broken?fmt=srt') return response.writeHead(200, { 'content-encoding': 'gzip' }).end('no gzip')
    if (request.url === '/large?fmt=srt') {
      response.on('close', releaseLarge)
      return response.writeHead(200, { 'content-length': MAX_CAST_SUBTITLE_BYTES + 1 }).write('1')
    }
    if (request.url === '/large?fmt=vtt') await largeReleased
    if (request.url.endsWith('?fmt=vtt')) return response.writeHead(200, { 'content-type': 'text/vtt' }).end('WEBVTT\n\nFallback & more\n')
    // Part of the SRT can't be converted
    assert.equal(request.headers.range, undefined)
    response.writeHead(200, { 'content-type': 'application/x-subrip', 'content-encoding': 'gzip' })
      .end(gzipSync('1\n00:00:01,000 --> 00:00:02,500\nCaption\n'))
  })
  const origin = await listen(upstream)
  const media = createCastMediaServer({ url: `${origin}/video`, contentType: 'video/mp4' }, '127.0.0.1', 'token')
  media.setOrigin(await listen(media.server))
  t.after(() => Promise.all([close(upstream), close(media.server)]))
  const response = await fetch(media.register(`${origin}/api/timedtext?kind=asr&fmt=srt`, 'text/vtt'), { headers: { range: 'bytes=0-' } })
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'text/vtt')
  assert.equal(await response.text(), 'WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.500\nCaption\n')
  for (const path of ['refused', 'broken', 'large']) {
    const fallback = await fetch(media.register([`${origin}/${path}?fmt=srt`, `${origin}/${path}?fmt=vtt`], 'text/vtt'))
    assert.equal(await fallback.text(), 'WEBVTT\n\nFallback & more\n', path)
  }
})

test('DASH resolve-to-zero XLinks pass through the relay without an upstream request', async t => {
  const zero = 'urn:mpeg:dash:resolve-to-zero:2013'
  const xml = `<MPD xmlns:xlink="http://www.w3.org/1999/xlink"><Period xlink:href="${zero}" xlink:actuate="onLoad"/><Period xlink:href="https://media.test/period.xml"/></MPD>`
  const media = createMediaServer({ url: `data:application/dash+xml,${encodeURIComponent(xml)}`, contentType: 'application/dash+xml' }, '127.0.0.1', 'token',
    () => assert.fail('Resolve-to-zero does not request headers'), () => assert.fail('Resolve-to-zero does not resolve a destination'),
    () => assert.fail('Resolve-to-zero does not fetch upstream'))
  const origin = await listen(media.server)
  media.setOrigin(origin)
  t.after(() => close(media.server))
  const response = await fetch(media.mediaUrl())
  assert.equal(response.status, 200)
  const result = await response.text()
  assert.ok(result.includes(`xlink:href="${zero}" xlink:actuate="onLoad"`))
  assert.ok(!result.includes('https://media.test/period.xml'))
  assert.ok(result.includes(`xlink:href="${origin}/token/`))
  assert.throws(() => rewriteCastDash('<MPD><Period xlink:href="urn:unsupported"/></MPD>', undefined, () => ''), /Unsupported/)
})

for (const contentType of ['application/dash+xml', 'application/xml']) {
  test(`external DASH fragments served as ${contentType} retain media bases and nested XLinks`, async t => {
    const requests = []
    const upstream = createServer((request, response) => {
      requests.push({ path: request.url, authorization: request.headers.authorization })
      const documents = {
        '/manifest/start.mpd': '<MPD xmlns:xlink="http://www.w3.org/1999/xlink"><BaseURL>../vod/</BaseURL><Period xlink:href="../fragments/period.xml" xlink:actuate="onLoad"/></MPD>',
        '/fragments/period.xml': '<Period xmlns:xlink="http://www.w3.org/1999/xlink"><BaseURL>period/</BaseURL><AdaptationSet xlink:href="adaptation.xml" xlink:actuate="onLoad"/></Period>',
        '/fragments/adaptation.xml': '<AdaptationSet xmlns:xlink="http://www.w3.org/1999/xlink"><Representation><SegmentList xlink:href="segments.xml" xlink:actuate="onLoad"/></Representation></AdaptationSet>',
        '/fragments/segments.xml': '<SegmentList><Initialization sourceURL="init.mp4"/><SegmentURL media="chunk.m4s"/></SegmentList>',
      }
      const document = documents[request.url]
      if (document) response.writeHead(200, { 'content-type': request.url.endsWith('.mpd') ? 'application/dash+xml' : contentType }).end(document)
      else if (['/vod/period/init.mp4', '/vod/period/chunk.m4s'].includes(request.url)) response.end(request.url)
      else response.writeHead(404).end()
    })
    const upstreamUrl = await listen(upstream)
    t.after(() => close(upstream))
    const media = createCastMediaServer({ url: `${upstreamUrl}/manifest/start.mpd`, contentType: 'application/dash+xml' }, '127.0.0.1', 'token',
      url => new URL(url).origin === upstreamUrl ? { Authorization: 'Bearer scoped-test' } : {})
    const relayOrigin = await listen(media.server)
    media.setOrigin(relayOrigin)
    t.after(() => close(media.server))
    let url = media.mediaUrl()
    for (const root of ['MPD', 'Period', 'AdaptationSet', 'SegmentList']) {
      const response = await fetch(url)
      assert.equal(response.status, 200, root)
      const body = await response.text()
      assert.match(body, new RegExp(`<${root}[ >]`))
      assert.ok(!body.includes(upstreamUrl), 'All media URLs stay on the relay')
      if (root !== 'SegmentList') url = body.match(/xlink:href="([^"]+)"/)[1]
      else {
        for (const [attribute, expected] of [['sourceURL', '/vod/period/init.mp4'], ['media', '/vod/period/chunk.m4s']]) {
          const resource = body.match(new RegExp(`${attribute}="([^"]+)"`))[1]
          assert.equal(await (await fetch(resource)).text(), expected)
        }
      }
    }
    assert.equal(requests.length, 6)
    assert.ok(requests.every(request => request.authorization === 'Bearer scoped-test'))
  })
}

test('shared DASH XLink URLs retain separate inherited media contexts', async t => {
  const upstream = createServer((request, response) => {
    if (request.url === '/shared.xml') response.end('<SegmentList><SegmentURL media="chunk.m4s"/></SegmentList>')
    else response.end(request.url)
  })
  const upstreamUrl = await listen(upstream)
  t.after(() => close(upstream))
  const xml = `<MPD xmlns:xlink="http://www.w3.org/1999/xlink">${['first', 'second'].map(path =>
    `<Period><BaseURL>${upstreamUrl}/${path}/</BaseURL><AdaptationSet><Representation><SegmentList xlink:href="${upstreamUrl}/shared.xml"/></Representation></AdaptationSet></Period>`).join('')}</MPD>`
  const media = createCastMediaServer({ url: `data:application/dash+xml,${encodeURIComponent(xml)}`, contentType: 'application/dash+xml' }, '127.0.0.1', 'token')
  media.setOrigin(await listen(media.server))
  t.after(() => close(media.server))
  const body = await (await fetch(media.mediaUrl())).text()
  const links = [...body.matchAll(/xlink:href="([^"]+)"/g)].map(match => match[1])
  assert.equal(links.length, 2)
  assert.notEqual(links[0], links[1])
  for (const [index, link] of links.entries()) {
    const fragment = await (await fetch(link)).text()
    const segment = fragment.match(/media="([^"]+)"/)[1]
    assert.equal(await (await fetch(segment)).text(), `/${index === 0 ? 'first' : 'second'}/chunk.m4s`)
  }
})

test('DASH XML bases inherit through links, refreshes and media without mixing document and CDN bases', () => {
  const registered = []
  const xml = '<MPD xml:base="../root/" xmlns:xlink="http://www.w3.org/1999/xlink"><BaseURL>https://cdn.test/video/</BaseURL><Location xml:base="updates/">next.mpd</Location><Period xml:base="period/" xlink:href="fragment.xml"><AdaptationSet xml:base="../audio/" xml:lang="en"><BaseURL xml:base="tracks/" serviceLocation="A">media/</BaseURL><SegmentTemplate media="chunk-$Number$.m4s" initialization="init.mp4"/></AdaptationSet></Period></MPD>'
  const rewritten = rewriteCastDash(xml, 'https://instance.test/manifests/start.mpd', (value, type, variables, context) => {
    registered.push({ value, type, context })
    return `http://cast.test/${registered.length}`
  })
  assert.deepEqual(registered.map(item => item.value), [
    'https://cdn.test/video/', 'https://instance.test/root/updates/next.mpd',
    'https://instance.test/root/period/fragment.xml', 'https://instance.test/root/audio/tracks/media/',
    'https://instance.test/root/audio/tracks/media/chunk-$Number$.m4s', 'https://instance.test/root/audio/tracks/media/init.mp4'
  ])
  assert.deepEqual(registered[2].context, { rootName: 'Period', bases: ['https://instance.test/root/period/'] })
  assert.ok(!rewritten.includes('xml:base='), 'Consumed XML bases must not redirect receiver resolution upstream')
  assert.match(rewritten, /xml:lang="en"/)
  assert.match(rewritten, /serviceLocation="A"/)
  assert.throws(() => rewriteCastDash('<MPD xml:base="file:///secret/"><Period/></MPD>', 'https://instance.test/start.mpd', () => ''), /Unsupported/)
})

test('DASH XML bases on external fragments use their redirected document URL and scoped credentials', async t => {
  const requests = []
  const upstream = createServer((request, response) => {
    requests.push({ path: request.url, authorization: request.headers.authorization })
    if (request.url === '/manifest/start.mpd') return response.end('<MPD xml:base="../private/" xmlns:xlink="http://www.w3.org/1999/xlink"><Period xml:base="period/" xlink:href="link"/></MPD>')
    if (request.url === '/private/period/link') return response.writeHead(302, { location: '/public/fragments/period.xml' }).end()
    if (request.url === '/public/fragments/period.xml') return response.end('<Period xml:base="../assets/" xmlns:xlink="http://www.w3.org/1999/xlink"><AdaptationSet xml:base="nested/" xlink:href="adaptation.xml"/></Period>')
    if (request.url === '/public/assets/nested/adaptation.xml') return response.end('<AdaptationSet xml:base="../media/"><SegmentList><Initialization sourceURL="init.mp4"/><SegmentURL media="chunk.m4s"/></SegmentList></AdaptationSet>')
    if (['/public/assets/media/init.mp4', '/public/assets/media/chunk.m4s'].includes(request.url)) return response.end(request.url)
    response.writeHead(404).end()
  })
  const origin = await listen(upstream)
  t.after(() => close(upstream))
  const media = createCastMediaServer({ url: `${origin}/manifest/start.mpd`, contentType: 'application/dash+xml' }, '127.0.0.1', 'token',
    url => new URL(url).pathname.startsWith('/private/') ? { Authorization: 'Bearer private' } : {})
  media.setOrigin(await listen(media.server))
  t.after(() => close(media.server))
  let url = media.mediaUrl()
  for (const name of ['MPD', 'Period', 'AdaptationSet']) {
    const response = await fetch(url)
    assert.equal(response.status, 200, name)
    const body = await response.text()
    if (name !== 'AdaptationSet') url = body.match(/xlink:href="([^"]+)"/)[1]
    else {
      assert.ok(!body.includes('xml:base='))
      for (const attribute of ['sourceURL', 'media']) {
        const response = await fetch(body.match(new RegExp(`${attribute}="([^"]+)"`))[1])
        assert.equal(response.status, 200)
        assert.match(await response.text(), /^\/public\/assets\/media\//)
      }
    }
  }
  assert.deepEqual(requests.map(request => request.path), ['/manifest/start.mpd', '/private/period/link', '/public/fragments/period.xml',
    '/public/assets/nested/adaptation.xml', '/public/assets/media/init.mp4', '/public/assets/media/chunk.m4s'])
  assert.equal(requests[1].authorization, 'Bearer private')
  assert.ok(requests.filter((_, index) => index !== 1).every(request => request.authorization === undefined))
})

for (const fragment of ['<MPD/>', '<!DOCTYPE Period><Period/>', '<Period><BaseURL>file:///secret/</BaseURL></Period>']) {
  test(`external DASH fragments reject invalid content: ${fragment}`, async t => {
    const upstream = createServer((request, response) => response.end(fragment))
    const upstreamUrl = await listen(upstream)
    t.after(() => close(upstream))
    const xml = `<MPD><Period xlink:href="${upstreamUrl}/period.xml"/></MPD>`
    const media = createCastMediaServer({ url: `data:application/dash+xml,${encodeURIComponent(xml)}`, contentType: 'application/dash+xml' }, '127.0.0.1', 'token')
    media.setOrigin(await listen(media.server))
    t.after(() => close(media.server))
    const body = await (await fetch(media.mediaUrl())).text()
    assert.equal((await fetch(body.match(/xlink:href="([^"]+)"/)[1])).status, 502)
  })
}

test('inline caption resources reject unsupported types, malformed encoding and oversized content', async t => {
  const media = createMediaServer({ url: 'https://media.test/video', contentType: 'video/mp4' }, '127.0.0.1', 'token')
  media.setOrigin(await listen(media.server))
  t.after(() => close(media.server))
  assert.throws(() => media.register('data:text/html;charset=utf-8,caption', 'text/vtt'), /Unsupported/)
  assert.throws(() => media.register('data:text/vtt;charset=utf-8,caption', 'video/mp4'), /Unsupported/)
  assert.throws(() => media.register(`data:text/vtt;charset=utf-8,${'x'.repeat(MAX_CAST_SUBTITLE_BYTES * 3 + 64)}`, 'text/vtt'), /Unsupported/)
  const oversized = media.register(`data:text/vtt;charset=utf-8,${'x'.repeat(MAX_CAST_SUBTITLE_BYTES + 1)}`, 'text/vtt')
  assert.equal((await fetch(oversized)).status, 502)
  const malformed = media.register('data:text/vtt;charset=utf-8,%zz', 'text/vtt')
  assert.equal((await fetch(malformed)).status, 502)
})

test('relay connections use only the addresses returned by destination validation', async () => {
  const network = {
    request(options) {
      assert.equal(options.agent, false)
      assert.equal(options.hostname, 'media.test')
      assert.equal(typeof options.lookup, 'function')
      options.lookup('media.test', { all: true }, (error, addresses) => {
        assert.equal(error, null)
        assert.deepEqual(addresses, [{ address: '8.8.8.8', family: 4 }])
      })
      const request = new EventEmitter()
      request.setHeader = () => {}
      request.end = () => queueMicrotask(() => {
        const incoming = Readable.from([Buffer.from('media')])
        incoming.statusCode = 200
        incoming.headers = {}
        request.emit('response', incoming)
      })
      request.destroy = () => {}
      return request
    }
  }
  const response = await fetchCastMedia(network, 'https://media.test/video', {
    method: 'GET', headers: new Headers(), signal: new AbortController().signal, addresses: [{ address: '8.8.8.8', family: 4 }]
  })
  assert.equal(await response.text(), 'media')
})

test('each relay redirect passes its own validated addresses to the transport', async t => {
  const source = { url: 'https://first.test/video', contentType: 'video/mp4' }
  const first = [{ address: '8.8.8.8', family: 4 }]
  const second = [{ address: '1.1.1.1', family: 4 }]
  const requests = []
  const media = createMediaServer(source, '127.0.0.1', 'token', () => ({}), url =>
    url.hostname === 'first.test' ? first : second, async (url, options) => {
    requests.push([url, options.addresses])
    return url === source.url
      ? new Response(null, { status: 302, headers: { location: 'https://second.test/video' } })
      : new Response('media')
  })
  media.setOrigin(await listen(media.server))
  t.after(() => close(media.server))
  assert.equal(await (await fetch(media.mediaUrl())).text(), 'media')
  assert.deepEqual(requests, [[source.url, first], ['https://second.test/video', second]])
})

test('HTTP requests expose redirects for policy checks with only explicit credentials', async () => {
  let destroyed = false
  const network = {
    request(options) {
      assert.equal(options.hostname, 'instance.test')
      assert.equal(options.protocol, 'https:')
      assert.equal(options.agent, false)
      const request = new EventEmitter()
      request.setHeader = (name, value) => {
        assert.equal(name, 'range')
        assert.equal(value, 'bytes=0-3')
      }
      request.end = () => queueMicrotask(() => {
        const incoming = Readable.from([])
        incoming.statusCode = 302
        incoming.headers = { location: 'https://media.test/video' }
        incoming.destroy = () => { destroyed = true }
        request.emit('response', incoming)
      })
      request.destroy = () => {}
      return request
    }
  }
  const response = await fetchCastMedia(network, 'https://instance.test/video', {
    method: 'GET',
    headers: new Headers({ Range: 'bytes=0-3' }),
    signal: new AbortController().signal,
    addresses: [{ address: '8.8.8.8', family: 4 }]
  })
  assert.equal(response.status, 302)
  assert.equal(response.headers.get('location'), 'https://media.test/video')
  assert.equal(response.body, null)
  assert.equal(destroyed, true)
})

test('HTTP requests stream media responses and abort with their caller', async () => {
  let aborted = false
  const network = {
    request() {
      const request = new EventEmitter()
      request.setHeader = () => {}
      request.end = () => queueMicrotask(() => {
        const incoming = Readable.from([Buffer.from('video')])
        incoming.statusCode = 206
        incoming.headers = { 'content-type': 'video/mp4' }
        request.emit('response', incoming)
      })
      request.destroy = () => { aborted = true }
      return request
    }
  }
  const controller = new AbortController()
  const response = await fetchCastMedia(network, 'https://media.test/video', {
    method: 'GET', headers: new Headers(), signal: controller.signal, addresses: [{ address: '8.8.8.8', family: 4 }]
  })
  assert.equal(response.status, 206)
  controller.abort()
  assert.equal(aborted, true)
  assert.equal(await response.text(), 'video')
})

test('HTTP HEAD responses handle transport errors after their headers', async () => {
  const network = {
    request() {
      const request = new EventEmitter()
      request.setHeader = () => {}
      request.destroy = () => {}
      request.end = () => queueMicrotask(() => {
        const incoming = Readable.from([])
        incoming.statusCode = 200
        incoming.headers = {}
        request.emit('response', incoming)
        incoming.destroy(new Error('Connection lost after headers'))
      })
      return request
    }
  }
  const response = await fetchCastMedia(network, 'https://media.test/video', {
    method: 'HEAD', headers: new Headers(), signal: new AbortController().signal, addresses: [{ address: '8.8.8.8', family: 4 }]
  })
  assert.equal(response.status, 200)
  assert.equal(response.body, null)
})

test('aborting a streamed HTTP response closes the upstream socket', async t => {
  const { promise: upstreamClosed, resolve: closed } = Promise.withResolvers()
  const upstream = createServer((request, response) => {
    request.once('close', closed)
    response.writeHead(200, { 'content-type': 'video/mp4' })
    response.write('first chunk')
  })
  const origin = await listen(upstream)
  t.after(() => close(upstream))
  const controller = new AbortController()
  const response = await fetchCastMedia({ request: httpRequest }, `${origin}/video`, {
    method: 'GET', headers: new Headers(), signal: controller.signal, addresses: [{ address: '127.0.0.1', family: 4 }]
  })
  const reader = response.body.getReader()
  assert.equal(new TextDecoder().decode((await reader.read()).value), 'first chunk')
  controller.abort()
  await assert.rejects(reader.read())
  await upstreamClosed
})

for (const addresses of [undefined, [], [{ address: 'not-an-address', family: 4 }], [{ address: '8.8.8.8', family: 6 }]]) {
  test(`rejects missing or invalid validated destinations: ${JSON.stringify(addresses)}`, async () => {
    const network = { request() { assert.fail('Invalid destinations cannot reach the transport') } }
    await assert.rejects(fetchCastMedia(network, 'https://media.test/video', {
      method: 'GET', headers: new Headers(), signal: new AbortController().signal, addresses
    }), /validated Cast destination/)
  })
}

for (const proxy of ['PROXY proxy.test:8080', 'SOCKS5 proxy.test:1080', 'PROXY proxy.test:8080; DIRECT']) {
  test(`does not bypass a ${proxy} route with a direct connection`, async () => {
    const network = { request() { assert.fail('No direct request may bypass the proxy') } }
    await assert.rejects(fetchCastMedia(network, 'https://media.test/video', {
      method: 'GET',
      headers: new Headers(),
      signal: new AbortController().signal,
      addresses: [{ address: '8.8.8.8', family: 4 }],
      proxy
    }), /direct route/)
  })
}

test('destination resolution rejects non-public results without explicit authorization', async () => {
  const publicUrl = new URL('https://media.test/video')
  const endpoints = [{ address: '8.8.8.8' }, { address: '2606:4700:4700::1111' }]
  const resolve = async hostname => { assert.equal(hostname, 'media.test'); return { endpoints } }
  assert.deepEqual(await resolveCastMediaAddresses(publicUrl, null, resolve), [
    { address: '8.8.8.8', family: 4 }, { address: '2606:4700:4700::1111', family: 6 }
  ])
  endpoints.push({ address: '127.0.0.1' })
  assert.equal(await resolveCastMediaAddresses(publicUrl, null, resolve), null)
  assert.equal(await resolveCastMediaAddresses(new URL('http://127.0.0.1/video'), null, resolve), null)
  assert.deepEqual(await resolveCastMediaAddresses(new URL('http://127.0.0.1/video'), async url => url.href === 'http://127.0.0.1/video', resolve), [{ address: '127.0.0.1', family: 4 }])
  assert.equal(await resolveCastMediaAddresses(new URL('http://127.0.0.1/video'), async () => false, resolve), null)
  assert.equal(await resolveCastMediaAddresses(publicUrl, async () => true, async () => ({ endpoints: [] })), null)
  assert.equal(await resolveCastMediaAddresses(publicUrl, null, async () => { throw new Error('DNS failed') }), null)
})

async function listen(server) {
  // The client and server share this event loop. When synchronous test work
  // stalls it past the idle timeout, the server can close a kept-alive socket
  // just as the next request reuses it. close() ends every connection instead.
  server.keepAliveTimeout = 0
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const host = `127.0.0.1:${server.address().port}`
  // Tools on a developer's machine, such as editor port detection, probe new
  // loopback listeners as `localhost`. Every request a test causes targets the
  // returned origin, so keep those probes out of handlers that record requests.
  const handlers = server.listeners('request')
  server.removeAllListeners('request')
  server.on('request', (request, response) => {
    if (request.headers.host !== host) return response.writeHead(421).end()
    for (const handler of handlers) handler.call(server, request, response)
  })
  return `http://${host}`
}
function close(server) {
  server.closeAllConnections()
  return new Promise(resolve => server.close(resolve))
}

test('relays DASH index and switching URLs without changing boolean attributes or ranges', () => {
  const xml = `<MPD xmlns="urn:mpeg:dash:schema:mpd:2011"><BaseURL>https://instance.test/media/</BaseURL>
    <Period bitstreamSwitching="true"><AdaptationSet bitstreamSwitching="false">
      <SegmentTemplate media="video-$Number$.m4s" index="index-$Number%05d$.idx?x=1&amp;y=2" bitstreamSwitching="switch-$RepresentationID$.mp4"/>
      <Representation><SegmentList><SegmentURL media="video.mp4" index="https://instance.test/index.idx" indexRange="0-100" mediaRange="101-200"/>
      <BitstreamSwitching sourceURL="switch.mp4" range="0-50"/></SegmentList></Representation>
    </AdaptationSet></Period></MPD>`
  const registered = []
  const result = rewriteCastDash(xml, undefined, url => { registered.push(url); return `http://cast.test/${registered.length}` })
  assert.deepEqual(registered, [
    'https://instance.test/media/', 'https://instance.test/media/video-$Number$.m4s',
    'https://instance.test/media/index-$Number%05d$.idx?x=1&y=2', 'https://instance.test/media/switch-$RepresentationID$.mp4',
    'https://instance.test/media/video.mp4', 'https://instance.test/index.idx', 'https://instance.test/media/switch.mp4'
  ])
  assert.match(result, /<Period bitstreamSwitching="true"><AdaptationSet bitstreamSwitching="false">/)
  assert.match(result, /index="http:\/\/cast.test\/3" bitstreamSwitching="http:\/\/cast.test\/4"/)
  assert.match(result, /index="http:\/\/cast.test\/6" indexRange="0-100" mediaRange="101-200"/)
  assert.match(result, /sourceURL="http:\/\/cast.test\/7" range="0-50"/)
})

for (const failure of ['status', 'connection', 'policy', 'timeout']) {
  test(`DASH alternate bases survive a first-CDN ${failure} failure with nested templates and scoped credentials`, async t => {
    if (failure === 'timeout') t.mock.timers.enable({ apis: ['setTimeout'] })
    let timedOut = false
    const requests = []
    const checked = []
    const xml = '<MPD><BaseURL serviceLocation="first">https://first.test/vod/</BaseURL><BaseURL serviceLocation="second">https://second.test/alternate/</BaseURL><Period><BaseURL>tracks/</BaseURL><AdaptationSet><SegmentTemplate media="video-$Number$.m4s?sig=a&amp;b=2" initialization="init.mp4"/></AdaptationSet></Period></MPD>'
    const media = createMediaServer({ url: `data:application/dash+xml,${encodeURIComponent(xml)}`, contentType: 'application/dash+xml' }, '127.0.0.1', 'token', url =>
      new URL(url).hostname === 'first.test' ? { Authorization: 'Bearer first' } : { Authorization: 'Bearer second' }, async url => {
      checked.push(url.href)
      return failure === 'policy' && url.hostname === 'first.test' ? null : [{ address: '8.8.8.8', family: 4 }]
    }, async (url, options) => {
      requests.push([url, options.headers.get('Authorization'), options.headers.get('Range')])
      if (new URL(url).hostname === 'first.test') {
        if (failure === 'connection') throw new Error('CDN unavailable')
        if (failure === 'timeout') {
          t.mock.timers.tick(5000)
          timedOut = options.signal.aborted
          throw new Error('CDN timed out')
        }
        return new Response('unavailable', { status: 503 })
      }
      return new Response('segment', { status: 206, headers: { 'content-range': 'bytes 0-6/7' } })
    })
    media.setOrigin(await listen(media.server))
    t.after(() => close(media.server))
    const body = await (await fetch(media.mediaUrl())).text()
    assert.match(body, /serviceLocation="first"/)
    assert.match(body, /serviceLocation="second"/)
    const template = body.match(/media="([^"]+)"/)[1].replaceAll('&amp;', '&')
    const response = await fetch(template.replace('$Number$', '7'), { headers: { Range: 'bytes=0-6' } })
    assert.equal(response.status, 206)
    assert.equal(await response.text(), 'segment')
    assert.equal(response.headers.get('content-range'), 'bytes 0-6/7')
    assert.deepEqual(checked, ['https://first.test/vod/tracks/video-7.m4s?sig=a&b=2', 'https://second.test/alternate/tracks/video-7.m4s?sig=a&b=2'])
    assert.deepEqual(requests.at(-1), ['https://second.test/alternate/tracks/video-7.m4s?sig=a&b=2', 'Bearer second', 'bytes=0-6'])
    assert.equal(timedOut, failure === 'timeout')
    if (failure !== 'policy') assert.deepEqual(requests[0], ['https://first.test/vod/tracks/video-7.m4s?sig=a&b=2', 'Bearer first', 'bytes=0-6'])
    else assert.equal(requests.length, 1)
  })
}

test('DASH resolution preserves combinations of nested alternatives and absolute overrides', () => {
  const registered = []
  const xml = '<MPD><BaseURL>https://first.test/vod/</BaseURL><BaseURL>https://second.test/live/</BaseURL><Period><BaseURL>video/</BaseURL><BaseURL>audio/</BaseURL><AdaptationSet><SegmentTemplate media="../shared/$Number$.m4s" initialization="/init.mp4"/><Representation><BaseURL>https://third.test/only/</BaseURL><SegmentTemplate media="chunk-$Number$.m4s"/></Representation></AdaptationSet></Period></MPD>'
  rewriteCastDash(xml, undefined, value => { registered.push(value); return `http://cast.test/${registered.length}` })
  assert.ok(registered.some(value => Array.isArray(value) && value.length === 2 &&
    value[0] === 'https://first.test/vod/shared/$Number$.m4s' && value[1] === 'https://second.test/live/shared/$Number$.m4s'))
  assert.ok(registered.some(value => Array.isArray(value) && value.length === 2 &&
    value[0] === 'https://first.test/init.mp4' && value[1] === 'https://second.test/init.mp4'))
  assert.ok(registered.includes('https://third.test/only/chunk-$Number$.m4s'))
})

test('rewrites DASH resources using their original inherited base and preserves ranges/templates', () => {
  const registered = []
  const xml = `<MPD><BaseURL>https://media.test/vod/</BaseURL><Period><AdaptationSet>
    <Representation id="video"><BaseURL>video.mp4?sig=a&amp;b=2</BaseURL><SegmentBase indexRange="100-200"><Initialization range="0-99"/></SegmentBase></Representation>
    <Representation id="audio"><SegmentTemplate media="audio-$Number$.m4s" initialization="init.mp4"/></Representation>
  </AdaptationSet></Period></MPD>`
  const result = rewriteCastDash(xml, undefined, url => { registered.push(url); return `http://cast.test/${registered.length}` })
  assert.deepEqual(registered, ['https://media.test/vod/', 'https://media.test/vod/video.mp4?sig=a&b=2', 'https://media.test/vod/audio-$Number$.m4s', 'https://media.test/vod/init.mp4'])
  assert.match(result, /indexRange="100-200"/)
  assert.match(result, /range="0-99"/)
  assert.ok(!result.includes('https://media.test'))
  assert.throws(() => rewriteCastDash('<!DOCTYPE MPD><MPD/>', undefined, () => ''), /doctype/)
  assert.throws(() => rewriteCastDash('<MPD><BaseURL>file:///secret</BaseURL></MPD>', undefined, () => ''), /Unsupported/)
  assert.throws(() => rewriteCastDash('<html/>', undefined, () => ''), /Invalid/)
})

test('FCast DASH drops WebM video only from periods that also have MP4 video', () => {
  // The GStreamer FCast desktop receiver never starts playback when a period mixes them.
  const xml = `<MPD><Period id="mixed">
    <AdaptationSet mimeType="audio/webm"><Representation><BaseURL>https://media.test/opus.webm</BaseURL></Representation></AdaptationSet>
    <AdaptationSet><Representation mimeType="video/webm"><BaseURL>https://media.test/vp9.webm</BaseURL></Representation></AdaptationSet>
    <AdaptationSet mimeType="video/mp4"><Representation><BaseURL>https://media.test/avc.mp4</BaseURL></Representation></AdaptationSet>
  </Period><Period id="webm">
    <AdaptationSet mimeType="video/webm"><Representation><BaseURL>https://media.test/only.webm</BaseURL></Representation></AdaptationSet>
  </Period></MPD>`
  const registered = []
  const register = url => { registered.push(url); return `http://cast.test/${registered.length}` }
  rewriteCastDash(xml, undefined, register, undefined, undefined, { singleVideoContainer: true })
  assert.deepEqual(registered, ['https://media.test/opus.webm', 'https://media.test/avc.mp4', 'https://media.test/only.webm'])
  registered.length = 0
  rewriteCastDash(xml, undefined, register)
  assert.ok(registered.includes('https://media.test/vp9.webm'))
})

test('rewriting DASH BaseURL text retains playback attributes and escaped values', () => {
  const xml = '<MPD><BaseURL byteRange="100-200" availabilityTimeOffset="1.5" availabilityTimeComplete="false" serviceLocation="A&amp;B">https://media.test/vod/</BaseURL><Period><BaseURL byteRange="10-20">video.mp4</BaseURL></Period></MPD>'
  const urls = []
  const rewritten = rewriteCastDash(xml, undefined, url => { urls.push(url); return `http://cast.test/${urls.length}` })
  assert.match(rewritten, /<BaseURL byteRange="100-200" availabilityTimeOffset="1.5" availabilityTimeComplete="false" serviceLocation="A&amp;B">http:\/\/cast.test\/1<\/BaseURL>/)
  assert.match(rewritten, /<BaseURL byteRange="10-20">http:\/\/cast.test\/2<\/BaseURL>/)
  assert.deepEqual(urls, ['https://media.test/vod/', 'https://media.test/vod/video.mp4'])
})

test('DASH HTTP clock sources are relayed while direct and non-HTTP schemes remain intact', () => {
  const schemes = ['head', 'xsdate', 'iso', 'ntp'].flatMap(kind => ['2012', '2014'].map(year => `urn:mpeg:dash:utc:http-${kind}:${year}`))
  const urls = []
  const xml = `<dash:MPD xmlns:dash="urn:mpeg:dash:schema:mpd:2011"><BaseURL>https://media.test/live/</BaseURL>${schemes.map(scheme => `<dash:UTCTiming value="clock?x=1&amp;y=2 https://other.test/time" schemeIdUri="${scheme}"/>`).join('')}<UTCTiming schemeIdUri="urn:mpeg:dash:utc:direct:2014" value="2020-01-01T00:00:00Z"/><UTCTiming schemeIdUri="urn:mpeg:dash:utc:ntp:2014" value="ntp.test"/></dash:MPD>`
  const result = rewriteCastDash(xml, 'https://instance.test/manifest.mpd', url => { urls.push(url); return `http://cast.test/${urls.length}` })
  assert.equal(urls.length, 1 + schemes.length * 2)
  for (let index = 1; index < urls.length; index += 2) {
    assert.equal(urls[index], 'https://media.test/live/clock?x=1&y=2')
    assert.equal(urls[index + 1], 'https://other.test/time')
  }
  assert.match(result, /value="http:\/\/cast.test\/2 http:\/\/cast.test\/3"/)
  assert.match(result, /value="2020-01-01T00:00:00Z"/)
  assert.match(result, /value="ntp.test"/)
  assert.throws(() => rewriteCastDash('<MPD><UTCTiming schemeIdUri="urn:mpeg:dash:utc:http-head:2014" value="file:///clock"/></MPD>', undefined, () => ''), /Unsupported/)
})

test('DASH clock GET requests retain scoped credentials across redirects', async t => {
  const requests = []
  const time = '2020-01-01T00:00:00Z'
  const upstream = createServer((request, response) => {
    requests.push({ url: request.url, authorization: request.headers.authorization })
    if (request.url === '/private/live.mpd') return response.end('<MPD type="dynamic"><UTCTiming schemeIdUri="urn:mpeg:dash:utc:http-xsdate:2014" value="clock"/></MPD>')
    if (request.url === '/private/clock') return response.writeHead(302, { location: '/public-clock' }).end()
    if (request.url === '/public-clock') return response.end(time)
    response.writeHead(404).end()
  })
  const origin = await listen(upstream)
  t.after(() => close(upstream))
  const media = createCastMediaServer({ url: `${origin}/private/live.mpd` }, '127.0.0.1', 'token', url =>
    new URL(url).pathname.startsWith('/private/') ? { Authorization: 'Bearer private' } : {})
  media.setOrigin(await listen(media.server))
  t.after(() => close(media.server))
  const mpd = await (await fetch(media.mediaUrl())).text()
  const clock = mpd.match(/value="([^"]+)"/)[1]
  assert.match(clock, new RegExp(`^${media.mediaUrl().split('/token/')[0]}/token/`))
  assert.equal(await (await fetch(clock)).text(), time)
  assert.deepEqual(requests, [
    { url: '/private/live.mpd', authorization: 'Bearer private' },
    { url: '/private/clock', authorization: 'Bearer private' },
    { url: '/public-clock', authorization: undefined }
  ])
})

test('relayed HTTP clock HEAD preserves and exposes the upstream Date', async t => {
  const date = 'Wed, 01 Jan 2020 00:00:00 GMT'
  const upstream = createServer((request, response) => response.writeHead(200, { Date: date }).end(request.url === '/live.mpd'
    ? '<MPD type="dynamic"><UTCTiming schemeIdUri="urn:mpeg:dash:utc:http-head:2014" value="clock"/></MPD>'
    : 'clock'))
  const origin = await listen(upstream)
  t.after(() => close(upstream))
  const media = createCastMediaServer({ url: `${origin}/live.mpd` }, '127.0.0.1', 'token')
  media.setOrigin(await listen(media.server))
  t.after(() => close(media.server))
  const manifest = await fetch(media.mediaUrl())
  assert.equal(manifest.headers.get('date'), date)
  const clock = (await manifest.text()).match(/value="([^"]+)"/)[1]
  const head = await fetch(clock, { method: 'HEAD' })
  assert.equal(head.headers.get('date'), date)
  assert.match(head.headers.get('access-control-expose-headers'), /\bDate\b/i)
  assert.equal(await head.text(), '')
})

test('rewrites DASH manifest locations against the document URL while preserving attributes', () => {
  const xml = '<dash:MPD xmlns:dash="urn:mpeg:dash:schema:mpd:2011"><dash:BaseURL>https://media.test/segments/</dash:BaseURL><dash:Location serviceLocation="A&amp;B"> next?x=1&amp;y=2 </dash:Location><dash:Location>https://other.test/updated.mpd</dash:Location><dash:PatchLocation ttl="60">patch.xml</dash:PatchLocation></dash:MPD>'
  const urls = []
  const result = rewriteCastDash(xml, 'https://instance.test/live/start.mpd', url => { urls.push(url); return `http://cast.test/${urls.length}` })
  assert.deepEqual(urls, ['https://media.test/segments/', 'https://instance.test/live/next?x=1&y=2', 'https://other.test/updated.mpd'])
  assert.match(result, /<dash:Location serviceLocation="A&amp;B">http:\/\/cast.test\/2<\/dash:Location>/)
  assert.ok(!result.includes('PatchLocation'))
  assert.throws(() => rewriteCastDash('<MPD><Location>file:///manifest</Location></MPD>', undefined, () => ''), /Unsupported/)
})

test('dynamic DASH refreshes keep scoped credentials and rewrite the refreshed manifest', async t => {
  const requests = []
  const upstream = createServer((request, response) => {
    requests.push([request.url, request.headers.authorization])
    if (request.headers.authorization !== 'Bearer scoped-test') return response.writeHead(401).end()
    const xml = request.url === '/live/start'
      ? '<MPD type="dynamic"><BaseURL>https://media.test/segments/</BaseURL><Location>next</Location><PatchLocation>patch.mpp</PatchLocation></MPD>'
      : '<MPD type="dynamic"><Location>third</Location><PatchLocation>next-patch.mpp</PatchLocation></MPD>'
    response.writeHead(200, { 'content-type': 'application/dash+xml' }).end(xml)
  })
  const origin = await listen(upstream)
  t.after(() => close(upstream))
  const media = createCastMediaServer({ url: `${origin}/live/start`, contentType: 'application/dash+xml' }, '127.0.0.1', 'token', url =>
    new URL(url).origin === origin ? { Authorization: 'Bearer scoped-test' } : {})
  const relayOrigin = await listen(media.server)
  media.setOrigin(relayOrigin)
  t.after(() => close(media.server))
  const initial = await (await fetch(media.mediaUrl())).text()
  assert.ok(!initial.includes('PatchLocation'))
  const location = initial.match(/<Location>([^<]+)<\/Location>/)[1]
  assert.equal(new URL(location).origin, relayOrigin)
  const refreshed = await fetch(location)
  assert.equal(refreshed.status, 200)
  const refreshedBody = await refreshed.text()
  assert.ok(!refreshedBody.includes('PatchLocation'))
  assert.match(refreshedBody, new RegExp(`<Location>${relayOrigin}/token/\\d+/media</Location>`))
  assert.deepEqual(requests, [['/live/start', 'Bearer scoped-test'], ['/live/next', 'Bearer scoped-test']])
})

test('HLS variable substitution covers URI lines, keys, imported values and original query parameters', () => {
  const urls = []
  const playlist = '#EXTM3U\n#EXT-X-DEFINE:NAME="id",VALUE="720"\n#EXT-X-DEFINE:IMPORT="token"\n#EXT-X-DEFINE:QUERYPARAM="key"\n#EXT-X-KEY:METHOD=AES-128,URI="key-{$key}"\n#EXTINF:5,\nsegment-{$id}.ts?token={$token}\n'
  const result = rewriteCastHls(playlist, 'https://media.test/live/main.m3u8?key=secret%20value', url => { urls.push(url); return `http://cast.test/${urls.length}` }, { token: 'scoped' })
  assert.deepEqual(urls, ['https://media.test/live/key-secret%20value', 'https://media.test/live/segment-720.ts?token=scoped'])
  assert.ok(!result.includes('EXT-X-DEFINE'))
  assert.match(result, /URI="http:\/\/cast.test\/1"/)
  assert.match(result, /\nhttp:\/\/cast.test\/2\n/)
  assert.throws(() => rewriteCastHls('#EXTM3U\n{$missing}.ts', 'https://media.test/live/', () => ''), /variable/)
})

test('HLS relay resources isolate import contexts and do not interpret substituted values as templates', async t => {
  const media = createCastMediaServer({ url: 'https://media.test/master.m3u8' }, '127.0.0.1', 'token')
  media.setOrigin(await listen(media.server))
  t.after(() => close(media.server))
  const first = media.register('https://media.test/child.m3u8', undefined, { token: 'first' })
  const second = media.register('https://media.test/child.m3u8', undefined, { token: 'second' })
  assert.notEqual(first, second)
  assert.equal(media.register('https://media.test/child.m3u8', undefined, { token: 'first' }), first)
  const literal = rewriteCastHls('#EXTM3U\n#EXT-X-DEFINE:IMPORT="literal"\n{$literal}\n', 'https://media.test/live/', media.register, { literal: 'segment-{$other}.ts' }).trim().split('\n').at(-1)
  // Receivers detect HLS segment formats, such as packed audio named .ts, from the extension.
  assert.ok(literal.endsWith('/media.ts'))
  assert.equal((await fetch(literal.replace('/media.ts', '/different.ts'))).status, 502)
  assert.throws(() => rewriteCastHls('#EXTM3U\n#EXT-X-DEFINE:QUERYPARAM="absent"\n', 'https://media.test/live/', () => ''), /variable/)
  assert.throws(() => rewriteCastHls('#EXTM3U\n#EXT-X-DEFINE:IMPORT="absent"\n', 'https://media.test/live/', () => ''), /variable/)
  assert.throws(() => rewriteCastHls('#EXTM3U\n#EXT-X-DEFINE:NAME="id",VALUE="1"\n#EXT-X-DEFINE:NAME="id",VALUE="2"\n', 'https://media.test/live/', () => ''), /variable/)
})

test('HLS variable expansion is bounded', () => {
  // Each definition doubles the previous value; 40 rounds would need terabytes.
  const definitions = Array.from({ length: 40 }, (_, index) => `#EXT-X-DEFINE:NAME="v${index + 1}",VALUE="{$v${index}}{$v${index}}"`)
  const playlist = `#EXTM3U\n#EXT-X-DEFINE:NAME="v0",VALUE="${'x'.repeat(1000)}"\n${definitions.join('\n')}\n`
  assert.throws(() => rewriteCastHls(playlist, 'https://media.test/live/', () => ''), /HLS variable/)
  // Many small references also share one budget across lines.
  const segments = Array.from({ length: 5000 }, () => '{$v}').join('\n')
  assert.throws(() => rewriteCastHls(`#EXTM3U\n#EXT-X-DEFINE:NAME="v",VALUE="${'x'.repeat(4000)}"\n${segments}\n`, 'https://media.test/live/', () => ''), /HLS variable/)
  // Every registered resource retains the variable context.
  assert.throws(() => rewriteCastHls(`#EXTM3U\n#EXT-X-DEFINE:NAME="v",VALUE="${'x'.repeat(10000)}"\n`, 'https://media.test/live/', () => ''), /HLS variable/)
})

test('HLS child playlists retain imported variables across the relay', async t => {
  const requests = []
  const upstream = createServer((request, response) => {
    requests.push(request.url)
    if (request.url === '/master.m3u8') return response.writeHead(200, { 'content-type': 'application/x-mpegurl' }).end('#EXTM3U\n#EXT-X-DEFINE:NAME="id",VALUE="720"\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nvideo.m3u8\n')
    if (request.url === '/video.m3u8') return response.writeHead(200, { 'content-type': 'application/x-mpegurl' }).end('#EXTM3U\n#EXT-X-DEFINE:IMPORT="id"\n#EXTINF:5,\nsegment-{$id}.ts\n')
    if (request.url === '/segment-720.ts') return response.writeHead(200, { 'content-type': 'video/mp2t' }).end('segment')
    response.writeHead(404).end()
  })
  const origin = await listen(upstream)
  t.after(() => close(upstream))
  const media = createCastMediaServer({ url: `${origin}/master.m3u8` }, '127.0.0.1', 'token', () => ({}), () => true)
  media.setOrigin(await listen(media.server))
  t.after(() => close(media.server))
  const master = await (await fetch(media.mediaUrl())).text()
  const child = master.trim().split('\n').at(-1)
  const playlist = await (await fetch(child)).text()
  const segment = await fetch(playlist.trim().split('\n').at(-1))
  assert.equal(segment.status, 200)
  assert.equal(await segment.text(), 'segment')
  assert.deepEqual(requests, ['/master.m3u8', '/video.m3u8', '/segment-720.ts'])
})

for (const type of ['application/x-mpegurl', 'application/vnd.apple.mpegurl']) {
  test(`inline ${type} relays an absolute child and its relative media with scoped credentials`, async t => {
    const requests = []
    const upstream = createServer((request, response) => {
      requests.push({ url: request.url, authorization: request.headers.authorization })
      if (request.url === '/private/playlist') return response.end('#EXTM3U\n#EXT-X-DEFINE:IMPORT="id"\n#EXTINF:5,\n../segment-{$id}.ts\n')
      if (request.url === '/segment-720.ts') return response.end('segment')
      response.writeHead(404).end()
    })
    const origin = await listen(upstream)
    t.after(() => close(upstream))
    const playlist = `#EXTM3U\n#EXT-X-DEFINE:NAME="id",VALUE="720"\n#EXT-X-STREAM-INF:BANDWIDTH=500000\n${origin}/private/playlist\n`
    const media = createCastMediaServer({ url: `data:${type};charset=UTF-8,${encodeURIComponent(playlist)}`, contentType: type }, '127.0.0.1', 'token',
      url => new URL(url).pathname.startsWith('/private/') ? { Authorization: 'Bearer private' } : {})
    media.setOrigin(await listen(media.server))
    t.after(() => close(media.server))
    const root = media.mediaUrl()
    const response = await fetch(root)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), type)
    const master = await response.text()
    const head = await fetch(root, { method: 'HEAD' })
    assert.equal(head.status, 200)
    assert.equal(head.headers.get('content-length'), String(Buffer.byteLength(master)))
    assert.equal(await head.text(), '')
    const child = await (await fetch(master.trim().split('\n').at(-1))).text()
    const segment = await fetch(child.trim().split('\n').at(-1))
    assert.equal(segment.status, 200)
    assert.equal(await segment.text(), 'segment')
    assert.deepEqual(requests, [{ url: '/private/playlist', authorization: 'Bearer private' }, { url: '/segment-720.ts', authorization: undefined }])
  })
}

test('inline HLS infers its MIME type and still validates every child destination', async t => {
  const destinations = []
  const playlist = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nhttps://media.test/private\n'
  const media = createMediaServer({ url: `DATA:application/x-mpegurl,${encodeURIComponent(playlist)}` }, '127.0.0.1', 'token',
    () => assert.fail('Denied destinations must not receive headers'), url => { destinations.push(url.href); return null },
    () => assert.fail('Denied destinations must not be fetched'))
  media.setOrigin(await listen(media.server))
  t.after(() => close(media.server))
  const root = await fetch(media.mediaUrl())
  assert.equal(root.status, 200)
  assert.equal(root.headers.get('content-type'), 'application/x-mpegurl')
  const child = (await root.text()).trim().split('\n').at(-1)
  assert.equal((await fetch(child)).status, 502)
  assert.deepEqual(destinations, ['https://media.test/private'])
})

test('inline HLS rejects malformed, oversized and unresolvable manifests', async t => {
  const media = createMediaServer({ url: 'https://media.test/video', contentType: 'video/mp4' }, '127.0.0.1', 'token',
    () => assert.fail('Invalid manifests must not request headers'), () => assert.fail('Invalid manifests must not resolve a destination'),
    () => assert.fail('Invalid manifests must not fetch upstream'))
  media.setOrigin(await listen(media.server))
  t.after(() => close(media.server))
  assert.throws(() => media.register('data:application/x-mpegurl;base64,I0VYVE0zVQ==', 'application/x-mpegurl'), /Unsupported/)
  assert.throws(() => media.register('data:application/x-mpegurl,%23EXTM3U', 'application/dash+xml'), /Unsupported/)
  assert.throws(() => media.register(`data:application/x-mpegurl,${'x'.repeat(6_000_064)}`, 'application/x-mpegurl'), /Unsupported/)
  assert.equal((await fetch(media.register('data:application/x-mpegurl,%zz', 'application/x-mpegurl'))).status, 502)
  for (const text of ['not a playlist', `#EXTM3U\n${'x'.repeat(2_000_000)}`, ...[
    'relative.m3u8', 'file:///video.m3u8', 'data:application/x-mpegurl,%23EXTM3U'
  ].map(uri => `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\n${uri}\n`)]) {
    const url = media.register(`data:application/x-mpegurl,${encodeURIComponent(text)}`, 'application/x-mpegurl')
    assert.equal((await fetch(url)).status, 502)
  }
})

test('rewrites HLS variants, segments, initialization maps and keys', () => {
  const urls = []
  const result = rewriteCastHls('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key"\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:5,\nchunk.ts\n', 'https://media.test/live/main.m3u8', url => { urls.push(url); return `http://cast.test/${urls.length}` })
  assert.deepEqual(urls, ['https://media.test/live/key', 'https://media.test/live/init.mp4', 'https://media.test/live/chunk.ts'])
  assert.match(result, /URI="http:\/\/cast.test\/1"/)
  assert.match(result, /\nhttp:\/\/cast.test\/3\n/)
})

for (const reference of [
  '#EXT-X-STREAM-INF:BANDWIDTH=500000\nplaylist?id=video',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Audio",URI="playlist?id=audio"',
  '#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=50000,URI="playlist?id=iframe"',
  '#EXT-X-RENDITION-REPORT:URI="playlist?id=alternate",LAST-MSN=1'
]) {
  test(`extensionless HLS playlists preserve imports through ${reference.split(':')[0]}`, async t => {
    const upstream = createServer((request, response) => {
      response.setHeader('content-type', 'application/octet-stream')
      if (request.url === '/master') return response.end(`#EXTM3U\n#EXT-X-DEFINE:NAME="token",VALUE="scoped"\n${reference}\n`)
      if (request.url.startsWith('/playlist?')) return response.end('#EXTM3U\n#EXT-X-DEFINE:IMPORT="token"\n#EXT-X-KEY:METHOD=AES-128,URI="key"\n#EXTINF:5,\nsegment.ts?token={$token}\n')
      if (request.url === '/key') return response.end('binary key')
      if (request.url === '/segment.ts?token=scoped') return response.end('binary segment')
      response.writeHead(404).end()
    })
    const origin = await listen(upstream)
    t.after(() => close(upstream))
    const media = createCastMediaServer({ url: `${origin}/master`, contentType: 'application/x-mpegurl' }, '127.0.0.1', 'token')
    media.setOrigin(await listen(media.server))
    t.after(() => close(media.server))
    const master = await (await fetch(media.mediaUrl())).text()
    const childUrl = master.match(/URI="([^"]+)"/)?.[1] ?? master.trim().split('\n').at(-1)
    const child = await fetch(childUrl)
    assert.equal(child.headers.get('content-type'), 'application/x-mpegurl')
    const playlist = await child.text()
    const key = await fetch(playlist.match(/URI="([^"]+)"/)[1])
    assert.equal(await key.text(), 'binary key')
    const segment = await fetch(playlist.trim().split('\n').at(-1))
    assert.equal(segment.status, 200)
    assert.equal(await segment.text(), 'binary segment')
  })
}

for (const type of ['application/x-mpegurl', 'application/vnd.apple.mpegurl', undefined]) {
  test(`HLS blocking reloads preserve upstream queries and rewrite refreshed media for ${type ?? 'inferred HLS'}`, async t => {
    const requests = []
    const upstream = createServer((request, response) => {
      requests.push({ url: request.url, method: request.method, authorization: request.headers.authorization })
      if (request.url.startsWith('/private/live.m3u8?')) {
        return response.end('#EXTM3U\n#EXT-X-SERVER-CONTROL:CAN-BLOCK-RELOAD=YES,CAN-SKIP-UNTIL=12\n#EXT-X-PART:DURATION=0.5,URI="part.ts"\n')
      }
      if (request.url === '/private/part.ts') return response.end('part')
      response.writeHead(404).end()
    })
    const origin = await listen(upstream)
    t.after(() => close(upstream))
    const originalQuery = 'sig=a%20b~c%2Fd&token=one&token=two&_HLS_msn=1'
    const media = createCastMediaServer({ url: `${origin}/private/live.m3u8?${originalQuery}`, contentType: type }, '127.0.0.1', 'token',
      url => new URL(url).pathname.startsWith('/private/') ? { Authorization: 'Bearer private' } : {})
    media.setOrigin(await listen(media.server))
    t.after(() => close(media.server))
    const root = media.mediaUrl()
    const reload = await fetch(`${root}?_HLS_msn=42&_HLS_part=2&_HLS_skip=v2`)
    assert.equal(reload.status, 200)
    const partUrl = (await reload.text()).match(/URI="([^"]+)"/)[1]
    assert.equal(await (await fetch(partUrl)).text(), 'part')
    assert.equal((await fetch(`${root}?_HLS_skip=YES`, { method: 'HEAD' })).status, 200)
    assert.equal((await fetch(`${root}?_HLS_part=0`, { method: 'HEAD' })).status, 200)
    assert.equal((await fetch(`${root}?&&`, { method: 'HEAD' })).status, 200)
    assert.deepEqual(requests, [
      { url: '/private/live.m3u8?sig=a%20b~c%2Fd&token=one&token=two&_HLS_msn=42&_HLS_part=2&_HLS_skip=v2', method: 'GET', authorization: 'Bearer private' },
      { url: '/private/part.ts', method: 'GET', authorization: 'Bearer private' },
      { url: `/private/live.m3u8?${originalQuery}&_HLS_skip=YES`, method: 'HEAD', authorization: 'Bearer private' },
      { url: `/private/live.m3u8?${originalQuery}&_HLS_part=0`, method: 'HEAD', authorization: 'Bearer private' },
      { url: `/private/live.m3u8?${originalQuery}`, method: 'HEAD', authorization: 'Bearer private' }
    ])
  })
}

async function pendingPlaylistRequest(t, query, upstreamQuery = '', targetDuration = 10, prime = true) {
  let hold = false; let release; let signal; let begin; let aborted
  const started = new Promise(resolve => { begin = resolve })
  const cancelled = new Promise(resolve => { aborted = resolve })
  const playlist = `#EXTM3U\n#EXT-X-TARGETDURATION:${targetDuration}\n#EXT-X-SERVER-CONTROL:CAN-BLOCK-RELOAD=YES\n#EXT-X-PART:DURATION=0.5,URI="part.ts"\n`
  const media = createMediaServer({ url: `https://media.test/live.m3u8${upstreamQuery}`, contentType: 'application/x-mpegurl' }, '127.0.0.1', 'token',
    () => ({}), () => [{ address: '8.8.8.8', family: 4 }], async (url, options) => {
      if (!hold) return new Response(playlist)
      signal = options.signal
      return new Promise((resolve, reject) => {
        release = response => resolve(response ?? new Response(playlist))
        signal.addEventListener('abort', () => { aborted(); reject(signal.reason) }, { once: true })
        begin()
      })
    })
  media.setOrigin(await listen(media.server))
  t.after(() => close(media.server))
  const root = media.mediaUrl()
  if (prime) {
    // fetch() would keep its connection alive and arm undici's keep-alive
    // timer with the mocked setTimeout below. Clearing that stale timer in a
    // later test corrupts that test's mocked timer queue.
    const status = await new Promise((resolve, reject) => {
      httpRequest(root, { agent: false }, incoming => { incoming.resume(); resolve(incoming.statusCode) }).on('error', reject).end()
    })
    assert.equal(status, 200)
  }
  hold = true
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let client
  const response = new Promise((resolve, reject) => {
    client = httpRequest(`${root}${query}`, incoming => {
      let body = ''
      incoming.on('data', chunk => { body += chunk })
      incoming.on('end', () => resolve({ status: incoming.statusCode, body }))
    })
    client.on('error', reject)
    client.end()
  })
  response.catch(() => {})
  t.after(() => { release?.(); client.destroy() })
  await started
  return { signal, response, release, client, cancelled }
}

for (const upstreamQuery of ['', '?_HLS_msn=42']) {
  test(`HLS blocking reload waits beyond 15 seconds with ${upstreamQuery ? 'inherited' : 'receiver'} directives`, async t => {
    const pending = await pendingPlaylistRequest(t, upstreamQuery ? '?_HLS_part=0' : '?_HLS_msn=42&_HLS_part=0', upstreamQuery)
    t.mock.timers.tick(31_000)
    assert.equal(pending.signal.aborted, false)
    pending.release()
    const response = await pending.response
    assert.equal(response.status, 200)
    assert.match(response.body, /URI="http:\/\/127\.0\.0\.1:\d+\/token\/\d+\/media\.ts"/)
  })
}

for (const query of ['', '?_HLS_skip=YES']) {
  test(`non-blocking HLS ${query ? 'delta' : 'ordinary'} requests retain the 15-second deadline`, async t => {
    const pending = await pendingPlaylistRequest(t, query)
    t.mock.timers.tick(16_000)
    assert.equal(pending.signal.aborted, true)
    assert.equal((await pending.response).status, 502)
  })
}

test('HLS blocking reload timeout follows long playlist target durations', async t => {
  const pending = await pendingPlaylistRequest(t, '?_HLS_msn=42', '', 60)
  t.mock.timers.tick(181_000)
  assert.equal(pending.signal.aborted, false)
  pending.release()
  assert.equal((await pending.response).status, 200)
})

test('initial HLS blocking reload waits for headers when playlist timing is not known', async t => {
  const pending = await pendingPlaylistRequest(t, '?_HLS_msn=42', '', 60, false)
  t.mock.timers.tick(181_000)
  assert.equal(pending.signal.aborted, false)
  pending.release()
  assert.equal((await pending.response).status, 200)
})

test('initial HLS blocking reload restores the body deadline after receiving headers', async t => {
  const pending = await pendingPlaylistRequest(t, '?_HLS_msn=42', '', 60, false)
  t.mock.timers.tick(181_000)
  assert.equal(pending.signal.aborted, false)
  const { promise: startedReading, resolve: reading } = Promise.withResolvers()
  const stream = new ReadableStream({
    start(controller) { pending.signal.addEventListener('abort', () => controller.error(pending.signal.reason), { once: true }) },
    pull() { reading() }
  }, { highWaterMark: 0 })
  pending.release(new Response(stream))
  await startedReading
  t.mock.timers.tick(16_000)
  assert.equal(pending.signal.aborted, true)
  assert.equal((await pending.response).status, 502)
})

test('HLS blocking reloads still abort at a finite deadline', async t => {
  const pending = await pendingPlaylistRequest(t, '?_HLS_msn=42')
  t.mock.timers.tick(1_000_000)
  assert.equal(pending.signal.aborted, true)
  assert.equal((await pending.response).status, 502)
})

test('HLS blocking reload cancels upstream work when the receiver disconnects', async t => {
  const pending = await pendingPlaylistRequest(t, '?_HLS_msn=42')
  pending.client.destroy()
  await pending.cancelled
  assert.equal(pending.signal.aborted, true)
})

test('extensionless HLS child reloads preserve variable imports, redirect authorization and destination checks', async t => {
  const requests = []; const destinations = []
  const upstream = createServer((request, response) => {
    requests.push({ url: request.url, authorization: request.headers.authorization })
    if (request.url === '/master') return response.end('#EXTM3U\n#EXT-X-DEFINE:NAME="id",VALUE="720"\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nprivate/playlist?sig=secret\n')
    if (request.url === '/private/playlist?sig=secret&_HLS_msn=42&_HLS_part=0') return response.writeHead(302, { location: '/public/playlist?_HLS_msn=42&_HLS_part=0' }).end()
    if (request.url === '/public/playlist?_HLS_msn=42&_HLS_part=0') return response.end('#EXTM3U\n#EXT-X-DEFINE:IMPORT="id"\n#EXT-X-PART:DURATION=0.5,URI="part-{$id}.ts"\n')
    if (request.url === '/public/part-720.ts') return response.end('part')
    response.writeHead(404).end()
  })
  const origin = await listen(upstream)
  t.after(() => close(upstream))
  const media = createCastMediaServer({ url: `${origin}/master`, contentType: 'application/x-mpegurl' }, '127.0.0.1', 'token',
    url => new URL(url).pathname.startsWith('/private/') ? { Authorization: 'Bearer private' } : {},
    url => { destinations.push(url.href); return url.hostname === '127.0.0.1' })
  media.setOrigin(await listen(media.server))
  t.after(() => close(media.server))
  const master = await (await fetch(media.mediaUrl())).text()
  const child = master.trim().split('\n').at(-1)
  const reload = await fetch(`${child}?_HLS_msn=42&_HLS_part=0`)
  assert.equal(reload.status, 200)
  const part = (await reload.text()).match(/URI="([^"]+)"/)[1]
  assert.equal(await (await fetch(part)).text(), 'part')
  assert.deepEqual(requests, [
    { url: '/master', authorization: undefined },
    { url: '/private/playlist?sig=secret&_HLS_msn=42&_HLS_part=0', authorization: 'Bearer private' },
    { url: '/public/playlist?_HLS_msn=42&_HLS_part=0', authorization: undefined },
    { url: '/public/part-720.ts', authorization: undefined }
  ])
  assert.deepEqual(destinations, requests.map(request => `${origin}${request.url}`))
})

test('HLS reload queries reject unknown, duplicate and invalid directives and non-playlist resources', async t => {
  const media = createMediaServer({ url: 'https://media.test/live', contentType: 'application/x-mpegurl' }, '127.0.0.1', 'token',
    () => assert.fail('Invalid reloads must not request headers'), () => assert.fail('Invalid reloads must not resolve a destination'),
    () => assert.fail('Invalid reloads must not fetch upstream'))
  media.setOrigin(await listen(media.server))
  t.after(() => close(media.server))
  const root = media.mediaUrl()
  for (const query of ['token=changed', '_HLS_msn=-1', '_HLS_msn=1.5', '_HLS_msn=1&_HLS_msn=2', '_HLS_part=1', '_HLS_skip=NO', `_HLS_msn=${'1'.repeat(21)}`]) {
    assert.equal((await fetch(`${root}?${query}`)).status, 502)
  }
  for (const [url, type] of [['https://media.test/video.mp4', 'video/mp4'], ['https://media.test/live.mpd', 'application/dash+xml'],
    ['https://media.test/caption.vtt', 'text/vtt'], ['data:application/x-mpegurl,%23EXTM3U', 'application/x-mpegurl']]) {
    assert.equal((await fetch(`${media.register(url, type)}?_HLS_msn=1`)).status, 502)
  }
})

// Relaying a manifest near the resource budget can outlast the 15-second
// request deadline on a busy host, so budget tests mock setTimeout. They avoid
// fetch(), whose keep-alive timer would join the mocked queue.
function get(url) {
  return new Promise((resolve, reject) => {
    httpRequest(url, { agent: false }, incoming => {
      let body = ''
      incoming.setEncoding('utf8')
      incoming.on('data', chunk => { body += chunk })
      incoming.on('end', () => resolve({ status: incoming.statusCode, body }))
    }).on('error', reject).end()
  })
}

test('live HLS refreshes reclaim retired parts beyond the session resource budget', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 })
  let generation = 0
  const upstream = createServer((request, response) => {
    if (request.url === '/live.m3u8') {
      const parts = Array.from({ length: 32_750 }, (_, index) => `#EXT-X-PART:DURATION=0.001,URI="part-${generation}-${index}"`).join('\n')
      return response.end(`#EXTM3U\n#EXT-X-TARGETDURATION:1\n${parts}\n`)
    }
    response.end(request.url)
  })
  const origin = await listen(upstream)
  t.after(() => close(upstream))
  const media = createCastMediaServer({ url: `${origin}/live.m3u8` }, '127.0.0.1', 'token')
  media.setOrigin(await listen(media.server))
  t.after(() => close(media.server))
  const root = media.mediaUrl()
  async function refresh() {
    const response = await get(root)
    assert.equal(response.status, 200)
    return response.body.match(/URI="([^"]+)"/)[1]
  }
  const first = await refresh()
  generation++
  t.mock.timers.setTime(121_000)
  const second = await refresh()
  assert.equal((await get(first)).status, 200, 'recently retired parts have request grace')
  generation++
  t.mock.timers.setTime(242_000)
  const third = await refresh()
  assert.equal((await get(first)).status, 404, 'expired IDs cannot serve a different part')
  assert.equal((await get(second)).body, '/part-1-0')
  assert.equal((await get(third)).body, '/part-2-0')
  // Current references survive an arbitrarily long gap between refreshes.
  t.mock.timers.setTime(10_000_000)
  assert.equal(await refresh(), third)
  assert.equal((await get(third)).body, '/part-2-0')
})

test('dynamic DASH Location refreshes retire old media windows beyond the session budget', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 })
  const upstream = createServer((request, response) => {
    const generation = request.url.match(/^\/manifests\/(\d+)\.mpd$/)?.[1]
    if (generation !== undefined) {
      const segments = Array.from({ length: 32_740 }, (_, index) => `<SegmentURL media="segment-${index}.m4s"/>`).join('')
      return response.end(`<MPD type="dynamic" timeShiftBufferDepth="PT10S" maxSegmentDuration="PT1S"><Location>${Number(generation) + 1}.mpd</Location><BaseURL>/media/${generation}/</BaseURL><Period><AdaptationSet><Representation><SegmentList>${segments}</SegmentList></Representation></AdaptationSet></Period></MPD>`)
    }
    response.end(request.url)
  })
  const origin = await listen(upstream)
  t.after(() => close(upstream))
  const media = createCastMediaServer({ url: `${origin}/manifests/0.mpd`, contentType: 'application/dash+xml' }, '127.0.0.1', 'token')
  media.setOrigin(await listen(media.server))
  t.after(() => close(media.server))
  async function refresh(url) {
    const response = await get(url)
    assert.equal(response.status, 200)
    const xml = response.body
    return { next: xml.match(/<Location>([^<]+)<\/Location>/)[1], segment: xml.match(/<SegmentURL media="([^"]+)"/)[1] }
  }
  const first = await refresh(media.mediaUrl())
  t.mock.timers.setTime(121_000)
  const second = await refresh(first.next)
  assert.equal((await get(first.segment)).body, '/media/0/segment-0.m4s')
  t.mock.timers.setTime(242_000)
  const third = await refresh(second.next)
  assert.equal((await get(first.segment)).status, 404)
  assert.equal((await get(second.segment)).body, '/media/1/segment-0.m4s')
  assert.equal((await get(third.segment)).body, '/media/2/segment-0.m4s')
  t.mock.timers.setTime(363_000)
  await refresh(third.next)
  assert.equal((await get(first.next)).status, 404, 'obsolete Location registrations retire too')
})

test('DASH fragments inherit the MPD time-shift window and update grace', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 0 })
  let generation = 0
  const upstream = createServer((request, response) => {
    if (request.url === '/live.mpd') return response.end(`<MPD xmlns:xlink="http://www.w3.org/1999/xlink" type="dynamic" timeShiftBufferDepth="PT2M30S" maxSegmentDuration="PT1.5S" minimumUpdatePeriod="PT2S"><Period xlink:href="period-${generation}.xml"/></MPD>`)
    const period = request.url.match(/^\/period-(\d+)\.xml$/)?.[1]
    if (period !== undefined) return response.end(`<Period><BaseURL>media-${period}/</BaseURL><SegmentList><SegmentURL media="segment.m4s"/></SegmentList></Period>`)
    response.end(request.url)
  })
  const origin = await listen(upstream)
  t.after(() => close(upstream))
  const media = createCastMediaServer({ url: `${origin}/live.mpd` }, '127.0.0.1', 'token')
  media.setOrigin(await listen(media.server))
  t.after(() => close(media.server))
  const root = media.mediaUrl()
  const fragment = (await (await fetch(root)).text()).match(/xlink:href="([^"]+)"/)[1]
  const segment = (await (await fetch(fragment)).text()).match(/<SegmentURL media="([^"]+)"/)[1]
  generation++
  await (await fetch(root)).text()
  t.mock.timers.setTime(121_000)
  await (await fetch(root)).text()
  assert.equal(await (await fetch(segment)).text(), '/media-0/segment.m4s', 'old fragments retain the MPD window beyond minimum grace')
  t.mock.timers.setTime(156_000)
  await (await fetch(root)).text()
  assert.equal((await fetch(fragment)).status, 404)
  assert.equal((await fetch(segment)).status, 404)
})

test('HLS retirement preserves shared references, long windows, VOD, captions and active downloads', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 0 })
  let includeShared = true
  let includeLong = true
  let includeSlow = true
  let finishSlow
  const upstream = createServer((request, response) => {
    if (request.url === '/master.m3u8') return response.end('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=100\na.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=200\nb.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=300\nvod.m3u8\n')
    if (request.url === '/a.m3u8') return response.end(`#EXTM3U\n#EXT-X-TARGETDURATION:300\n${includeShared ? '#EXTINF:5,\nshared\n' : ''}${includeLong ? '#EXTINF:300,\nlong\n' : ''}${includeSlow ? '#EXTINF:5,\nslow\n' : ''}#EXTINF:5,\ncurrent\n`)
    if (request.url === '/b.m3u8') return response.end('#EXTM3U\n#EXT-X-TARGETDURATION:5\n#EXTINF:5,\nshared\n')
    if (request.url === '/vod.m3u8') return response.end('#EXTM3U\n#EXTINF:5,\nvod\n#EXT-X-ENDLIST\n')
    if (request.url === '/slow') {
      response.write('begin')
      finishSlow = () => response.end('end')
      return
    }
    response.end(request.url)
  })
  const origin = await listen(upstream)
  t.after(() => close(upstream))
  const media = createCastMediaServer({ url: `${origin}/master.m3u8` }, '127.0.0.1', 'token')
  media.setOrigin(await listen(media.server))
  t.after(() => close(media.server))
  const root = media.mediaUrl()
  const caption = media.register('data:text/vtt;charset=utf-8,WEBVTT', 'text/vtt')
  const playlists = (await (await fetch(root)).text()).split('\n').filter(line => line.startsWith('http'))
  const parts = (await (await fetch(playlists[0])).text()).split('\n').filter(line => line.startsWith('http'))
  await (await fetch(playlists[1])).text()
  const vod = (await (await fetch(playlists[2])).text()).split('\n').find(line => line.startsWith('http'))
  const slow = await fetch(parts[2])
  t.after(() => finishSlow?.())
  includeShared = includeLong = includeSlow = false
  await (await fetch(playlists[0])).text()
  t.mock.timers.setTime(121_000)
  await (await fetch(root)).text()
  assert.equal(await (await fetch(parts[1])).text(), '/long', 'long playlists extend the minimum retirement grace')
  t.mock.timers.setTime(901_000)
  await (await fetch(root)).text()
  assert.equal((await fetch(parts[1])).status, 404, 'retired long-window resources expire after three target durations')
  assert.equal(await (await fetch(parts[0])).text(), '/shared', 'another playlist still owns this resource')
  assert.equal(await (await fetch(vod)).text(), '/vod', 'VOD references do not expire without refreshes')
  assert.equal(await (await fetch(caption)).text(), 'WEBVTT', 'standalone captions remain registered')
  finishSlow()
  assert.equal(await slow.text(), 'beginend', 'a retired resource can finish an outstanding download')
})

test('removed HLS playlist cycles retire together and old URLs are never reassigned', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 0 })
  let includeChild = true
  const upstream = createServer((request, response) => {
    if (request.url === '/master.m3u8') return response.end(`#EXTM3U\n${includeChild ? '#EXT-X-STREAM-INF:BANDWIDTH=100\na.m3u8\n' : ''}`)
    if (request.url === '/a.m3u8') return response.end('#EXTM3U\n#EXT-X-RENDITION-REPORT:URI="b.m3u8",LAST-MSN=1\n#EXTINF:5,\nsegment\n')
    if (request.url === '/b.m3u8') return response.end('#EXTM3U\n#EXT-X-RENDITION-REPORT:URI="a.m3u8",LAST-MSN=1\n#EXTINF:5,\nsegment\n')
    response.end(request.url)
  })
  const origin = await listen(upstream)
  t.after(() => close(upstream))
  const media = createCastMediaServer({ url: `${origin}/master.m3u8` }, '127.0.0.1', 'token')
  media.setOrigin(await listen(media.server))
  t.after(() => close(media.server))
  const root = media.mediaUrl()
  const a = (await (await fetch(root)).text()).trim().split('\n').at(-1)
  const aText = await (await fetch(a)).text()
  const segment = aText.trim().split('\n').at(-1)
  const b = aText.match(/URI="([^"]+)"/)[1]
  const backToA = (await (await fetch(b)).text()).match(/URI="([^"]+)"/)[1]
  assert.equal(backToA, a)
  includeChild = false
  await (await fetch(root)).text()
  assert.equal((await fetch(segment)).status, 200, 'removed playlists retain their old window during grace')
  t.mock.timers.setTime(121_000)
  await (await fetch(root)).text()
  for (const retired of [a, b, segment]) assert.equal((await fetch(retired)).status, 404)
  includeChild = true
  const nextA = (await (await fetch(root)).text()).trim().split('\n').at(-1)
  assert.notEqual(nextA, a)
  assert.equal((await fetch(a)).status, 404)
  assert.equal((await fetch(nextA)).status, 200)
})

test('serves session resources with ranges, CORS, subtitles and per-origin credentials', async t => {
  const requests = []
  const upstream = createServer((request, response) => {
    requests.push({ path: request.url, range: request.headers.range, authorization: request.headers.authorization })
    if (request.url === '/caption.vtt') {
      response.writeHead(200, { 'content-type': 'text/vtt' }).end('WEBVTT\n\n00:00.000 --> 00:01.000\nHello\n')
    } else {
      response.writeHead(206, { 'content-type': 'video/mp4', 'content-range': 'bytes 2-5/10', 'content-length': 4, 'accept-ranges': 'bytes' }).end('cdef')
    }
  })
  const upstreamUrl = await listen(upstream)
  t.after(() => close(upstream))
  const media = createCastMediaServer({ url: `${upstreamUrl}/video.mp4`, contentType: 'video/mp4' }, '127.0.0.1', 'test-token', url =>
    url.startsWith(upstreamUrl) ? { Authorization: 'Bearer scoped-test' } : {})
  media.setOrigin(await listen(media.server))
  t.after(() => close(media.server))
  const url = media.mediaUrl()
  const response = await fetch(url, { headers: { Range: 'bytes=2-5' } })
  assert.equal(response.status, 206)
  assert.equal(await response.text(), 'cdef')
  assert.equal(response.headers.get('content-range'), 'bytes 2-5/10')
  assert.equal(response.headers.get('access-control-allow-origin'), '*')
  assert.equal((await fetch(url, { method: 'OPTIONS' })).status, 204)
  assert.equal((await fetch(url.replace('/test-token/', '/wrong-token/'))).status, 404)
  assert.equal((await fetch(url.replace('/0/', '/999/'))).status, 404)
  assert.equal((await fetch(url, { method: 'POST' })).status, 404)
  const caption = await fetch(media.register(`${upstreamUrl}/caption.vtt`, 'text/vtt'))
  assert.equal(caption.headers.get('content-type'), 'text/vtt')
  assert.match(await caption.text(), /WEBVTT/)
  assert.deepEqual(requests[0], { path: '/video.mp4', range: 'bytes=2-5', authorization: 'Bearer scoped-test' })
  assert.equal(requests.length, 2)
})

test('serves local data manifests and rejects directory traversal in segment templates', async t => {
  const upstream = createServer((request, response) => response.end(request.url))
  const upstreamUrl = await listen(upstream)
  t.after(() => close(upstream))
  const xml = `<MPD><Period><AdaptationSet><SegmentTemplate media="${upstreamUrl}/segments/$Number$.m4s" initialization="${upstreamUrl}/segments/init.mp4"/></AdaptationSet></Period></MPD>`
  const media = createCastMediaServer({ url: `data:application/dash+xml;charset=UTF-8,${encodeURIComponent(xml)}`, contentType: 'application/dash+xml' }, '127.0.0.1', 'token')
  media.setOrigin(await listen(media.server))
  t.after(() => close(media.server))
  const manifest = await fetch(media.mediaUrl())
  assert.equal(manifest.status, 200)
  const body = await manifest.text()
  const template = body.match(/media="([^"]+)"/)[1]
  assert.equal(await (await fetch(template.replace('$Number$', '7'))).text(), '/segments/7.m4s')
  assert.equal((await fetch(template.replace('$Number$.m4s', '%2e%2e%2fsecret'))).status, 502)
  const head = await fetch(media.mediaUrl(), { method: 'HEAD' })
  assert.equal(head.status, 200)
  assert.equal(Number(head.headers.get('content-length')), Buffer.byteLength(body))
  assert.equal(await head.text(), '')
})

for (const [contentType, filename, body] of [
  ['application/dash+xml', 'video.mpd', '<MPD><BaseURL>segment.mp4</BaseURL></MPD>'],
  ['application/x-mpegurl', 'video.m3u8', '#EXTM3U\n#EXTINF:5,\nsegment.ts\n']
]) {
  test(`remote ${filename} HEAD omits upstream representation headers`, async t => {
    const upstream = createServer((request, response) => {
      response.writeHead(200, {
        'content-type': contentType,
        'content-length': Buffer.byteLength(body),
        'content-range': `bytes 0-${Buffer.byteLength(body) - 1}/${Buffer.byteLength(body)}`,
        'accept-ranges': 'bytes'
      })
      response.end(request.method === 'HEAD' ? undefined : body)
    })
    const upstreamUrl = await listen(upstream)
    t.after(() => close(upstream))
    const media = createCastMediaServer({ url: `${upstreamUrl}/${filename}`, contentType }, '127.0.0.1', 'token')
    media.setOrigin(await listen(media.server))
    t.after(() => close(media.server))
    const head = await fetch(media.mediaUrl(), { method: 'HEAD' })
    assert.equal(head.status, 200)
    assert.equal(head.headers.get('content-type'), contentType)
    assert.equal(await head.text(), '')
    for (const header of ['content-length', 'content-range', 'accept-ranges']) {
      assert.equal(head.headers.get(header), null, header)
    }
    const get = await fetch(media.mediaUrl())
    const rewritten = await get.text()
    assert.ok(rewritten.includes('/token/'))
    assert.equal(Number(get.headers.get('content-length')), Buffer.byteLength(rewritten))
  })
}

test('rejects requests from a different device address', async t => {
  const media = createCastMediaServer({ url: 'https://media.test/video.mp4', contentType: 'video/mp4' }, '192.0.2.1', 'token')
  media.setOrigin(await listen(media.server))
  t.after(() => close(media.server))
  assert.equal((await fetch(media.mediaUrl())).status, 404)
})

test('does not truncate compressed subtitles or advertise compressed byte ranges', async t => {
  const subtitle = 'WEBVTT\n\n00:00.000 --> 00:10.000\n' + 'A subtitle line.\n'.repeat(25)
  const compressed = gzipSync(subtitle)
  let encoding
  const upstream = createServer((request, response) => {
    encoding = request.headers['accept-encoding']
    response.writeHead(200, {
      'content-type': 'text/vtt',
      'content-encoding': 'gzip',
      'content-length': compressed.length,
      'accept-ranges': 'bytes'
    }).end(compressed)
  })
  const upstreamUrl = await listen(upstream)
  t.after(() => close(upstream))
  const media = createCastMediaServer({ url: `${upstreamUrl}/caption.vtt`, contentType: 'text/vtt' }, '127.0.0.1', 'token')
  media.setOrigin(await listen(media.server))
  t.after(() => close(media.server))
  const response = await fetch(media.mediaUrl())
  assert.equal(await response.text(), subtitle)
  assert.equal(response.headers.get('content-length'), null)
  assert.equal(response.headers.get('accept-ranges'), null)
  assert.equal(encoding, 'identity')
})

test('relays DASH media, index and switching templates with scoped credentials', async t => {
  const upstream = createServer((request, response) => {
    if (request.headers.authorization !== 'Bearer scoped-test') return response.writeHead(401).end()
    response.end(request.url)
  })
  const upstreamUrl = await listen(upstream)
  t.after(() => close(upstream))
  const xml = `<MPD><Period><AdaptationSet><SegmentTemplate media="${upstreamUrl}/vod/$RepresentationID$/chunk-$Number$.m4s" initialization="${upstreamUrl}/vod/$RepresentationID$/init.mp4" index="${upstreamUrl}/vod/$RepresentationID$/index-$Number%05d$.idx" bitstreamSwitching="${upstreamUrl}/vod/$RepresentationID$/switch.mp4"/>
    <Representation><SegmentList><SegmentURL media="${upstreamUrl}/video.mp4" index="${upstreamUrl}/index.idx"/></SegmentList></Representation>
    </AdaptationSet></Period></MPD>`
  const media = createCastMediaServer({ url: `data:application/dash+xml,${encodeURIComponent(xml)}`, contentType: 'application/dash+xml' }, '127.0.0.1', 'token', url =>
    new URL(url).origin === upstreamUrl ? { Authorization: 'Bearer scoped-test' } : {})
  media.setOrigin(await listen(media.server))
  t.after(() => close(media.server))
  const body = await (await fetch(media.mediaUrl())).text()
  const template = body.match(/media="([^"]+)"/)[1]
  assert.match(template, /\$RepresentationID\$\/chunk-\$Number\$/)
  const segment = await fetch(template.replace('$RepresentationID$', 'video').replace('$Number$', '7'))
  assert.equal(await segment.text(), '/vod/video/chunk-7.m4s')
  const initialization = body.match(/initialization="([^"]+)"/)[1]
  assert.equal(await (await fetch(initialization.replace('$RepresentationID$', 'audio'))).text(), '/vod/audio/init.mp4')
  const index = body.match(/index="([^"]+)"/)[1]
  assert.match(index, /\$RepresentationID\$\/index-\$Number%05d\$/)
  assert.equal(await (await fetch(index.replace('$RepresentationID$', 'video').replace('$Number%05d$', '00007'))).text(), '/vod/video/index-00007.idx')
  const switching = body.match(/bitstreamSwitching="([^"]+)"/)[1]
  assert.equal(await (await fetch(switching.replace('$RepresentationID$', 'video'))).text(), '/vod/video/switch.mp4')
  const segmentIndex = body.match(/<SegmentURL[^>]*index="([^"]+)"/)[1]
  assert.equal(await (await fetch(segmentIndex)).text(), '/index.idx')
})

test('recalculates Invidious authorization on redirects without leaking it to the media origin', async t => {
  const requests = []
  const target = createServer((request, response) => {
    requests.push({ target: true, authorization: request.headers.authorization, range: request.headers.range })
    response.writeHead(206, { 'content-type': 'video/mp4', 'content-range': 'bytes 0-3/4', 'content-length': 4 }).end('test')
  })
  const targetUrl = await listen(target)
  t.after(() => close(target))
  const instance = createServer((request, response) => {
    requests.push({ target: false, authorization: request.headers.authorization, range: request.headers.range })
    response.writeHead(302, { location: `${targetUrl}/video.mp4` }).end()
  })
  const instanceUrl = await listen(instance)
  t.after(() => close(instance))
  const media = createCastMediaServer({ url: `${instanceUrl}/videoplayback`, contentType: 'video/mp4' }, '127.0.0.1', 'token', url =>
    isInvidiousInstanceUrl(url, instanceUrl) ? { Authorization: 'Bearer cast-test' } : {})
  media.setOrigin(await listen(media.server))
  t.after(() => close(media.server))
  const response = await fetch(media.mediaUrl(), { headers: { Range: 'bytes=0-3' } })
  assert.equal(response.status, 206)
  assert.equal(await response.text(), 'test')
  assert.deepEqual(requests, [
    { target: false, authorization: 'Bearer cast-test', range: 'bytes=0-3' },
    { target: true, authorization: undefined, range: 'bytes=0-3' }
  ])
})

test('rejects untrusted upstream destinations before any request', async t => {
  let fetched = false
  const upstream = createServer((request, response) => { fetched = true; response.end('private service') })
  const upstreamUrl = await listen(upstream)
  t.after(() => close(upstream))
  const media = createCastMediaServer({ url: `${upstreamUrl}/video.mp4`, contentType: 'video/mp4' }, '127.0.0.1', 'token', () => ({}), () => false)
  media.setOrigin(await listen(media.server))
  t.after(() => close(media.server))
  assert.equal((await fetch(media.mediaUrl())).status, 502)
  assert.equal(fetched, false)
})

test('checks manifest resources and redirects against the destination policy', async t => {
  let privateRequests = 0
  const privateService = createServer((request, response) => { privateRequests++; response.end('private') })
  const privateUrl = await listen(privateService)
  t.after(() => close(privateService))
  const instance = createServer((request, response) => {
    if (request.url === '/manifest.m3u8') {
      response.writeHead(200, { 'content-type': 'application/x-mpegurl' }).end(`#EXTM3U\n${privateUrl}/segment.ts\n`)
    } else response.writeHead(302, { location: `${privateUrl}/video.mp4` }).end()
  })
  const instanceUrl = await listen(instance)
  t.after(() => close(instance))
  const media = createCastMediaServer({ url: `${instanceUrl}/manifest.m3u8`, contentType: 'application/x-mpegurl' }, '127.0.0.1', 'token', () => ({}), url => url.origin === instanceUrl)
  media.setOrigin(await listen(media.server))
  t.after(() => close(media.server))
  const manifest = await (await fetch(media.mediaUrl())).text()
  const segment = manifest.trim().split('\n').at(-1)
  assert.equal((await fetch(segment)).status, 502)
  assert.equal((await fetch(media.register(`${instanceUrl}/redirect`, 'video/mp4'))).status, 502)
  assert.equal(privateRequests, 0)
})

test('a receiver on this computer may fetch from another local address', async t => {
  const fetchFrom = async deviceAddress => {
    const media = createMediaServer({ url: 'data:text/vtt;charset=utf-8,WEBVTT', contentType: 'text/vtt' }, deviceAddress, 'token')
    media.setOrigin(await listen(media.server))
    t.after(() => close(media.server))
    return (await fetch(media.mediaUrl())).status
  }
  // The fixture connects from loopback, as the FCast desktop receiver may
  // after OpenTubeX dialed one of this computer's other addresses.
  const local = Object.values(networkInterfaces()).flat().find(({ family, internal }) => family === 'IPv4' && !internal)?.address
  if (local) assert.equal(await fetchFrom(local), 200)
  assert.equal(await fetchFrom('192.0.2.10'), 404, 'Another host must still match the receiver address')
})
