import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import { migrateLegacyHistoryRecord, newestUniqueHistoryRecords } from '../../src/history.js'
import { getSearchHistoryEntryKeyFromEntry, mergeSearchHistoryEntries, normalizeSearchHistoryEntry, resolveSearchHistoryEntry, sortSearchHistoryByLastUpdatedAt } from '../../src/search-history.js'
import * as seenVideos from '../../src/subscriptionSeenVideos.js'
import * as seenMarks from '../../src/seenMarks.js'
import { createIdQuery } from '../../src/datastores/idQuery.js'
import { createRecommendationStore } from '../../src/datastores/recommendations.js'
import { PROFILE_DATASTORES, isValidSeparateProfileId, profileDatastorePrefix } from '../../src/datastores/profileDatastoreNames.js'
import { MAIN_PROFILE_ID } from '../../src/constants.js'
import { mergeBackupProfile, mergeImportedProfile, withProfileSeparation } from '../../src/renderer/helpers/unifiedBackup.js'
import { profileSyncSnapshot } from '../../src/renderer/helpers/profileSyncSnapshot.js'
import * as seenMarkSettings from '../../src/subscriptionSeenMarkSettings.js'
import { canHaveOwnSettings, profileSettingsId } from '../../src/profileSettings.js'
import * as seenPosts from '../../src/subscriptionSeenPosts.js'
import { migrateStoredSettings } from '../../src/datastores/settingsMigrations.js'
import * as secretSettings from '../../src/datastores/secretSettings.js'
import { getSecretCipher } from '../../src/datastores/secretCipher.js'
import * as watchStatsChannels from '../../src/renderer/helpers/watchStatsChannels.js'
import { memoryDatastore } from '../helpers/memory-datastore.mjs'
import { createSerialQueue } from '../../src/serialQueue.js'
import * as backupReaders from '../../src/datastores/backupReaders.js'

const source = await readFile(new URL('../../src/datastores/handlers/base.js', import.meta.url), 'utf8')
function section(start, end) {
  const from = source.indexOf(start)
  const to = source.indexOf(end, from)
  assert.ok(from >= 0 && to > from, `Missing handler source between ${start} and ${end}`)
  return source.slice(from, to)
}
const handlerSource = section('class Settings {', '\nclass SubscriptionCache {') +
  section('/** @type {Map<string, ReturnType<typeof createScopedHandlers>>} */', 'function loadDatastores()')

function fixture() {
  const scoped = new Map()
  const dropped = []
  const db = {
    settings: memoryDatastore('settings'),
    profiles: memoryDatastore('profiles'),
    history: memoryDatastore('history'),
    playlists: memoryDatastore('playlists'),
    searchHistory: memoryDatastore('search-history'),
    watchStats: memoryDatastore('watch-stats'),
    recommendations: memoryDatastore('recommendations'),
    profileDatastores(scope) {
      if (!scoped.has(scope)) {
        scoped.set(scope, Object.fromEntries(Object.entries(PROFILE_DATASTORES).map(([name, kind]) => [name, memoryDatastore(kind)])))
      }
      return scoped.get(scope)
    },
    async dropProfileDatastores(scope) {
      dropped.push(scope)
      scoped.delete(scope)
    },
  }
  const handlers = vm.runInNewContext(`${handlerSource}\n({ scopedHandlers, onScopeDataDeleted, Profiles, Settings })`, {
    db,
    createSerialQueue,
    ...backupReaders,
    ...watchStatsChannels,
    ...seenVideos,
    ...seenMarks,
    migrateLegacyHistoryRecord,
    newestUniqueHistoryRecords,
    getSearchHistoryEntryKeyFromEntry,
    normalizeSearchHistoryEntry,
    mergeSearchHistoryEntries,
    resolveSearchHistoryEntry,
    sortSearchHistoryByLastUpdatedAt,
    createIdQuery,
    createRecommendationStore,
    mergeBackupProfile,
    mergeImportedProfile,
    withProfileSeparation,
    profileSyncSnapshot,
    recommendations: createRecommendationStore(db.recommendations),
    loadProfilesDatastore: async () => {},
    DEFAULT_PROFILE_ICON: {},
    MAIN_PROFILE_ID,
    isValidSeparateProfileId,
    canHaveOwnSettings,
    profileSettingsId,
    ...seenMarkSettings,
    ...seenPosts,
    ...secretSettings,
    getSecretCipher,
    migrateStoredSettings,
    HISTORY_WATCHED_STATUS_MIGRATION_ID: 'historyWatchedStatusMigrated',
    crypto,
    console,
  })
  return { db, scoped, dropped, ...handlers }
}

test('a separate profile’s history, playlists, searches and watch time never reach the shared data', async () => {
  const { db, scoped, scopedHandlers } = fixture()
  await db.settings.insertAsync({ _id: 'historyWatchedStatusMigrated', value: true })
  const shared = scopedHandlers(null)
  const separate = scopedHandlers('separate')
  assert.equal(scopedHandlers('separate'), separate, 'a scope keeps its handlers')

  await separate.history.upsert({ videoId: 'separateVideo', timeWatched: 2, watchProgress: 10 })
  await shared.history.upsert({ videoId: 'sharedVideo', timeWatched: 1, watchProgress: 5 })
  await separate.playlists.create([{ _id: 'favorites', playlistName: 'Favorites', videos: [{ videoId: 'separateVideo' }] }])
  await separate.searchHistory.upsert({ _id: 'query', query: 'query', lastUpdatedAt: 1 })
  await separate.watchStats.addWatchTime('2026-11-17', 30)

  assert.deepEqual((await shared.history.find()).map(record => record.videoId), ['sharedVideo'])
  assert.deepEqual((await separate.history.find()).map(record => record.videoId), ['separateVideo'])
  assert.deepEqual(await db.playlists.findAsync({}), [])
  assert.deepEqual(await db.searchHistory.findAsync({}), [])
  assert.deepEqual(await db.watchStats.findAsync({}), [])
  assert.equal((await scoped.get('separate').playlists.findAsync({})).length, 1)
  assert.deepEqual((await separate.watchStats.find()).map(record => record.seconds), [30])

  // Clearing a separate profile's history keeps the shared one.
  await separate.history.deleteAll()
  assert.deepEqual((await shared.history.find()).map(record => record.videoId), ['sharedVideo'])

  // Removing a separate profile's search keeps saving the same search made earlier in the shared profile.
  await separate.searchHistory.delete('query')
  await shared.searchHistory.upsert({ _id: 'query', query: 'query', lastUpdatedAt: 1 })
  assert.deepEqual((await db.searchHistory.findAsync({})).map(entry => entry.query), ['query'])
})

test('deleting a separate profile deletes its data, and deleting another profile keeps it', async () => {
  const { db, dropped, scopedHandlers, onScopeDataDeleted, Profiles } = fixture()
  const deletedQueues = []
  onScopeDataDeleted(scope => { deletedQueues.push(scope) })
  await Profiles.create({ _id: 'separate', name: 'Kids', separate: true, subscriptions: [] })
  await Profiles.create({ _id: 'shared', name: 'Music', subscriptions: [] })
  const searches = scopedHandlers('separate').searchHistory
  await searches.upsert({ _id: 'query', query: 'query', lastUpdatedAt: 1 })
  await searches.delete('query')

  await Profiles.delete('shared')
  assert.deepEqual(dropped, [])
  await Profiles.delete('separate')
  assert.deepEqual(dropped, ['separate'])
  assert.deepEqual(deletedQueues, ['separate'])
  // A later profile with this ID starts empty, without the deleted profile's searches or their removal marks.
  await scopedHandlers('separate').searchHistory.upsert({ _id: 'query', query: 'query', lastUpdatedAt: 1 })
  assert.deepEqual((await scopedHandlers('separate').searchHistory.find()).map(entry => entry.query), ['query'])
  assert.deepEqual(await db.profiles.findAsync({}), [])

  // A watch-time write that already started finishes before the datastores go.
  await Profiles.create({ _id: 'writing', name: 'Writing', separate: true, subscriptions: [] })
  let finishWrite
  const writing = scopedHandlers('writing').watchStats.runWrite(() => new Promise(resolve => { finishWrite = resolve }))
  const deleting = Profiles.delete('writing')
  // Let the deletion reach the drop unless it waits for the write
  while (await db.profiles.countAsync({ _id: 'writing' }) > 0) {
    // the profile is removed before its data
  }
  await new Promise(resolve => setImmediate(resolve))
  assert.ok(!dropped.includes('writing'), 'the drop waits for the write')
  finishWrite()
  await Promise.all([writing, deleting])
  assert.ok(dropped.includes('writing'))

  // The app keeps a profile whose data failed to delete, so deleting it again finishes the job.
  await Profiles.create({ _id: 'retry', name: 'Retry', separate: true, subscriptions: [] })
  const drop = db.dropProfileDatastores
  db.dropProfileDatastores = async () => { throw new Error('busy') }
  await assert.rejects(Profiles.delete('retry'), /busy/)
  db.dropProfileDatastores = drop
  await Profiles.delete('retry')
  assert.deepEqual(dropped, ['separate', 'writing', 'retry'])
})

test('a profile keeps whether its data is separate, and the main profile never is', async () => {
  const { Profiles } = fixture()
  await Profiles.create({ _id: MAIN_PROFILE_ID, name: null, separate: true, subscriptions: [] })
  await Profiles.create({ _id: 'separate', name: 'Kids', separate: true, subscriptions: [] })
  await Profiles.create({ _id: 'shared', name: 'Music', subscriptions: [] })
  // New profiles get their ID from the datastore.
  const created = await Profiles.create({ name: 'New', separate: true, subscriptions: [] })
  assert.equal(await Profiles.isSeparate(created._id), true)
  assert.equal(await Profiles.isSeparate(MAIN_PROFILE_ID), false)
  assert.equal(await Profiles.isSeparate('separate'), true)

  // Restores and full saves can't move a profile's data to or from the shared data.
  await Profiles.mergeBackup({ _id: 'separate', name: 'Kids', subscriptions: [] })
  await Profiles.upsert({ _id: 'shared', name: 'Music', separate: true, subscriptions: [] })
  assert.equal(await Profiles.isSeparate('separate'), true)
  assert.equal(await Profiles.isSeparate('shared'), false)
})

test('separate profiles get valid, distinct datastore names on every platform', () => {
  const names = ['a', 'A', 'Ab+/=', 'ü', 'x'.repeat(64)].map(profileDatastorePrefix)
  assert.equal(new Set(names).size, names.length)
  // The Android and iOS database plugins only accept these characters.
  for (const name of names) assert.match(`${name}-search-history`, /^[a-z0-9-]+$/)
  for (const invalid of ['', 'x'.repeat(65), 'é'.repeat(33), '\ud800', null]) assert.throws(() => profileDatastorePrefix(invalid), TypeError)
})

test('a write that finishes after a switch to another profile leaves that profile’s shown data alone', async () => {
  const { scopedActions } = await import('../../src/renderer/helpers/dataScopeActions.js')
  const { setDataScope } = await import('../../src/datastores/handlers/dataScope.js')
  let finishWrite
  const commits = []
  const actions = scopedActions({
    async updateHistory({ commit }, record) {
      await new Promise(resolve => { finishWrite = resolve })
      commit('upsertToHistoryCache', record)
    },
  })
  const context = { commit: (type, payload) => commits.push([type, payload.videoId]) }
  try {
    setDataScope(null)
    const shared = actions.updateHistory(context, { videoId: 'shared' })
    setDataScope('separate')
    finishWrite()
    await shared
    const separate = actions.updateHistory(context, { videoId: 'separate' })
    finishWrite()
    await separate
    assert.deepEqual(commits, [['upsertToHistoryCache', 'separate']])
  } finally {
    setDataScope(null)
  }
})

test('a profile switch waits for running writes, so their later requests stay in the profile they started in', async () => {
  const { scopedActions, settleScopedActions } = await import('../../src/renderer/helpers/dataScopeActions.js')
  const { getDataScope, setDataScope } = await import('../../src/datastores/handlers/dataScope.js')
  let finishFirstStep
  const requests = []
  const actions = scopedActions({
    async removeAllVideos() {
      requests.push(getDataScope())
      await new Promise(resolve => { finishFirstStep = resolve })
      requests.push(getDataScope())
    },
  })
  try {
    setDataScope(null)
    const removal = actions.removeAllVideos({ commit() {} })
    // Like `loadDataScope`
    const switched = settleScopedActions().then(() => setDataScope('separate'))
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(getDataScope(), null, 'the switch waits for the running write')
    finishFirstStep()
    await Promise.all([removal, switched])
    assert.deepEqual(requests, [null, null])
    assert.equal(getDataScope(), 'separate')
  } finally {
    setDataScope(null)
  }
})

test('other devices apply a separate profile’s shared deletions only to that profile’s lists', async () => {
  const { toSharedSyncDeletionMarks, fromSharedSyncDeletionMarks } = await import('../../src/renderer/helpers/sync-data-scope.js')
  const made = [{ key: 'history', at: 1, ids: ['a'] }, { key: 'separateProfiles', at: 1, ids: ['old'] }]
  const shared = [
    ...toSharedSyncDeletionMarks(made, 'separate'),
    { key: 'history', at: 1, ids: ['b'] },
    { key: '["other","history"]', at: 1, ids: ['c'] },
    { key: '[broken', at: 1, ids: ['d'] },
  ]

  assert.deepEqual(fromSharedSyncDeletionMarks(shared, 'separate'), [
    { key: 'history', at: 1, ids: ['a'] },
    { key: 'separateProfiles', at: 1, ids: ['old'] },
  ])
  assert.deepEqual(fromSharedSyncDeletionMarks(shared, null), [
    { key: 'separateProfiles', at: 1, ids: ['old'] },
    { key: 'history', at: 1, ids: ['b'] },
  ])
})

test('sync saves a separate profile’s details only while nobody changed them, icon included', async () => {
  const { Profiles } = fixture()
  const read = { _id: 'separate', name: 'Kids', bgColor: '#000', textColor: '#fff', icon: { type: 'emoji', value: '🎵' }, separate: true, subscriptions: [] }
  await Profiles.create(read)
  // Another window changed the icon after sync read the profile.
  await Profiles.updateDetails('separate', { ...read, icon: { type: 'emoji', value: '🎨' } })
  assert.equal(await Profiles.saveFromSyncIfUnchanged({ ...read, name: 'Synced', icon: { type: 'emoji', value: '🚀' } }, read), null)

  const current = { ...read, icon: { type: 'emoji', value: '🎨' } }
  const saved = await Profiles.saveFromSyncIfUnchanged({ ...current, name: 'Synced', icon: { type: 'emoji', value: '🚀' } }, current)
  assert.equal(saved.name, 'Synced')
  assert.deepEqual(saved.icon, { type: 'emoji', value: '🚀' })
  assert.equal(saved.separate, true)
})

test('a profile switch whose read fails shows none of the previous profile’s data and reads it again next time', async () => {
  const { settleScopedActions } = await import('../../src/renderer/helpers/dataScopeActions.js')
  const { getDataScope, setDataScope } = await import('../../src/datastores/handlers/dataScope.js')
  const { trackDataScopeLoad } = await import('../../src/renderer/helpers/sync-data-scope.js')
  const code = (await readFile(new URL('../../src/renderer/store/modules/profiles.js', import.meta.url), 'utf8'))
    .replace(/^import[\s\S]*?from '[^']+'\n/gm, '')
    .replace('export default', 'const module =')
  const { actions } = vm.runInNewContext(`${code}\nmodule`, {
    MAIN_PROFILE_ID,
    THEME_BG_COLOR: '#000000',
    THEME_TEXT_COLOR: '#ffffff',
    DEFAULT_PROFILE_ICON: {},
    getDataScope,
    setDataScope,
    settleScopedActions,
    trackDataScopeLoad,
    console: { error() {} },
  })
  // The playlist Autoplay choices stand for the previous profile's playlists, which can share IDs with this one's.
  const shown = { history: ['previous'], watchStats: ['previous'], syncedWatchStats: ['previous'], playlistAutoplay: ['previous'] }
  let failHistory = true
  const reads = []
  const shownWhileLoading = []
  const context = {
    getters: { getActiveDataScope: 'separate' },
    rootGetters: { getRecommendationEpoch: null, getEnableWatchStats: true },
    commit: (name, value) => {
      if (name === 'setHistoryDeferred') shown.historyUnread = value
      if (name === 'setPlaylistsDeferred') shown.playlistsUnread = value
      if (name === 'setHistoryCacheSorted') shown.history = []
      if (name === 'clearWatchStats') shown.watchStats = []
      if (name === 'setSyncedWatchStats') shown.syncedWatchStats = []
      if (name === 'clearPlaylistAutoplayState') shown.playlistAutoplay = []
    },
    dispatch: async name => {
      reads.push(name)
      // What shows while the switch loads. The loads catch errors, so the test checks it afterwards.
      if (name === 'grabHistory') shownWhileLoading.push(structuredClone(shown))
      // A read can also reject.
      if (name === 'grabHistory' && failHistory) throw new Error('Unable to read the history')
      if (name === 'grabHistory') return true
      if (name === 'grabAllPlaylists') return !failHistory
      if (name === 'grabWatchStats') shown.watchStats = ['separate']
      return true
    },
  }
  try {
    setDataScope(null)
    await actions.loadDataScope(context)
    // Until a read succeeds, writes and syncs read the history and playlists
    // again instead of taking the cleared lists for the profile's data.
    assert.deepEqual(shown, { history: [], watchStats: ['separate'], syncedWatchStats: [], playlistAutoplay: [], historyUnread: true, playlistsUnread: true })
    failHistory = false
    reads.length = 0
    await actions.loadDataScope(context)
    assert.ok(reads.includes('grabHistory'), 'the next load reads the profile again')
    reads.length = 0
    await actions.loadDataScope(context)
    assert.deepEqual(reads, [], 'a complete load is not repeated')
    // None of the previous profile's data shows while a switch loads.
    const cleared = { history: [], watchStats: [], syncedWatchStats: [], playlistAutoplay: [], historyUnread: true, playlistsUnread: true }
    assert.deepEqual(shownWhileLoading, [cleared, cleared])
  } finally {
    setDataScope(null)
  }
})

test('a separate profile keeps its own feed seen marks, pruned by its own history and deleted with it', async () => {
  const { db, scopedHandlers, Profiles, Settings } = fixture()
  await db.settings.insertAsync({ _id: 'historyWatchedStatusMigrated', value: true })
  await db.profiles.insertAsync({ _id: 'separate', separate: true, subscriptions: [] })
  const marks = setting => db.settings.findOneAsync({ _id: setting }).then(doc => JSON.parse(doc?.value ?? '[]').map(mark => mark.videoId ?? mark.postId))
  const separateVideos = seenMarkSettings.seenMarksSettingId('subscriptionSeenVideos', 'separate')
  const separatePosts = seenMarkSettings.seenMarksSettingId('subscriptionSeenPosts', 'separate')

  // Only the separate profile watched this video, so only its mark leaves.
  await scopedHandlers('separate').history.upsert({ videoId: 'watchedHere', isWatched: true, timeWatched: 1 })
  await Settings.mergeSeenVideos({ videos: [{ videoId: 'watchedHere' }, { videoId: 'separateVideo' }] }, 'separate')
  await Settings.mergeSeenVideos({ videos: [{ videoId: 'watchedHere' }] }, null)
  await Settings.mergeSeenPosts({ posts: [{ postId: 'separatePost' }] }, 'separate')
  assert.deepEqual(await marks(separateVideos), ['separateVideo'])
  assert.deepEqual(await marks('subscriptionSeenVideos'), ['watchedHere'])
  assert.deepEqual(await marks(separatePosts), ['separatePost'])
  assert.deepEqual(await marks('subscriptionSeenPosts'), [])

  await Profiles.delete('separate')
  assert.equal(await db.settings.findOneAsync({ _id: separateVideos }), null)
  assert.equal(await db.settings.findOneAsync({ _id: separatePosts }), null)
  assert.deepEqual(await marks('subscriptionSeenVideos'), ['watchedHere'])
  // A mark that waited behind the deletion doesn't bring the profile's data back.
  await assert.rejects(Settings.mergeSeenVideos({ videos: [{ videoId: 'late' }] }, 'separate'), /gone/)
  assert.equal(await db.settings.findOneAsync({ _id: separateVideos }), null)
})
