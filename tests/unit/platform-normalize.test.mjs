import assert from 'node:assert/strict'
import test from 'node:test'

import { decodeEntities, httpsUrl, removeAll, siteUrl } from '../../src/platforms/normalize.js'
import { platformRequest } from '../../src/platforms/request.js'

test('keeps https addresses without credentials, normalized', () => {
  assert.equal(httpsUrl('https://Images.Example.test/a b.jpg'), 'https://images.example.test/a%20b.jpg')
  for (const value of ['https://user:pass@images.example.test/a.jpg', 'https://user@images.example.test/a.jpg', 'http://images.example.test/a.jpg', 'not an address', undefined]) {
    assert.equal(httpsUrl(value), '', String(value))
  }
})

test('reads only pages of the site on its default port', () => {
  const hosts = ['example.test', 'www.example.test']
  assert.equal(siteUrl(' https://WWW.Example.test:443/name ', hosts)?.pathname, '/name')
  assert.equal(siteUrl('http://example.test/name', hosts)?.pathname, '/name')
  assert.equal(siteUrl('example.test/name', hosts, { bareHost: true })?.pathname, '/name')
  assert.equal(siteUrl('example.test/name', hosts), null)
  for (const input of ['https://example.test:8443/name', 'https://user:pass@example.test/name', 'ftp://example.test/name', 'https://example.test.other.test/name']) {
    assert.equal(siteUrl(input, hosts, { bareHost: true }), null, input)
  }
  assert.equal(siteUrl('https://any.example.test/name', hostname => hostname.endsWith('.example.test'))?.hostname, 'any.example.test')
})

test('decodes character references and removes tags that removing others joins', () => {
  assert.equal(decodeEntities('Tom &amp; Jerry &AMP; &#39;&#x1F600;&#00000085;&#x0000056;&#0;&apos; &copy; & &#xD800;'), "Tom & Jerry & '\u{1F600}UV&#0;' &copy; & &#xD800;")
  assert.equal(removeAll('<scr<script></script>ipt>alert(1)</script>ok', /<(script)\b[\s\S]*?<\/\1\s*>/gi), 'ok')
})

test('platform requests keep the cancellation of both signals and report it as cancellation', async () => {
  const initController = new AbortController()
  const callerController = new AbortController()
  let requestSignal
  const fetch = async (_url, init) => {
    requestSignal = init.signal
    return { ok: true, status: 200, json: () => new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true })) }
  }
  const request = platformRequest(fetch, 'https://example.com', { platform: 'Example', init: { signal: initController.signal }, signal: callerController.signal })
  await Promise.resolve()
  initController.abort()
  await assert.rejects(request, { name: 'AbortError' })
  assert.equal(requestSignal.aborted, true)
})
