import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { createDesktopDatastore } from '../../src/datastores/sqliteNode.js'

const datastore = createDesktopDatastore(':memory:')
globalThis.__settingsMigrationDatastore = datastore
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '../index' && context.parentURL?.endsWith('/datastores/handlers/base.js')) {
      return {
        shortCircuit: true,
        url: 'data:text/javascript,' + encodeURIComponent(`
          export const settings = globalThis.__settingsMigrationDatastore;
          export const recommendations = {};
        `),
      }
    }
    if (specifier.startsWith('.') && !specifier.endsWith('.js')) return nextResolve(`${specifier}.js`, context)
    return nextResolve(specifier, context)
  },
})
const { settings } = await import('../../src/datastores/handlers/base.js')
hooks.deregister()
delete globalThis.__settingsMigrationDatastore
test.after(() => datastore.driver.close())
// Migrations read every legacy setting in one query.
const isLegacyLookup = query => Array.isArray(query?._id?.$in) && query._id.$in.includes('defaultTheatreMode')
test.beforeEach(async () => {
  settings.migrationPromise = null
  await datastore.removeAsync({}, { multi: true })
})

test('concurrent settings reads and backups migrate once before accepting newer preferences', async t => {
  await datastore.insertAsync({ _id: 'defaultTheatreMode', value: true })
  const reachedLegacy = Promise.withResolvers()
  const release = Promise.withResolvers()
  const findOne = datastore.findOneAsync.bind(datastore)
  const find = datastore.findAsync.bind(datastore)
  let legacyReads = 0
  t.mock.method(datastore, 'findAsync', async query => {
    const saved = await find(query)
    if (isLegacyLookup(query)) {
      legacyReads++
      reachedLegacy.resolve()
      await release.promise
    }
    return saved
  })
  const read = settings.find()
  const backup = settings.migrate()
  await reachedLegacy.promise
  let writeFinished = false
  const write = settings.upsert('defaultViewingMode', 'default').then(() => { writeFinished = true })
  await new Promise(resolve => setImmediate(resolve))
  const finishedBeforeMigration = writeFinished
  release.resolve()
  await Promise.all([read, backup, write])
  assert.equal((await findOne({ _id: 'defaultViewingMode' })).value, 'default')
  assert.equal(legacyReads, 1)
  assert.equal(finishedBeforeMigration, false)
  assert.equal(await findOne({ _id: 'defaultTheatreMode' }), null)
})

test('a failed settings migration rejects dependent writes and can be retried', async t => {
  await datastore.insertAsync({ _id: 'defaultTheatreMode', value: true })
  const failRead = t.mock.method(datastore, 'findAsync', async () => { throw new Error('storage unavailable') })
  await assert.rejects(settings.upsert('defaultViewingMode', 'default'), /storage unavailable/)
  failRead.mock.restore()
  assert.equal(await datastore.findOneAsync({ _id: 'defaultViewingMode' }), null)
  await settings.upsert('defaultViewingMode', 'default')
  assert.equal((await datastore.findOneAsync({ _id: 'defaultViewingMode' })).value, 'default')
  assert.equal(await datastore.findOneAsync({ _id: 'defaultTheatreMode' }), null)
})

test('completed migrations add no legacy lookups to subsequent settings saves', async t => {
  await datastore.insertAsync({ _id: 'currentLocale', value: 'en_GB' })
  const findOne = datastore.findOneAsync.bind(datastore)
  const find = datastore.findAsync.bind(datastore)
  let reads = 0
  t.mock.method(datastore, 'findAsync', query => {
    if (isLegacyLookup(query)) reads++
    return find(query)
  })
  await settings.migrate()
  const migrationReads = reads
  assert.equal(migrationReads, 1)
  assert.equal((await findOne({ _id: 'currentLocale' })).value, 'en-GB')
  await settings.upsert('autoplayVideos', false)
  await settings.upsert('defaultViewingMode', 'theatre')
  await settings.find()
  await settings.migrate()
  assert.equal(reads, migrationReads)
  assert.equal((await findOne({ _id: 'autoplayVideos' })).value, false)
})

test('prefetched startup settings and seen marks are reused once and invalidated by writes', async t => {
  await datastore.insertAsync([
    { _id: 'autoplayVideos', value: true },
    { _id: 'subscriptionSeenVideos', value: '[{"videoId":"v1","seenAt":100}]' },
  ])
  const find = datastore.findAsync.bind(datastore)
  let findCalls = 0
  t.mock.method(datastore, 'findAsync', query => {
    findCalls++
    return find(query)
  })

  settings.prefetchStartupSettings()
  settings.prefetchSeenMarks()
  const startup = await settings.findStartupSettings()
  const marks = await settings.findSeenMarks()
  assert.equal(startup.find(d => d._id === 'autoplayVideos')?.value, true)
  assert.equal(startup.find(d => d._id === 'subscriptionSeenVideos'), undefined)
  assert.equal(marks.find(d => d._id === 'subscriptionSeenVideos')?.value, '[{"videoId":"v1","seenAt":100}]')
  assert.equal(findCalls, 2, 'startup settings and seen marks reuse their prefetched reads')

  // A write between prefetch and read invalidates the stale prefetch.
  settings.prefetchSeenMarks()
  await settings.upsert('subscriptionSeenVideos', '[{"videoId":"v2","seenAt":200}]')
  const updatedMarks = await settings.findSeenMarks()
  assert.equal(updatedMarks.find(d => d._id === 'subscriptionSeenVideos')?.value, '[{"videoId":"v2","seenAt":200}]')
})

test('seen marks prefetched while a write waits for the migration are not used after it', async t => {
  await datastore.insertAsync({ _id: 'subscriptionSeenVideos', value: '[{"videoId":"v1","seenAt":100}]' })
  const reachedLegacy = Promise.withResolvers()
  const release = Promise.withResolvers()
  const find = datastore.findAsync.bind(datastore)
  t.mock.method(datastore, 'findAsync', async query => {
    const saved = await find(query)
    if (isLegacyLookup(query)) {
      reachedLegacy.resolve()
      await release.promise
    }
    return saved
  })
  // The migration finds nothing to change, so it doesn't drop prefetched reads.
  const write = settings.upsert('subscriptionSeenVideos', '[{"videoId":"v2","seenAt":200}]')
  await reachedLegacy.promise
  settings.prefetchSeenMarks()
  await new Promise(resolve => setImmediate(resolve))
  release.resolve()
  await write
  const marks = await settings.findSeenMarks()
  assert.equal(marks.find(d => d._id === 'subscriptionSeenVideos')?.value, '[{"videoId":"v2","seenAt":200}]')
})

test('prefetched startup settings are not used after a write starts the migration meanwhile', async () => {
  await datastore.insertAsync({ _id: 'defaultTheatreMode', value: true })
  settings.prefetchStartupSettings()
  const startup = settings.findStartupSettings()
  const write = settings.upsert('autoplayVideos', false)
  const [docs] = await Promise.all([startup, write])
  assert.equal(docs.find(doc => doc._id === 'defaultTheatreMode'), undefined)
  assert.equal(docs.find(doc => doc._id === 'defaultViewingMode')?.value, 'theatre')
  assert.equal(docs.find(doc => doc._id === 'autoplayVideos')?.value, false)
})
