import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, realpathSync, symlinkSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import Datastore from '@seald-io/nedb'
import { SqliteDatastore } from '../../src/datastores/sqlite.js'
import { createDesktopDatastore, createNedbFileSource, createNodeSqliteDriver, createWorkerDrivers, desktopDatastorePaths } from '../../src/datastores/sqliteNode.js'

const byIds = "json_extract(data, '$._id') IN (SELECT value FROM json_each(?))"
const lines = docs => docs.map(doc => typeof doc === 'string' ? doc : JSON.stringify(doc)).join('\n') + '\n'
const video = (videoId, playlistItemId = `item-${videoId}`) => ({ videoId, playlistItemId, title: `Title ${videoId}`, timeAdded: 1 })

async function directory (t) {
  // Resolved, as macOS keeps the temporary directory behind a symbolic link.
  const path = realpathSync(await mkdtemp(join(tmpdir(), 'opentubex-sqlite-')))
  t.after(() => rm(path, { recursive: true, force: true }))
  return path
}

function open (t, dir, name, options = {}) {
  const store = createDesktopDatastore(join(dir, `${name}.sqlite`), join(dir, `${name}.db`), options)
  t.after(() => store.driver.close())
  return store
}

function memory (t, options = {}) {
  const store = new SqliteDatastore({ driver: createNodeSqliteDriver(':memory:'), ...options })
  t.after(() => store.driver.close())
  return store
}

/** Simulates a bridge or worker: every call resolves on a later task. */
function slowDriver (driver, beforeExecute = () => {}) {
  return {
    ...driver,
    async execute (statements, transaction) {
      await new Promise(resolve => setTimeout(resolve, 1))
      beforeExecute(statements)
      return driver.execute(statements, transaction)
    }
  }
}

async function loadWithNedb (filename) {
  const copy = `${filename}.nedb-copy`
  await writeFile(copy, await readFile(filename))
  const datastore = new Datastore({ filename: copy, corruptAlertThreshold: 1 })
  await datastore.loadDatabaseAsync()
  return datastore.findAsync({}).sort({ _id: 1 })
}

/** Edits a legacy file the way an older version of the app would. */
async function editAsOlderVersion (filename, edit) {
  const datastore = new Datastore({ filename, corruptAlertThreshold: 1 })
  await datastore.loadDatabaseAsync()
  await edit(datastore)
  await datastore.compactDatafileAsync()
}

test('imports a legacy NeDB log exactly as NeDB loads it and leaves the file untouched', async (t) => {
  const dir = await directory(t)
  const legacy = lines([
    { _id: 'a', videoId: 'a', watchProgress: 1, timeWatched: 3 },
    { _id: 'b', videoId: 'b', watchedAt: { $$date: 1700000000000 }, nested: { list: [1, 'two', null] } },
    { _id: 'a', videoId: 'a', watchProgress: 50, timeWatched: 3 },
    { _id: 'c', videoId: 'c' },
    { $$deleted: true, _id: 'c' },
    { $$indexCreated: { fieldName: 'videoId' } },
    '{"_id":"broken",',
    { _id: 'd', videoId: 'd', title: 'Ünïcödé ✓ "quoted"\n' },
  ])
  await writeFile(join(dir, 'history.db'), legacy)
  const expected = await loadWithNedb(join(dir, 'history.db'))

  const store = open(t, dir, 'history')
  assert.deepEqual(await store.findAsync({}).sort({ _id: 1 }), expected)
  assert.ok((await store.findOneAsync({ _id: 'b' })).watchedAt instanceof Date)
  assert.equal(await readFile(join(dir, 'history.db'), 'utf8'), legacy, 'an older version can still open the legacy file')
})

test('imports playlists with every member, duplicate and order intact', async (t) => {
  const dir = await directory(t)
  const videos = Array.from({ length: 5000 }, (_, index) => video(`v${index % 50}`, `item-${index}`))
  const playlists = [
    { _id: 'big', playlistName: 'Big', protected: false, videos, lastUpdatedAt: 1 },
    { _id: 'empty', playlistName: 'Empty', videos: [] },
    { _id: 'noVideos', playlistName: 'Without array' },
  ]
  await writeFile(join(dir, 'playlists.db'), lines(playlists))

  const store = open(t, dir, 'playlists', { childField: 'videos' })
  assert.deepEqual(await store.findAsync({}).sort({ _id: 1 }), [...playlists].sort((a, b) => a._id.localeCompare(b._id)))
})

test('an interrupted import is discarded and repeated without duplicates', async (t) => {
  const dir = await directory(t)
  const videos = Array.from({ length: 4500 }, (_, index) => video(`v${index}`))
  const docs = [{ _id: 'p', playlistName: 'P', videos }, { _id: 'q', playlistName: 'Q', videos: [video('x')] }]
  await writeFile(join(dir, 'playlists.db'), lines(docs))

  // Fail after the first committed batch, as if the app quit during the import.
  const driver = createNodeSqliteDriver(join(dir, 'playlists.sqlite'))
  let batches = 0
  const interrupted = new SqliteDatastore({
    driver: slowDriver(driver, statements => {
      if (statements.some(([sql]) => sql.startsWith('INSERT INTO children')) && ++batches === 2) throw new Error('quit')
    }),
    legacy: createNedbFileSource(join(dir, 'playlists.db')),
    childField: 'videos',
  })
  await assert.rejects(interrupted.findAsync({}), /quit/)
  driver.close()

  const store = open(t, dir, 'playlists', { childField: 'videos' })
  assert.deepEqual(await store.findAsync({}).sort({ _id: 1 }), docs)
})

test('recovers NeDB\'s temporary file when the main legacy file is missing', async (t) => {
  const dir = await directory(t)
  await writeFile(join(dir, 'profiles.db~'), lines([{ _id: 'allChannels', name: 'All' }]))
  const store = open(t, dir, 'profiles')
  assert.deepEqual(await store.findAsync({}), [{ _id: 'allChannels', name: 'All' }])
})

test('starts empty without a legacy file and persists across reopening', async (t) => {
  const dir = await directory(t)
  const store = open(t, dir, 'search-history')
  await store.insertAsync({ _id: 'q', query: 'q', lastUpdatedAt: 5 })
  store.driver.close()
  const reopened = open(t, dir, 'search-history')
  assert.deepEqual(await reopened.findAsync({}), [{ _id: 'q', query: 'q', lastUpdatedAt: 5 }])
})

test('reports an import only for an existing legacy file, once', async (t) => {
  const dir = await directory(t)
  const imported = []
  const options = { onLegacyImported: result => imported.push(result) }
  await writeFile(join(dir, 'settings.db'), lines([{ _id: 'a', value: 1 }, { _id: 'b', value: 2 }]))
  const store = open(t, dir, 'settings', options)
  await store.findAsync({})
  store.driver.close()
  await open(t, dir, 'settings', options).findAsync({})
  await open(t, dir, 'history', options).findAsync({})
  assert.deepEqual(imported, [{ documents: 2 }])
})

test('an unchanged legacy file is neither imported again nor applied', async (t) => {
  const dir = await directory(t)
  await writeFile(join(dir, 'settings.db'), lines([{ _id: 'x', value: 1 }]))
  const first = open(t, dir, 'settings')
  await first.updateAsync({ _id: 'x' }, { $set: { value: 2 } })
  first.driver.close()
  const reopened = open(t, dir, 'settings')
  assert.deepEqual(await reopened.findAsync({}), [{ _id: 'x', value: 2 }])
})

test('applies what an older version changed after a downgrade and keeps newer edits', async (t) => {
  const dir = await directory(t)
  const legacyFile = join(dir, 'playlists.db')
  await writeFile(legacyFile, lines([
    { _id: 'editedOld', playlistName: 'A', videos: [video('a')] },
    { _id: 'deletedOld', playlistName: 'B', videos: [] },
    { _id: 'editedNew', playlistName: 'C', videos: [video('c')] },
    { _id: 'untouched', playlistName: 'D', videos: [] },
  ]))
  const changes = []
  const options = { childField: 'videos', onLegacyChanges: change => changes.push(change) }
  const store = open(t, dir, 'playlists', options)
  await store.updateAsync({ _id: 'editedNew' }, { $push: { videos: video('newer') } })
  await store.insertAsync({ _id: 'sameId', playlistName: 'Created here', videos: [] })
  store.driver.close()

  await editAsOlderVersion(legacyFile, async older => {
    await older.updateAsync({ _id: 'editedOld' }, { $push: { videos: video('older') } })
    await older.removeAsync({ _id: 'deletedOld' })
    await older.insertAsync({ _id: 'addedOld', playlistName: 'E', videos: [] })
    await older.insertAsync({ _id: 'sameId', playlistName: 'Default from older version', videos: [] })
  })

  const reopened = open(t, dir, 'playlists', options)
  assert.deepEqual(await reopened.findAsync({}).sort({ _id: 1 }), [
    { _id: 'addedOld', playlistName: 'E', videos: [] },
    { _id: 'editedNew', playlistName: 'C', videos: [video('c'), video('newer')] },
    { _id: 'editedOld', playlistName: 'A', videos: [video('a'), video('older')] },
    { _id: 'sameId', playlistName: 'Created here', videos: [] },
    { _id: 'untouched', playlistName: 'D', videos: [] },
  ])
  assert.equal(changes.length, 1)
  assert.equal(changes[0].changed, 2)
  assert.equal(changes[0].deleted, 1)
  assert.ok(existsSync(changes[0].backup), 'the database is backed up before applying them')
  const backup = new DatabaseSync(changes[0].backup, { readOnly: true })
  assert.equal(backup.prepare('SELECT count(*) AS count FROM docs').get().count, 5)
  backup.close()

  reopened.driver.close()
  const again = open(t, dir, 'playlists', options)
  await again.findAsync({})
  assert.equal(changes.length, 1, 'the same legacy changes are applied once')
})

test('secrets removed from older copies are gone from the legacy file and backups, and not applied as deletions', async (t) => {
  const dir = await directory(t)
  const legacyFile = join(dir, 'settings.db')
  const secrets = [JSON.stringify(['proxyPassword', 'syncServerToken'])]
  await writeFile(legacyFile, lines([
    { _id: 'proxyPassword', value: 'first-secret' },
    { _id: 'theme', value: 'dark' },
    { _id: 'proxyPassword', value: 'second-secret' },
    // A secret that was saved and deleted again; the earlier line still holds it.
    { _id: 'syncServerToken', value: 'deleted-secret' },
    { $$deleted: true, _id: 'syncServerToken' },
  ]))
  const changes = []
  const options = { onLegacyChanges: change => changes.push(change) }
  // The session that imports the legacy file keeps it for older versions.
  const store = open(t, dir, 'settings', options)
  await store.findAsync({})
  await store.removeOlderCopiesAsync(byIds, secrets)
  assert.doesNotMatch(await readFile(legacyFile, 'utf8'), /secret/)
  assert.deepEqual(await loadWithNedb(legacyFile), [{ _id: 'theme', value: 'dark' }], 'an older version still opens the rest')
  store.driver.close()

  // A downgrade leaves a backup with the secret in it.
  await editAsOlderVersion(legacyFile, older => older.updateAsync({ _id: 'theme' }, { $set: { value: 'older' } }))
  const upgraded = open(t, dir, 'settings', options)
  assert.deepEqual(await upgraded.findAsync({}).sort({ _id: 1 }), [{ _id: 'proxyPassword', value: 'second-secret' }, { _id: 'theme', value: 'older' }])
  assert.equal(changes.length, 1)
  assert.equal(changes[0].deleted, 0, 'their removal is not an older version deleting them')

  // One that cannot be cleaned does not stop the other backups.
  await writeFile(changes[0].backup.replace(/\d+$/, '0'), 'not a database')
  await assert.rejects(upgraded.removeOlderCopiesAsync(byIds, secrets), /Unable to clean every backup/)
  assert.doesNotMatch((await readFile(changes[0].backup)).toString('latin1'), /secret/)
  assert.equal(existsSync(legacyFile), false, 'the start after the import deleted the legacy file')

  // Once every copy is clean, later cleanups skip reading the legacy datastore.
  await rm(changes[0].backup.replace(/\d+$/, '0'))
  await upgraded.removeOlderCopiesAsync(byIds, secrets)
  const reads = t.mock.method(upgraded.legacy, 'records')
  await upgraded.removeOlderCopiesAsync(byIds, secrets)
  assert.equal(reads.mock.callCount(), 0)
})

test('the start after the import deletes the legacy file, and a later downgrade only adds new documents', async (t) => {
  const dir = await directory(t)
  const legacyFile = join(dir, 'playlists.db')
  const playlists = [
    { _id: 'favorites', playlistName: 'Favorites', videos: [video('a')] },
    { _id: 'kept', playlistName: 'Kept', videos: [video('b'), video('c')] },
    { _id: 'other', playlistName: 'Other', videos: [] },
  ]
  await writeFile(legacyFile, lines(playlists))
  await writeFile(`${legacyFile}~`, lines(playlists.slice(0, 1)))
  const changes = []
  const options = { childField: 'videos', onLegacyChanges: change => changes.push(change) }
  const meta = () => {
    const database = new DatabaseSync(join(dir, 'playlists.sqlite'), { readOnly: true })
    try {
      return {
        base: database.prepare('SELECT count(*) AS count FROM legacy_base').get().count,
        removed: database.prepare("SELECT count(*) AS count FROM meta WHERE key = 'legacyRemoved'").get().count === 1,
      }
    } finally { database.close() }
  }

  const imported = open(t, dir, 'playlists', options)
  assert.deepEqual(await imported.findAsync({}).sort({ _id: 1 }), playlists)
  await imported.legacyRemoval
  assert.ok(existsSync(legacyFile), 'the session that imports it keeps it')
  imported.driver.close()

  // The removal fails while the legacy file is still complete.
  const interrupted = open(t, dir, 'playlists', options)
  t.mock.method(console, 'error', () => {})
  interrupted.legacy.retire = async () => { throw new Error('EBUSY') }
  await interrupted.findAsync({})
  await interrupted.legacyRemoval
  assert.equal(console.error.mock.callCount(), 1)
  assert.ok(existsSync(legacyFile))
  assert.deepEqual(meta(), { base: 3, removed: false })
  interrupted.driver.close()

  // An older version that still has the library can delete a playlist meanwhile.
  await editAsOlderVersion(legacyFile, async older => {
    await older.removeAsync({ _id: 'kept' })
    await older.insertAsync({ _id: 'added', playlistName: 'Added', videos: [] })
  })
  const retried = open(t, dir, 'playlists', options)
  assert.deepEqual((await retried.findAsync({})).map(({ _id }) => _id).sort(), ['added', 'favorites', 'other'])
  await retried.legacyRemoval
  assert.equal(existsSync(legacyFile), false)
  assert.equal(existsSync(`${legacyFile}~`), false)
  assert.deepEqual(meta(), { base: 0, removed: true })
  retried.driver.close()

  // A downgrade starts an older version without the library. Of what it
  // writes, only documents with new IDs are added.
  await editAsOlderVersion(legacyFile, async older => {
    await older.insertAsync({ _id: 'favorites', playlistName: 'Favorites', videos: [] })
    await older.insertAsync({ _id: 'new', playlistName: 'New', videos: [video('d')] })
  })
  const upgraded = open(t, dir, 'playlists', options)
  assert.deepEqual(await upgraded.findAsync({}).sort({ _id: 1 }), [
    { _id: 'added', playlistName: 'Added', videos: [] },
    playlists[0],
    { _id: 'new', playlistName: 'New', videos: [video('d')] },
    playlists[2],
  ])
  await upgraded.legacyRemoval
  assert.equal(existsSync(legacyFile), false, 'the copy the older version wrote is deleted again')
  assert.deepEqual(meta(), { base: 0, removed: true })
  assert.deepEqual(changes.map(({ changed, deleted }) => ({ changed, deleted })), [{ changed: 1, deleted: 1 }, { changed: 1, deleted: 0 }])
  upgraded.driver.close()

  const again = open(t, dir, 'playlists', options)
  assert.equal((await again.findAsync({})).length, 4)
  await again.legacyRemoval
  assert.equal(changes.length, 2)
})

test('an older version that starts after the legacy file was retired only adds new documents', async (t) => {
  const dir = await directory(t)
  const legacyFile = join(dir, 'playlists.db')
  const playlists = [
    { _id: 'favorites', playlistName: 'Favorites', videos: [video('a')] },
    { _id: 'other', playlistName: 'Other', videos: [] },
  ]
  await writeFile(legacyFile, lines(playlists))
  const options = { childField: 'videos' }
  const imported = open(t, dir, 'playlists', options)
  await imported.findAsync({})
  imported.driver.close()

  // The app stops after moving the legacy file aside, before recording it.
  const stopped = open(t, dir, 'playlists', options)
  const retire = stopped.legacy.retire
  stopped.legacy.retire = async () => {
    await retire()
    throw new Error('stopped')
  }
  t.mock.method(console, 'error', () => {})
  await stopped.findAsync({})
  await stopped.legacyRemoval
  stopped.driver.close()
  assert.equal(existsSync(legacyFile), false)

  await editAsOlderVersion(legacyFile, async older => {
    await older.insertAsync({ _id: 'favorites', playlistName: 'Favorites', videos: [] })
    await older.insertAsync({ _id: 'new', playlistName: 'New', videos: [] })
  })
  // Deleting the retired file fails, which must not lock the library.
  const upgraded = open(t, dir, 'playlists', options)
  const removeRetired = upgraded.legacy.removeRetired
  upgraded.legacy.removeRetired = async () => { throw new Error('EBUSY') }
  assert.deepEqual(await upgraded.findAsync({}).sort({ _id: 1 }), [playlists[0], { _id: 'new', playlistName: 'New', videos: [] }, playlists[1]])
  await upgraded.legacyRemoval
  assert.equal(existsSync(legacyFile), false)
  assert.ok(existsSync(`${legacyFile}.retired`))
  // Removing secrets is not done while the retired file may still hold them,
  // even when that cleanup was recorded before.
  upgraded.legacy.removeRetired = removeRetired
  await upgraded.removeOlderCopiesAsync('0')
  await writeFile(`${legacyFile}.retired`, lines(playlists))
  upgraded.legacy.removeRetired = async () => { throw new Error('EBUSY') }
  await assert.rejects(upgraded.removeOlderCopiesAsync('0'), /EBUSY/)
  upgraded.legacy.removeRetired = removeRetired
  await upgraded.removeOlderCopiesAsync('0')
  assert.equal(existsSync(`${legacyFile}.retired`), false)
})

test('changes from an older version wait for the next start when the backup fails', async (t) => {
  const dir = await directory(t)
  const legacyFile = join(dir, 'settings.db')
  await writeFile(legacyFile, lines([{ _id: 'theme', value: 'dark' }]))
  const store = open(t, dir, 'settings')
  await store.updateAsync({ _id: 'theme' }, { $set: { value: 'light' } })
  store.driver.close()
  await editAsOlderVersion(legacyFile, older => older.updateAsync({ _id: 'theme' }, { $set: { value: 'older' } }))

  const changes = []
  const failing = open(t, dir, 'settings', { onLegacyChanges: change => changes.push(change) })
  failing.driver.backup = async () => { throw new Error('disk full') }
  t.mock.method(console, 'error', () => {})
  assert.deepEqual(await failing.findAsync({}), [{ _id: 'theme', value: 'light' }], 'the library still opens unchanged')
  assert.deepEqual(changes, [])
  failing.driver.close()

  await failing.legacyRemoval
  assert.ok(existsSync(legacyFile), 'the legacy file stays until its changes are applied')
  failing.driver.close()

  const retried = open(t, dir, 'settings', { onLegacyChanges: change => changes.push(change) })
  assert.deepEqual(await retried.findAsync({}), [{ _id: 'theme', value: 'older' }])
  assert.equal(changes.length, 1)
  await retried.legacyRemoval
  assert.equal(existsSync(legacyFile), false)
})

test('an unreadable legacy file does not lock an imported library', async (t) => {
  const dir = await directory(t)
  const legacyFile = join(dir, 'settings.db')
  await writeFile(legacyFile, lines([{ _id: 'theme', value: 'dark' }]))
  const store = open(t, dir, 'settings')
  await store.updateAsync({ _id: 'theme' }, { $set: { value: 'light' } })
  store.driver.close()
  await editAsOlderVersion(legacyFile, older => older.updateAsync({ _id: 'theme' }, { $set: { value: 'older' } }))

  const reopened = open(t, dir, 'settings')
  reopened.legacy.read = async () => { throw new Error('EIO: i/o error') }
  t.mock.method(console, 'error', () => {})
  assert.deepEqual(await reopened.findAsync({}), [{ _id: 'theme', value: 'light' }])
  assert.equal(console.error.mock.callCount(), 1)
})

test('a downgrade on a fresh installation adds only documents that do not exist yet', async (t) => {
  const dir = await directory(t)
  const store = open(t, dir, 'profiles')
  await store.insertAsync({ _id: 'allChannels', subscriptions: [{ id: 'channel' }] })
  store.driver.close()

  await editAsOlderVersion(join(dir, 'profiles.db'), async older => {
    await older.insertAsync({ _id: 'allChannels', subscriptions: [] })
    await older.insertAsync({ _id: 'other', subscriptions: [] })
  })

  const reopened = open(t, dir, 'profiles')
  assert.deepEqual(await reopened.findAsync({}).sort({ _id: 1 }), [
    { _id: 'allChannels', subscriptions: [{ id: 'channel' }] },
    { _id: 'other', subscriptions: [] },
  ])
})

test('dropping a store deletes it and its legacy file, without recreating it on reads', async (t) => {
  const dir = await directory(t)
  await writeFile(join(dir, 'video-metadata-cache.db'), lines([{ _id: 'a', videoId: 'v' }]))
  const store = open(t, dir, 'video-metadata-cache', { indexes: ['videoId'] })
  assert.equal((await store.findAsync({ videoId: 'v' })).length, 1)
  await store.dropDatabaseAsync()
  assert.deepEqual(readdirSync(dir), [])
  assert.deepEqual(await store.findAsync({}), [])
  await store.compactDatafileAsync()
  assert.deepEqual(readdirSync(dir), [], 'reading or compacting does not recreate the file')
  await store.insertAsync({ _id: 'b', videoId: 'v' })
  assert.deepEqual(await store.findAsync({ videoId: 'v' }), [{ _id: 'b', videoId: 'v' }])
})

test('operations queued behind a drop do not recreate the database', async (t) => {
  const dir = await directory(t)
  const store = open(t, dir, 'video-metadata-cache')
  await store.insertAsync({ _id: 'a' })
  const queued = [store.dropDatabaseAsync(), store.compactDatafileAsync(), store.findAsync({})]
  const [, , found] = await Promise.all(queued)
  assert.deepEqual(found, [])
  assert.deepEqual(readdirSync(dir), [])
})

test('a newer library that cannot be opened can still be dropped', async (t) => {
  const dir = await directory(t)
  const db = new DatabaseSync(join(dir, 'video-metadata-cache.sqlite'))
  db.exec('PRAGMA user_version = 99')
  db.close()
  const store = open(t, dir, 'video-metadata-cache')
  await store.dropDatabaseAsync()
  assert.deepEqual(readdirSync(dir), [])
})

test('changes from an older version are not applied when the driver cannot back up', async (t) => {
  const dir = await directory(t)
  const legacyFile = join(dir, 'settings.db')
  await writeFile(legacyFile, lines([{ _id: 'theme', value: 'dark' }]))
  const store = open(t, dir, 'settings')
  await store.findAsync({})
  store.driver.close()
  await editAsOlderVersion(legacyFile, older => older.updateAsync({ _id: 'theme' }, { $set: { value: 'older' } }))

  const reopened = open(t, dir, 'settings')
  delete reopened.driver.backup
  t.mock.method(console, 'error', () => {})
  assert.deepEqual(await reopened.findAsync({}), [{ _id: 'theme', value: 'dark' }])
})

test('a symlinked legacy file keeps the library beside its target', async (t) => {
  const dir = await directory(t)
  const profile = join(dir, 'profile')
  const external = join(dir, 'external')
  mkdirSync(profile)
  mkdirSync(external)
  await writeFile(join(external, 'history.db'), lines([{ _id: 'a', videoId: 'v' }]))
  symlinkSync(join(external, 'history.db'), join(profile, 'history.db'))
  assert.deepEqual(desktopDatastorePaths(profile, 'history'), {
    legacy: join(external, 'history.db'), filename: join(external, 'history.sqlite')
  })
  assert.deepEqual(desktopDatastorePaths(profile, 'settings'), {
    legacy: join(profile, 'settings.db'), filename: join(profile, 'settings.sqlite')
  })
})

test('a dangling legacy link resolves without throwing and has nothing to import', async (t) => {
  const dir = await directory(t)
  const profile = join(dir, 'profile')
  const external = join(dir, 'external')
  mkdirSync(profile)
  mkdirSync(external)
  symlinkSync(join(external, 'video-metadata-cache.db'), join(profile, 'video-metadata-cache.db'))
  const paths = desktopDatastorePaths(profile, 'video-metadata-cache')
  assert.deepEqual(paths, {
    legacy: join(external, 'video-metadata-cache.db'), filename: join(external, 'video-metadata-cache.sqlite')
  })
  const store = createDesktopDatastore(paths.filename, paths.legacy)
  t.after(() => store.driver.close())
  assert.deepEqual(await store.findAsync({}), [])
})

test('backups go to the given directory', async (t) => {
  const dir = await directory(t)
  const driver = createNodeSqliteDriver(join(dir, 'library', 'history.sqlite'), dir)
  mkdirSync(join(dir, 'library'))
  t.after(() => driver.close())
  await driver.execute([['CREATE TABLE a (b)']])
  const backup = await driver.backup()
  assert.equal(dirname(backup), dir)
  assert.ok(existsSync(backup))
})

test('new databases use the write-ahead log and incremental vacuum', async (t) => {
  const dir = await directory(t)
  const store = open(t, dir, 'settings')
  await store.insertAsync({ _id: 'a' })
  store.driver.close()
  const db = new DatabaseSync(join(dir, 'settings.sqlite'), { readOnly: true })
  assert.deepEqual([{ ...db.prepare('PRAGMA journal_mode').get() }, { ...db.prepare('PRAGMA auto_vacuum').get() }], [{ journal_mode: 'wal' }, { auto_vacuum: 2 }])
  db.close()
})

test('refuses a database written by a newer schema instead of altering it', async (t) => {
  const dir = await directory(t)
  const db = new DatabaseSync(join(dir, 'settings.sqlite'))
  db.exec('PRAGMA user_version = 99')
  db.close()
  const store = open(t, dir, 'settings')
  await assert.rejects(store.findAsync({}), /newer version/)
  store.driver.close()
  const reopened = new DatabaseSync(join(dir, 'settings.sqlite'), { readOnly: true })
  assert.deepEqual(reopened.prepare('SELECT name FROM sqlite_master').all(), [], 'no tables are created')
  assert.deepEqual({ ...reopened.prepare('PRAGMA journal_mode').get() }, { journal_mode: 'delete' }, 'its journal mode is unchanged')
  reopened.close()
})

test('playlist edits write only the rows they change', async (t) => {
  const dir = await directory(t)
  const store = open(t, dir, 'playlists', { childField: 'videos' })
  const videos = Array.from({ length: 2000 }, (_, index) => video(`v${index}`))
  await store.insertAsync({ _id: 'p', playlistName: 'Before', videos, lastUpdatedAt: 1 })
  const totalChanges = async () => (await store.driver.execute([['SELECT total_changes()']]))[0][0][0]
  const changes = async operation => {
    const before = await totalChanges()
    await operation()
    return await totalChanges() - before
  }

  assert.equal(await changes(() => store.updateAsync({ _id: 'p' }, { $set: { playlistName: 'After', lastUpdatedAt: 2 } })), 1)
  assert.equal(await changes(() => store.updateAsync({ _id: 'p', $not: { videos: { $elemMatch: { videoId: 'new' } } } }, { $push: { videos: video('new') } })), 2)
  assert.equal(await changes(() => store.updateAsync({ _id: 'p' }, { $pull: { videos: { playlistItemId: 'item-v5' } } })), 2)

  const saved = await store.findOneAsync({ _id: 'p' })
  assert.equal(saved.playlistName, 'After')
  assert.deepEqual(saved.videos, [...videos.filter(entry => entry.videoId !== 'v5'), video('new')])
})

test('array edits write only the members they add, remove or move', async (t) => {
  const store = memory(t, { childField: 'videos' })
  const videos = Array.from({ length: 6 }, (_, index) => video(`v${index}`))
  await store.insertAsync({ _id: 'p', videos })
  const totalChanges = async () => (await store.driver.execute([['SELECT total_changes()']]))[0][0][0]
  const changes = async operation => {
    const before = await totalChanges()
    await operation()
    return await totalChanges() - before
  }
  const saved = async () => (await store.findOneAsync({ _id: 'p' })).videos
  const set = videos => store.updateAsync({ _id: 'p' }, { $set: { videos } })

  // Adding to the top writes the document and the new member only
  let expected = [video('top'), ...videos]
  assert.equal(await changes(() => set(expected)), 2)
  assert.deepEqual(await saved(), expected)

  // Swapping neighbours rewrites just those two rows
  expected = [expected[0], expected[2], expected[1], ...expected.slice(3)]
  assert.equal(await changes(() => set(expected)), 5)
  assert.deepEqual(await saved(), expected)

  // Removing from the middle deletes one row
  expected = expected.filter(entry => entry.videoId !== 'v3')
  assert.equal(await changes(() => set(expected)), 2)
  assert.deepEqual(await saved(), expected)

  // An insertion fits into the position that removal freed
  expected = [...expected.slice(0, 4), video('mid'), ...expected.slice(4)]
  assert.equal(await changes(() => set(expected)), 2)
  assert.deepEqual(await saved(), expected)

  // Without a free position the members after the insertion move along
  expected = [...expected.slice(0, 4), video('mid-2'), ...expected.slice(4)]
  assert.equal(await changes(() => set(expected)), 8)
  assert.deepEqual(await saved(), expected)

  await store.updateAsync({ _id: 'p' }, { $push: { videos: video('last') } })
  assert.deepEqual(await saved(), [...expected, video('last')])
})

test('reads skip members unless the query, projection or sort uses them', async (t) => {
  const driver = createNodeSqliteDriver(':memory:')
  t.after(() => driver.close())
  let memberReads = 0
  const store = new SqliteDatastore({
    childField: 'videos',
    driver: { ...driver, execute (statements, transaction) { memberReads += statements.filter(([sql]) => sql.includes('FROM children')).length; return driver.execute(statements, transaction) } },
  })
  const videos = [video('a'), video('b')]
  await store.insertAsync({ _id: 'p', playlistName: 'P', videos })
  const reads = async read => {
    memberReads = 0
    const result = await read()
    return [result, memberReads]
  }

  assert.deepEqual(await reads(() => store.findOneAsync({ _id: 'p' }, { videos: 0 })), [{ _id: 'p', playlistName: 'P' }, 0])
  assert.deepEqual(await reads(() => store.findOneAsync({ _id: 'p' }, { playlistName: 1 })), [{ _id: 'p', playlistName: 'P' }, 0])
  assert.deepEqual(await reads(() => store.findOneAsync({ _id: 'p' }, { videos: 1 })), [{ _id: 'p', videos }, 1])
  assert.deepEqual(await reads(() => store.findOneAsync({ _id: 'p' })), [{ _id: 'p', playlistName: 'P', videos }, 1])
  assert.deepEqual(await reads(() => store.findAsync({ 'videos.videoId': 'b' }, { playlistName: 1 })), [[{ _id: 'p', playlistName: 'P' }], 1])
  assert.deepEqual(await reads(() => store.findMembersAsync('p', 'videoId', ['b', 'missing'])), [[video('b')], 1])
})

test('operations through an asynchronous driver run one at a time', async (t) => {
  const store = new SqliteDatastore({ driver: slowDriver(createNodeSqliteDriver(':memory:')), childField: 'videos' })
  t.after(() => store.driver.close())
  await store.insertAsync({ _id: 'p', videos: [] })
  // Each add only succeeds when the video is absent; concurrent adds must
  // still see each other's result.
  const add = videoId => store.updateAsync(
    { _id: 'p', $not: { videos: { $elemMatch: { videoId } } } },
    { $push: { videos: video(videoId) } }
  )
  const results = await Promise.all([add('a'), add('a'), add('b'), add('a')])
  assert.deepEqual(results.map(result => result.numAffected), [1, 0, 1, 0])
  assert.deepEqual((await store.findOneAsync({ _id: 'p' })).videos, [video('a'), video('b')])
  await assert.rejects(Promise.all([store.insertAsync({ _id: 'x' }), store.insertAsync({ _id: 'x' })]), error => error.errorType === 'uniqueViolated')
  assert.equal((await store.findAsync({ _id: 'x' })).length, 1)
})

test('ID lists find, keep members of and remove integer IDs beyond 2^53', async (t) => {
  // SQLite stores them as REAL but reads their JSON text as INTEGER
  const large = 1000000000000000100
  const store = memory(t, { childField: 'videos' })
  await store.insertAsync([{ _id: large, tag: 'x', videos: [video('a')] }, { _id: 42, tag: 'x', videos: [video('b')] }])
  await assert.rejects(store.insertAsync([{ _id: large }, { _id: 7 }]), /unique constraint/)

  const found = await store.findAsync({ _id: { $in: [large, 42] } })
  assert.deepEqual(found.map(doc => doc.videos.length), [1, 1])
  assert.equal(await store.removeAsync({ _id: { $in: [large, 42] } }, { multi: true }), 2)
  await store.insertAsync([{ _id: large, tag: 'x' }, { _id: 42, tag: 'x' }])
  assert.equal(await store.removeAsync({ tag: 'x' }, { multi: true }), 2)
  assert.equal(await store.countAsync({}), 0)
})

test('removing every document deletes members without reading any document', async (t) => {
  const driver = createNodeSqliteDriver(':memory:')
  const statements = []
  const store = new SqliteDatastore({ driver: slowDriver(driver, executed => statements.push(...executed.map(([sql]) => sql))), childField: 'videos' })
  t.after(() => driver.close())
  await store.insertAsync([{ _id: 'p', videos: [video('a'), video('b')] }, { _id: 'q' }])

  statements.length = 0
  assert.equal(await store.removeAsync({}, { multi: true }), 2)
  assert.equal(statements.some(sql => sql.startsWith('SELECT id, data')), false)
  assert.deepEqual(await store.findAsync({}), [])
  assert.deepEqual(await driver.execute([['SELECT count(*) FROM children']]), [[[0]]])

  // Without multi, NeDB removes only the first match.
  await store.insertAsync([{ _id: 'r' }, { _id: 's' }])
  assert.equal(await store.removeAsync({}), 1)
  assert.equal((await store.findAsync({})).length, 1)
})

test('reassembled playlists keep their key order for snapshot comparisons', async (t) => {
  const store = memory(t, { childField: 'videos' })
  await store.insertAsync({ _id: 'p', playlistName: 'A', videos: [video('a')], protected: true })
  const snapshot = JSON.stringify(await store.findOneAsync({ _id: 'p' }))
  assert.equal(snapshot, JSON.stringify({ _id: 'p', playlistName: 'A', videos: [video('a')], protected: true }))
  const { numAffected } = await store.updateAsync({ _id: 'p', $where () { return JSON.stringify(this) === snapshot } }, { $set: { playlistName: 'B' } })
  assert.equal(numAffected, 1)
})

test('rejects duplicate IDs and invalid updates without partial writes', async (t) => {
  const store = memory(t)
  await store.insertAsync({ _id: 'a' })
  await assert.rejects(store.insertAsync([{ _id: 'b' }, { _id: 'a' }]), error => error.errorType === 'uniqueViolated')
  await assert.rejects(store.insertAsync([{ _id: 'c' }, { _id: 'c' }]), error => error.errorType === 'uniqueViolated')
  assert.deepEqual(await store.findAsync({}), [{ _id: 'a' }])
  await assert.rejects(store.updateAsync({}, { $set: { _id: 'c' } }))
  assert.deepEqual(await store.findAsync({}), [{ _id: 'a' }])
})

test('modifier paths cannot reach shared prototypes', async (t) => {
  const store = memory(t)
  await store.insertAsync({ _id: 'a' })
  // Field names of an imported playlist become `$set` paths.
  // NeDB follows any inherited property, not only __proto__ and constructor.
  const fields = JSON.parse('{"constructor.prototype.polluted": 1, "__proto__.polluted": 1, "a.__proto__": {"polluted": 1}, "toString.polluted": 1, "hasOwnProperty.polluted": 1}')
  try {
    for (const [field, value] of Object.entries(fields)) {
      await assert.rejects(store.updateAsync({ _id: 'a' }, { $set: { [field]: value } }))
      await assert.rejects(store.updateAsync({ _id: 'b' }, { $set: { [field]: value } }, { upsert: true }))
    }
    assert.equal(Object.prototype.polluted, undefined)
    assert.equal(Object.prototype.toString.polluted, undefined)
    assert.equal(Object.prototype.hasOwnProperty.polluted, undefined)
  } finally {
    delete Object.prototype.polluted
    delete Object.prototype.toString.polluted
    delete Object.prototype.hasOwnProperty.polluted
  }
  assert.deepEqual(await store.findAsync({}), [{ _id: 'a' }])
})

test('replaceAllAsync keeps every document when a replacement is invalid', async (t) => {
  const store = memory(t, { childField: 'videos' })
  await store.insertAsync([{ _id: 'a', videos: [{ videoId: 'v' }] }, { _id: 'b' }])
  for (const docs of [[{ _id: 'c' }, { _id: 'c' }], [{ _id: 'c', 'a.b': 1 }]]) {
    await assert.rejects(store.replaceAllAsync(docs))
  }
  assert.deepEqual(await store.findAsync({}).sort({ _id: 1 }), [{ _id: 'a', videos: [{ videoId: 'v' }] }, { _id: 'b' }])
  await store.replaceAllAsync([{ _id: 'a' }, { _id: 'c', videos: [{ videoId: 'w' }] }])
  assert.deepEqual(await store.findAsync({}).sort({ _id: 1 }), [{ _id: 'a' }, { _id: 'c', videos: [{ videoId: 'w' }] }])
})

test('large batch inserts check duplicate IDs in linear time', async (t) => {
  const store = memory(t)
  const docs = Array.from({ length: 20000 }, (_, index) => ({ _id: `video-${index}` }))
  const indexOf = Array.prototype.indexOf
  let scans = 0
  // A synced history inserts every record at once; scanning the batch per key stalled Android's UI thread.
  Array.prototype.indexOf = function (...args) {
    if (this.length >= docs.length) scans++
    return indexOf.apply(this, args)
  }
  try {
    await store.insertAsync(docs)
  } finally {
    Array.prototype.indexOf = indexOf
  }
  assert.equal(scans, 0)
  assert.equal(await store.countAsync({}), docs.length)
})

test('serialized documents with members match JSON.stringify of the found documents', async (t) => {
  const store = memory(t, { childField: 'videos' })
  await store.insertAsync([
    // Snapshots compare this text, so the members keep their key's place
    { _id: 'first', videos: [video('a'), video('b')], playlistName: 'First', lastUpdatedAt: 1 },
    { _id: 'empty', playlistName: 'Empty', videos: [] },
    { _id: 'dated', playlistName: 'Dated', createdAt: new Date(5), videos: [{ ...video('c'), addedAt: new Date(6) }] },
    { _id: 'none', playlistName: 'No members' },
    { _id: 'nested', extra: { videos: '\u0000members\u0000' }, videos: [video('d')] },
  ])
  const expected = (await store.findAsync({})).map(doc => JSON.stringify(doc)).sort()
  assert.deepEqual((await store.findSerializedWithChildrenAsync()).sort(), expected)
})

test('numeric range lookups on an index match NeDB, also with drivers that read a date column', async (t) => {
  const docs = [
    { _id: 'low', at: 5 },
    { _id: 'mid', at: 15 },
    { _id: 'high', at: 25 },
    { _id: 'members', at: [1, 30] },
    { _id: 'text', at: '20' },
    { _id: 'date', at: new Date(20) },
    { _id: 'missing' },
  ]
  const nedb = new Datastore({ inMemoryOnly: true })
  await nedb.insertAsync(docs)
  const store = memory(t, { indexes: ['at'] })
  // Android's driver reads large results with a date column added to the start of the statement
  const execute = store.driver.execute
  store.driver.readDateColumn = true
  store.driver.read = async (sql, params) => (await execute([[sql, params]]))[0]
  await store.insertAsync(docs)
  const ids = list => list.map(doc => doc._id).sort()
  for (const query of [{ at: { $gte: 15 } }, { at: { $gt: 5, $lt: 25 } }, { at: { $lte: 15 } }, { at: { $lt: 2 } }]) {
    assert.deepEqual(ids(await store.findAsync(query)), ids(await nedb.findAsync(query)), JSON.stringify(query))
  }
  assert.equal(await store.removeAsync({ at: { $lt: 10 } }, { multi: true }), 2)
  assert.deepEqual(ids(await store.findAsync({})), ['date', 'high', 'mid', 'missing', 'text'])
})

test('indexed lookups find string and numeric IDs exactly like NeDB', async (t) => {
  const store = memory(t, { indexes: ['videoId'] })
  await store.insertAsync([{ _id: '5', videoId: 'x' }, { _id: 5, videoId: 'y' }, { _id: 'z', videoId: ['x'] }])
  assert.deepEqual(await store.findAsync({ _id: 5 }), [{ _id: 5, videoId: 'y' }])
  assert.deepEqual(await store.findAsync({ _id: { $in: ['5'] } }), [{ _id: '5', videoId: 'x' }])
  assert.deepEqual((await store.findAsync({ _id: { $nin: ['5', 'missing'] } })).map(doc => doc._id).sort(), [5, 'z'])
  // JSON turns Infinity into null, which would exclude every document.
  assert.equal(await store.countAsync({ _id: { $nin: [Infinity] } }), 3)
  // An array field is not an indexed scalar, but NeDB matches its members.
  assert.deepEqual((await store.findAsync({ videoId: 'x' })).map(doc => doc._id).sort(), ['5', 'z'])

  // Large selections match with a Set, with NeDB's results: members of arrays,
  // no string and number mixing, and the query's other fields too.
  const many = ['x', ...Array.from({ length: 40 }, (_, index) => `other-${index}`)]
  await store.insertAsync({ _id: 'nested', videoId: [['x']] })
  assert.deepEqual((await store.findAsync({ videoId: { $in: many } })).map(doc => doc._id).sort(), ['5', 'nested', 'z'])
  await store.removeAsync({ _id: 'nested' })
  assert.deepEqual(await store.findAsync({ _id: { $in: [5, ...many] } }), [{ _id: 5, videoId: 'y' }])
  assert.equal(await store.countAsync({ _id: { $in: ['5', ...many] }, videoId: 'y' }), 0)
  assert.equal(await store.removeAsync({ _id: { $in: ['5', ...many] } }, { multi: true }), 1)
  assert.deepEqual((await store.findAsync({})).map(doc => doc._id).sort(), [5, 'z'])

  // The query's other fields narrow an indexed read, also matching members of arrays
  await store.insertAsync([
    { _id: 'k1', videoId: 'x', kind: 'item' },
    { _id: 'k2', videoId: 'x', kind: ['other', 'item'] },
    { _id: 'k3', videoId: 'x', kind: 'playlist' },
    { _id: 'k4', videoId: ['x'], kind: 'item' },
  ])
  assert.deepEqual((await store.findAsync({ videoId: 'x', kind: 'item' })).map(doc => doc._id).sort(), ['k1', 'k2', 'k4'])
  assert.equal((await store.updateAsync({ videoId: 'x', kind: 'playlist' }, { $set: { seen: true } }, { multi: true })).numAffected, 1)

  // A large selection reads only its rows, through the index
  const read = []
  const execute = store.driver.execute
  store.driver.execute = (statements, transaction) => {
    read.push(...statements.map(([sql]) => sql))
    return execute(statements, transaction)
  }
  const selected = await store.findAsync({ _id: { $in: ['k1', 'k3', ...Array.from({ length: 300 }, (_, index) => `missing-${index}`)] } })
  assert.deepEqual(selected.map(doc => doc._id).sort(), ['k1', 'k3'])
  assert.equal(read.includes('SELECT id, data, has_children FROM docs'), false)
  store.driver.execute = execute
})

test('desktop databases run in a worker thread', async (t) => {
  const dir = await directory(t)
  await writeFile(join(dir, 'playlists.db'), lines([{ _id: 'p', playlistName: 'Legacy', videos: [video('a')] }]))
  const createDriver = createWorkerDrivers(new URL('../../src/datastores/sqliteNodeWorker.js', import.meta.url))
  const store = createDesktopDatastore(join(dir, 'playlists.sqlite'), join(dir, 'playlists.db'), { childField: 'videos', createDriver })
  t.after(() => store.driver.close())
  await store.updateAsync({ _id: 'p' }, { $push: { videos: video('b') } })
  assert.deepEqual(await store.findOneAsync({ _id: 'p' }), { _id: 'p', playlistName: 'Legacy', videos: [video('a'), video('b')] })
  await assert.rejects(store.driver.execute([['SELECT * FROM missing']]), /no such table/)
  const backup = await store.driver.backup()
  await store.removeOlderCopiesAsync(byIds, [JSON.stringify(['p'])])
  assert.doesNotMatch(await readFile(join(dir, 'playlists.db'), 'utf8'), /Legacy/)
  assert.doesNotMatch((await readFile(backup)).toString('latin1'), /Legacy/)
  await store.dropDatabaseAsync()
  assert.equal(existsSync(join(dir, 'playlists.sqlite')), false)
})

test('requests sent while the idle background worker stops reach the next one in order', { timeout: 20_000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const dir = await directory(t)
  const filename = join(dir, 'feed-cache.sqlite')
  const driver = createWorkerDrivers(new URL('../../src/datastores/sqliteNodeWorker.js', import.meta.url))(filename)
  t.after(() => driver.close())
  await driver.execute([['CREATE TABLE entries (id INTEGER)'], ['INSERT INTO entries VALUES (1)']], true)
  assert.equal(existsSync(`${filename}-wal`), true)

  t.mock.timers.tick(30_000)
  const [, rows] = await Promise.all([
    driver.execute([['INSERT INTO entries VALUES (2)']]),
    driver.execute([['SELECT id FROM entries ORDER BY id']]),
  ])
  assert.deepEqual(rows, [[[1], [2]]])

  // Closing the last connection removes the write-ahead log.
  t.mock.timers.tick(30_000)
  while (existsSync(`${filename}-wal`)) await new Promise(resolve => setImmediate(resolve))
})

test('a prefetched full read is used once, and never after a write', async (t) => {
  const store = memory(t)
  await store.insertAsync([{ _id: 'a', n: 1 }, { _id: 'b', n: 2 }])
  const reads = []
  const execute = store.driver.execute
  store.driver.execute = (statements, transaction) => {
    reads.push(...statements.filter(([sql]) => sql === 'SELECT id, data, has_children FROM docs'))
    return execute(statements, transaction)
  }

  store.prefetchAll()
  assert.deepEqual(await store.findAsync({}).sort({ _id: 1 }), [{ _id: 'a', n: 1 }, { _id: 'b', n: 2 }])
  assert.equal(reads.length, 1, 'the read waits for the prefetched rows')
  await store.findAsync({})
  assert.equal(reads.length, 2, 'they are used only once')

  store.prefetchAll()
  await store.updateAsync({ _id: 'a' }, { $set: { n: 3 } })
  assert.deepEqual(await store.findAsync({}).sort({ _id: 1 }), [{ _id: 'a', n: 3 }, { _id: 'b', n: 2 }])
  assert.equal(reads.length, 4, 'a write discards them')

  // A read queued before the prefetch runs before it, so it reads on its own.
  const earlier = store.findAsync({ n: 2 }).execAsync()
  store.prefetchAll()
  assert.deepEqual(await earlier, [{ _id: 'b', n: 2 }])
  assert.equal((await store.findAsync({})).length, 2)
  assert.equal(reads.length, 6, 'the prefetch is left for the read after it')

  // A failed prefetch leaves the read to query again instead of failing it.
  let failNext = true
  store.driver.execute = (statements, transaction) => {
    if (failNext && statements.some(([sql]) => sql === 'SELECT id, data, has_children FROM docs')) {
      failNext = false
      return Promise.reject(new Error('busy'))
    }
    return execute(statements, transaction)
  }
  store.prefetchAll()
  assert.deepEqual(await store.findAsync({}).sort({ _id: 1 }), [{ _id: 'a', n: 3 }, { _id: 'b', n: 2 }])
})

test('a prefetched large read is parsed only by the read that uses it', async (t) => {
  const store = memory(t)
  await store.insertAsync([{ _id: 'a', n: 1 }])
  let parsed = 0
  store.driver.read = async (sql, params, documentColumn, deferParse) => {
    const [rows] = await store.driver.execute([[sql, params]])
    const parse = () => { parsed++; return rows }
    return deferParse ? parse : parse()
  }

  store.prefetchAll()
  await new Promise(resolve => setTimeout(resolve))
  assert.equal(parsed, 0, 'the prefetch leaves parsing to the read')
  assert.deepEqual(await store.findAsync({}), [{ _id: 'a', n: 1 }])
  assert.equal(parsed, 1)
})

test('updateManyAsync applies updates in order in one transaction', async (t) => {
  const driver = createNodeSqliteDriver(':memory:')
  t.after(() => driver.close())
  const calls = []
  const store = new SqliteDatastore({ driver: { ...driver, execute (statements, transaction) { calls.push(transaction); return driver.execute(statements, transaction) } }, indexes: ['videoId'] })
  await store.insertAsync([{ _id: 'a', videoId: 'a', title: 'A' }, { _id: 'b', videoId: 'b', title: 'B', pending: 1 }])
  calls.length = 0

  const results = await store.updateManyAsync([
    { query: { videoId: 'new' }, update: { videoId: 'new', title: 'Inserted' }, options: { upsert: true } },
    // Later updates see earlier ones, including documents inserted by this batch
    { query: { videoId: 'new' }, update: { $set: { title: 'Updated' } }, options: { returnUpdatedDocs: true } },
    { query: { videoId: 'a' }, update: { $set: { videoId: 'moved' } } },
    { query: { videoId: 'moved' }, update: { $set: { title: 'Moved' } } },
    { query: { videoId: 'a' }, update: { $set: { title: 'Lost' } } },
    { query: { videoId: 'b', pending: 1 }, update: { $unset: { pending: true } } },
    { query: { videoId: 'b', pending: 1 }, update: { $set: { title: 'Lost' } } },
    { query: { _id: 'b' }, update: { $set: { 'nested.path': 1 } } },
    { query: { _id: 'b' }, update: { $inc: { title: 1 } } },
  ])
  assert.deepEqual(results.map(result => result.error ? 'error' : result.numAffected), [1, 1, 1, 1, 0, 1, 0, 'error', 'error'])
  assert.equal(results[0].upsert, true)
  assert.equal(results[1].affectedDocuments.title, 'Updated')
  assert.deepEqual(calls, [undefined, true], 'one read for every update and one commit')
  const stored = await store.findAsync({}, { _id: 0 }).sort({ videoId: 1 })
  assert.deepEqual(stored, [{ videoId: 'b', title: 'B' }, { videoId: 'moved', title: 'Moved' }, { videoId: 'new', title: 'Updated' }])

  // A batch that cannot be committed leaves every document unchanged
  await assert.rejects(store.updateManyAsync([
    { query: { videoId: 'b' }, update: { $set: { title: 'Changed' } } },
    { query: { videoId: 'missing' }, update: { _id: 'a2', videoId: 'missing' }, options: { upsert: true } },
    { query: { videoId: 'other' }, update: { _id: 'a', videoId: 'other' }, options: { upsert: true } },
  ]))
  assert.equal((await store.findOneAsync({ videoId: 'b' })).title, 'B')
  assert.equal(await store.findOneAsync({ videoId: 'missing' }), null)
})

test('replaceManyAsync writes every document in one transaction', async (t) => {
  const store = memory(t)
  const transactions = []
  const execute = store.driver.execute
  store.driver = {
    ...store.driver,
    execute (statements, transaction) {
      if (transaction) transactions.push(statements.length)
      return execute(statements, transaction)
    }
  }
  await store.insertAsync({ _id: 'kept', videos: ['old'], shorts: ['short'] })
  await store.insertAsync({ _id: 'removed', videos: ['gone'] })
  transactions.length = 0
  await store.replaceManyAsync([
    { _id: 'kept', videos: ['new'], shorts: ['short'] },
    { _id: 'added', videos: ['first'] },
  ], ['removed'])
  assert.equal(transactions.length, 1)
  assert.deepEqual(await store.findAsync({}).sort({ _id: 1 }), [
    { _id: 'added', videos: ['first'] },
    { _id: 'kept', videos: ['new'], shorts: ['short'] },
  ])
})

test('only the rebuildable subscription cache skips the disk sync of each commit', async (t) => {
  const dir = await directory(t)
  for (const [name, synchronous] of [['subscription-cache', 1], ['history', 2]]) {
    const driver = createNodeSqliteDriver(join(dir, `${name}.sqlite`))
    t.after(() => driver.close())
    assert.equal((await driver.execute([['PRAGMA synchronous']]))[0][0][0], synchronous, name)
  }
})

test('concurrent read-only queries overlap while writes wait for active reads and block later reads', async (t) => {
  const store = memory(t)
  await store.insertAsync([{ _id: 'a', v: 1 }, { _id: 'b', v: 2 }])
  const baseExecute = store.driver.execute
  let inFlightReads = 0
  let maxConcurrentReads = 0
  const events = []
  const firstReadStarted = Promise.withResolvers()
  const firstReadRelease = Promise.withResolvers()
  store.driver.execute = async (statements, transaction) => {
    const sql = statements[0]?.[0] ?? ''
    if (sql.startsWith('SELECT') && !transaction) {
      inFlightReads++
      maxConcurrentReads = Math.max(maxConcurrentReads, inFlightReads)
      events.push(`read-start:${inFlightReads}`)
      if (events.length === 1) {
        firstReadStarted.resolve()
        await firstReadRelease.promise
      }
      try {
        return await baseExecute(statements, transaction)
      } finally {
        inFlightReads--
        events.push('read-end')
      }
    }
    events.push('write')
    return baseExecute(statements, transaction)
  }

  const r1 = store.findAsync({ _id: 'a' }).execAsync()
  await firstReadStarted.promise
  const r2 = store.findAsync({ _id: 'b' }).execAsync()
  const w = store.updateAsync({ _id: 'a' }, { $set: { v: 10 } })
  const r3 = store.findAsync({ _id: 'a' }).execAsync()
  assert.deepEqual(await r2, [{ _id: 'b', v: 2 }], 'second read completes while first read is still in flight')
  assert.equal(maxConcurrentReads, 2)
  assert.equal(events.includes('write'), false, 'write waits for active concurrent reads')

  firstReadRelease.resolve()
  assert.deepEqual(await r1, [{ _id: 'a', v: 1 }])
  await w
  assert.deepEqual(await r3, [{ _id: 'a', v: 10 }], 'read queued after write sees committed value')
})
