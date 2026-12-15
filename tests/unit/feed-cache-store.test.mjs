import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

const stored = [
  { _id: 'rss:https://kept.example.test/feed', items: [], seen: ['old'] },
  { _id: 'rss:https://gone.example.test/feed', items: [] },
]
let finds = 0
let failingWrites = 0
const writes = []
let remoteListener
let onWrite = () => {}
globalThis.__feedCacheHandlers = {
  find: async () => {
    if (++finds === 1) throw new Error('Database busy')
    return stored
  },
  write: async (change) => {
    writes.push(change)
    onWrite()
    if (failingWrites > 0) {
      failingWrites--
      throw new Error('Disk full')
    }
  },
  deleteAll: async () => {
    throw new Error('Disk full')
  },
  // Another window changed the cache after the read, before this one listened
  onChange: listener => (remoteListener = listener)('upsert', {
    docs: [{ _id: 'rss:https://kept.example.test/feed', items: [], seen: ['newer'] }],
    removed: ['rss:https://gone.example.test/feed'],
  }),
}

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '../../datastores/handlers/index' && context.parentURL?.endsWith('/helpers/feedCacheStore.js')) {
      return {
        shortCircuit: true,
        url: `data:text/javascript,${encodeURIComponent('export const DBFeedCacheHandlers = globalThis.__feedCacheHandlers')}`
      }
    }
    if (specifier.startsWith('.') && !specifier.endsWith('.js')) return nextResolve(`${specifier}.js`, context)
    return nextResolve(specifier, context)
  }
})
const { clearFeedCache, createFeedCacheMirror, loadMigratedFeedCache } = await import('../../src/renderer/helpers/feedCacheStore.js')
hooks.deregister()

/** A window's state, which takes the documents the mirror reports */
function createWindow(prefix, initial) {
  const state = new Map(initial)
  const changes = []
  const mirror = createFeedCacheMirror(prefix, (change) => {
    changes.push(change)
    if (change === null) {
      state.clear()
      return
    }
    for (const [key, doc] of change) {
      if (doc === null) state.delete(key)
      else state.set(key, doc)
    }
  })
  return { mirror, state, changes, save: () => mirror.save(() => new Map(state)) }
}

test('a feed cache that could not be read is read again before a save replaces it', async () => {
  const originalError = console.error
  console.error = () => {}
  try {
    const window = createWindow('rss:', [['https://a.example.test/feed', { items: [{ id: 'a' }] }]])
    assert.equal((await window.mirror.loaded).size, 0)
    assert.equal(await window.save(), true)
    // The window took the stored history instead of removing it, with the
    // later changes of the other window
    assert.deepEqual(window.state.get('https://kept.example.test/feed'), { items: [], seen: ['newer'] })
    assert.equal(window.state.has('https://gone.example.test/feed'), false)
    assert.deepEqual(writes.map(change => [change.docs.map(doc => doc._id), change.removed]), [
      [['rss:https://a.example.test/feed'], []],
    ])
  } finally {
    console.error = originalError
  }
})

test('a feed cache write that failed is retried by the next save', async () => {
  const originalError = console.error
  console.error = () => {}
  try {
    writes.length = 0
    failingWrites = 1
    const window = createWindow('platform:', [['twitch:1', { live: [{ id: 'a' }] }]])
    await window.mirror.loaded
    // Callers keep what they would lose until a save reports it written
    assert.equal(await window.save(), false)
    assert.equal(await window.save(), true)
    assert.deepEqual(writes.map(change => change.docs.map(doc => doc._id)), [
      ['platform:twitch:1'],
      ['platform:twitch:1'],
    ])
    // Written now, so an unchanged save writes nothing
    assert.equal(await window.save(), true)
    assert.equal(writes.length, 2)
  } finally {
    console.error = originalError
  }
})

test('a feed cache clear that failed leaves the windows their items', async () => {
  const window = createWindow('platform:', [])
  await window.mirror.loaded
  await assert.rejects(clearFeedCache(), /Disk full/)
  assert.deepEqual(window.changes, [])
})

test('a feed cache change of another window does not replace a later write of the window', async () => {
  writes.length = 0
  const ours = { live: [{ id: 'ours' }] }
  const window = createWindow('platform:', [['twitch:2', ours]])
  await window.mirror.loaded
  // The other window's write reached the datastore before this one
  onWrite = () => remoteListener('upsert', { docs: [{ _id: 'platform:twitch:2', live: [{ id: 'theirs' }] }], removed: [] })
  try {
    assert.equal(await window.save(), true)
  } finally {
    onWrite = () => {}
  }
  assert.equal(window.state.get('twitch:2'), ours)
  // And the window's state is what it wrote
  assert.equal(await window.save(), true)
  assert.equal(writes.length, 1)
})

test('a mirror its window has not loaded ignores other windows\' changes until it loads', async () => {
  // The window loaded the platform feeds but not RSS, so a save of a partly
  // applied RSS state would remove the feeds that state lacks.
  const platform = createWindow('platform:', [])
  await platform.mirror.loaded
  const rss = createWindow('rss:', [])
  remoteListener('upsert', { docs: [{ _id: 'rss:https://refreshed.example.test/feed', items: [] }], removed: [] })
  assert.deepEqual(rss.changes, [])

  await rss.mirror.loaded
  remoteListener('upsert', { docs: [{ _id: 'rss:https://later.example.test/feed', items: [] }], removed: [] })
  assert.deepEqual(rss.changes.map(change => [...change.keys()]), [['https://later.example.test/feed']])
})

test('the cache that earlier versions kept in the local storage stays there until the datastore has it', async () => {
  const storage = new Map([['legacyItems', JSON.stringify([{ id: 'a' }])]])
  globalThis.localStorage = { getItem: key => storage.get(key) ?? null, removeItem: key => storage.delete(key) }
  const migrations = []
  const start = async () => {
    const window = createWindow('legacy:', [])
    await loadMigratedFeedCache(window.mirror, {
      localStorageKeys: ['legacyItems', 'legacyHistory'],
      toDocuments: (items, history) => {
        migrations.push([items, history])
        return new Map(items.map(item => [item.id, { items: [item] }]))
      },
      apply: (documents) => {
        for (const [key, document] of documents) window.state.set(key, document)
      },
      save: window.save
    })
    // The migrated items save in the background
    await new Promise(resolve => setImmediate(resolve))
    return window
  }

  const originalError = console.error
  console.error = () => {}
  try {
    writes.length = 0
    failingWrites = 1
    assert.deepEqual([...(await start()).state.keys()], ['a'])
    assert.equal(storage.has('legacyItems'), true)

    // The next start migrates them again, and removes them once they are written
    assert.deepEqual([...(await start()).state.keys()], ['a'])
    assert.equal(storage.size, 0)
    assert.deepEqual(writes.map(change => change.docs.map(doc => doc._id)), [['legacy:a'], ['legacy:a']])
  } finally {
    console.error = originalError
    delete globalThis.localStorage
  }

  // Later starts take the stored items
  assert.deepEqual((await start()).state.get('a'), { items: [{ id: 'a' }] })
  assert.deepEqual(migrations, [[[{ id: 'a' }], undefined], [[{ id: 'a' }], undefined]])
})

test('an unreadable cache of earlier versions is reported and removed', async () => {
  const storage = new Map([['brokenItems', '{']])
  globalThis.localStorage = { getItem: key => storage.get(key) ?? null, removeItem: key => storage.delete(key) }
  const errors = []
  const originalError = console.error
  console.error = (...args) => errors.push(args)
  try {
    const window = createWindow('broken:', [])
    await loadMigratedFeedCache(window.mirror, {
      localStorageKeys: ['brokenItems'],
      toDocuments: () => assert.fail('nothing to parse'),
      apply: documents => assert.equal(documents.size, 0),
      save: window.save
    })
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(storage.size, 0)
    assert.equal(errors.length, 1)
    assert.ok(errors[0][1] instanceof SyntaxError)
  } finally {
    console.error = originalError
    delete globalThis.localStorage
  }
})
