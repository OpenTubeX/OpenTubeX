import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { compileFunction } from 'node:vm'
import { isProxy, toRaw } from 'vue'
import { createStore } from 'vuex'
import { getContinueWatchingCandidates } from '../../src/renderer/helpers/homeSections.js'
import { canMarkHistoryEntryAsWatched, compareHistoryRecordsNewestFirst, getRetentionCutoff, migrateLegacyHistoryRecord } from '../../src/history.js'
import { readLegacyExternalMediaPositions, removeLegacyExternalMediaPositions } from '../../src/renderer/helpers/externalMediaHistory.js'

const source = (await readFile(new URL('../../src/renderer/store/modules/history.js', import.meta.url), 'utf8'))
  .replace(/^import[\s\S]*? from ['"][^'"]+['"]\n/gm, '')
  .replace('export default ', 'return ')

function fixture(DBHistoryHandlers = {}, rootGetters = {}) {
  const dependencies = {
    getContinueWatchingCandidates, canMarkHistoryEntryAsWatched, compareHistoryRecordsNewestFirst, getRetentionCutoff, migrateLegacyHistoryRecord, toRaw, DBHistoryHandlers, readLegacyExternalMediaPositions, removeLegacyExternalMediaPositions, getDataScope: () => null,
  }
  const history = compileFunction(source, Object.keys(dependencies))(...Object.values(dependencies))
  return createStore({ modules: { history }, getters: rootGetters })
}

const video = (videoId, watchProgress = 10) => ({ videoId, watchProgress, lengthSeconds: 100, timeWatched: 1000 })

test('the shared Home shelf stays cached and updates after progress, status and structural mutations', () => {
  const store = fixture()
  const entries = [video('partial'), video('unstarted', 0)]
  store.commit('setHistoryCacheSorted', entries)
  store.commit('setHistoryCacheById', Object.fromEntries(entries.map(entry => [entry.videoId, entry])))
  const selected = () => store.getters.getContinueWatchingHistory()
  const ids = () => selected().map(entry => entry.videoId)
  assert.deepEqual(ids(), ['partial'])
  assert.equal(selected(), selected())
  store.commit('updateRecordWatchProgressInHistoryCache', { videoId: 'unstarted', watchProgress: 5 })
  assert.deepEqual(ids(), ['partial', 'unstarted'])
  store.commit('upsertToHistoryCache', { ...entries[0], isWatched: true })
  assert.deepEqual(ids(), ['unstarted'])
  store.commit('applyHistorySyncChanges', { insertions: [video('synced')], updates: [], deletions: ['unstarted'] })
  assert.deepEqual(ids(), ['synced'])
  store.commit('removeFromHistoryCacheById', 'synced')
  assert.deepEqual(ids(), [])
  store.commit('setHistoryCacheSorted', [video('replacement')])
  assert.deepEqual(ids(), ['replacement'])
})

test('playback saves leave the history entries revision unchanged', () => {
  const store = fixture()
  const entries = [video('first'), video('second')]
  store.commit('setHistoryCacheSorted', entries)
  store.commit('setHistoryCacheById', Object.fromEntries(entries.map(entry => [entry.videoId, entry])))
  const revision = () => store.getters.getHistoryEntriesRevision
  const entriesRevision = revision()
  assert.equal(entriesRevision, store.state.history.historyEntriesRevision)
  store.commit('updateRecordWatchProgressInHistoryCache', { videoId: 'first', watchProgress: 50 })
  store.commit('updateRecordLastViewedPlaylistIdInHistoryCache', { videoId: 'first', lastViewedPlaylistId: 'playlist' })
  assert.equal(revision(), entriesRevision)
  store.commit('upsertToHistoryCache', { ...entries[1], isWatched: true })
  assert.equal(revision(), entriesRevision + 1)
})

test('a newer watch time for the newest entry updates it in place', () => {
  const store = fixture()
  const entries = [video('newest'), video('older')]
  store.commit('setHistoryCacheSorted', entries)
  store.commit('setHistoryCacheById', Object.fromEntries(entries.map(entry => [entry.videoId, entry])))
  const sorted = toRaw(store.state.history.historyCacheSorted)
  store.commit('upsertToHistoryCache', { ...entries[0], timeWatched: 2000 })
  assert.equal(toRaw(store.state.history.historyCacheSorted), sorted)
  assert.deepEqual(sorted.map(entry => [entry.videoId, entry.timeWatched]), [['newest', 2000], ['older', 1000]])
  store.commit('upsertToHistoryCache', { ...entries[1], timeWatched: 3000 })
  assert.deepEqual(toRaw(store.state.history.historyCacheSorted).map(entry => entry.videoId), ['older', 'newest'])
})

test('removals publish a plain history list without rewriting the previous one', () => {
  const store = fixture()
  const entries = Array.from({ length: 1000 }, (_, index) => video(`video-${index}`))
  store.commit('setHistoryCacheSorted', entries)
  store.commit('setHistoryCacheById', Object.fromEntries(entries.map(entry => [entry.videoId, entry])))
  const sorted = () => toRaw(store.state.history.historyCacheSorted)

  store.commit('removeFromHistoryCacheById', 'video-0')
  // Splicing through the proxy would have shifted every remaining index.
  assert.equal(entries.length, 1000)
  assert.equal(sorted().length, 999)
  assert.equal(sorted()[0].videoId, 'video-1')
  assert.equal(store.state.history.historyCacheById['video-0'], undefined)

  store.commit('removeMultipleFromHistoryCache', ['video-1', 'video-999'])
  assert.deepEqual([sorted().length, sorted()[0].videoId, sorted().at(-1).videoId], [997, 'video-2', 'video-998'])
  assert.equal(sorted().filter(isProxy).length, 0)
  assert.equal(store.state.history.historyCacheById['video-999'], undefined)
})

test('retention cleanup reads the datastore and changes the cache only when entries expired', async t => {
  const day = 24 * 60 * 60 * 1000
  t.mock.method(Date, 'now', () => 100 * day)
  const calls = []
  let deleted = []
  const store = fixture({ deleteOlderThan: async cutoff => { calls.push(cutoff); return deleted } })
  const entries = [{ ...video('recent'), timeWatched: 99 * day }, { videoId: 'progress-only', watchProgress: 5 }]
  store.commit('setHistoryCacheSorted', entries)
  store.commit('setHistoryCacheById', Object.fromEntries(entries.map(entry => [entry.videoId, entry])))
  const revision = () => store.state.history.historyEntriesRevision
  const before = revision()

  assert.equal(await store.dispatch('removeHistoryOlderThan', 30), 0)
  assert.deepEqual([calls.length, revision()], [0, before])

  // An expired entry that is still playing in another window is kept.
  store.commit('upsertToHistoryCache', { ...video('expired'), timeWatched: 60 * day })
  const afterInsert = revision()
  assert.equal(await store.dispatch('removeHistoryOlderThan', 30), 0)
  assert.deepEqual([calls, revision()], [[70 * day], afterInsert])

  deleted = ['expired']
  assert.equal(await store.dispatch('removeHistoryOlderThan', 30), 1)
  assert.equal(calls.length, 2)
  assert.deepEqual(toRaw(store.state.history.historyCacheSorted).map(entry => entry.videoId), ['recent', 'progress-only'])
})

test('loading history with retention deletes only when the loaded entries contain expired ones', async t => {
  const day = 24 * 60 * 60 * 1000
  t.mock.method(Date, 'now', () => 100 * day)
  let records = [{ ...video('recent'), timeWatched: 99 * day }]
  const calls = []
  const store = fixture({
    find: async () => records,
    deleteOlderThan: async cutoff => {
      calls.push(cutoff)
      records = records.filter(record => record.videoId !== 'expired')
      return ['expired']
    },
  }, { getHistoryRetentionDays: () => 30 })

  await store.dispatch('grabHistory')
  assert.deepEqual([calls.length, toRaw(store.state.history.historyCacheSorted).length], [0, 1])

  records = [...records, { ...video('expired'), timeWatched: 60 * day }, { ...video('playing'), timeWatched: 60 * day }]
  await store.dispatch('grabHistory')
  assert.deepEqual(calls, [70 * day])
  assert.deepEqual(toRaw(store.state.history.historyCacheSorted).map(entry => entry.videoId), ['recent', 'playing'])
  assert.deepEqual(Object.keys(store.state.history.historyCacheById), ['recent', 'playing'])
})

test('loading history drops an expired entry that another window deleted meanwhile', async t => {
  const day = 24 * 60 * 60 * 1000
  t.mock.method(Date, 'now', () => 100 * day)
  let records = [{ ...video('recent'), timeWatched: 99 * day }, { ...video('expired'), timeWatched: 60 * day }]
  const store = fixture({
    find: async () => records,
    // The other window's cleanup ran between this window's read and its own
    deleteOlderThan: async () => {
      records = records.filter(record => record.videoId !== 'expired')
      return []
    },
  }, { getHistoryRetentionDays: () => 30 })

  await store.dispatch('grabHistory')
  assert.deepEqual(toRaw(store.state.history.historyCacheSorted).map(entry => entry.videoId), ['recent'])
  assert.deepEqual(Object.keys(store.state.history.historyCacheById), ['recent'])
})

test('loading history keeps an entry another window added during the retention cleanup', async t => {
  const day = 24 * 60 * 60 * 1000
  t.mock.method(Date, 'now', () => 100 * day)
  let stored = [{ ...video('expired'), timeWatched: 60 * day }]
  const store = fixture({
    find: async () => stored,
    deleteOlderThan: async () => {
      // Another window saves a new entry while this cleanup runs.
      stored = [{ ...video('added'), timeWatched: 99 * day }]
      return ['expired']
    },
  }, { getHistoryRetentionDays: () => 30 })

  await store.dispatch('grabHistory')
  assert.deepEqual(toRaw(store.state.history.historyCacheSorted).map(entry => entry.videoId), ['added'])
})

test('history sorting puts progress-only records without a watch time last', async () => {
  const progressOnly = { videoId: 'progress-only', watchProgress: 5 }
  const older = { ...video('older'), timeWatched: 1 }
  const newer = { ...video('newer'), timeWatched: 3 }
  let saved = null
  const store = fixture({ overwrite: async records => { saved = records.map(record => record.videoId) } })
  const order = () => store.state.history.historyCacheSorted.map(record => record.videoId)

  assert.equal(await store.dispatch('overwriteHistory', new Map([progressOnly, older, newer].map(record => [record.videoId, record]))), true)
  assert.deepEqual(saved, ['newer', 'older', 'progress-only'])
  assert.deepEqual(order(), ['newer', 'older', 'progress-only'])

  store.commit('setHistoryCacheSorted', [progressOnly, older])
  store.commit('applyHistorySyncChanges', { insertions: [newer], updates: [], deletions: [] })
  assert.deepEqual(order(), ['newer', 'older', 'progress-only'])
})

test('writes during the deferred history load keep the stored record and survive the load', async () => {
  const stored = new Map([['watched', { ...video('watched', 50), isWatched: true, lastViewedPlaylistId: 'playlist' }]])
  let finishRead
  const writes = []
  const store = fixture({
    findByVideoIds: async ids => ids.filter(id => stored.has(id)).map(id => structuredClone(stored.get(id))),
    // Reads the records as they were when the read started
    find: () => {
      const snapshot = [...stored.values()].map(record => structuredClone(record))
      return new Promise(resolve => { finishRead = () => resolve(snapshot) })
    },
    updateSubscriptionState: async ({ records }) => {
      writes.push(records)
      for (const record of records) stored.set(record.videoId, structuredClone(record))
      return { records, seenVideos: null }
    },
  })
  store.commit('setHistoryDeferred', true)
  const load = store.dispatch('ensureHistoryLoaded')

  // A page builds its record from the stored one before the full history arrives.
  await store.dispatch('ensureHistoryEntries', ['watched'])
  const entry = store.getters.getHistoryCacheById.watched
  assert.equal(entry.watchProgress, 50)
  const write = store.dispatch('updateHistory', { ...entry, watchProgress: 70 })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(writes, [], 'writes wait for the load, which would replace their commit')

  finishRead()
  await Promise.all([load, write])
  assert.equal(writes.length, 1)
  assert.equal(writes[0][0].lastViewedPlaylistId, 'playlist')
  assert.equal(writes[0][0].isWatched, true)
  const shown = store.getters.getHistoryCacheById.watched
  assert.equal(shown.watchProgress, 70)
  assert.deepEqual(toRaw(store.state.history.historyCacheSorted).map(record => record.watchProgress), [70])
  assert.equal(store.state.history.historyDeferred, false)
})

test('a failed deferred history read stops writes until a later read succeeds', async () => {
  let failRead = true
  const writes = []
  const store = fixture({
    find: async () => {
      if (failRead) throw new Error('read failed')
      return [video('stored', 40)]
    },
    updateWatchProgress: async (videoId, watchProgress) => { writes.push([videoId, watchProgress]) },
  })
  store.commit('setHistoryDeferred', true)
  const originalError = console.error
  console.error = () => {}
  try {
    // Syncs and writes would otherwise treat the unread records as deleted.
    await assert.rejects(store.dispatch('ensureHistoryLoaded'))
    await store.dispatch('updateWatchProgress', { videoId: 'stored', watchProgress: 60 })
  } finally {
    console.error = originalError
  }
  assert.deepEqual(writes, [])
  assert.equal(store.state.history.historyDeferred, true)

  failRead = false
  assert.equal(await store.dispatch('ensureHistoryLoaded'), true)
  await store.dispatch('updateWatchProgress', { videoId: 'stored', watchProgress: 60 })
  assert.deepEqual(writes, [['stored', 60]])
  assert.equal(store.getters.getHistoryCacheById.stored.watchProgress, 60)
})

test('a watched mark built before the deferred history load keeps progress another window saved meanwhile', async () => {
  const stored = new Map([['a', video('a', 15)], ['b', video('b', 15)], ['c', video('c', 100)]])
  let finishRead
  const writes = new Map()
  const store = fixture({
    findByVideoIds: async ids => ids.filter(id => stored.has(id)).map(id => structuredClone(stored.get(id))),
    find: () => new Promise(resolve => {
      finishRead = () => resolve([...stored.values()].map(record => structuredClone(record)))
    }),
    updateSubscriptionState: async ({ records }) => {
      for (const record of records) {
        writes.set(record.videoId, record)
        stored.set(record.videoId, structuredClone(record))
      }
      return { records, seenVideos: null }
    },
  })
  store.commit('setHistoryDeferred', true)
  await store.dispatch('ensureHistoryEntries', ['a', 'b', 'c'])
  const { a, b, c } = store.getters.getHistoryCacheById
  const marked = store.dispatch('updateHistory', { ...a, isWatched: true })
  const fullyWatched = store.dispatch('updateHistory', { ...b, isWatched: true, watchProgress: 100 })
  // Already at its length when the mark was built
  const fullyWatchedAgain = store.dispatch('updateHistory', {
    record: { ...c, isWatched: true, watchProgress: 100 },
    explicitFields: ['watchProgress'],
  })
  // Another window saves progress before the full read takes its snapshot
  for (const id of ['a', 'b', 'c']) stored.set(id, { ...stored.get(id), watchProgress: 70 })
  store.dispatch('ensureHistoryLoaded')
  await new Promise(resolve => setImmediate(resolve))
  finishRead()
  assert.equal(await marked, true)
  assert.equal(await fullyWatched, true)
  assert.equal(await fullyWatchedAgain, true)

  assert.equal(writes.get('a').isWatched, true)
  assert.equal(writes.get('a').watchProgress, 70, 'the mark keeps the saved progress')
  assert.equal(writes.get('b').watchProgress, 100, 'marking fully watched still sets the progress')
  assert.equal(writes.get('c').watchProgress, 100, 'marking fully watched sets the progress it already had')
})

test('sync changes replace records in place and place only those with a new watch time', () => {
  const store = fixture()
  const entries = [{ ...video('a'), timeWatched: 5 }, { ...video('b'), timeWatched: 4 }, { ...video('tie'), timeWatched: 4 }, { ...video('c'), timeWatched: 2 }]
  store.commit('setHistoryCacheSorted', entries)
  store.commit('setHistoryCacheById', Object.fromEntries(entries.map(entry => [entry.videoId, entry])))
  const order = () => toRaw(store.state.history.historyCacheSorted).map(record => record.videoId)

  // A metadata change keeps the place among records watched at the same time
  const renamed = { ...entries[1], title: 'Renamed' }
  store.commit('applyHistorySyncChanges', { insertions: [], updates: [renamed], deletions: [] })
  assert.deepEqual(order(), ['a', 'b', 'tie', 'c'])
  assert.equal(toRaw(store.state.history.historyCacheSorted)[1], renamed)

  // Watched again, older, new and deleted records
  store.commit('applyHistorySyncChanges', {
    insertions: [{ ...video('new'), timeWatched: 3 }, { ...video('newest'), timeWatched: 9 }],
    updates: [{ ...entries[3], timeWatched: 6 }, { ...entries[0], timeWatched: 1 }],
    deletions: ['tie'],
  })
  assert.deepEqual(order(), ['newest', 'c', 'b', 'new', 'a'])
  assert.equal(store.state.history.historyCacheById.tie, undefined)
  assert.equal(store.state.history.historyCacheById.c.timeWatched, 6)
})

test('progress saves that keep a record on the Home shelf leave its selection cached', () => {
  const store = fixture()
  const entries = [video('partial'), video('other')]
  store.commit('setHistoryCacheSorted', entries)
  store.commit('setHistoryCacheById', Object.fromEntries(entries.map(entry => [entry.videoId, entry])))
  const shelf = store.getters.getContinueWatchingHistory()
  const { continueWatchingRevision, continueWatchingProgressRevision } = store.state.history
  store.commit('updateRecordWatchProgressInHistoryCache', { videoId: 'partial', watchProgress: 20 })
  assert.equal(store.state.history.continueWatchingRevision, continueWatchingRevision)
  assert.equal(store.state.history.continueWatchingProgressRevision, continueWatchingProgressRevision + 1)
  assert.equal(store.getters.getContinueWatchingHistory(), shelf)
  assert.equal(shelf[0].watchProgress, 20)
  // Finishing the video takes it off the shelf
  store.commit('updateRecordWatchProgressInHistoryCache', { videoId: 'partial', watchProgress: 100 })
  assert.deepEqual(store.getters.getContinueWatchingHistory().map(entry => entry.videoId), ['other'])
})
