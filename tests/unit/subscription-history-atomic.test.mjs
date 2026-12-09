import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import Datastore from '@seald-io/nedb'
import { capHistoryDescription, HISTORY_DESCRIPTION_MAX_LENGTH, migrateLegacyHistoryRecord } from '../../src/history.js'
import * as seenVideos from '../../src/subscriptionSeenVideos.js'
import * as seenMarks from '../../src/seenMarks.js'
import { migrateStoredSettings } from '../../src/datastores/settingsMigrations.js'
import * as secretSettings from '../../src/datastores/secretSettings.js'
import { getSecretCipher } from '../../src/datastores/secretCipher.js'
import * as seenMarkSettings from '../../src/subscriptionSeenMarkSettings.js'

const source = await readFile(new URL('../../src/datastores/handlers/base.js', import.meta.url), 'utf8')

async function fixture(marks = []) {
  const db = {
    settings: new Datastore({ inMemoryOnly: true }),
    history: new Datastore({ inMemoryOnly: true }),
  }
  await db.settings.insertAsync({ _id: 'subscriptionSeenVideos', value: JSON.stringify(marks) })
  await db.history.insertAsync({ videoId: 'video', isWatched: false, watchProgress: 12, timeWatched: 1 })
  const errors = []
  const { Settings, History } = vm.runInNewContext(
    source.slice(source.indexOf('class Settings {'), source.indexOf('\nclass WatchStats {')) + '\n({Settings, History})',
    { db, ...seenVideos, ...seenMarks, ...seenMarkSettings, capHistoryDescription, migrateLegacyHistoryRecord, ...secretSettings, getSecretCipher, migrateStoredSettings, console: { error: error => errors.push(error) } }
  )
  return { db, Settings, History, errors }
}

for (const marks of [[], [{ videoId: 'video', seenAt: 1000, unseenAt: 1000 }]]) {
  test(`a queued unseen action wins over delayed watched persistence with ${marks.length} prior marks`, async () => {
    const { db, History } = await fixture(marks)
    const original = db.history.updateAsync.bind(db.history)
    let release
    let entered
    const blocked = new Promise(resolve => { release = resolve })
    const started = new Promise(resolve => { entered = resolve })
    const delay = async updates => {
      if (updates.some(({ update }) => update.isWatched === true)) {
        entered()
        await blocked
      }
    }
    db.history.updateAsync = async (query, update, options) => {
      await delay([{ update }])
      return original(query, update, options)
    }
    // SQLite writes them in batches
    const originalMany = db.history.updateManyAsync?.bind(db.history)
    if (originalMany) {
      db.history.updateManyAsync = async updates => {
        await delay(updates)
        return originalMany(updates)
      }
    }
    const watched = History.updateSubscriptionState({
      records: [{
        videoId: 'video', isWatched: true, watchProgress: 42, timeWatched: 1,
      }]
    })
    await started
    const unseen = History.updateSubscriptionState({ unseenVideo: { videoId: 'video' } })
    // Keep the first write pending while the competing command is submitted.
    await new Promise(resolve => setTimeout(resolve, 20))
    release()
    await Promise.all([watched, unseen])
    const record = await db.history.findOneAsync({ videoId: 'video' })
    assert.equal(record.isWatched, false)
    assert.equal(record.watchProgress, 42)
    assert.equal(record.timeWatched, 1)
    const saved = JSON.parse((await db.settings.findOneAsync({ _id: 'subscriptionSeenVideos' })).value)
    assert.ok(saved[0].unseenAt >= saved[0].seenAt)
  })
}

test('a watched action queued after unseen supersedes it without resetting progress or history order', async () => {
  const { db, History } = await fixture()
  const unseen = History.updateSubscriptionState({ unseenVideo: { videoId: 'video' } })
  const watched = History.updateSubscriptionState({
    records: [{
      videoId: 'video', isWatched: true, watchProgress: 12, timeWatched: 1,
    }]
  })
  const [, result] = await Promise.all([unseen, watched])
  const record = await db.history.findOneAsync({ videoId: 'video' })
  assert.equal(record.isWatched, true)
  assert.equal(record.watchProgress, 12)
  assert.equal(record.timeWatched, 1)
  assert.deepEqual(result.records[0], record)
  const [mark] = result.seenVideos.upserts
  assert.ok(mark.seenAt > mark.unseenAt)
})

test('unseen patches persisted progress instead of replacing a renderer snapshot', async () => {
  const { db, History } = await fixture()
  await db.history.updateAsync({ videoId: 'video' }, { $set: { watchProgress: 99, isWatched: true } })
  const result = await History.updateSubscriptionState({ unseenVideo: { videoId: 'video' } })
  assert.equal(result.records[0].watchProgress, 99)
  assert.equal(result.records[0].timeWatched, 1)
  assert.equal(result.records[0].isWatched, false)
  const absent = await History.updateSubscriptionState({ unseenVideo: { videoId: 'absent' } })
  assert.equal(absent.records.length, 0)
  assert.equal(await db.history.findOneAsync({ videoId: 'absent' }), null)
  assert.ok(absent.seenVideos.upserts.some(mark => mark.videoId === 'absent'))
})

test('bulk watched edits preserve unrelated history and only supersede matching reverse marks', async () => {
  const { db, History } = await fixture([
    { videoId: 'video', seenAt: 1000, unseenAt: 1000 },
    { videoId: 'other', seenAt: 1000, unseenAt: 1000 },
  ])
  await db.history.insertAsync({ videoId: 'other', isWatched: false, watchProgress: 77, timeWatched: 2 })
  const other = await db.history.findOneAsync({ videoId: 'other' })
  const result = await History.updateSubscriptionState({
    records: [{
      videoId: 'video', isWatched: true, watchProgress: 12, timeWatched: 1,
    }]
  })
  assert.equal(result.records.length, 1)
  assert.deepEqual(await db.history.findOneAsync({ videoId: 'other' }), other)
  assert.deepEqual(result.seenVideos.upserts.map(mark => mark.videoId), ['video'])
  assert.deepEqual(result.seenVideos.removals, [])
  const saved = JSON.parse((await db.settings.findOneAsync({ _id: 'subscriptionSeenVideos' })).value)
  const marks = new Map(saved.map(mark => [mark.videoId, mark]))
  assert.ok(marks.get('video').seenAt > marks.get('video').unseenAt)
  assert.equal(marks.get('other').seenAt, marks.get('other').unseenAt)
})

test('ordinary history upserts do not scan history or rewrite seen marks', async () => {
  const { db, History } = await fixture([{ videoId: 'unrelated', seenAt: 1000 }])
  db.history.findAsync = () => { throw new Error('Unexpected history scan') }
  db.history.ensureIndexAsync = () => { throw new Error('Unexpected seen-merge index work') }
  db.settings.updateAsync = () => { throw new Error('Unexpected seen-mark write') }
  for (const isWatched of [false, true]) {
    const result = await History.updateSubscriptionState({
      records: [{
        videoId: 'video', isWatched, watchProgress: 12, timeWatched: 1,
      }]
    })
    assert.equal(result.records[0].isWatched, isWatched)
    assert.equal(result.seenVideos, null)
  }
})

test('a failed status write does not poison the shared queue or publish an unseen marker', async () => {
  const { db, History } = await fixture()
  const original = db.history.updateAsync.bind(db.history)
  db.history.updateAsync = async () => { throw new Error('History persistence failed') }
  await assert.rejects(History.updateSubscriptionState({ unseenVideo: { videoId: 'video' } }), /History persistence failed/)
  assert.equal((await db.settings.findOneAsync({ _id: 'subscriptionSeenVideos' })).value, '[]')
  db.history.updateAsync = original
  const result = await History.updateSubscriptionState({ unseenVideo: { videoId: 'video' } })
  assert.equal(result.records[0].isWatched, false)
  assert.equal(result.seenVideos.upserts[0].videoId, 'video')
})

for (const unseen of [false, true]) {
  test(`failed settings access still returns the persisted ${unseen ? 'unseen' : 'watched'} history update`, async () => {
    const { db, History, errors } = await fixture()
    db.settings.findOneAsync = () => { throw new Error('Settings unavailable') }
    const result = await History.updateSubscriptionState(unseen
      ? { unseenVideo: { videoId: 'video' } }
      : { records: [{ videoId: 'video', isWatched: true, watchProgress: 12, timeWatched: 1 }] })
    assert.equal(result.records.length, 1)
    assert.equal(result.records[0].isWatched, !unseen)
    assert.equal(result.records[0].watchProgress, 12)
    assert.equal(result.seenVideos, null)
    assert.equal(errors.length, 1)
    assert.match(errors[0].message, /Settings unavailable/)
    assert.deepEqual(result.records[0], await db.history.findOneAsync({ videoId: 'video' }))
  })
}

test('metadata repair preserves watch state and does not recreate deleted history', async () => {
  const { db, History } = await fixture()
  const result = await History.updateSubscriptionState({
    metadata: [
      { videoId: 'video', lengthSeconds: 120, isLive: false, title: 'Recovered', description: 'd'.repeat(HISTORY_DESCRIPTION_MAX_LENGTH + 100), pendingDurationRepair: true, authorThumbnail: 'https://example.test/avatar.png' },
      { videoId: 'deleted', lengthSeconds: 120 }
    ]
  })
  assert.equal(result.records.length, 1)
  const saved = await db.history.findOneAsync({ videoId: 'video' })
  assert.equal(saved.lengthSeconds, 120)
  assert.equal(saved.description, 'd'.repeat(HISTORY_DESCRIPTION_MAX_LENGTH))
  assert.equal(saved.pendingDurationRepair, true)
  assert.equal(saved.authorThumbnail, 'https://example.test/avatar.png')
  assert.equal(saved.watchProgress, 12)
  assert.equal(saved.timeWatched, 1)
  assert.equal(saved.isWatched, false)
  assert.equal(await db.history.findOneAsync({ videoId: 'deleted' }), null)
})

test('metadata repair returns partial success when an individual database write fails', async () => {
  const { db, History, errors } = await fixture()
  await db.history.insertAsync([{ videoId: 'second' }, { videoId: 'third' }])
  const result = await History.updateSubscriptionState({
    metadata: [
      { videoId: 'video', lengthSeconds: 120 },
      // A value the datastore rejects
      { videoId: 'second', lengthSeconds: { $invalid: 120 } },
      { videoId: 'third', lengthSeconds: 120 },
    ]
  })
  assert.deepEqual(Array.from(result.records, record => record.videoId), ['video', 'third'])
  for (const videoId of ['video', 'third']) {
    assert.equal((await db.history.findOneAsync({ videoId })).lengthSeconds, 120)
    assert.equal(result.records.find(record => record.videoId === videoId).lengthSeconds, 120)
  }
  assert.equal(result.failedCount, 1)
  assert.equal(errors.length, 1)
  assert.equal((await db.history.findOneAsync({ videoId: 'second' })).lengthSeconds, undefined)
})

for (const change of ['none', 'newer repair', 'deleted']) {
  test(`uploaded repair acknowledgement preserves concurrent ${change}`, async () => {
    const { db, History } = await fixture()
    await History.updateSubscriptionState({ metadata: [{ videoId: 'video', lengthSeconds: 120, pendingDurationRepair: true }] })
    await db.history.updateAsync({ videoId: 'video' }, { $set: { watchProgress: 99 } })
    if (change === 'newer repair') {
      await History.updateSubscriptionState({ metadata: [{ videoId: 'video', lengthSeconds: 130, pendingDurationRepair: true }] })
    } else if (change === 'deleted') await db.history.removeAsync({ videoId: 'video' })
    const result = await History.updateSubscriptionState({
      acknowledgedRepairs: [{ videoId: 'video', lengthSeconds: 120, pendingDurationRepair: true }],
    })
    assert.equal(result.records.length, change === 'none' ? 1 : 0)
    const saved = await db.history.findOneAsync({ videoId: 'video' })
    if (change === 'deleted') assert.equal(saved, null)
    else {
      assert.equal(saved.watchProgress, 99)
      assert.equal(saved.isWatched, false)
      assert.equal(saved.pendingDurationRepair, change === 'none' ? undefined : true)
      assert.equal(saved.lengthSeconds, change === 'none' ? 120 : 130)
    }
  })
}

test('failed repair acknowledgement leaves its marker for retry and clears the remaining repairs', async () => {
  const { db, History, errors } = await fixture()
  await db.history.insertAsync([{ videoId: 'second' }, { videoId: 'third' }])
  const repairs = ['video', 'second', 'third'].map(videoId => ({ videoId, lengthSeconds: 120, pendingDurationRepair: true }))
  await History.updateSubscriptionState({ metadata: repairs })
  const update = db.history.updateAsync.bind(db.history)
  db.history.updateAsync = async (query, ...args) => {
    if (query.videoId === 'second') throw new Error('Acknowledgement write failed')
    return update(query, ...args)
  }
  // SQLite writes them in batches and reports each update's failure
  const updateMany = db.history.updateManyAsync?.bind(db.history)
  if (updateMany) {
    db.history.updateManyAsync = async updates => {
      const failed = updates.findIndex(({ query }) => query.videoId === 'second')
      const results = await updateMany(updates.filter((_, index) => index !== failed))
      results.splice(failed, 0, { error: new Error('Acknowledgement write failed') })
      return results
    }
  }
  const result = await History.updateSubscriptionState({ acknowledgedRepairs: repairs })
  assert.deepEqual(Array.from(result.records, record => record.videoId), ['video', 'third'])
  assert.equal(result.failedCount, 1)
  assert.equal(errors.length, 1)
  assert.match(errors[0].message, /Acknowledgement write failed/)
  for (const videoId of ['video', 'second', 'third']) {
    const saved = await db.history.findOneAsync({ videoId })
    assert.equal(saved.pendingDurationRepair, videoId === 'second' ? true : undefined)
    assert.equal(saved.lengthSeconds, 120)
  }
  db.history.updateAsync = update
  if (updateMany) db.history.updateManyAsync = updateMany
  const retried = await History.updateSubscriptionState({ acknowledgedRepairs: repairs })
  assert.deepEqual(Array.from(retried.records, record => record.videoId), ['second'])
  assert.equal((await db.history.findOneAsync({ videoId: 'second' })).pendingDurationRepair, undefined)
})
