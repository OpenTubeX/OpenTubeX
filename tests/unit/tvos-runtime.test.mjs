// The Web APIs that the Apple TV app's core builds on its native host. Sync
// encrypts the library with this crypto and compression, so they must match
// the browsers' exactly.
import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import test from 'node:test'

import { createNativeHost } from '../../_scripts/tvosHarness.mjs'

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
const { Blob, Response } = await import('../../src/tvos/runtime/fetch.js')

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
  assert.throws(() => new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array([0xc3])), TypeError)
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
