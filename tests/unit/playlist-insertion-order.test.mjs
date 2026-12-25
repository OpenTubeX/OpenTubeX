import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import { SqliteDatastore } from '../../src/datastores/sqlite.js'
import { createNodeSqliteDriver } from '../../src/datastores/sqliteNode.js'
import { DBActions, IpcChannels, PlaylistVideoAddResult, SyncEvents } from '../../src/constants.js'
import { incrementPlaylistVideoCounts } from '../../src/renderer/helpers/playlist-video-counts.js'
import { playlistTakesVideo } from '../../src/renderer/helpers/externalMediaHistory.js'
import { toRaw } from 'vue'

const source = await readFile(new URL('../../src/datastores/handlers/base.js', import.meta.url), 'utf8')
const storeSource = await readFile(new URL('../../src/renderer/store/modules/playlists.js', import.meta.url), 'utf8')
const mutations = vm.runInNewContext(storeSource.slice(storeSource.indexOf('const mutations ='), storeSource.indexOf('\nexport default')) + '\nmutations', { incrementPlaylistVideoCounts, toRaw, updateQuickBookmarkCountsForPlaylist () {} })
const playlistTasksSource = await readFile(new URL('../../src/renderer/helpers/playlistTasks.js', import.meta.url), 'utf8')
const refreshSource = playlistTasksSource.slice(playlistTasksSource.indexOf('export async function addMissingPlaylistVideos('), playlistTasksSource.indexOf('/**', playlistTasksSource.indexOf('export async function addMissingPlaylistVideos(')))
  .replace('export ', '')
const datastoreIpcSource = await readFile(new URL('../../src/main/datastoreIpc.js', import.meta.url), 'utf8')
const bulkIpcSource = datastoreIpcSource.slice(datastoreIpcSource.indexOf('      case DBActions.PLAYLISTS.UPSERT_VIDEOS:'), datastoreIpcSource.indexOf('      case DBActions.GENERAL.DELETE:', datastoreIpcSource.indexOf('      case DBActions.PLAYLISTS.UPSERT_VIDEOS:')))
const bulkActionSource = storeSource.slice(storeSource.indexOf('  async addVideos({ commit, dispatch, state }'), storeSource.indexOf('  async grabAllPlaylists('))
const singleActionSource = storeSource.slice(storeSource.indexOf('  addVideo({ commit, dispatch, state }'), storeSource.indexOf('  async addVideos({ commit, dispatch, state }'))
const promptSource = await readFile(new URL('../../src/renderer/components/FtPlaylistAddVideoPrompt/FtPlaylistAddVideoPrompt.vue', import.meta.url), 'utf8')
const promptSaveSource = promptSource.slice(promptSource.search(/(?:async )?function addSelectedToPlaylists\(/), promptSource.indexOf("/** @type {import('vue').ComputedRef<object>} */\nconst newPlaylistDefaultProperties"))

// The prompt's save reads the playlists from the store, as it can finish after the prompt has closed.
function promptSave({ allPlaylists, store, ...context }) {
  return vm.runInNewContext(promptSaveSource + '\naddSelectedToPlaylists', {
    toRaw,
    pendingVideos: { value: null },
    playlistTakesVideo,
    ...context,
    store: { ...store, getters: { getPlaylist: id => allPlaylists.value.find(playlist => playlist._id === id) } },
  })
}

function storeActions(handlers) {
  return vm.runInNewContext(`({ ${singleActionSource} ${bulkActionSource} })`, {
    DBPlaylistHandlers: handlers,
    PlaylistVideoAddResult,
    whenPlaylistsWritable: async () => {},
    pendingVideoAdds: new Map(),
    generateRandomUniqueId: () => crypto.randomUUID(),
    deepCopy: value => JSON.parse(JSON.stringify(value)),
    processToBeAddedPlaylistVideo: () => {},
    removeUndesiredVideoAttributes: () => {},
    reportYouTubePlaylistChange: () => {},
    playlistTakesVideo,
    console,
  })
}

const loadPlaylists = db => vm.runInNewContext(source.slice(source.indexOf('class Playlists {'), source.indexOf('\nclass SearchHistory {')) + '\nPlaylists', { db, PlaylistVideoAddResult })

async function fixture(addVideosToTop) {
  const db = { playlists: new SqliteDatastore({ driver: createNodeSqliteDriver(':memory:'), childField: 'videos' }) }
  const Playlists = loadPlaylists(db)
  const playlist = { _id: 'custom', videos: [{ videoId: 'first' }, { videoId: 'second' }], ...(addVideosToTop === undefined ? {} : { addVideosToTop }) }
  await db.playlists.insertAsync(playlist)
  return { db, Playlists, state: { playlists: [playlist], playlistVideoCounts: new Map([['first', 1], ['second', 1]]) } }
}

for (const preference of [undefined, false, true]) {
  test(`single and bulk additions respect per-playlist insertion preference ${preference}`, async () => {
    const { db, Playlists, state } = await fixture(preference)
    const videoData = { videoId: 'single' }
    const single = await Playlists.upsertVideoByPlaylistId('custom', 10, videoData)
    assert.equal(single.status, PlaylistVideoAddResult.ADDED)
    mutations.addVideo(state, { _id: 'custom', ...single, videoData })
    const expected = preference ? ['single', 'first', 'second'] : ['first', 'second', 'single']
    assert.deepEqual(Array.from((await db.playlists.findOneAsync({ _id: 'custom' })).videos, v => v.videoId), expected)
    assert.deepEqual(Array.from(state.playlists[0].videos, v => v.videoId), expected)

    const videos = [{ videoId: 'batch-a' }, { videoId: 'batch-b' }]
    const bulk = await Playlists.upsertVideosByPlaylistId('custom', 20, videos)
    mutations.addVideos(state, { _id: 'custom', ...bulk })
    const all = preference ? ['batch-a', 'batch-b', ...expected] : [...expected, 'batch-a', 'batch-b']
    const saved = await db.playlists.findOneAsync({ _id: 'custom' })
    assert.deepEqual(Array.from(saved.videos, v => v.videoId), all)
    assert.deepEqual(Array.from(state.playlists[0].videos, v => v.videoId), all)
    assert.equal(saved.lastUpdatedAt, 20)
    assert.equal(state.playlists[0].lastUpdatedAt, 20)
    assert.equal(state.playlistVideoCounts.get('batch-a'), 1)
    assert.equal(state.playlistVideoCounts.get('single'), 1)
  })
}

test('top insertion still deduplicates simultaneous single-video adds and never recreates a deleted playlist', async () => {
  const { db, Playlists } = await fixture(true)
  const results = await Promise.all(Array.from({ length: 3 }, () => Playlists.upsertVideoByPlaylistId('custom', 10, { videoId: 'new' })))
  assert.equal(results.filter(result => result.status === PlaylistVideoAddResult.ADDED).length, 1)
  assert.equal(results.filter(result => result.status === PlaylistVideoAddResult.ALREADY_PRESENT).length, 2)
  assert.deepEqual(Array.from((await db.playlists.findOneAsync({ _id: 'custom' })).videos, v => v.videoId), ['new', 'first', 'second'])
  await db.playlists.removeAsync({ _id: 'custom' })
  assert.equal((await Playlists.upsertVideoByPlaylistId('custom', 20, { videoId: 'missing' })).status, PlaylistVideoAddResult.PLAYLIST_MISSING)
  assert.equal(await db.playlists.findOneAsync({ _id: 'custom' }), null)
})

test('retries after concurrent removal and preference changes without restoring removed videos', async () => {
  const { db, Playlists } = await fixture(true)
  const prepend = db.playlists.prependMembersAsync.bind(db.playlists)
  let intercepted = false
  db.playlists.prependMembersAsync = async (...args) => {
    if (!intercepted) {
      intercepted = true
      await db.playlists.updateAsync({ _id: 'custom' }, { $pull: { videos: { videoId: 'first' } }, $set: { addVideosToTop: false, playlistName: 'Renamed' } })
    }
    return prepend(...args)
  }
  await Playlists.upsertVideosByPlaylistId('custom', 30, [{ videoId: 'batch-a' }, { videoId: 'batch-b' }])
  const saved = await db.playlists.findOneAsync({ _id: 'custom' })
  assert.deepEqual(Array.from(saved.videos, v => v.videoId), ['second', 'batch-a', 'batch-b'])
  assert.equal(saved.playlistName, 'Renamed')
  assert.equal(saved.addVideosToTop, false)
})

test('a concurrent reorder stamped in the same millisecond is detected', async () => {
  const { db, Playlists } = await fixture(false)
  await db.playlists.updateAsync({ _id: 'custom' }, { $set: { lastUpdatedAt: 15 } })
  const update = db.playlists.updateAsync.bind(db.playlists)
  let intercepted = false
  db.playlists.updateAsync = async (query, changes, options) => {
    // Prepending compares the list; appending checks the timestamp.
    if (!intercepted && (query.$where || changes.$push)) {
      intercepted = true
      await update({ _id: 'custom' }, { $set: { videos: [{ videoId: 'second' }, { videoId: 'first', title: 'Renamed' }], lastUpdatedAt: 15 } })
    }
    return update(query, changes, options)
  }
  await Playlists.upsertVideoByPlaylistId('custom', 20, { videoId: 'new' })
  const saved = await db.playlists.findOneAsync({ _id: 'custom' })
  assert.deepEqual(saved.videos, [{ videoId: 'second' }, { videoId: 'first', title: 'Renamed' }, { videoId: 'new' }])
})

test('a concurrent edit that keeps the video count is detected by its timestamp', async () => {
  const { db, Playlists } = await fixture(false)
  const update = db.playlists.updateAsync.bind(db.playlists)
  let intercepted = false
  db.playlists.updateAsync = async (query, changes, options) => {
    // Prepending compares the list; appending checks the timestamp.
    if (!intercepted && (query.$where || changes.$push)) {
      intercepted = true
      await update({ _id: 'custom' }, { $set: { videos: [{ videoId: 'second' }, { videoId: 'first' }], lastUpdatedAt: 15 } })
    }
    return update(query, changes, options)
  }
  await Playlists.upsertVideoByPlaylistId('custom', 20, { videoId: 'new' })
  const saved = await db.playlists.findOneAsync({ _id: 'custom' })
  assert.deepEqual(Array.from(saved.videos, v => v.videoId), ['second', 'first', 'new'])
  assert.equal(saved.lastUpdatedAt, 20)
})

test('simultaneous bulk and single additions preserve every entry', async () => {
  const { db, Playlists } = await fixture(true)
  await Promise.all([
    Playlists.upsertVideosByPlaylistId('custom', 10, [{ videoId: 'batch-a' }, { videoId: 'batch-b' }]),
    Playlists.upsertVideoByPlaylistId('custom', 20, { videoId: 'single' }),
  ])
  const saved = await db.playlists.findOneAsync({ _id: 'custom' })
  const ids = Array.from(saved.videos, v => v.videoId)
  assert.deepEqual(ids.slice(-2), ['first', 'second'])
  assert.deepEqual(ids.slice(0, 3).sort(), ['batch-a', 'batch-b', 'single'])
  assert.equal(ids.indexOf('batch-b'), ids.indexOf('batch-a') + 1)
})

for (const preference of [false, true]) {
  test(`source refresh preserves missing videos in source order with top insertion ${preference}`, async () => {
    const { db, Playlists, state } = await fixture(preference)
    const playlist = state.playlists[0]
    const sourceVideos = [{ videoId: 'first' }, { videoId: 'source-a' }, { videoId: 'source-b' }, { videoId: 'source-a' }]
    const actions = storeActions(Playlists)
    let firstSave = true
    playlist.sourcePlaylistId = 'source'
    const refresh = vm.runInNewContext(refreshSource + '\naddMissingPlaylistVideos', {
      addingMissingVideos: new Set(),
      addsNewSourceVideos: () => false,
      getDataScope: () => null,
      sourceLockName: id => id,
      withLock: (_name, callback) => callback(),
      loadPlaylistVideos: () => ({ promise: Promise.resolve(sourceVideos) }),
      store: {
        getters: { getPlaylist: () => playlist },
        dispatch: async (action, payload) => {
          const saved = await actions[action]({ state, commit: (name, data) => mutations[name](state, data) }, payload)
          if (preference && firstSave) {
            firstSave = false
            await db.playlists.updateAsync({ _id: 'custom' }, { $set: { addVideosToTop: false } })
            playlist.addVideosToTop = false
          }
          return saved
        },
      },
      i18n: { global: { t: value => value } },
      showToast: () => {},
      showUpdateFailedToast: () => assert.fail('The refresh must be saved'),
      console,
    })
    await refresh('custom')
    const expected = preference ? ['source-a', 'source-b', 'first', 'second'] : ['first', 'second', 'source-a', 'source-b']
    assert.deepEqual(Array.from(playlist.videos, video => video.videoId), expected)
    assert.deepEqual(Array.from((await db.playlists.findOneAsync({ _id: 'custom' })).videos, video => video.videoId), expected)
    assert.deepEqual(sourceVideos.map(video => video.videoId), ['first', 'source-a', 'source-b', 'source-a'])
  })
}

test('more than five simultaneous additions all persist without losing entries', async () => {
  const { db, Playlists } = await fixture(true)
  const results = await Promise.allSettled(Array.from({ length: 12 }, (_, index) =>
    Playlists.upsertVideoByPlaylistId('custom', 30, { videoId: `concurrent-${index}` })))
  assert.equal(results.filter(result => result.status === 'rejected').length, 0)
  assert.ok(results.every(result => result.value.status === PlaylistVideoAddResult.ADDED))
  assert.equal((await db.playlists.findOneAsync({ _id: 'custom' })).videos.length, 14)
})

test('bulk IPC reports a missing playlist without broadcasting unpersisted additions', async () => {
  const { db, Playlists } = await fixture(true)
  const broadcasts = []
  const handle = vm.runInNewContext(`(async (data) => { switch (${DBActions.PLAYLISTS.UPSERT_VIDEOS}) { ${bulkIpcSource} } })`, {
    DBActions,
    IpcChannels,
    SyncEvents,
    PlaylistVideoAddResult,
    handlers: { playlists: Playlists },
    scope: null,
    syncOtherWindows: (...args) => broadcasts.push(args),
    event: {},
  })
  await db.playlists.removeAsync({ _id: 'custom' })
  assert.equal((await handle({ _id: 'custom', lastUpdatedAt: 30, videos: [{ videoId: 'missing' }] })).status, PlaylistVideoAddResult.PLAYLIST_MISSING)
  assert.equal(broadcasts.length, 0)
})

test('bulk IPC broadcasts the committed direction and only the entries actually inserted', async () => {
  const { db, Playlists, state } = await fixture(true)
  const broadcasts = []
  const handle = vm.runInNewContext(`(async (data) => { switch (${DBActions.PLAYLISTS.UPSERT_VIDEOS}) { ${bulkIpcSource} } })`, {
    DBActions,
    IpcChannels,
    SyncEvents,
    PlaylistVideoAddResult,
    handlers: { playlists: Playlists },
    scope: null,
    syncOtherWindows: (...args) => broadcasts.push(args),
    event: {},
  })
  await handle({ _id: 'custom', lastUpdatedAt: 30, deduplicate: true, videos: [{ videoId: 'first' }, { videoId: 'new' }, { videoId: 'new' }] })
  assert.equal(broadcasts.length, 1)
  const payload = broadcasts[0][3].data
  assert.equal(payload.addVideosToTop, true)
  assert.deepEqual(Array.from(payload.videos, video => video.videoId), ['new'])
  state.playlists[0].addVideosToTop = false
  mutations.addVideos(state, payload)
  assert.deepEqual(Array.from(state.playlists[0].videos, video => video.videoId), Array.from((await db.playlists.findOneAsync({ _id: 'custom' })).videos, video => video.videoId))
})

test('bulk store action never commits additions rejected by the datastore', async () => {
  const { db, Playlists } = await fixture(true)
  await db.playlists.removeAsync({ _id: 'custom' })
  const commits = []
  const action = vm.runInNewContext(`({ ${bulkActionSource} }).addVideos`, {
    DBPlaylistHandlers: Playlists,
    PlaylistVideoAddResult,
    whenPlaylistsWritable: async () => {},
    generateRandomUniqueId: () => 'new-item',
    removeUndesiredVideoAttributes: () => {},
    playlistTakesVideo,
    console,
  })
  const saved = await action({ state: { playlists: [] }, commit: (...args) => commits.push(args) }, { _id: 'custom', videos: [{ videoId: 'missing' }] })
  assert.equal(saved, false)
  assert.equal(commits.length, 0)
})

test('playlists synced with YouTube refuse media from other sites, which sync would remove with them', async () => {
  const { db, Playlists, state } = await fixture(false)
  const linked = { _id: 'linked', playlistName: 'Watch later', youTube: { playlistId: 'WL', accountKey: 'key' }, videos: [] }
  await db.playlists.insertAsync(linked)
  state.playlists.push(linked)
  const actions = storeActions(Playlists)
  const context = { state, commit: (name, payload) => mutations[name](state, payload) }
  const episode = { videoId: 'https://podcast.example.test/episodes/1.mp3', title: 'Episode' }
  const savedIds = async id => Array.from((await db.playlists.findOneAsync({ _id: id })).videos, video => video.videoId)

  assert.equal(await actions.addVideo(context, { _id: 'linked', videoData: { ...episode } }), false)
  assert.equal(await actions.addVideos(context, { _id: 'linked', videos: [episode] }), false)
  assert.equal(await actions.addVideos(context, { _id: 'linked', videos: [{ videoId: 'abcdefghijk' }, episode] }), true)
  assert.deepEqual(await savedIds('linked'), ['abcdefghijk'])
  assert.deepEqual(Array.from(state.playlists[1].videos, video => video.videoId), ['abcdefghijk'])
  // Playlists kept on this device take it.
  assert.equal(await actions.addVideo(context, { _id: 'custom', videoData: { ...episode } }), true)
  assert.deepEqual(await savedIds('custom'), ['first', 'second', episode.videoId])

  // The multi-video prompt leaves it out of the synced playlist, too.
  const writes = []
  await promptSave({
    saving: { value: false },
    selectedPlaylistIdList: { value: ['linked'] },
    allPlaylists: { value: [{ ...linked, videos: [] }] },
    toBeAddedToPlaylistVideoList: { value: [episode, { videoId: 'lmnopqrstuv' }] },
    addingDuplicateVideosEnabled: { value: false },
    store: { dispatch: async (_action, payload) => { writes.push(payload); return true } },
    showToast: () => {},
    t: value => value,
    hide: () => {},
  })()
  assert.deepEqual(writes.map(payload => payload.videos.map(video => video.videoId)), [['lmnopqrstuv']])
})

test('the bulk prompt waits for writes and reports failure without a success toast', async () => {
  let finishWrite
  const pendingWrite = new Promise(resolve => { finishWrite = resolve })
  const toasts = []
  const saving = { value: false }
  let writes = 0
  const save = promptSave({
    saving,
    selectedPlaylistIdList: { value: ['custom'] },
    allPlaylists: { value: [{ _id: 'custom', playlistName: 'Weekend watching', videos: [] }] },
    toBeAddedToPlaylistVideoList: { value: [{ videoId: 'new' }, { videoId: 'other' }] },
    addingDuplicateVideosEnabled: { value: false },
    store: { dispatch: () => { writes++; return pendingWrite } },
    showToast: toast => toasts.push(toast),
    t: value => value,
    hide: () => {},
  })
  const pending = save()
  assert.equal(toasts.length, 0)
  assert.equal(saving.value, true)
  await save()
  assert.equal(writes, 1, 'repeated Save activation must not duplicate an in-flight batch')
  finishWrite(false)
  await pending
  assert.equal(saving.value, false)
  assert.equal(toasts.length, 1)
  assert.ok(toasts[0].message.includes('There was an issue with updating this playlist.'))
  assert.ok(toasts[0].message.startsWith('Weekend watching: '))
})

test('renderer insertion uses the committed direction when the preference changes before the reply', async () => {
  const { db, Playlists, state } = await fixture(true)
  const actions = storeActions({
    upsertVideoByPlaylistId: async (...args) => {
      const result = await Playlists.upsertVideoByPlaylistId(...args)
      state.playlists[0].addVideosToTop = false
      return result
    },
  })
  await actions.addVideo({ state, commit: (name, payload) => mutations[name](state, payload) }, { _id: 'custom', videoData: { videoId: 'new' } })
  assert.deepEqual(Array.from(state.playlists[0].videos, video => video.videoId), Array.from((await db.playlists.findOneAsync({ _id: 'custom' })).videos, video => video.videoId))
})

for (const allowDuplicates of [false, true]) {
  test(`bulk saves keep duplicate policy ${allowDuplicates} after it changes while saving`, async () => {
    const toggle = { value: allowDuplicates }
    const writes = []
    const toasts = []
    const save = promptSave({
      saving: { value: false },
      selectedPlaylistIdList: { value: ['first', 'second'] },
      allPlaylists: { value: ['first', 'second'].map(_id => ({ _id, videos: [{ videoId: 'existing' }] })) },
      toBeAddedToPlaylistVideoList: { value: [{ videoId: 'existing' }, { videoId: 'new' }] },
      addingDuplicateVideosEnabled: toggle,
      store: { dispatch: async (_action, payload) => { writes.push(payload); toggle.value = !allowDuplicates; return true } },
      showToast: toast => toasts.push(toast),
      t: (_key, params) => `Saved to ${params.playlistCount}`,
      hide: () => {},
    })
    await save()
    assert.equal(writes.length, 2)
    for (const payload of writes) {
      assert.deepEqual(Array.from(payload.videos, video => video.videoId), allowDuplicates ? ['existing', 'new'] : ['new'])
    }
    assert.equal(toasts[0].message, 'Saved to 2')
  })
}

test('an insertion retry does not overwrite a newer playlist timestamp', async () => {
  const { db, Playlists } = await fixture(true)
  const prepend = db.playlists.prependMembersAsync.bind(db.playlists)
  let intercepted = false
  db.playlists.prependMembersAsync = async (...args) => {
    if (!intercepted) {
      intercepted = true
      await db.playlists.updateAsync({ _id: 'custom' }, { $set: { lastUpdatedAt: 100 } })
    }
    return prepend(...args)
  }
  await Playlists.upsertVideoByPlaylistId('custom', 30, { videoId: 'new' })
  assert.equal((await db.playlists.findOneAsync({ _id: 'custom' })).lastUpdatedAt, 100)
})

test('adding videos to a large playlist reads and writes only the entries it needs', async t => {
  const driver = createNodeSqliteDriver(':memory:')
  t.after(() => driver.close())
  const statements = []
  let memberRows = 0
  const playlists = new SqliteDatastore({
    childField: 'videos',
    driver: {
      ...driver,
      async execute (list, transaction) {
        statements.push(...list.map(([sql]) => sql))
        const results = await driver.execute(list, transaction)
        list.forEach(([sql], index) => { if (/^SELECT (parent, )?data FROM children/.test(sql)) memberRows += results[index].length })
        return results
      },
    },
  })
  const Playlists = loadPlaylists({ playlists })
  const videos = Array.from({ length: 10000 }, (_, index) => ({ videoId: `video-${index}`, playlistItemId: `item-${index}`, title: `Video ${index}` }))
  await playlists.insertAsync({ _id: 'large', playlistName: 'Large', videos, lastUpdatedAt: 1 })
  const measure = async operation => {
    statements.length = 0
    memberRows = 0
    const result = await operation()
    const count = sql => statements.filter(statement => statement.startsWith(sql)).length
    return { result, memberRows, inserted: count('INSERT INTO children'), deleted: count('DELETE FROM children'), compared: count('SELECT pos, data FROM children') }
  }

  const single = await measure(() => Playlists.upsertVideoByPlaylistId('large', 10, { videoId: 'new', playlistItemId: 'item-new' }))
  assert.equal(single.result.status, PlaylistVideoAddResult.ADDED)
  assert.equal(single.result.lastUpdatedAt, 10)
  assert.deepEqual({ ...single, result: undefined }, { result: undefined, memberRows: 0, inserted: 1, deleted: 0, compared: 0 }, 'the duplicate check reads only matching entries')

  const present = await measure(() => Playlists.upsertVideoByPlaylistId('large', 20, { videoId: 'video-5000' }))
  assert.equal(present.result.status, PlaylistVideoAddResult.ALREADY_PRESENT)
  assert.equal(present.memberRows, 1)

  const bulk = await measure(() => Playlists.upsertVideosByPlaylistId('large', 30, [{ videoId: 'a', playlistItemId: 'item-a' }, { videoId: 'b', playlistItemId: 'item-b' }]))
  assert.equal(bulk.result.status, PlaylistVideoAddResult.ADDED)
  assert.deepEqual([bulk.memberRows, bulk.inserted], [0, 2], 'appending without the duplicate check reads no entries')

  const saved = await playlists.findOneAsync({ _id: 'large' })
  assert.deepEqual(saved.videos.slice(-3).map(video => video.videoId), ['new', 'a', 'b'])
  assert.equal(saved.videos.length, 10003)
  assert.equal(saved.lastUpdatedAt, 30)
})

test('an appended video is checked again when another write changes the playlist first', async () => {
  const { db, Playlists } = await fixture(false)
  const update = db.playlists.updateAsync.bind(db.playlists)
  let intercepted = false
  db.playlists.updateAsync = async (query, changes, options) => {
    if (!intercepted && changes.$push) {
      intercepted = true
      await update({ _id: 'custom' }, { $push: { videos: { videoId: 'new', playlistItemId: 'synced' } }, $set: { lastUpdatedAt: 100, playlistName: 'Renamed' } })
    }
    return update(query, changes, options)
  }
  assert.equal((await Playlists.upsertVideoByPlaylistId('custom', 30, { videoId: 'new' })).status, PlaylistVideoAddResult.ALREADY_PRESENT)
  const saved = await db.playlists.findOneAsync({ _id: 'custom' })
  assert.deepEqual(Array.from(saved.videos, v => v.videoId), ['first', 'second', 'new'])
  assert.equal(saved.playlistName, 'Renamed')
  assert.equal(saved.lastUpdatedAt, 100)
})

test('a top insertion does not add a video that a write keeping the timestamp added meanwhile', async () => {
  const { db, Playlists } = await fixture(true)
  const prepend = db.playlists.prependMembersAsync.bind(db.playlists)
  let intercepted = false
  // Restores add videos without a newer timestamp
  db.playlists.prependMembersAsync = async (...args) => {
    if (!intercepted) {
      intercepted = true
      await db.playlists.updateAsync({ _id: 'custom' }, { $push: { videos: { videoId: 'new' } } })
    }
    return prepend(...args)
  }
  const result = await Playlists.upsertVideoByPlaylistId('custom', 30, { videoId: 'new' })
  assert.equal(result.status, PlaylistVideoAddResult.ALREADY_PRESENT)
  const saved = await db.playlists.findOneAsync({ _id: 'custom' })
  assert.deepEqual(Array.from(saved.videos, v => v.videoId), ['first', 'second', 'new'])
})
