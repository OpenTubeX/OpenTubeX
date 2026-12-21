import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

// The renderer bundler resolves the extensionless import; Node needs the file URL.
const source = (await readFile(new URL('../../src/datastores/browserSubscriptionCache.js', import.meta.url), 'utf8'))
  .replace("from '../subscriptionFeedState'", `from '${new URL('../../src/subscriptionFeedState.js', import.meta.url)}'`)
const { createBrowserSubscriptionCache } = await import(`data:text/javascript,${encodeURIComponent(source)}`)

/** In-memory IndexedDB with the parts the cache uses. Counts read/write transactions. */
function fakeIndexedDB() {
  const stores = new Map()
  const counts = { readonly: 0, readwrite: 0 }
  const request = run => {
    const req = {}
    queueMicrotask(() => {
      req.result = run()
      req.onsuccess?.()
    })
    return req
  }
  const db = {
    createObjectStore: name => stores.set(name, new Map()),
    transaction(_names, mode) {
      counts[mode]++
      let pending = 0
      const tx = {
        abort() { setTimeout(() => tx.onabort?.()) },
        objectStore: name => {
          const store = stores.get(name)
          const track = run => {
            pending++
            return request(() => {
              const result = run()
              if (--pending === 0) setTimeout(() => { if (pending === 0) tx.oncomplete?.() })
              return result
            })
          }
          return {
            get: key => track(() => structuredClone(store.get(key))),
            getAll: () => track(() => [...store.values()].map(value => structuredClone(value))),
            put: (value, key) => track(() => store.set(key ?? value._id, structuredClone(value))),
            delete: keyOrRange => track(() => {
              if (keyOrRange && typeof keyOrRange === 'object' && 'lower' in keyOrRange) {
                for (const key of [...store.keys()]) {
                  if (key >= keyOrRange.lower && key <= keyOrRange.upper) store.delete(key)
                }
              } else {
                store.delete(keyOrRange)
              }
            }),
            clear: () => track(() => store.clear()),
            openCursor: range => {
              const keys = [...store.keys()]
                .filter(key => !range || (key >= range.lower && key <= range.upper))
                .sort()
              let index = 0
              const req = {}
              const advance = () => {
                pending++
                queueMicrotask(() => {
                  const key = keys[index++]
                  if (key === undefined) {
                    req.result = null
                  } else {
                    req.result = {
                      key,
                      value: structuredClone(store.get(key)),
                      delete: () => store.delete(key),
                      continue: () => advance(),
                    }
                  }
                  req.onsuccess?.()
                  if (--pending === 0) setTimeout(() => { if (pending === 0) tx.oncomplete?.() })
                })
              }
              advance()
              return req
            },
          }
        },
      }
      setTimeout(() => { if (pending === 0) tx.oncomplete?.() })
      return tx
    },
  }
  const indexedDB = {
    open() {
      const req = {}
      setTimeout(() => {
        req.result = db
        if (stores.size === 0) req.onupgradeneeded?.()
        req.onsuccess?.()
      })
      return req
    },
  }
  return { indexedDB, counts }
}

test('marking a feed as seen writes every channel in one transaction', async () => {
  const { indexedDB, counts } = fakeIndexedDB()
  globalThis.indexedDB = indexedDB
  const video = (videoId) => ({ videoId, isNewInSubscriptionFeed: true })
  const cache = createBrowserSubscriptionCache(async () => [
    { _id: 'first', videos: [video('a')], shorts: [video('s')] },
    { _id: 'second', videos: [video('b'), video('c')] },
  ])
  await cache.find()
  const before = counts.readwrite

  await cache.markEntriesAsSeenMany([
    { channelId: 'first', tab: 'videos', entries: [{ videoId: 'a', isNewInSubscriptionFeed: false }] },
    { channelId: 'first', tab: 'shorts', entries: [{ videoId: 's', isNewInSubscriptionFeed: false }] },
    { channelId: 'second', tab: 'videos', entries: [{ videoId: 'b', isNewInSubscriptionFeed: false }] },
    { channelId: 'missing', tab: 'videos', entries: [{ videoId: 'x', isNewInSubscriptionFeed: false }] },
  ])

  assert.equal(counts.readwrite - before, 1)
  const records = Object.fromEntries((await cache.find()).map(record => [record._id, record]))
  assert.deepEqual(records.first.videos.map(entry => entry.isNewInSubscriptionFeed), [false])
  assert.deepEqual(records.first.shorts.map(entry => entry.isNewInSubscriptionFeed), [false])
  assert.deepEqual(records.second.videos.map(entry => entry.isNewInSubscriptionFeed), [false, true])
  assert.equal(records.missing, undefined)
  delete globalThis.indexedDB
})

test('a prefetched read is used once, and never after a write that started after it', async () => {
  const { indexedDB, counts } = fakeIndexedDB()
  globalThis.indexedDB = indexedDB
  const video = (videoId, isNewInSubscriptionFeed = true) => ({ videoId, isNewInSubscriptionFeed })
  const cache = createBrowserSubscriptionCache(async () => [{ _id: 'channel', videos: [video('a')] }])
  // Opens the database and imports the legacy records
  await cache.find()
  const before = counts.readonly

  cache.prefetchAll()
  assert.deepEqual((await cache.find()).map(record => record._id), ['channel'])
  assert.equal(counts.readonly - before, 1, 'the read uses the prefetched records')
  await cache.find()
  assert.equal(counts.readonly - before, 2, 'which it uses only once')

  cache.prefetchAll()
  await cache.markEntriesAsSeen('channel', 'videos', [video('a', false)])
  const [record] = await cache.find()
  assert.deepEqual(record.videos.map(entry => entry.isNewInSubscriptionFeed), [false], 'the write discards the prefetch')
  delete globalThis.indexedDB
})

test('startupSnapshot stays valid across incremental writes, deletions, and compaction', async () => {
  const { indexedDB } = fakeIndexedDB()
  globalThis.indexedDB = indexedDB
  const previousKeyRange = globalThis.IDBKeyRange
  globalThis.IDBKeyRange = { bound: (lower, upper) => ({ lower, upper }) }
  try {
    const video = (videoId, published, isNew = false) => ({ videoId, published, isNewInSubscriptionFeed: isNew })
    const cache = createBrowserSubscriptionCache(async () => [
      { _id: 'ch1', videos: [video('v1', 100, true)], videosTimestamp: new Date(100) },
      { _id: 'ch2', videos: [video('v2', 200, true)], videosTimestamp: new Date(200) },
    ])
    const initial = await cache.find()
    await cache.saveStartupSnapshot(initial, { readFrom: initial })

    // Mid-refresh update, seen mark, and channel removal overlay the base snapshot via deltas.
    await cache.updateVideosByChannelId('ch1', [video('v3', 300, true), video('v1', 100, true)], new Date(300))
    await cache.markEntriesAsSeen('ch2', 'videos', [{ videoId: 'v2', isNewInSubscriptionFeed: false }])
    await cache.updateVideosByChannelId('ch3', [video('v4', 400, true)], new Date(400))
    await cache.deleteMultipleChannels(['ch3'])

    const overlaid = Object.fromEntries((await cache.findStartupSnapshot()).map(r => [r._id, r]))
    assert.deepEqual(Object.keys(overlaid).sort(), ['ch1', 'ch2'])
    assert.deepEqual(overlaid.ch1.videos.map(v => v.videoId), ['v3', 'v1'])
    assert.deepEqual(overlaid.ch2.videos.map(v => v.isNewInSubscriptionFeed), [false])

    // Compaction after an older full read must keep deltas written after that
    // read, even when another full read finished meanwhile.
    const fullBeforeWrite = await cache.find()
    await cache.updateVideosByChannelId('ch1', [video('v5', 500, true), video('v3', 300, true)], new Date(500))
    await cache.find()
    await cache.saveStartupSnapshot(fullBeforeWrite, { readFrom: fullBeforeWrite })

    const compacted = Object.fromEntries((await cache.findStartupSnapshot()).map(r => [r._id, r]))
    // The snapshot keeps the older uploads that the write no longer listed, as the cache does
    assert.deepEqual(compacted.ch1.videos.map(v => v.videoId), ['v5', 'v3', 'v1'])

    // Saving the store's state while a write is still running keeps that write's delta.
    const stateBeforeWrite = await cache.find()
    const running = cache.updateVideosByChannelId('ch2', [video('v6', 600, true), video('v2', 200, false)], new Date(600))
    for (let i = 0; i < 5; i++) await null
    await Promise.all([running, cache.saveStartupSnapshot(stateBeforeWrite)])
    const afterRunning = Object.fromEntries((await cache.findStartupSnapshot()).map(r => [r._id, r]))
    assert.deepEqual(afterRunning.ch2.videos.map(v => v.videoId), ['v6', 'v2'])

    // Another instance's newer write, such as the background sync's, survives
    // a save of records read before it, and only a later read drops its delta.
    const other = createBrowserSubscriptionCache(async () => [])
    const readBeforeOther = await cache.find()
    await new Promise(resolve => setTimeout(resolve, 2))
    const written = await other.updateVideosByChannelId('ch1', [video('v7', 700, true), video('v5', 500, true)], new Date(700))
    // The instance that wrote the feed gets the entries stored, including those another one wrote
    assert.deepEqual(written.map(v => v.videoId), ['v7', 'v5', 'v3', 'v1'])
    await cache.saveStartupSnapshot(readBeforeOther, { readFrom: readBeforeOther })
    const withOther = Object.fromEntries((await cache.findStartupSnapshot()).map(r => [r._id, r]))
    assert.deepEqual(withOther.ch1.videos.map(v => v.videoId), ['v7', 'v5', 'v3', 'v1'])
    await new Promise(resolve => setTimeout(resolve, 2))
    const readAfterOther = await cache.find()
    await cache.saveStartupSnapshot(readAfterOther, { readFrom: readAfterOther })
    const deltas = (await other.findStartupSnapshot()).find(r => r._id === 'ch1')
    assert.deepEqual(deltas.videos.map(v => v.videoId), ['v7', 'v5', 'v3', 'v1'])

    // A save of the store's state keeps deltas, as another window's change can
    // be in this window's delta of the same channel but not in its state.
    await other.updateVideosByChannelId('ch2', [video('v8', 800, true), video('v6', 600, true)], new Date(800))
    await cache.updateShortsByChannelId('ch2', [video('s1', 800)], new Date(800))
    await cache.saveStartupSnapshot([{ _id: 'ch1', videos: [video('v7', 700, true)] }, { _id: 'ch2', videos: [video('v6', 600, true)] }])
    const keptOverState = Object.fromEntries((await cache.findStartupSnapshot()).map(r => [r._id, r]))
    assert.deepEqual(keptOverState.ch2.videos.map(v => v.videoId), ['v8', 'v6', 'v2'])

    // deleteAll clears channels and resets the startup snapshot to empty.
    const readBeforeClear = await cache.find()
    await other.deleteAll()
    assert.deepEqual(await cache.findStartupSnapshot(), [])
    // Saves of records read before the clear, from this or the clearing
    // window, can't bring the cleared channels back.
    await cache.saveStartupSnapshot(readBeforeClear, { readFrom: readBeforeClear })
    await cache.saveStartupSnapshot(readBeforeClear)
    assert.deepEqual(await cache.findStartupSnapshot(), [])
    // Those of a read after the clear are saved.
    await cache.updateVideosByChannelId('ch9', [video('v9', 900, true)], new Date(900))
    const readAfterClear = await cache.find()
    await cache.saveStartupSnapshot(readAfterClear, { readFrom: readAfterClear })
    assert.deepEqual((await cache.findStartupSnapshot()).map(r => r._id), ['ch9'])
  } finally {
    delete globalThis.indexedDB
    if (previousKeyRange === undefined) delete globalThis.IDBKeyRange
    else globalThis.IDBKeyRange = previousKeyRange
  }
})
