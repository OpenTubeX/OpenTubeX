import assert from 'node:assert/strict'
import test from 'node:test'

import { fetchTabAvatarBytes } from '../../src/renderer/helpers/tabAvatar.js'

test('rejects non-web avatar URLs before fetching', async () => {
  let fetched = false
  globalThis.fetch = async () => {
    fetched = true
    throw new Error('unexpected fetch')
  }

  assert.equal(await fetchTabAvatarBytes('file:///etc/passwd'), null)
  assert.equal(await fetchTabAvatarBytes('not a URL'), null)
  assert.equal(fetched, false)
})

test('returns bytes from a valid image response', async () => {
  let fetchOptions
  globalThis.fetch = async (_url, options) => {
    fetchOptions = options
    return new Response(Uint8Array.from([1, 2, 3]), {
      headers: { 'content-type': 'image/png' }
    })
  }

  const bytes = await fetchTabAvatarBytes('https://example.com/avatar.png')

  assert.deepEqual(new Uint8Array(bytes), Uint8Array.from([1, 2, 3]))
  assert.ok(fetchOptions.signal instanceof AbortSignal)
})

test('rejects non-images and oversized responses', async () => {
  globalThis.fetch = async () => new Response('not an image', {
    headers: { 'content-type': 'text/plain' }
  })
  assert.equal(await fetchTabAvatarBytes('https://example.com/avatar'), null)

  globalThis.fetch = async () => new Response(null, {
    headers: {
      'content-length': String(2 * 1024 * 1024 + 1),
      'content-type': 'image/jpeg'
    }
  })
  assert.equal(await fetchTabAvatarBytes('https://example.com/avatar.jpg'), null)
})

test('cancels an avatar response as soon as its streamed bytes exceed the limit', async () => {
  let canceled = false
  const chunk = new Uint8Array(1024 * 1024)
  globalThis.fetch = async () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(chunk)
      controller.enqueue(chunk)
      controller.enqueue(Uint8Array.of(1))
    },
    cancel() {
      canceled = true
    }
  }), {
    headers: { 'content-type': 'image/jpeg' }
  })

  assert.equal(await fetchTabAvatarBytes('https://example.com/avatar.jpg'), null)
  assert.equal(canceled, true)
})

test('reuses an avatar main already has and shares concurrent downloads of one image', async () => {
  const { cacheTabAvatar } = await import('../../src/renderer/helpers/tabAvatar.js')
  let downloads = 0
  globalThis.fetch = async () => {
    downloads++
    await new Promise(setImmediate)
    return new Response(Uint8Array.of(1), { headers: { 'content-type': 'image/png' } })
  }
  const known = new Set(['https://example.com/known.png'])
  const updates = []
  globalThis.window = {
    ftElectron: {
      tabs: {
        updateAvatar: async (bytes, tabId, routeKey, sourceUrl) => {
          updates.push({ bytes: bytes != null, tabId, sourceUrl })
          return bytes != null || known.has(sourceUrl)
        }
      }
    }
  }

  try {
    assert.equal(await cacheTabAvatar('tab-1', '/channel/a', 'https://example.com/known.png'), true)
    assert.equal(downloads, 0)

    const results = await Promise.all([
      cacheTabAvatar('tab-1', '/watch/a', '//example.com/new.png'),
      cacheTabAvatar('tab-2', '/watch/b', 'https://example.com/new.png')
    ])
    assert.deepEqual(results, [true, true])
    assert.equal(downloads, 1)
    assert.deepEqual(updates.filter(update => update.bytes).map(update => update.sourceUrl), [
      'https://example.com/new.png',
      'https://example.com/new.png'
    ])
  } finally {
    delete globalThis.window
  }
})
