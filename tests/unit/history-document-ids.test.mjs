import assert from 'node:assert/strict'
import test from 'node:test'
import { loadDatastoreHandlers } from '../helpers/datastore-handlers.mjs'

async function fixture(t) {
  const { db, History } = await loadDatastoreHandlers(t)
  await db.settings.insertAsync({ _id: 'historyWatchedStatusMigrated', value: true })
  return { db, History }
}

const record = (videoId, fields = {}) => ({ videoId, title: videoId, isWatched: false, watchProgress: 0, timeWatched: 1, ...fields })

test('history writes keep the stored document ID when the record carries another one', async t => {
  const { db, History } = await fixture(t)
  const { _id } = await db.history.insertAsync(record('video'))
  const stale = record('video', { _id: 'stale-id', watchProgress: 30, timeWatched: 2 })

  await History.applySyncChanges({ insertions: [], updates: [stale], deletions: [] })
  await History.upsert({ ...stale, watchProgress: 40 })
  const result = await History.updateSubscriptionState({ records: [{ ...stale, watchProgress: 50 }] })

  const stored = await db.history.findAsync({ videoId: 'video' })
  assert.equal(stored.length, 1)
  assert.equal(stored[0]._id, _id)
  assert.equal(stored[0].watchProgress, 50)
  assert.equal(result.records[0]._id, _id)
})

test('sync insertions update a record written locally while the sync was running', async t => {
  const { db, History } = await fixture(t)
  await History.upsert(record('video', { timeWatched: 1 }))

  await History.applySyncChanges({ insertions: [record('video', { timeWatched: 2 }), record('other')], updates: [], deletions: [] })

  const stored = await db.history.findAsync({ videoId: 'video' })
  assert.equal(stored.length, 1)
  assert.equal(stored[0].timeWatched, 2)
  assert.equal(await db.history.countAsync({ videoId: 'other' }), 1)
})

test('sync insertions keep a record watched more recently in another window', async t => {
  const { db, History } = await fixture(t)
  await History.upsert(record('video', { timeWatched: 3, watchProgress: 30 }))

  const skipped = await History.applySyncChanges({ insertions: [record('video', { timeWatched: 2 }), record('other')], updates: [], deletions: [] })

  assert.deepEqual([...skipped], ['video'])
  const stored = await db.history.findAsync({ videoId: 'video' })
  assert.equal(stored.length, 1)
  assert.equal(stored[0].timeWatched, 3)
  assert.equal(stored[0].watchProgress, 30)
})

test('sync insertions replace a progress-only record', async t => {
  const { db, History } = await fixture(t)
  await db.history.insertAsync({ videoId: 'video', watchProgress: 20 })

  const skipped = await History.applySyncChanges({ insertions: [record('video', { timeWatched: 2 })], updates: [], deletions: [] })

  assert.deepEqual([...skipped], [])
  const stored = await db.history.findAsync({ videoId: 'video' })
  assert.equal(stored.length, 1)
  assert.equal(stored[0].timeWatched, 2)
  assert.equal(stored[0].title, 'video')
})

test('progress saved after a removal does not bring the record back', async t => {
  const { db, History } = await fixture(t)
  await History.upsert(record('video'))
  await Promise.all([History.delete('video'), History.updateWatchProgress('video', 20)])
  assert.deepEqual(await db.history.findAsync({}), [])
})

test('a live stream moves to its recording only while its record is there, and unchanged', async t => {
  const { db, History } = await fixture(t)
  const read = { videoId: 'live', timeWatched: 3, watchProgress: 10 }
  const recording = record('recording', { timeWatched: 3, watchProgress: 10 })
  const ids = async () => (await db.history.findAsync({})).map(({ videoId }) => videoId).sort()

  // Cleared meanwhile
  await History.upsert(record('live', read))
  await Promise.all([History.deleteAll(), History.moveLiveStream(read, recording)])
  assert.deepEqual(await ids(), [])

  // Cleared, and the next stream watched meanwhile
  await History.upsert(record('live', { timeWatched: 9 }))
  await History.moveLiveStream(read, recording)
  await History.moveLiveStream(read, recording, 8)
  assert.deepEqual(await ids(), ['live'])

  // The next stream took over the record
  await History.moveLiveStream(read, recording, 9)
  assert.deepEqual(await ids(), ['live', 'recording'])
  await History.deleteAll()

  // Played on meanwhile
  await History.upsert(record('live', read))
  await Promise.all([History.updateWatchProgress('live', 20), History.moveLiveStream(read, recording)])
  assert.deepEqual(await ids(), ['live', 'recording'])

  const changes = await History.moveLiveStream({ ...read, watchProgress: 20 }, { ...recording, watchProgress: 20 })
  assert.deepEqual([...changes.deletions], ['live'])
  assert.deepEqual(await ids(), ['recording'])
  assert.equal((await db.history.findAsync({}))[0].watchProgress, 20)
})

test('playback writes wait for a running sync instead of creating a duplicate', async t => {
  const { db, History } = await fixture(t)
  const findAsync = db.history.findAsync.bind(db.history)
  const lookup = Promise.withResolvers()
  const release = Promise.withResolvers()
  db.history.findAsync = (...args) => {
    lookup.resolve()
    return release.promise.then(() => findAsync(...args))
  }

  const sync = History.applySyncChanges({ insertions: [record('video', { timeWatched: 2 })], updates: [], deletions: [] })
  await lookup.promise
  const playback = History.upsert(record('video', { timeWatched: 3 }))
  const progress = History.updateWatchProgress('video', 20)
  release.resolve()
  await Promise.all([sync, playback, progress])

  db.history.findAsync = findAsync
  const stored = await db.history.findAsync({ videoId: 'video' })
  assert.equal(stored.length, 1)
  assert.equal(stored[0].timeWatched, 3)
  assert.equal(stored[0].watchProgress, 20)
})

test('a sync waits for a history overwrite instead of creating a duplicate', async t => {
  const { db, History } = await fixture(t)
  await History.upsert(record('video'))
  const original = db.history.replaceAllAsync.bind(db.history)
  const removing = Promise.withResolvers()
  const release = Promise.withResolvers()
  db.history.replaceAllAsync = async (...args) => {
    const result = await original(...args)
    removing.resolve()
    await release.promise
    return result
  }

  const overwrite = History.overwrite([record('video', { timeWatched: 2 })])
  await removing.promise
  const sync = History.applySyncChanges({ insertions: [record('video', { timeWatched: 3 })], updates: [], deletions: [] })
  release.resolve()
  await Promise.all([overwrite, sync])

  db.history.replaceAllAsync = original
  const stored = await db.history.findAsync({ videoId: 'video' })
  assert.equal(stored.length, 1)
  assert.equal(stored[0].timeWatched, 3)
})

test('a failed history overwrite keeps the saved history', async t => {
  const { db, History } = await fixture(t)
  await History.upsert(record('saved'))
  // Imported records can carry a repeated document ID or an invalid field name.
  for (const records of [[record('a', { _id: 'same' }), record('b', { _id: 'same' })], [record('a', { 'invalid.field': 1 })]]) {
    await assert.rejects(History.overwrite(records))
  }
  assert.deepEqual((await db.history.findAsync({})).map(entry => entry.videoId), ['saved'])
})

test('loading history removes older duplicates so later writes target the kept record', async t => {
  const { db, History } = await fixture(t)
  await db.history.insertAsync([record('video', { timeWatched: 1 }), record('video', { timeWatched: 3 }), record('other', { timeWatched: 2 })])

  const records = await History.find()
  assert.deepEqual(records.map(entry => [entry.videoId, entry.timeWatched]), [['video', 3], ['other', 2]])
  const stored = await db.history.findAsync({ videoId: 'video' })
  assert.equal(stored.length, 1)
  assert.equal(stored[0]._id, records[0]._id)

  await History.applySyncChanges({ insertions: [], updates: [{ ...records[0], watchProgress: 10 }], deletions: [] })
  assert.equal((await db.history.findOneAsync({ videoId: 'video' })).watchProgress, 10)
})

test('history imports merge with the records saved when they are written', async t => {
  const { db, History } = await fixture(t)
  await db.history.insertAsync([
    record('saved', { lengthSeconds: 600, watchProgress: 321, timeWatched: 30 }),
    // Another window records this watch while the import is parsed
    record('meanwhile', { timeWatched: 40 }),
  ])

  // Takeout lists every watch of a video, newest first
  await History.importRecords([
    record('saved', { title: '', author: 'Channel', isWatched: true, timeWatched: 10 }),
    record('new', { timeWatched: 20 }),
    record('new', { timeWatched: 15 }),
  ], 'takeout')
  const byId = Object.fromEntries((await History.find()).map(saved => [saved.videoId, saved]))
  assert.deepEqual(Object.keys(byId).sort(), ['meanwhile', 'new', 'saved'])
  assert.deepEqual(
    [byId.saved.title, byId.saved.author, byId.saved.lengthSeconds, byId.saved.watchProgress, byId.saved.timeWatched, byId.saved.isWatched],
    ['saved', 'Channel', 600, 321, 30, true]
  )
  assert.equal(byId.new.timeWatched, 20)

  // LibreTube backups have no watch times, so a saved record keeps its own
  // and counts videos without a position as watched, so it keeps the saved progress
  await History.importRecords([record('saved', { title: 'LibreTube', watchProgress: 600, isWatched: true, timeWatched: 99 })], 'undated')
  const libreTube = (await History.find()).find(saved => saved.videoId === 'saved')
  assert.deepEqual([libreTube.title, libreTube.watchProgress, libreTube.timeWatched], ['saved', 321, 30])
  // A record that only saved the position stays unwatched
  await db.history.insertAsync({ videoId: 'position', watchProgress: 60, lengthSeconds: 600 })
  await History.importRecords([record('position', { watchProgress: 600, isWatched: true, timeWatched: 99 })], 'undated')
  const position = (await History.find()).find(saved => saved.videoId === 'position')
  assert.deepEqual([position.watchProgress, position.isWatched], [60, false])

  // Other exports replace the saved record of each imported video
  await History.importRecords([record('saved', { title: 'Imported', timeWatched: 5 })], 'replace')
  const replaced = await History.find()
  assert.deepEqual(replaced.map(saved => saved.videoId).sort(), ['meanwhile', 'new', 'position', 'saved'])
  assert.equal(replaced.find(saved => saved.videoId === 'saved').title, 'Imported')
})
