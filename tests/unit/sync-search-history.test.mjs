import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import { createDesktopDatastore } from '../../src/datastores/sqliteNode.js'
import {
  getSearchHistoryEntryKey,
  getSearchHistoryEntryKeyFromEntry,
  mergeSearchHistoryEntries,
  normalizeSearchHistoryEntry,
  resolveSearchHistoryEntry,
  sortSearchHistoryByLastUpdatedAt,
} from '../../src/search-history.js'
import { createSerialQueue } from '../../src/serialQueue.js'
import * as backupReaders from '../../src/datastores/backupReaders.js'
import { createSearchHistorySyncMarks, mergeSearchHistorySync, syncSearchHistory } from '../../src/renderer/helpers/sync-search-history.js'

const source = await readFile(new URL('../../src/datastores/handlers/base.js', import.meta.url), 'utf8')

function createSearchHistory(t) {
  const db = { searchHistory: createDesktopDatastore(':memory:') }
  t.after(() => db.searchHistory.driver.close())
  return vm.runInNewContext(
    source.slice(source.indexOf('class SearchHistory {'), source.indexOf('\nclass SubscriptionCache {')) + '\nSearchHistory',
    { db, createSerialQueue, ...backupReaders, getSearchHistoryEntryKeyFromEntry, normalizeSearchHistoryEntry, mergeSearchHistoryEntries, resolveSearchHistoryEntry, sortSearchHistoryByLastUpdatedAt }
  )
}

function memoryStorage() {
  const values = new Map()
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  }
}

/** A device with its own datastore and removal marks, syncing with `server` */
function createDevice(t, server) {
  const handlers = createSearchHistory(t)
  const marks = createSearchHistorySyncMarks(memoryStorage())
  const client = {
    getSearchHistory: async () => structuredClone(server.searchHistory),
    putSearchHistory: async value => { server.searchHistory = structuredClone(value); server.uploads++ },
  }
  const store = {
    dispatch: async (type, { scope, ...merge }) => {
      assert.equal(type, 'applySyncedSearchHistory')
      assert.equal(scope, null)
      await handlers.mergeSynced(merge)
    }
  }
  return {
    handlers,
    marks,
    async sync(cutoff = null) {
      const { sent } = await syncSearchHistory(client, store, { dataScope: null, marksScope: null, cutoff, marks, handlers })
      // The upload succeeded, see `persistUploaded`
      await marks.forget(null, sent)
    },
    async queries() {
      return (await handlers.find()).map(entry => entry.query)
    },
  }
}

const key = (query, searchSettings) => getSearchHistoryEntryKey(query, searchSettings)

test('merging keeps the newest use of each search unless a later removal, clear, or the retention hides it', () => {
  const filtered = { type: 'video' }
  const merged = mergeSearchHistorySync([
    {
      entries: [
        { query: 'cats', lastUpdatedAt: 10 },
        { query: 'cats', searchSettings: filtered, lastUpdatedAt: 20 },
        { query: 'removed', lastUpdatedAt: 30 },
        { query: 'searched again', lastUpdatedAt: 50 },
      ],
      removals: [{ key: key('removed'), at: 40 }],
      clearedAt: 0,
    },
    {
      entries: [
        { query: 'cats', lastUpdatedAt: 60 },
        { query: 'cleared', lastUpdatedAt: 4 },
        { query: 'expired', lastUpdatedAt: 6 },
        { query: 'not a search', lastUpdatedAt: 'yesterday' },
      ],
      removals: [{ key: key('searched again'), at: 45 }, { key: key('old removal'), at: 7 }],
      clearedAt: 5,
    },
  ], 8)

  // Filters keep searches apart, and a search made again after its removal stays.
  assert.deepEqual(merged.entries.map(({ query, searchSettings, lastUpdatedAt }) => [query, searchSettings.type, lastUpdatedAt]), [
    ['cats', 'all', 60],
    ['searched again', 'all', 50],
    ['cats', 'video', 20],
  ])
  // Removals the clear or the retention covers hide nothing anymore.
  assert.deepEqual(merged.removals, [{ key: key('removed'), at: 40 }, { key: key('searched again'), at: 45 }].sort((a, b) => a.key < b.key ? -1 : 1))
  assert.equal(merged.clearedAt, 5)
  assert.ok(merged.entries.every(entry => !('_id' in entry)))
})

test('devices that hold different copies of the same use merge them alike', () => {
  const link = { query: 'https://youtu.be/abcdefghijk', linkType: 'video', lastUpdatedAt: 5 }
  const phone = { entries: [{ ...link, title: 'Phone title' }, { query: 'b', lastUpdatedAt: 1 }, { query: 'a', lastUpdatedAt: 1 }] }
  const laptop = { entries: [{ ...link, title: 'Laptop title' }, { ...link }, { lastUpdatedAt: 1, query: 'a' }] }
  assert.deepEqual(mergeSearchHistorySync([phone, laptop]), mergeSearchHistorySync([laptop, phone]))
  assert.equal(mergeSearchHistorySync([{ entries: [link] }, phone]).entries[0].title, 'Phone title')
})

test('removal marks stay until a sync uploaded them, and ones made meanwhile stay too', async () => {
  const marks = createSearchHistorySyncMarks(memoryStorage())
  await marks.remove('profile', key('first'), 10)
  await marks.remove(null, key('shared'), 10)
  const sent = marks.read('profile')
  await marks.remove('profile', key('second'), 20)
  await marks.remove('profile', key('first'), 30)
  await marks.forget('profile', sent)
  assert.deepEqual(marks.read('profile'), { removals: [{ key: key('first'), at: 30 }, { key: key('second'), at: 20 }], clearedAt: 0 })
  assert.deepEqual(marks.read(null).removals, [{ key: key('shared'), at: 10 }])

  await marks.clear('profile', 25)
  assert.deepEqual(marks.read('profile'), { removals: [{ key: key('first'), at: 30 }], clearedAt: 25 })
  await marks.forget('profile', marks.read('profile'))
  assert.deepEqual(marks.read('profile'), { removals: [], clearedAt: 0 })
})

test('a window whose mark could not be saved keeps the marks other windows saved meanwhile', async () => {
  const storage = memoryStorage()
  let full = true
  const failing = { ...storage, setItem: (...args) => { if (full) throw new Error('quota'); storage.setItem(...args) } }
  const first = createSearchHistorySyncMarks(failing)
  const second = createSearchHistorySyncMarks(storage)
  await first.remove('scope', key('first'), 10)
  assert.deepEqual(first.read('scope').removals, [{ key: key('first'), at: 10 }], 'the refused mark still counts')
  full = false
  await second.remove('scope', key('second'), 20)
  await first.remove('scope', key('third'), 30)
  assert.deepEqual(second.read('scope').removals.map(removal => removal.at).sort(), [10, 20, 30])
})

test('a scope counts as synced once a sync began to share it, until the device leaves the account', async () => {
  const storage = memoryStorage()
  const marks = createSearchHistorySyncMarks(storage)
  assert.equal(marks.hasSynced('scope'), false)
  // A refused write is saved again by the next sync.
  const setItem = storage.setItem
  storage.setItem = () => { throw new Error('quota') }
  await assert.rejects(marks.markSynced('scope'))
  assert.equal(marks.hasSynced('scope'), true)
  storage.setItem = setItem
  await marks.markSynced('scope')
  assert.equal(createSearchHistorySyncMarks(storage).hasSynced('scope'), true)
  assert.equal(marks.hasSynced('other scope'), false)
  await marks.clearAll()
  assert.equal(createSearchHistorySyncMarks(storage).hasSynced('scope'), false)

  // A removed separate profile's marks go, so a profile restored with its ID starts without them.
  const profileScope = JSON.stringify(['url', 'user', 'profile'])
  await marks.markSynced(profileScope)
  await marks.clear(profileScope, 10)
  await marks.clear(JSON.stringify(['url', 'user', null]), 10)
  // Also when the storage refuses to drop them, until a later write succeeds
  storage.setItem = () => { throw new Error('quota') }
  await marks.forgetDataScope('profile')
  storage.setItem = setItem
  assert.equal(marks.hasSynced(profileScope), false)
  assert.equal(marks.read(profileScope).clearedAt, 0)
  await marks.clear(JSON.stringify(['url', 'user', null]), 20)
  await marks.markSynced(JSON.stringify(['url', 'user', null]))
  const reopened = createSearchHistorySyncMarks(storage)
  assert.equal(reopened.hasSynced(profileScope), false)
  assert.equal(reopened.read(profileScope).clearedAt, 0)
  assert.equal(reopened.read(JSON.stringify(['url', 'user', null])).clearedAt, 20)
})

test('searches, removals, and clears sync between devices without bringing removed searches back', async (t) => {
  const server = { searchHistory: null, uploads: 0 }
  const phone = createDevice(t, server)
  const laptop = createDevice(t, server)
  const now = Date.now()
  // Later than the real removals and clears below, however slowly the test runs
  const later = now + 60 * 60 * 1000

  await phone.handlers.upsert({ query: 'phone search', lastUpdatedAt: now - 3000 })
  await phone.handlers.upsert({ query: 'shared search', lastUpdatedAt: now - 2000 })
  await laptop.handlers.upsert({ query: 'laptop search', lastUpdatedAt: now - 1000 })
  await phone.sync()
  await laptop.sync()
  await phone.sync()
  assert.deepEqual(await phone.queries(), ['laptop search', 'shared search', 'phone search'])
  assert.deepEqual(await laptop.queries(), await phone.queries())

  // The laptop removes a search, which the phone used again meanwhile, and one it did not.
  const [shared] = (await laptop.handlers.find()).filter(entry => entry.query === 'shared search')
  const [phoneSearch] = (await laptop.handlers.find()).filter(entry => entry.query === 'phone search')
  for (const entry of [shared, phoneSearch]) {
    await laptop.marks.remove(null, getSearchHistoryEntryKeyFromEntry(entry), now)
    await laptop.handlers.delete(entry._id)
  }
  await phone.handlers.upsert({ query: 'shared search', lastUpdatedAt: later + 1000 })
  await laptop.sync()
  await phone.sync()
  await laptop.sync()
  assert.deepEqual(await phone.queries(), ['shared search', 'laptop search'])
  assert.deepEqual(await laptop.queries(), await phone.queries())

  // A save that waited for its link's title cannot bring a search removed on another device back.
  assert.equal(await phone.handlers.upsert({ query: 'phone search', lastUpdatedAt: now - 3000 }), null)

  // Clearing on the phone clears the laptop, which keeps a search made after the clear.
  await phone.marks.clear(null, later + 2000)
  await phone.handlers.deleteAll()
  await laptop.handlers.upsert({ query: 'after the clear', lastUpdatedAt: later + 3000 })
  await phone.sync()
  await laptop.sync()
  await phone.sync()
  assert.deepEqual(await phone.queries(), ['after the clear'])
  assert.deepEqual(await laptop.queries(), ['after the clear'])

  // A synced history that changes nothing is not uploaded again.
  const uploads = server.uploads
  await phone.sync()
  await laptop.sync()
  assert.equal(server.uploads, uploads)
})

test('a search removed in another window while a sync merges stays removed', async (t) => {
  const handlers = createSearchHistory(t)
  const now = Date.now()
  const saved = await handlers.upsert({ query: 'removed meanwhile', lastUpdatedAt: now - 1000 })
  // The sync read the history and the marks before the removal.
  const merge = mergeSearchHistorySync([{ entries: await handlers.find() }])
  await handlers.delete(saved._id)
  await handlers.mergeSynced({ ...merge, cutoff: null })
  assert.deepEqual(await handlers.find(), [])
})

test('a title a link save resolves while a sync merges is kept', async (t) => {
  const handlers = createSearchHistory(t)
  const link = { query: 'https://youtu.be/abcdefghijk', linkType: 'video', lastUpdatedAt: Date.now() - 1000 }
  await handlers.upsert(link)
  // The sync read the link before its title arrived.
  const merge = mergeSearchHistorySync([{ entries: await handlers.find() }])
  await handlers.upsert({ ...link, title: 'Resolved title' })
  await handlers.mergeSynced({ ...merge, cutoff: null })
  assert.deepEqual((await handlers.find()).map(entry => entry.title), ['Resolved title'])
})

test('devices with different titles for the same use of a link agree on one', async (t) => {
  const server = { searchHistory: null, uploads: 0 }
  const phone = createDevice(t, server)
  const laptop = createDevice(t, server)
  const link = { query: 'https://youtu.be/abcdefghijk', linkType: 'video', lastUpdatedAt: Date.now() - 1000 }
  await phone.handlers.upsert({ ...link, title: 'Phone title' })
  await laptop.handlers.upsert({ ...link, title: 'Laptop title' })
  await phone.sync()
  await laptop.sync()
  await phone.sync()
  const titles = async device => (await device.handlers.find()).map(entry => entry.title)
  assert.deepEqual(await titles(phone), await titles(laptop))
  assert.deepEqual(await titles(phone), [server.searchHistory.entries[0].title])
})

test('a removal of a search with some filters leaves a pending save with others', async (t) => {
  const handlers = createSearchHistory(t)
  const now = Date.now()
  const week = await handlers.upsert({ query: 'cats', searchSettings: { time: 'week' }, lastUpdatedAt: now - 1000 })
  await handlers.delete(week._id)
  assert.notEqual(await handlers.upsert({ query: 'cats', lastUpdatedAt: now - 1000 }), null)
  assert.equal(await handlers.upsert({ query: 'cats', searchSettings: { time: 'week' }, lastUpdatedAt: now - 1000 }), null)
})

test('the retention period removes expired searches that another device still has', async (t) => {
  const server = { searchHistory: null, uploads: 0 }
  const phone = createDevice(t, server)
  const laptop = createDevice(t, server)
  const now = Date.now()
  await laptop.handlers.upsert({ query: 'old', lastUpdatedAt: now - 10_000 })
  await laptop.handlers.upsert({ query: 'recent', lastUpdatedAt: now - 1000 })
  await laptop.sync()

  await phone.sync(now - 5000)
  assert.deepEqual(await phone.queries(), ['recent'])
  await laptop.sync(now - 5000)
  assert.deepEqual(await laptop.queries(), ['recent'])
  assert.deepEqual(server.searchHistory.entries.map(entry => entry.query), ['recent'])
})

test('searches on other platforms sync between devices, and an older version neither shares them as YouTube searches nor loses them', async t => {
  const server = { searchHistory: { entries: [], removals: [], clearedAt: 0 }, uploads: 0 }
  const phone = createDevice(t, server)
  const laptop = createDevice(t, server)
  const twitch = { platform: 'twitch', type: 'channels' }
  await phone.handlers.upsert({ query: 'chess', lastUpdatedAt: 10 })
  await phone.handlers.upsert({ query: 'chess', lastUpdatedAt: 20, searchSettings: twitch })
  await phone.sync()

  // Older versions read only these, and write the collection without the fields they don't know
  const withoutPlatforms = () => server.searchHistory.entries.map(entry => [entry.query, entry.searchSettings.type, entry.searchSettings.platform])
  assert.deepEqual(withoutPlatforms(), [['chess', 'all', undefined]])
  const { entries, removals, clearedAt } = server.searchHistory
  server.searchHistory = { entries, removals, clearedAt }

  await phone.sync()
  await laptop.sync()
  const platforms = async device => (await device.handlers.find()).map(entry => entry.searchSettings.platform ?? 'youtube')
  assert.deepEqual(await platforms(laptop), ['twitch', 'youtube'])

  // Nothing changed, so nothing uploads
  const { uploads } = server
  await phone.sync()
  assert.equal(server.uploads, uploads)

  // Removing one leaves the other
  await laptop.marks.remove(null, key('chess', twitch), 30)
  await laptop.sync()
  await phone.sync()
  assert.deepEqual(await platforms(phone), ['youtube'])
})
