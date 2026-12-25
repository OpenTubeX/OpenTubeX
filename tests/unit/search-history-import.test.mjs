import assert from 'node:assert/strict'
import test from 'node:test'
import { createStore } from 'vuex'
import { loadDatastoreHandlers } from '../helpers/datastore-handlers.mjs'
import { loadModule } from '../helpers/load-module.mjs'
import { createUnifiedBackup, readUnifiedBackup } from '../../src/renderer/helpers/unifiedBackup.js'

test('a search history import keeps searches saved meanwhile, and a failed one keeps the saved history', async (t) => {
  const { db, SearchHistory } = await loadDatastoreHandlers(t)
  const saved = { _id: 'saved', query: 'saved', lastUpdatedAt: 1 }
  await db.searchHistory.insertAsync(saved)

  const replaceAll = db.searchHistory.replaceAllAsync.bind(db.searchHistory)
  db.searchHistory.replaceAllAsync = async () => { throw new Error('disk full') }
  await assert.rejects(SearchHistory.mergeImported([{ query: 'imported', lastUpdatedAt: 2 }]), /disk full/)
  assert.deepEqual(await SearchHistory.find(), [saved])
  db.searchHistory.replaceAllAsync = replaceAll

  // A search made in another window while the import runs is kept
  await Promise.all([
    SearchHistory.mergeImported([{ query: 'imported', lastUpdatedAt: 2 }]),
    SearchHistory.upsert({ _id: 'meanwhile', query: 'meanwhile', lastUpdatedAt: 3 }),
  ])
  assert.deepEqual((await SearchHistory.find()).map(entry => entry.query), ['meanwhile', 'imported', 'saved'])
})

test('search history retention removes only searches last used before the cutoff', async (t) => {
  const { db, SearchHistory } = await loadDatastoreHandlers(t)
  const legacy = { _id: 'legacy', query: 'legacy' }
  await db.searchHistory.insertAsync([
    { _id: 'old', query: 'old', lastUpdatedAt: 1 },
    { _id: 'cutoff', query: 'cutoff', lastUpdatedAt: 10 },
    { _id: 'recent', query: 'recent', lastUpdatedAt: 20 },
    legacy,
  ])

  const remaining = await SearchHistory.deleteOlderThan(10)
  assert.deepEqual(remaining.map(entry => entry._id), ['recent', 'cutoff', 'legacy'])
  assert.deepEqual(await SearchHistory.find(), remaining)
  assert.equal(await SearchHistory.deleteOlderThan(10), null)
})

test('a link keeps its title when it is saved again and when a backup restores it', async (t) => {
  const { SearchHistory } = await loadDatastoreHandlers(t)
  const link = { query: 'https://youtu.be/abcdefghijk', lastUpdatedAt: 1, linkType: 'video', title: 'Old Title' }

  const saved = await SearchHistory.upsert(link)
  const renamed = await SearchHistory.upsert({ ...link, lastUpdatedAt: 2, title: 'New Title' })
  assert.equal(renamed._id, saved._id)
  assert.deepEqual(await SearchHistory.find(), [renamed])
  assert.equal(renamed.title, 'New Title')

  const backup = await readUnifiedBackup(createUnifiedBackup({ searchHistory: await SearchHistory.find() }))
  await SearchHistory.deleteAll()
  await SearchHistory.upsert({ query: 'daily news', lastUpdatedAt: Date.now() })
  await SearchHistory.mergeImported(backup.data.searchHistory)
  assert.deepEqual((await SearchHistory.find()).map(({ query, linkType, title }) => ({ query, linkType, title })), [
    { query: 'daily news', linkType: undefined, title: undefined },
    { query: link.query, linkType: 'video', title: 'New Title' },
  ])
})

test('a delayed link save stays in date order, and one the datastore drops after a clear stays out of the list', async () => {
  const DBSearchHistoryHandlers = { upsert: async entry => entry.query === 'dropped' ? null : entry }
  const searchHistory = (await loadModule('src/renderer/store/modules/search-history.js', { DBSearchHistoryHandlers })).default
  const store = createStore({ modules: { searchHistory } })

  await store.dispatch('updateSearchHistoryEntry', { query: 'newer search', lastUpdatedAt: 2 })
  await store.dispatch('updateSearchHistoryEntry', { query: 'https://youtu.be/older', lastUpdatedAt: 1, linkType: 'video', title: 'Older' })
  await store.dispatch('updateSearchHistoryEntry', { query: 'dropped', lastUpdatedAt: 3 })
  assert.deepEqual(store.getters.getSearchHistoryEntries.map(entry => entry.query), ['newer search', 'https://youtu.be/older'])
})

test('removals and clears made while search history sync is off reach an account that holds the searches', async () => {
  const marked = []
  let synced = false
  const searchHistory = (await loadModule('src/renderer/store/modules/search-history.js', {
    DBSearchHistoryHandlers: { upsert: async entry => entry, delete: async () => {}, deleteAll: async () => {} },
    getDataScope: () => null,
    withDataScope: (scope, run) => run(),
    searchHistoryMarksScope: () => 'account',
    searchHistorySyncMarks: { remove: async (scope, key) => marked.push(['remove', key]), clear: async () => marked.push(['clear']), hasSynced: () => synced },
  })).default
  const settings = { namespaced: false, state: { syncServerEnabled: true, syncServerToken: 'token', syncServerSyncSearchHistory: false } }
  const store = createStore({ modules: { searchHistory, settings } })

  const removeAndClear = async () => {
    await store.dispatch('updateSearchHistoryEntry', { query: 'cats', lastUpdatedAt: 1 })
    await store.dispatch('removeSearchHistoryEntry', store.getters.getSearchHistoryEntries[0]._id)
    await store.dispatch('removeAllSearchHistoryEntries')
  }
  // No removed query stays behind for an account that never received the searches.
  await removeAndClear()
  assert.deepEqual(marked, [])
  synced = true
  await removeAndClear()
  assert.deepEqual(marked.map(([type]) => type), ['remove', 'clear'])
})

test('a link save that finishes late neither outlives a clear or removal nor rolls back a newer save', async (t) => {
  const { SearchHistory } = await loadDatastoreHandlers(t)
  const link = { query: 'https://youtu.be/abc', linkType: 'video' }

  // A second paste of the link loaded its title; the first one's title request failed and finished last.
  await SearchHistory.upsert({ ...link, lastUpdatedAt: 2, title: 'Title' })
  await SearchHistory.upsert({ ...link, lastUpdatedAt: 1 })
  const [saved] = await SearchHistory.find()
  assert.deepEqual({ lastUpdatedAt: saved.lastUpdatedAt, title: saved.title }, { lastUpdatedAt: 2, title: 'Title' })

  // Removing the entry drops a save of it made before the removal, even one queued behind the delete, but no other search.
  const madeBeforeRemoval = Date.now() - 1
  const removed = SearchHistory.delete(saved._id)
  assert.equal(await SearchHistory.upsert({ ...link, lastUpdatedAt: madeBeforeRemoval }), null)
  assert.notEqual(await SearchHistory.upsert({ query: 'other search', lastUpdatedAt: madeBeforeRemoval }), null)
  await removed
  assert.deepEqual((await SearchHistory.find()).map(({ query }) => query), ['other search'])

  // Clearing in any window drops every save made before the clear.
  const madeBeforeClear = Date.now() - 1
  const cleared = SearchHistory.deleteAll()
  assert.equal(await SearchHistory.upsert({ ...link, lastUpdatedAt: madeBeforeClear, title: 'Title' }), null)
  assert.equal(await SearchHistory.upsert({ query: 'other search', lastUpdatedAt: madeBeforeClear }), null)
  await cleared
  assert.deepEqual(await SearchHistory.find(), [])
  assert.notEqual(await SearchHistory.upsert({ ...link, lastUpdatedAt: Date.now() + 1, title: 'Title' }), null)
  assert.equal((await SearchHistory.find()).length, 1)
})
