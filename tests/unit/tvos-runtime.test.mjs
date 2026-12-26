// The Web APIs that the Apple TV app's core builds on its native host. Sync
// encrypts the library with this crypto and compression, so they must match
// the browsers' exactly.
import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import test from 'node:test'

import { createNativeHost } from '../../_scripts/tvos/harness.mjs'

const files = new Map()
const { host } = createNativeHost({
  files: {
    read: name => files.get(name) ?? null,
    write: (name, contents) => files.set(name, contents),
    append: (name, contents) => files.set(name, (files.get(name) ?? '') + contents),
    remove: name => files.delete(name),
  },
})
globalThis.__opentubexNative = host

const { subtle, getRandomValues } = await import('../../src/tvos/runtime/crypto.js')
const { TextDecoder, TextEncoder, atob, btoa } = await import('../../src/tvos/runtime/encoding.js')
const { CompressionStream, DecompressionStream } = await import('../../src/tvos/runtime/streams.js')
const { Blob, Request, Response, fetch } = await import('../../src/tvos/runtime/fetch.js')
const { AbortController } = await import('../../src/tvos/runtime/events.js')
const { ReadableStream } = await import('../../src/tvos/runtime/streams.js')

const encoder = new TextEncoder()

test('derives the same PBKDF2 AES keys as Web Crypto and decrypts what it encrypts', async () => {
  const salt = encoder.encode('a salt of sixteen')
  const algorithm = { name: 'PBKDF2', salt, iterations: 1000, hash: 'SHA-256' }
  const aes = { name: 'AES-GCM', length: 256 }
  const ours = await subtle.deriveKey(algorithm, await subtle.importKey('raw', encoder.encode('passphrase'), 'PBKDF2', false, ['deriveKey']), aes, true, ['encrypt', 'decrypt'])
  const theirs = await webcrypto.subtle.deriveKey(algorithm, await webcrypto.subtle.importKey('raw', encoder.encode('passphrase'), 'PBKDF2', false, ['deriveKey']), aes, true, ['encrypt', 'decrypt'])
  assert.deepEqual(new Uint8Array(await subtle.exportKey('raw', ours)), new Uint8Array(await webcrypto.subtle.exportKey('raw', theirs)))

  const iv = getRandomValues(new Uint8Array(12))
  const additionalData = encoder.encode('context')
  const plaintext = encoder.encode('Subscriptions, history and playlists')
  const encrypted = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, ours, plaintext)
  // Web Crypto opens it, so the ciphertext and tag layout match.
  assert.deepEqual(new Uint8Array(await webcrypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData }, theirs, encrypted)), plaintext)
  assert.deepEqual(new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv, additionalData }, ours, encrypted)), plaintext)
  await assert.rejects(subtle.decrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode('other') }, ours, encrypted), { name: 'OperationError' })
})

test('matches Web Crypto for HKDF, HMAC and digests', async () => {
  const material = encoder.encode('input key material')
  const params = { name: 'HKDF', hash: 'SHA-256', salt: encoder.encode('salt'), info: encoder.encode('info') }
  assert.deepEqual(
    new Uint8Array(await subtle.deriveBits(params, await subtle.importKey('raw', material, 'HKDF', false, ['deriveBits']), 336)),
    new Uint8Array(await webcrypto.subtle.deriveBits(params, await webcrypto.subtle.importKey('raw', material, 'HKDF', false, ['deriveBits']), 336))
  )
  const hmac = { name: 'HMAC', hash: 'SHA-512' }
  const ours = await subtle.importKey('raw', material, hmac, false, ['sign', 'verify'])
  const signature = await subtle.sign('HMAC', ours, encoder.encode('data'))
  assert.deepEqual(new Uint8Array(signature),
    new Uint8Array(await webcrypto.subtle.sign('HMAC', await webcrypto.subtle.importKey('raw', material, hmac, false, ['sign']), encoder.encode('data'))))
  assert.equal(await subtle.verify('HMAC', ours, signature, encoder.encode('data')), true)
  assert.equal(await subtle.verify('HMAC', ours, signature, encoder.encode('other')), false)
  assert.deepEqual(new Uint8Array(await subtle.digest('SHA-1', material)), new Uint8Array(await webcrypto.subtle.digest('SHA-1', material)))
})

test('encodes and decodes UTF-8, including surrogate pairs and invalid bytes', () => {
  const text = 'Ünïcödé 日本語 🎬 \u0000 end'
  const bytes = new TextEncoder().encode(text)
  assert.deepEqual(bytes, new Uint8Array(Buffer.from(text, 'utf8')))
  assert.equal(new TextDecoder().decode(bytes), text)
  assert.equal(new TextDecoder().decode(new Uint8Array([0xef, 0xbb, 0xbf, 0x61])), 'a')
  assert.equal(new TextDecoder().decode(new Uint8Array([0x61, 0xff, 0xe2, 0x82])), 'a��')
  assert.equal(new TextDecoder('utf-8', { ignoreBOM: true }).decode(new Uint8Array([0xef, 0xbb, 0xbf, 0x61])), '\ufeffa')
  assert.deepEqual(new TextEncoder().encode('a\ud83c'), new Uint8Array([0x61, 0xef, 0xbf, 0xbd]))
  const partial = new Uint8Array(4)
  assert.deepEqual(new TextEncoder().encodeInto('ab🎬', partial), { read: 2, written: 2 })
  assert.deepEqual(partial, new Uint8Array([0x61, 0x62, 0, 0]))
  assert.throws(() => new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array([0xc3])), TypeError)
  // A large malformed body, such as a broken response, decodes like Node.js decodes it.
  const malformed = new Uint8Array(300_000).fill(0xff)
  assert.equal(new TextDecoder().decode(malformed), Buffer.from(malformed).toString('utf8'))
  assert.equal(new TextDecoder('utf-16be').decode(new Uint8Array([0, 0x41, 0x30, 0x42])), 'Aあ')
  assert.equal(btoa('ÿab'), Buffer.from([0xff, 0x61, 0x62]).toString('base64'))
  assert.equal(atob('/2Fi'), 'ÿab')
})

test('compresses gzip that Node.js reads and decompresses it again', async () => {
  const json = JSON.stringify({ history: Array.from({ length: 200 }, (_, index) => ({ videoId: `video${index}` })) })
  const compressed = new Uint8Array(await new Response(new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer())
  const { gunzipSync } = await import('node:zlib')
  assert.equal(gunzipSync(compressed).toString('utf8'), json)
  const restored = await new Response(new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'))).text()
  assert.equal(restored, json)
})

/** @param {any} request */
const settle = request => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(request.error)
})

test('keeps the writes of overlapping IndexedDB transactions and saves them', async () => {
  const { indexedDB, flushIndexedDB } = await import('../../src/tvos/runtime/indexeddb.js?overlapping')
  const open = indexedDB.open('test cache_1', 1)
  open.onupgradeneeded = () => open.result.createObjectStore('channels', { keyPath: '_id' })
  const database = await settle(open)

  // Like a feed refresh, which updates channels in parallel transactions.
  const update = (id, videos) => new Promise((resolve, reject) => {
    const transaction = database.transaction('channels', 'readwrite')
    const channels = transaction.objectStore('channels')
    const request = channels.get(id)
    request.onsuccess = () => channels.put({ ...request.result, _id: id, videos })
    transaction.oncomplete = resolve
    transaction.onabort = () => reject(transaction.error)
  })
  const reading = settle(database.transaction('channels').objectStore('channels').getAll())
  await Promise.all([update('channelA', 1), update('channelB', 2), update('channelA', 3)])
  assert.deepEqual(await reading, [], 'A reader created first sees the data before the writes')
  assert.deepEqual(await settle(database.transaction('channels').objectStore('channels').getAll()),
    [{ _id: 'channelA', videos: 3 }, { _id: 'channelB', videos: 2 }])

  // A failed write rolls back its whole transaction, and the next one still runs.
  const failing = database.transaction('channels', 'readwrite')
  failing.objectStore('channels').put({ _id: 'channelC', videos: 4 })
  const duplicate = failing.objectStore('channels').add({ _id: 'channelA', videos: 5 })
  await assert.rejects(settle(duplicate), { name: 'ConstraintError' })
  assert.equal(await settle(database.transaction('channels').objectStore('channels').count()), 2)

  // An aborted transaction fails its queued requests, also for handlers attached after abort().
  const aborted = database.transaction('channels', 'readwrite')
  const queued = aborted.objectStore('channels').put({ _id: 'channelD', videos: 6 })
  aborted.abort()
  const abortEvent = new Promise(resolve => { aborted.onabort = resolve })
  await assert.rejects(settle(queued), { name: 'AbortError' })
  await abortEvent
  assert.equal(await settle(database.transaction('channels').objectStore('channels').count()), 2)

  flushIndexedDB()
  const { indexedDB: reloaded } = await import('../../src/tvos/runtime/indexeddb.js?reloaded')
  const reopened = await settle(reloaded.open('test cache_1', 1))
  assert.deepEqual(await settle(reopened.transaction('channels').objectStore('channels').getAll()),
    [{ _id: 'channelA', videos: 3 }, { _id: 'channelB', videos: 2 }])
})

test('runs an IndexedDB upgrade again after its handler threw, and deletes it with its pending save', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { indexedDB } = await import('../../src/tvos/runtime/indexeddb.js?upgrade')
  const failing = indexedDB.open('upgrade test', 1)
  failing.onupgradeneeded = () => {
    failing.result.createObjectStore('first')
    // Even a handler that throws nothing in particular fails the upgrade.
    // eslint-disable-next-line no-throw-literal
    throw undefined
  }
  await assert.rejects(settle(failing))

  const open = indexedDB.open('upgrade test', 1)
  open.onupgradeneeded = () => {
    open.result.createObjectStore('first')
    // Rows written during the upgrade are kept.
    open.result.createObjectStore('second', { keyPath: 'k' }).put({ k: 'key', v: new Uint8Array([1, 2]) })
  }
  const database = await settle(open)
  assert.deepEqual([...database.objectStoreNames], ['first', 'second'])
  assert.deepEqual(await settle(database.transaction('second').objectStore('second').get('key')), { k: 'key', v: new Uint8Array([1, 2]) })

  // The upgrade's save is still pending when the database is deleted.
  const saved = new Set(files.keys())
  await settle(indexedDB.deleteDatabase('upgrade test'))
  t.mock.timers.tick(1000)
  assert.deepEqual(new Set(files.keys()), saved, 'The old instance writes no file after its deletion')
  const reopen = indexedDB.open('upgrade test', 1)
  let upgraded = false
  reopen.onupgradeneeded = () => { upgraded = true }
  const fresh = await settle(reopen)
  assert.ok(upgraded)
  assert.deepEqual([...fresh.objectStoreNames], [])
  assert.notEqual(fresh, database)
})

test('opens a database in order, keeps infinite keys and saves only committed writes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { indexedDB, flushIndexedDB } = await import('../../src/tvos/runtime/indexeddb.js?ordered')
  // The second open waits for the first one's upgrade, so it needs none.
  const upgrades = []
  const opens = [1, 2].map(() => {
    const open = indexedDB.open('ordered test', 1)
    open.onupgradeneeded = event => {
      upgrades.push(event.oldVersion)
      open.result.createObjectStore('values')
    }
    return settle(open)
  })
  const [database] = await Promise.all(opens)
  assert.deepEqual(upgrades, [0])

  const write = database.transaction('values', 'readwrite')
  write.objectStore('values').put('largest', Infinity)
  const bytes = new Uint8Array([1, 2, 3, 4])
  const record = { added: new Date(5), removed: undefined, bytes: bytes.subarray(1, 3), list: [undefined, { until: Infinity }], sparse: Object.assign([], { 0: 1, 2: 3 }), v: bytes.buffer, ['__proto__']: { tag: 'own' } }
  write.objectStore('values').put(record, 'record')
  assert.throws(() => write.objectStore('values').put({ count: 1n }, 'record'), { name: 'DataCloneError' })
  record.list.push('later')
  bytes[1] = 9
  await new Promise(resolve => { write.oncomplete = resolve })

  // A flush while a write runs keeps its changes out of the file until they are committed.
  const aborted = database.transaction('values', 'readwrite')
  const put = aborted.objectStore('values').put('aborted', 'key')
  put.onsuccess = () => {
    flushIndexedDB()
    aborted.abort()
  }
  await new Promise(resolve => { aborted.onabort = resolve })
  const { indexedDB: reloaded } = await import('../../src/tvos/runtime/indexeddb.js?ordered-reloaded')
  const reopened = await settle(reloaded.open('ordered test', 1))
  assert.deepEqual(await settle(reopened.transaction('values').objectStore('values').getAllKeys()), [Infinity, 'record'])
  // Records in memory and those read back from the file are the same copies of what was written.
  const kept = { added: new Date(5), bytes: new Uint8Array([2, 3]), list: [null, { until: Infinity }], sparse: [1, null, 3], v: new Uint8Array([1, 2, 3, 4]).buffer, ['__proto__']: { tag: 'own' } }
  for (const source of [database, reopened]) {
    const read = () => settle(source.transaction('values').objectStore('values').get('record'))
    const value = await read()
    assert.deepStrictEqual(value, kept)
    value.list.push('changed by a reader')
    assert.deepStrictEqual(await read(), kept)
  }
  assert.equal(await settle(reopened.transaction('values').objectStore('values').get(Infinity)), 'largest')
})

test('keeps an unreadable localStorage file', async () => {
  files.set('localStorage.json', '{"setting": "va')
  const { localStorage } = await import('../../src/tvos/runtime/storage.js?unreadable')
  localStorage.setItem('other', 'value')
  await Promise.resolve()
  assert.equal(files.get('localStorage.json.unreadable'), '{"setting": "va')
  assert.deepEqual(JSON.parse(files.get('localStorage.json')), { other: 'value' })
})

test('sends no request that was aborted while its body was read, and serves every pending stream read', async (t) => {
  const sent = []
  const bodies = []
  t.mock.method(host, 'request', (request, body, callback) => {
    sent.push(request.method)
    bodies.push(body)
    callback(null, { status: 200, headers: [], url: request.url }, new Uint8Array(0))
  })
  const controller = new AbortController()
  const aborted = fetch('https://example.com/', { method: 'POST', body: new ReadableStream({ start(stream) { stream.enqueue(new Uint8Array([1])); stream.close() } }), signal: controller.signal })
  controller.abort()
  await assert.rejects(aborted, { name: 'AbortError' })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(sent, [])
  const post = new Request('https://example.com/', { method: 'POST', body: 'data' })
  assert.equal((await fetch(post)).status, 200)
  // The first fetch took the body over, so the same POST is never sent twice.
  await assert.rejects(fetch(post), TypeError)
  // A null body keeps the body of the source request.
  await assert.rejects(fetch(post, { body: null }), TypeError)
  assert.deepEqual(sent, ['POST'])

  // An abort stops the upload source of a request whose body is still being
  // read, also when the body comes from another Request.
  let cancelled
  const upload = new Request('https://example.com/', { method: 'POST', body: new ReadableStream({ pull() {}, cancel(reason) { cancelled = reason } }) })
  const uploadController = new AbortController()
  const uploading = fetch(upload, { signal: uploadController.signal })
  uploadController.abort('stop')
  await assert.rejects(uploading, error => error === 'stop')
  assert.equal(cancelled, 'stop')
  assert.deepEqual(sent, ['POST'])

  // A clone shares the body, so aborting its fetch neither stops the source
  // nor cuts the body the original request sends.
  /** @type {any} */
  let cloneSource
  cancelled = undefined
  const original = new Request('https://example.com/', { method: 'POST', body: new ReadableStream({ start(stream) { cloneSource = stream }, cancel(reason) { cancelled = reason } }) })
  const cloneController = new AbortController()
  const cloned = fetch(original.clone(), { signal: cloneController.signal })
  cloneController.abort('stop')
  await assert.rejects(cloned, error => error === 'stop')
  assert.equal(cancelled, undefined)
  cloneSource.enqueue(new Uint8Array([1, 2]))
  cloneSource.close()
  assert.equal((await fetch(original)).status, 200)
  assert.deepEqual([...bodies.at(-1)], [1, 2])

  // A HEAD response has no body, also for the app's files, found or not.
  assert.equal((await fetch('https://example.com/', { method: 'HEAD' })).body, null)
  t.mock.method(host, 'readResource', name => name === 'found.json' ? '{}' : null)
  for (const [path, status] of [['/static/found.json', 200], ['/static/missing.json', 404]]) {
    const response = await fetch(path, { method: 'HEAD' })
    assert.deepEqual([response.status, response.body], [status, null])
  }

  // A source that enqueues one chunk per pull serves reads that wait at the same time.
  let next = 0
  const reader = new ReadableStream({ pull(stream) { stream.enqueue(next++) } }).getReader()
  assert.deepEqual((await Promise.all([reader.read(), reader.read()])).map(result => result.value), [0, 1])

  // A source that returns before its data is ready gets one pull, not a busy
  // loop. A second pull ends the stream, so that the read fails instead of hanging.
  let pulls = 0
  /** @type {any} */
  let waitingSource
  const waiting = new ReadableStream({
    pull(stream) {
      if (++pulls === 1) {
        waitingSource = stream
      } else {
        stream.enqueue('pulled again')
        stream.close()
      }
    }
  }).getReader()
  const read = waiting.read()
  await new Promise(resolve => setImmediate(resolve))
  waitingSource.enqueue('ready')
  assert.deepEqual(await read, { done: false, value: 'ready' })
  assert.equal(pulls, 1)
})
