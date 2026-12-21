import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { SqliteDatastore } from '../../src/datastores/sqlite.js'
import { createNodeSqliteDriver } from '../../src/datastores/sqliteNode.js'
import { createSyncSnapshotStore } from '../../src/datastores/syncSnapshotStore.js'
import { createSerialQueue } from '../../src/serialQueue.js'

const history = count => Object.fromEntries(Array.from({ length: count }, (_, index) => [
  `video-${index}`, { added_date: index, watched_state: 'watched', position_millis: index * 1000 },
]))

// Exactly, as the order of keys shows in lists of deleted items
const assertSnapshot = (json, expected) => assert.equal(json, JSON.stringify(expected))

async function directory(t) {
  const path = await mkdtemp(join(tmpdir(), 'opentubex-sync-snapshot-'))
  t.after(() => rm(path, { recursive: true, force: true }))
  return path
}

/** A datastore on `filename` that records the statements of its writes */
function datastore(t, filename = ':memory:') {
  const driver = createNodeSqliteDriver(filename)
  t.after(() => driver.close())
  const writes = []
  const store = new SqliteDatastore({
    driver: {
      ...driver,
      execute(statements, transaction) {
        if (transaction) writes.push(statements)
        return driver.execute(statements, transaction)
      },
    },
  })
  return { store, writes }
}

/** The snapshot setting of an earlier version, held in memory */
function legacySetting(value) {
  const setting = {
    value,
    removals: 0,
    read: async () => setting.value,
    remove: async () => {
      setting.value = undefined
      setting.removals++
    },
  }
  return setting
}

test('takes over the snapshot setting of earlier versions and removes it', async (t) => {
  const { store } = datastore(t)
  const saved = { history: history(50), subscriptions: ['channel'], scopes: { profile: { history: history(2) } } }
  const setting = legacySetting(JSON.stringify(saved))
  const snapshots = createSyncSnapshotStore(() => store, setting)

  assertSnapshot(await snapshots.read(), saved)
  assert.equal(setting.value, undefined)
  assert.equal(setting.removals, 1)
  assertSnapshot(await snapshots.read(), saved)
  assert.equal(setting.removals, 1, 'the setting is only checked once')

  // An older version saved the setting again since, which is the newer snapshot.
  const newer = { history: history(3) }
  const restarted = createSyncSnapshotStore(() => store, legacySetting(JSON.stringify(newer)))
  assertSnapshot(await restarted.read(), newer)
})

test('keeps the setting until it was taken over and saves nothing meanwhile', async (t) => {
  const { store } = datastore(t)
  const saved = { history: history(5) }
  const setting = legacySetting(JSON.stringify(saved))
  let failRemoval = true
  const remove = setting.remove
  setting.remove = async () => {
    if (failRemoval) throw new Error('disk full')
    return remove()
  }
  const snapshots = createSyncSnapshotStore(() => store, setting)

  await assert.rejects(snapshots.write('{"history":{}}'), /disk full/)
  assert.equal(setting.value, JSON.stringify(saved))
  failRemoval = false
  await snapshots.write(JSON.stringify({ history: history(1) }))
  assert.equal(setting.value, undefined)
  assertSnapshot(await snapshots.read(), { history: history(1) })
})

test('a save writes only the parts of the snapshot that changed', async (t) => {
  const { store, writes } = datastore(t)
  const snapshots = createSyncSnapshotStore(() => store, legacySetting(undefined))
  const snapshot = {
    history: history(1000),
    settings: { theme: { value: 'dark', updatedAt: 1 }, large: { value: 'x'.repeat(100_000), updatedAt: 1 } },
    subscriptions: ['first'],
  }
  await snapshots.write(JSON.stringify(snapshot))

  writes.length = 0
  snapshot.history['video-7'] = { ...snapshot.history['video-7'], position_millis: 1 }
  snapshot.history.added = { added_date: 2000, watched_state: 'watching', position_millis: 0 }
  delete snapshot.history['video-8']
  snapshot.settings.theme = { value: 'light', updatedAt: 2 }
  await snapshots.write(JSON.stringify(snapshot))
  assert.equal(writes.length, 1, 'one transaction')
  const written = writes[0].flatMap(([, params]) => params ?? []).join('').length
  assert.ok(written < 1000, `wrote ${written} characters`)
  assertSnapshot(await snapshots.read(), snapshot)

  // A video watched again moves to the front, which writes only its own part.
  writes.length = 0
  const { 'video-500': moved, ...rest } = snapshot.history
  snapshot.history = { 'video-500': moved, ...rest }
  await snapshots.write(JSON.stringify(snapshot))
  assert.equal(writes[0].length, 3, 'the check, the moved part and the revision')
  assertSnapshot(await snapshots.read(), snapshot)

  // Saving the same snapshot again writes nothing.
  writes.length = 0
  await snapshots.write(JSON.stringify(snapshot))
  assert.equal(writes.length, 0)
})

test('reads back every snapshot it saved exactly, until it is cleared', async (t) => {
  const { store } = datastore(t)
  const snapshots = createSyncSnapshotStore(() => store, legacySetting(undefined))
  const steps = [
    // Older snapshots kept history as a list of IDs.
    { history: ['a', 'b'], playlists: {}, liveReminders: [] },
    { history: { a: { added_date: 1 } }, playlists: { list: { remoteId: 'r', videos: ['v'] } }, watchStats: [] },
    { history: { a: { added_date: 1 }, ['__proto__']: { added_date: 2 }, '["x"]': null }, separateProfiles: { p: null } },
    { history: {}, scopes: { one: { history: { b: {} }, playlistBookmarks: ['x'] }, two: {} }, settings: { a: { value: {}, updatedAt: 1 } } },
    { scopes: { one: { history: ['b'] } }, sessionsV2: { revision: 3, sessions: [{ id: 's' }] } },
    { scopes: {}, history: 'invalid' },
    // Keys keep their order, apart from the ones that look like array indexes.
    { profiles: Object.fromEntries(Array.from({ length: 12 }, (_, index) => [`profile-${index + 1}`, { title: `${index}` }])) },
    { profiles: { 'profile-12': {}, 'profile-1': {}, 'profile-11': {}, 'profile-3': {}, 'profile-2': {} }, 10: [], 9: [] },
    {},
  ]
  for (const step of steps) {
    const json = JSON.stringify(step)
    await snapshots.write(json)
    assertSnapshot(await snapshots.read(), JSON.parse(json))
    // A new process reads it from the datastore.
    assertSnapshot(await createSyncSnapshotStore(() => store, legacySetting(undefined)).read(), JSON.parse(json))
  }
  assert.deepEqual((await store.readRowsAsync('snapshotRevision')).rows, [])

  // Values that are not a snapshot are an empty one, as for the sync.
  await snapshots.write(JSON.stringify({ history: history(2) }))
  await snapshots.write('not json')
  assert.equal(await snapshots.read(), '{}')
})

test('keeps the order of keys added between the same two keys again and again', async (t) => {
  const { store } = datastore(t)
  const snapshots = createSyncSnapshotStore(() => store, legacySetting(undefined))
  const keys = ['first', 'last']
  for (let index = 0; index < 100; index++) {
    keys.splice(-1, 0, `added-${index}`)
    const json = JSON.stringify({ history: Object.fromEntries(keys.map(key => [key, 1])) })
    await snapshots.write(json)
    assert.equal(await createSyncSnapshotStore(() => store, legacySetting(undefined)).read(), json)
  }
})

test('a save after another process saved never mixes their parts', async (t) => {
  const filename = join(await directory(t), 'sync-snapshot.sqlite')
  // Like two browser tabs, each with its own connection and saved parts
  const firstStore = datastore(t, filename).store
  const secondStore = datastore(t, filename).store
  const first = createSyncSnapshotStore(() => firstStore, legacySetting(undefined))
  const second = createSyncSnapshotStore(() => secondStore, legacySetting(undefined))
  await first.write(JSON.stringify({ history: history(3), subscriptions: ['a'] }))
  assertSnapshot(await second.read(), { history: history(3), subscriptions: ['a'] })

  // The second removes an entry the first still has saved in memory.
  await second.write(JSON.stringify({ history: history(2), subscriptions: ['a'] }))
  const latest = { history: { ...history(3), 'video-0': { added_date: 9 } }, subscriptions: ['b'] }
  await first.write(JSON.stringify(latest))
  assertSnapshot(await second.read(), latest)
  assertSnapshot(await first.read(), latest)

  // A save that matches what the first saved before still replaces the second's.
  await second.write('{}')
  await first.write(JSON.stringify(latest))
  assertSnapshot(await second.read(), latest)
})

test('the settings keep the snapshot in its own datastore', async (t) => {
  const source = await readFile(new URL('../../src/datastores/handlers/base.js', import.meta.url), 'utf8')
  const db = { settings: datastore(t).store, syncSnapshot: datastore(t).store }
  const snapshot = JSON.stringify({ history: history(10) })
  // Saved by an earlier version
  await db.settings.insertAsync([{ _id: 'syncServerSnapshot', value: snapshot }, { _id: 'theme', value: 'dark' }])
  const Settings = vm.runInNewContext(
    source.slice(source.indexOf('const syncSnapshot = '), source.indexOf('\n// Records are replaced by video ID')) + '\nSettings',
    { db, createSyncSnapshotStore, createSerialQueue, console }
  )

  assert.equal((await Settings._findOne('syncServerSnapshot')).value, snapshot)
  assert.deepEqual(await db.settings.findAsync({}), [{ _id: 'theme', value: 'dark' }])
  await Settings.upsert('syncServerSnapshot', JSON.stringify({ subscriptions: ['a'] }))
  assert.equal((await Settings._findOne('syncServerSnapshot')).value, '{"subscriptions":["a"]}')
  await Settings.delete('syncServerSnapshot')
  assert.equal((await Settings._findOne('syncServerSnapshot')).value, '{}')
  assert.deepEqual(await db.settings.findAsync({}), [{ _id: 'theme', value: 'dark' }])
})
