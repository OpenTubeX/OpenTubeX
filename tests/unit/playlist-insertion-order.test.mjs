import assert from 'node:assert/strict'
import test from 'node:test'
import { ref } from 'vue'
import { SqliteDatastore } from '../../src/datastores/sqlite.js'
import { createNodeSqliteDriver } from '../../src/datastores/sqliteNode.js'
import { DBActions, IpcChannels, PlaylistVideoAddResult, SyncEvents } from '../../src/constants.js'
import { getSortedPlaylistItems } from '../../src/renderer/helpers/playlists.js'
import { playlistTakesVideo } from '../../src/renderer/helpers/externalMediaHistory.js'
import { loadDatastoreHandlers } from '../helpers/datastore-handlers.mjs'
import { loadModule } from '../helpers/load-module.mjs'
import { setUpComponent } from '../helpers/mount-component.mjs'

const { mutations } = (await loadModule('src/renderer/store/modules/playlists.js')).default

/**
 * The multi-video prompt with all of these playlists selected. Its save reads
 * them from the store, as it can finish after the prompt has closed.
 */
async function openPrompt({ playlists, videos, addVideos }) {
  const toasts = []
  const prompt = await setUpComponent('src/renderer/components/FtPlaylistAddVideoPrompt/FtPlaylistAddVideoPrompt.vue', {
    stand: {
      playlistTakesVideo,
      showToast: toast => toasts.push(toast),
      useI18n: () => ({ t: (key, params) => params ? `${key} ${JSON.stringify(params)}` : key, locale: ref('en-US') }),
      store: {
        dispatch: async (action, payload) => { if (action === 'addVideos') return addVideos(payload) },
        commit() {},
        getters: { getAllPlaylists: playlists, getPlaylist: id => playlists.find(playlist => playlist._id === id), getToBeAddedToPlaylistVideoList: videos },
      },
    },
  })
  prompt.selectedPlaylistIdList.value = playlists.map(({ _id }) => _id)
  return { prompt, toasts }
}

const storeActions = async DBPlaylistHandlers => (await loadModule('src/renderer/store/modules/playlists.js', { DBPlaylistHandlers })).default.actions

async function fixture(t, addVideosToTop) {
  const { db, Playlists } = await loadDatastoreHandlers(t)
  const playlist = { _id: 'custom', videos: [{ videoId: 'first' }, { videoId: 'second' }], ...(addVideosToTop === undefined ? {} : { addVideosToTop }) }
  await db.playlists.insertAsync(playlist)
  return { db, Playlists, state: { playlists: [playlist], playlistVideoCounts: new Map([['first', 1], ['second', 1]]) } }
}

for (const preference of [undefined, false, true]) {
  test(`single and bulk additions respect per-playlist insertion preference ${preference}`, async t => {
    const { db, Playlists, state } = await fixture(t, preference)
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

test('videos saved together in a new playlist keep their order when sorted by the date added', async t => {
  const { db, Playlists } = await loadDatastoreHandlers(t)
  // Every read of the clock finds the next millisecond.
  let time = 1000
  t.mock.method(Date, 'now', () => time++)
  const actions = await storeActions(Playlists)
  const context = {
    state: { playlists: [] }, commit() {}, dispatch: async () => {}, getters: {},
  }
  const videos = ['first', 'second', 'third'].map(videoId => ({ videoId }))
  assert.equal(await actions.addPlaylist(context, { _id: 'new', playlistName: 'New', videos }), true)
  const saved = await db.playlists.findOneAsync({ _id: 'new' })
  assert.deepEqual(getSortedPlaylistItems(saved.videos, 'date_added_descending', 'en-US').map(v => v.videoId), ['first', 'second', 'third'])
})

test('top insertion still deduplicates simultaneous single-video adds and never recreates a deleted playlist', async t => {
  const { db, Playlists } = await fixture(t, true)
  const results = await Promise.all(Array.from({ length: 3 }, () => Playlists.upsertVideoByPlaylistId('custom', 10, { videoId: 'new' })))
  assert.equal(results.filter(result => result.status === PlaylistVideoAddResult.ADDED).length, 1)
  assert.equal(results.filter(result => result.status === PlaylistVideoAddResult.ALREADY_PRESENT).length, 2)
  assert.deepEqual(Array.from((await db.playlists.findOneAsync({ _id: 'custom' })).videos, v => v.videoId), ['new', 'first', 'second'])
  await db.playlists.removeAsync({ _id: 'custom' })
  assert.equal((await Playlists.upsertVideoByPlaylistId('custom', 20, { videoId: 'missing' })).status, PlaylistVideoAddResult.PLAYLIST_MISSING)
  assert.equal(await db.playlists.findOneAsync({ _id: 'custom' }), null)
})

test('retries after concurrent removal and preference changes without restoring removed videos', async t => {
  const { db, Playlists } = await fixture(t, true)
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

test('appending keeps a reorder and rename saved in the same millisecond', async t => {
  const { db, Playlists } = await fixture(t, false)
  await db.playlists.updateAsync({ _id: 'custom' }, { $set: { lastUpdatedAt: 15 } })
  const update = db.playlists.updateAsync.bind(db.playlists)
  let intercepted = false
  db.playlists.updateAsync = async (query, changes, options) => {
    if (!intercepted && changes.$push) {
      intercepted = true
      await update({ _id: 'custom' }, { $set: { videos: [{ videoId: 'second' }, { videoId: 'first', title: 'Renamed' }], lastUpdatedAt: 15 } })
    }
    return update(query, changes, options)
  }
  await Playlists.upsertVideoByPlaylistId('custom', 20, { videoId: 'new' })
  const saved = await db.playlists.findOneAsync({ _id: 'custom' })
  assert.deepEqual(saved.videos, [{ videoId: 'second' }, { videoId: 'first', title: 'Renamed' }, { videoId: 'new' }])
  assert.equal(saved.lastUpdatedAt, 20)
})

test('simultaneous bulk and single additions preserve every entry', async t => {
  const { db, Playlists } = await fixture(t, true)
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
  test(`source refresh preserves missing videos in source order with top insertion ${preference}`, async t => {
    const { db, Playlists, state } = await fixture(t, preference)
    const playlist = state.playlists[0]
    const sourceVideos = [{ videoId: 'first' }, { videoId: 'source-a' }, { videoId: 'source-b' }, { videoId: 'source-a' }]
    const actions = await storeActions(Playlists)
    let firstSave = true
    playlist.sourcePlaylistId = 'source'
    const { addMissingPlaylistVideos: refresh } = await loadModule('src/renderer/helpers/playlistTasks.js', {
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
      showToast: () => {},
      showUpdateFailedToast: () => assert.fail('The refresh must be saved'),
    })
    await refresh('custom')
    const expected = preference ? ['source-a', 'source-b', 'first', 'second'] : ['first', 'second', 'source-a', 'source-b']
    assert.deepEqual(Array.from(playlist.videos, video => video.videoId), expected)
    assert.deepEqual(Array.from((await db.playlists.findOneAsync({ _id: 'custom' })).videos, video => video.videoId), expected)
    assert.deepEqual(sourceVideos.map(video => video.videoId), ['first', 'source-a', 'source-b', 'source-a'])
  })
}

test('more than five simultaneous additions all persist without losing entries', async t => {
  const { db, Playlists } = await fixture(t, true)
  const results = await Promise.allSettled(Array.from({ length: 12 }, (_, index) =>
    Playlists.upsertVideoByPlaylistId('custom', 30, { videoId: `concurrent-${index}` })))
  assert.equal(results.filter(result => result.status === 'rejected').length, 0)
  assert.ok(results.every(result => result.value.status === PlaylistVideoAddResult.ADDED))
  assert.equal((await db.playlists.findOneAsync({ _id: 'custom' })).videos.length, 14)
})

/** The main process's handler for windows that add videos to a playlist */
async function playlistsIpc(playlists) {
  const broadcasts = []
  let handle
  const { setupDatastoreIpc } = await loadModule('src/main/datastoreIpc.js', {
    baseHandlers: { scopedHandlers: () => ({ playlists }) },
    handleTrusted: (channel, handler) => { if (channel === IpcChannels.DB_PLAYLISTS) handle = handler },
    sendToOtherAppWindows: (_sender, _channel, message) => broadcasts.push(message),
    DBActions,
    IpcChannels,
    PlaylistVideoAddResult,
    SyncEvents,
    numberSyncMessage: message => message,
    writeSynced: (_channels, write) => write(),
  }, { shallow: true })
  setupDatastoreIpc({ datastoreRequests: { track: request => request } })
  return { broadcasts, addVideos: data => handle({}, { action: DBActions.PLAYLISTS.UPSERT_VIDEOS, data }) }
}

test('bulk IPC reports a missing playlist without broadcasting unpersisted additions', async t => {
  const { db, Playlists } = await fixture(t, true)
  const { broadcasts, addVideos } = await playlistsIpc(Playlists)
  await db.playlists.removeAsync({ _id: 'custom' })
  assert.equal((await addVideos({ _id: 'custom', lastUpdatedAt: 30, videos: [{ videoId: 'missing' }] })).result.status, PlaylistVideoAddResult.PLAYLIST_MISSING)
  assert.equal(broadcasts.length, 0)
})

test('bulk IPC broadcasts the committed direction and only the entries actually inserted', async t => {
  const { db, Playlists, state } = await fixture(t, true)
  const { broadcasts, addVideos } = await playlistsIpc(Playlists)
  await addVideos({ _id: 'custom', lastUpdatedAt: 30, deduplicate: true, videos: [{ videoId: 'first' }, { videoId: 'new' }, { videoId: 'new' }] })
  assert.equal(broadcasts.length, 1)
  const payload = broadcasts[0].data
  assert.equal(payload.addVideosToTop, true)
  assert.deepEqual(Array.from(payload.videos, video => video.videoId), ['new'])
  state.playlists[0].addVideosToTop = false
  mutations.addVideos(state, payload)
  assert.deepEqual(Array.from(state.playlists[0].videos, video => video.videoId), Array.from((await db.playlists.findOneAsync({ _id: 'custom' })).videos, video => video.videoId))
})

test('bulk store action never commits additions rejected by the datastore', async t => {
  const { db, Playlists } = await fixture(t, true)
  await db.playlists.removeAsync({ _id: 'custom' })
  const commits = []
  const { addVideos } = await storeActions(Playlists)
  const saved = await addVideos({ state: { playlists: [] }, commit: (...args) => commits.push(args) }, { _id: 'custom', videos: [{ videoId: 'missing' }] })
  assert.equal(saved, false)
  assert.equal(commits.length, 0)
})

test('playlists synced with YouTube refuse media from other sites, which sync would remove with them', async t => {
  const { db, Playlists, state } = await fixture(t, false)
  const linked = { _id: 'linked', playlistName: 'Watch later', youTube: { playlistId: 'WL', accountKey: 'key' }, videos: [] }
  await db.playlists.insertAsync(linked)
  state.playlists.push(linked)
  const actions = await storeActions(Playlists)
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
  const { prompt } = await openPrompt({
    playlists: [{ ...linked, videos: [] }],
    videos: [episode, { videoId: 'lmnopqrstuv' }],
    addVideos: payload => { writes.push(payload); return true },
  })
  await prompt.addSelectedToPlaylists()
  assert.deepEqual(writes.map(payload => payload.videos.map(video => video.videoId)), [['lmnopqrstuv']])
})

test('the bulk prompt waits for writes and reports failure without a success toast', async () => {
  const { promise: pendingWrite, resolve: finishWrite } = Promise.withResolvers()
  let writes = 0
  const { prompt, toasts } = await openPrompt({
    playlists: [{ _id: 'custom', playlistName: 'Weekend watching', videos: [] }],
    videos: [{ videoId: 'new' }, { videoId: 'other' }],
    addVideos: () => { writes++; return pendingWrite },
  })
  const pending = prompt.addSelectedToPlaylists()
  assert.equal(toasts.length, 0)
  assert.equal(prompt.saving.value, true)
  await prompt.addSelectedToPlaylists()
  assert.equal(writes, 1, 'repeated Save activation must not duplicate an in-flight batch')
  finishWrite(false)
  await pending
  assert.equal(prompt.saving.value, false)
  assert.equal(toasts.length, 1)
  assert.ok(toasts[0].message.includes('There was an issue with updating this playlist.'))
  assert.ok(toasts[0].message.startsWith('Weekend watching: '))
})

test('renderer insertion uses the committed direction when the preference changes before the reply', async t => {
  const { db, Playlists, state } = await fixture(t, true)
  const actions = await storeActions({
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
    const writes = []
    const { prompt, toasts } = await openPrompt({
      playlists: ['first', 'second'].map(_id => ({ _id, videos: [{ videoId: 'existing' }] })),
      videos: [{ videoId: 'existing' }, { videoId: 'new' }],
      addVideos(payload) {
        writes.push(payload)
        prompt.addingDuplicateVideosEnabled.value = !allowDuplicates
        return true
      },
    })
    prompt.addingDuplicateVideosEnabled.value = allowDuplicates
    await prompt.addSelectedToPlaylists()
    assert.equal(writes.length, 2)
    for (const payload of writes) {
      assert.deepEqual(Array.from(payload.videos, video => video.videoId), allowDuplicates ? ['existing', 'new'] : ['new'])
    }
    assert.match(toasts[0].message, /"playlistCount":2/)
  })
}

test('an insertion retry does not overwrite a newer playlist timestamp', async t => {
  const { db, Playlists } = await fixture(t, true)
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
  const { Playlists } = await loadModule('src/datastores/handlers/base.js', { db: { playlists } })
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

test('an appended video is checked again when another write changes the playlist first', async t => {
  const { db, Playlists } = await fixture(t, false)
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

test('a top insertion does not add a video that a write keeping the timestamp added meanwhile', async t => {
  const { db, Playlists } = await fixture(t, true)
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
