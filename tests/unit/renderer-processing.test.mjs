import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test, { after } from 'node:test'
import { Worker } from 'node:worker_threads'
import { gunzipSync } from 'node:zlib'
import { reactive } from 'vue'
import { createStore } from 'vuex'
import { executeBackgroundJob } from '../../src/renderer/helpers/background-job-operations.js'
import { BackgroundJobClient } from '../../src/renderer/helpers/background-job-client.js'
import { SyncServerDataLossError, SyncServerCancelledError } from '../../src/renderer/helpers/sync-server-errors.js'
import { createHistoryChangeTracker } from '../../src/renderer/helpers/sync-history-changes.js'
import { loadElectronDatastoreHandlers } from '../helpers/electron-datastore-handlers.mjs'
import { loadModule } from '../helpers/load-module.mjs'
import { loadLocalApi } from '../helpers/local-api.mjs'
import { loadSyncServer } from '../helpers/sync-server.mjs'

const historyChanges = createHistoryChangeTracker()

/** Workers without unfinished jobs. Starting one takes longer than most of the jobs. */
const idleWorkers = []
after(() => Promise.all(idleWorkers.map(worker => worker.terminate())))

function createJobs(onMessage = () => {}) {
  return new BackgroundJobClient(() => {
    const worker = idleWorkers.pop() ?? new Worker(new URL('../helpers/renderer-processing-worker.mjs', import.meta.url))
    const unfinished = new Set()
    const listeners = []
    const listen = (type, listener) => {
      worker.on(type, listener)
      listeners.push([type, listener])
    }
    listen('message', ({ type, id }) => { if (type === 'done' || type === 'error') unfinished.delete(id) })
    return {
      postMessage: value => { unfinished.add(value.id); worker.postMessage(value); onMessage(value) },
      terminate: () => {
        for (const [type, listener] of listeners) worker.off(type, listener)
        if (unfinished.size > 0) worker.terminate()
        else idleWorkers.push(worker)
      },
      addEventListener: (type, listener) => listen(type, value => listener(type === 'message' ? { data: value } : value)),
    }
  })
}

const syncContext = runBackgroundJob => loadSyncServer({ runBackgroundJob, historyChanges })

async function historyStore(DBHistoryHandlers) {
  const { default: history } = await loadModule('src/renderer/store/modules/history.js', { DBHistoryHandlers })
  const store = createStore({ modules: { history } })
  store.subscribe(mutation => historyChanges.record(mutation))
  return store
}

const historyRecord = (videoId, watchProgress = 15) => ({ videoId, authorId: 'UCtest', timeWatched: 1, watchProgress, lengthSeconds: 120 })
const remoteRecord = (videoId, watchProgress = 15) => ({
  video: { id: videoId, title: videoId, duration: 120, uploader: { id: 'UCtest', name: 'Channel' } },
  metadata: { added_date: 1, watched_state: 'watching', position_millis: watchProgress * 1000 },
})

test('history edits during transfer cannot become remote deletions or lose new progress', async () => {
  const records = Array.from({ length: 600 }, (_, index) => ({
    videoId: `video-${index}`, authorId: 'UCtest', timeWatched: index + 1, watchProgress: 15,
  }))
  const remote = records.map(record => ({
    video: { id: record.videoId, uploader: { id: 'UCtest' } },
    metadata: { added_date: record.timeWatched, watched_state: 'watching', position_millis: 15_000 },
  }))
  const history = { historyCacheSorted: records }
  let edited = false
  const jobs = createJobs(message => {
    if (edited || message.type !== 'chunk' || message.path[0] !== 'localHistory') return
    edited = true
    // The first chunk has already been cloned. Simulate watching an unsent
    // video and updating progress on a record in that first chunk.
    const [watched] = records.splice(599, 1)
    records.unshift({ ...watched, timeWatched: 1000 })
    records[1].watchProgress = 99
    historyChanges.record({ type: 'upsertToHistoryCache', payload: records[0] })
    historyChanges.record({ type: 'updateRecordWatchProgressInHistoryCache', payload: { videoId: records[1].videoId, watchProgress: 99 } })
  })
  const uploaded = []
  try {
    const sync = async previous => (await syncContext((...args) => jobs.run(...args))).syncHistory({
      getWatchHistory: async () => remote,
      applyWatchHistoryChanges: async (entries, deleted) => {
        assert.deepEqual(deleted, [])
        uploaded.push(...entries)
      },
    }, { state: { history }, dispatch: () => assert.fail('Newer local history must not be overwritten') }, previous)
    // The edits schedule their own sync, which uploads them.
    const snapshot = await sync(await sync(records.map(record => record.videoId)))
    assert.equal(Object.keys(snapshot).length, 600)
    assert.equal(uploaded.findLast(entry => entry.video.id === 'video-0')?.metadata.position_millis, 99_000)
    assert.equal(uploaded.findLast(entry => entry.video.id === 'video-599')?.metadata.added_date, 1000)
  } finally { jobs.dispose() }
})

test('background cloning preserves Dates and undefined inside nested Vue proxies', async () => {
  const jobs = createJobs()
  const date = new Date('2026-10-09T10:00:00Z')
  const value = reactive({ records: [reactive({ date, optional: undefined })] })
  try {
    assert.deepEqual(await jobs.run('clone', { value }), { records: [{ date, optional: undefined }] })
  } finally { jobs.dispose() }
})

test('history edits during serialization prevent stale writes and retry with fresh state', async () => {
  const local = { videoId: 'video', authorId: 'UCtest', timeWatched: 1, watchProgress: 15, lengthSeconds: 120 }
  const remote = [{
    video: { id: 'video', title: 'Video', duration: 120, uploader: { id: 'UCtest', name: 'Channel' } },
    metadata: { added_date: 1, watched_state: 'watching', position_millis: 30_000 },
  }]
  let edited = false
  const jobs = createJobs(message => {
    if (edited || message.type !== 'chunk' || !message.path.includes('updates')) return
    edited = true
    store.commit('upsertToHistoryCache', { ...local, watchProgress: 99 })
  })
  const writes = []
  const handlers = await loadElectronDatastoreHandlers({
    runBackgroundJob: (...args) => jobs.run(...args),
    window: { ftElectron: { dbHistory: async (action, value) => { writes.push(JSON.parse(value)[0]); return [] } } },
  })
  const store = await historyStore(handlers.history)
  store.commit('upsertToHistoryCache', local)
  const uploads = []
  let downloads = 0
  try {
    const snapshot = await (await syncContext((...args) => jobs.run(...args))).syncHistory({
      getWatchHistory: async () => { downloads++; return remote },
      applyWatchHistoryChanges: async entries => uploads.push(...entries),
    }, store)
    assert.equal(downloads, 2)
    // The retry can persist missing uploader metadata, but must use fresh progress.
    assert.equal(writes.length, 1)
    assert.deepEqual(writes[0].insertions, [])
    assert.deepEqual(writes[0].deletions, [])
    assert.equal(writes[0].updates.length, 1)
    assert.equal(writes[0].updates[0].watchProgress, 99)
    assert.equal(writes[0].updates[0].author, 'Channel')
    assert.equal(store.state.history.historyCacheById.video.watchProgress, 99)
    assert.equal(snapshot.video.position_millis, 99_000)
    assert.equal(uploads[0].metadata.position_millis, 99_000)
  } finally { jobs.dispose() }
})

test('a playback save while the datastore applies a sync is not overwritten and keeps arrivals', async () => {
  const jobs = createJobs()
  const stored = new Set()
  let edited = false
  const store = await historyStore({
    applySyncChanges: async (changes, assertActive) => {
      assertActive?.()
      // Like the datastore, keep already stored records instead of inserting them again.
      const skipped = changes.insertions.filter(record => stored.has(record.videoId)).map(record => record.videoId)
      for (const record of changes.insertions) stored.add(record.videoId)
      if (!edited) {
        edited = true
        // The save commits while the sync's write is still on its way to the datastore.
        store.commit('updateRecordWatchProgressInHistoryCache', { videoId: 'video', watchProgress: 99 })
      }
      return skipped
    },
  })
  store.commit('upsertToHistoryCache', historyRecord('video'))
  stored.add('video')
  try {
    await (await syncContext((...args) => jobs.run(...args))).syncHistory({
      getWatchHistory: async () => [remoteRecord('video', 30), remoteRecord('incoming')],
      applyWatchHistoryChanges: async () => {},
    }, store)
    assert.equal(store.state.history.historyCacheById.video.watchProgress, 99)
    assert.ok(store.state.history.historyCacheById.incoming, 'The datastore already holds the arrival')
  } finally { jobs.dispose() }
})

for (const backend of ['encrypted', 'legacy']) {
  for (const baseline of ['states', 'ids']) {
    test(`history re-added during ${backend} deletion survives and uploads with the next sync from a ${baseline} baseline`, async () => {
      const jobs = createJobs()
      let remote = ['kept', 're-added', 'incoming'].map(id => remoteRecord(id))
      const previous = baseline === 'ids'
        ? ['kept', 're-added']
        : {
            kept: remote[0].metadata, 're-added': remote[1].metadata,
          }
      const store = await historyStore({ applySyncChanges: async (changes, assertActive) => assertActive?.() })
      store.commit('upsertToHistoryCache', historyRecord('kept'))
      let edited = false
      const apply = async (upserts, deletions) => {
        remote = remote.filter(entry => !deletions.includes(entry.video.id) && !upserts.some(update => update.video.id === entry.video.id)).concat(upserts)
        if (!edited && deletions.includes('re-added')) {
          edited = true
          // Re-watch while the acknowledged deletion is still awaiting return.
          store.commit('upsertToHistoryCache', { ...historyRecord('re-added'), timeWatched: 2, watchProgress: 99 })
        }
      }
      const client = {
        getWatchHistory: async () => remote,
        ...(backend === 'encrypted'
          ? { applyWatchHistoryChanges: apply }
          : {
              deleteWatchHistory: id => apply([], [id]),
              supportsBulkSync: async () => true,
              putWatchHistoryBulk: entries => apply(entries, []),
            }),
      }
      try {
        const sync = async previous => (await syncContext((...args) => jobs.run(...args))).syncHistory(client, store, previous)
        // The edit schedules its own sync. This one must not overwrite or delete it.
        const first = await sync(previous)
        assert.equal(store.state.history.historyCacheById['re-added']?.watchProgress, 99)
        const snapshot = await sync(first)
        assert.equal(store.state.history.historyCacheById['re-added']?.watchProgress, 99)
        assert.equal(remote.find(entry => entry.video.id === 're-added')?.metadata.position_millis, 99_000)
        assert.equal(snapshot['re-added']?.position_millis, 99_000)
        assert.ok(store.state.history.historyCacheById.incoming, 'An unapplied remote-only arrival must remain an insertion')
        assert.ok(remote.some(entry => entry.video.id === 'incoming'))
      } finally { jobs.dispose() }
    })
  }
}

for (const backend of ['encrypted', 'legacy bulk', 'legacy single']) {
  for (const edit of ['remove', 'rewind']) {
    test(`${edit} during ${backend} upload survives and uploads with the next sync`, async () => {
      const jobs = createJobs()
      const store = await historyStore({ applySyncChanges: async (changes, assertActive) => assertActive?.() })
      store.commit('upsertToHistoryCache', historyRecord('kept'))
      store.commit('upsertToHistoryCache', historyRecord('uploaded', 60))
      let remote = [remoteRecord('kept'), ...(edit === 'rewind' ? [remoteRecord('uploaded')] : [])]
      const previous = { kept: remote[0].metadata, ...(edit === 'rewind' ? { uploaded: remote[1].metadata } : {}) }
      let edited = false
      const apply = async (upserts, deletions) => {
        remote = remote.filter(entry => !deletions.includes(entry.video.id) && !upserts.some(update => update.video.id === entry.video.id)).concat(upserts)
        if (!edited && upserts.some(entry => entry.video.id === 'uploaded')) {
          edited = true
          if (edit === 'remove') store.commit('removeFromHistoryCacheById', 'uploaded')
          else store.commit('updateRecordWatchProgressInHistoryCache', { videoId: 'uploaded', watchProgress: 5 })
        }
      }
      const client = {
        getWatchHistory: async () => remote,
        ...(backend === 'encrypted'
          ? { applyWatchHistoryChanges: apply }
          : {
              deleteWatchHistory: id => apply([], [id]),
              supportsBulkSync: async () => backend === 'legacy bulk',
              putWatchHistoryBulk: entries => apply(entries, []),
              putWatchHistory: entry => apply([entry], []),
            }),
      }
      try {
        const sync = async previous => (await syncContext((...args) => jobs.run(...args))).syncHistory(client, store, previous)
        const first = await sync(previous)
        assert.equal(store.state.history.historyCacheById.uploaded?.watchProgress, edit === 'remove' ? undefined : 5)
        const snapshot = await sync(first)
        if (edit === 'remove') {
          assert.equal(store.state.history.historyCacheById.uploaded, undefined)
          assert.equal(remote.some(entry => entry.video.id === 'uploaded'), false)
          assert.equal(snapshot.uploaded, undefined)
        } else {
          assert.equal(store.state.history.historyCacheById.uploaded.watchProgress, 5)
          assert.equal(remote.find(entry => entry.video.id === 'uploaded').metadata.position_millis, 5000)
          assert.equal(snapshot.uploaded.position_millis, 5000)
        }
      } finally { jobs.dispose() }
    })
  }
}

test('a rejected remote write is not retried just because history changed', async () => {
  const jobs = createJobs()
  const store = await historyStore({ applySyncChanges: () => assert.fail('An uncertain write must stop before local changes') })
  store.commit('upsertToHistoryCache', historyRecord('video', 60))
  const failure = new Error('Request failed after sending')
  let downloads = 0
  try {
    await assert.rejects((await syncContext((...args) => jobs.run(...args))).syncHistory({
      getWatchHistory: async () => { downloads++; return [remoteRecord('video')] },
      applyWatchHistoryChanges: async () => {
        store.commit('updateRecordWatchProgressInHistoryCache', { videoId: 'video', watchProgress: 5 })
        throw failure
      },
    }, store), error => error === failure)
    assert.equal(downloads, 1)
    assert.equal(store.state.history.historyCacheById.video.watchProgress, 5)
  } finally { jobs.dispose() }
})

test('a partial legacy write failure preserves the error and re-added local history', async () => {
  const jobs = createJobs()
  let applyingAllowed = false
  const store = await historyStore({ applySyncChanges: async () => assert.ok(applyingAllowed) })
  let snapshot = JSON.stringify({ history: ['kept', 'first', 'second'], subscriptions: ['channel'] })
  store.persistHistorySyncBaseline = async changes => {
    snapshot = await jobs.run('updateHistorySnapshot', { snapshot, ...changes })
  }
  store.commit('upsertToHistoryCache', historyRecord('kept'))
  let remote = ['kept', 'first', 'second'].map(id => remoteRecord(id))
  const failure = new Error('Second deletion failed')
  let downloads = 0
  try {
    await assert.rejects((await syncContext((...args) => jobs.run(...args))).syncHistory({
      getWatchHistory: async () => { downloads++; return remote },
      deleteWatchHistory: async id => {
        if (id === 'second') throw failure
        remote = remote.filter(entry => entry.video.id !== id)
        store.commit('upsertToHistoryCache', historyRecord(id, 99))
      },
    }, store, ['kept', 'first', 'second']), error => error === failure)
    assert.equal(downloads, 1)
    assert.equal(store.state.history.historyCacheById.first.watchProgress, 99)
    assert.deepEqual(JSON.parse(snapshot), { history: { kept: null, second: null }, subscriptions: ['channel'] })
    applyingAllowed = true
    await (await syncContext((...args) => jobs.run(...args))).syncHistory({
      getWatchHistory: async () => remote,
      deleteWatchHistory: async id => { remote = remote.filter(entry => entry.video.id !== id) },
      supportsBulkSync: async () => true,
      putWatchHistoryBulk: async entries => { remote.push(...entries) },
    }, store, JSON.parse(snapshot).history)
    assert.equal(store.state.history.historyCacheById.first.watchProgress, 99)
    assert.equal(remote.find(entry => entry.video.id === 'first').metadata.position_millis, 99_000)
  } finally { jobs.dispose() }
})

test('a stale data-loss error is retried, playback saves need no retry, and continuous edits stop after bounded retries', async () => {
  const history = { historyCacheSorted: [] }
  const reload = () => historyChanges.record({ type: 'setHistoryCacheSorted', payload: [] })
  let attempts = 0
  const context = await syncContext(async (operation, input) => {
    if (++attempts === 1) {
      reload()
      throw new SyncServerDataLossError({ collection: 'history', deleted: 1, previous: 1, items: [] })
    }
    return executeBackgroundJob(operation, input)
  })
  const client = { getWatchHistory: async () => [], supportsBulkSync: async () => true }
  const store = { state: { history } }
  assert.deepEqual(await context.syncHistory(client, store), {})
  assert.equal(attempts, 2)
  attempts = 0
  // External media saves the playing entry's progress every few seconds.
  const playing = await syncContext(async (operation, input) => {
    attempts++
    historyChanges.record({ type: 'updateRecordWatchProgressInHistoryCache', payload: { videoId: 'playing', watchProgress: attempts } })
    return executeBackgroundJob(operation, input)
  })
  assert.deepEqual(await playing.syncHistory(client, store), {})
  assert.equal(attempts, 1)
  attempts = 0
  const busy = await syncContext(async (operation, input) => {
    attempts++
    reload()
    return executeBackgroundJob(operation, input)
  })
  // Each reload may change the entry the merge would insert locally.
  await assert.rejects(busy.syncHistory({ ...client, getWatchHistory: async () => [remoteRecord('video')] }, store), /Watch history changed during sync/)
  assert.equal(attempts, 3)
})

test('playlist metadata changes do not evict the shelf cache', async () => {
  const store = await historyStore({})
  store.commit('upsertToHistoryCache', { videoId: 'video' })
  const shelfRevision = store.state.history.continueWatchingRevision
  store.commit('updateRecordLastViewedPlaylistIdInHistoryCache', { videoId: 'video', lastViewedPlaylistId: 'playlist' })
  assert.equal(store.state.history.continueWatchingRevision, shelfRevision)
})

test('foreground feeds fall back to local parsing if the utility process fails', async () => {
  const bytes = await readFile(new URL('../../e2e/fixtures/innertube/channel/shows-channel-info-and-videos/browse-43cf009333cb.0.json.gz', import.meta.url))
  const data = JSON.parse(gunzipSync(bytes))
  const { getLocalChannelVideos, getLocalChannelLiveStreams, getLocalChannelCommunity } = await loadLocalApi({
    process: { env: { IS_ELECTRON: true } },
    console: { error() {}, warn() {} },
    window: { ftElectron: { subscriptionAutoRefresh: { processFeed: async () => { throw new Error('Process exited') } } } },
    createInnertube: async () => ({ session: { lang: 'de', http: { fetch: async () => Response.json(data) } }, actions: { execute: async () => ({ data }) } }),
    shouldHideMembersOnlyContent: isMembersOnly => isMembersOnly,
    runBackgroundJob: executeBackgroundJob,
  })
  const result = await getLocalChannelVideos('UCtest')
  assert.equal(result.name, 'Blender')
  assert.equal(result.handle, '@BlenderOfficial')
  assert.equal(result.videos.length, 30)
  assert.deepEqual(await getLocalChannelLiveStreams('UCtest'), { name: result.name, thumbnailUrl: result.thumbnailUrl, handle: result.handle, videos: [] })
  assert.equal((await getLocalChannelCommunity('UCtest')).length, 0)
  const { parseYouTubeRSSFeed } = await loadModule('src/renderer/helpers/subscriptions.js', {
    runBackgroundJob: executeBackgroundJob,
    enrichSubscriptionRssEntries: async entries => entries,
  })
  const rss = '<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015"><author><name>Channel</name></author><entry><yt:videoId>video</yt:videoId><title>Video</title><published>2026-10-09T10:00:00Z</published></entry></feed>'
  assert.equal((await parseYouTubeRSSFeed(rss, 'UCtest')).videos.length, 1)
})

test('the uploads of an artist channel follow the family friendly setting', async () => {
  const requests = []
  const processFeed = async ({ format }) => format === 'localPlaylist'
    ? { videos: [{ videoId: 'upload' }] }
    : { channelId: 'UCartist', name: 'Artist', videos: [], needsUploadsPlaylist: true }
  const { getLocalChannelVideos } = await loadLocalApi({
    process: { env: { IS_ELECTRON: true } },
    window: { ftElectron: { subscriptionAutoRefresh: { processFeed } } },
    getChannelPlaylistId: () => 'UULFartist',
    createInnertube: async ({ safetyMode }) => {
      const fetch = async (_url, { body }) => {
        requests.push([JSON.parse(body).browseId, safetyMode])
        return new Response('{}')
      }
      return { session: { lang: 'en', http: { fetch } } }
    },
  })
  assert.deepEqual((await getLocalChannelVideos('UCartist', true)).videos, [{ videoId: 'upload' }])
  assert.deepEqual(requests, [['UCartist', true], ['VLUULFartist', true]])
})

test('backup archives are created and read in the worker', async () => {
  const jobs = createJobs()
  const history = Array.from({ length: 3 }, (_, index) => ({ ...historyRecord(`video-${index}`), title: `Video ${index}` }))
  try {
    const archive = await jobs.run('createUnifiedBackup', { history, settings: { locale: 'en-US' } })
    assert.ok(archive instanceof Blob)
    const { manifest, data } = await jobs.run('readUnifiedBackup', archive)
    assert.deepEqual(manifest.sections, ['settings', 'history'])
    assert.deepEqual(data, { settings: { locale: 'en-US' }, history })
  } finally {
    jobs.dispose()
  }
})

test('background merge preserves data-loss errors and permits an explicit retry', async () => {
  const jobs = createJobs()
  try {
    // Emptying a shorter history is an ordinary edit.
    const ids = ['test-1', 'test-2', 'test-3']
    const input = {
      localHistory: ids.map((videoId, index) => ({ videoId, title: `Video ${index}`, authorId: 'UCtest', timeWatched: 100 })),
      remoteHistory: [],
      previous: ids,
    }
    await assert.rejects(jobs.run('mergeHistory', input), error => {
      assert.ok(error instanceof SyncServerDataLossError)
      assert.equal(error.collection, 'history')
      assert.deepEqual(error.items, ids.map((id, index) => ({ id, name: `Video ${index}` })))
      return true
    })
    assert.deepEqual((await jobs.run('mergeHistory', { ...input, options: { allowDataLoss: true } })).deletions, ids)
  } finally { jobs.dispose() }
})

test('background encrypted collections and concurrent jobs retain their data', async () => {
  const jobs = createJobs()
  const data = Array.from({ length: 5000 }, (_, index) => ({ id: `record-${index}`, title: `Title ${index}` }))
  const exportedKey = Buffer.alloc(32, 1).toString('base64')
  const salt = Buffer.alloc(16, 2).toString('base64')
  try {
    const [payload, copy, serialized] = await Promise.all([
      jobs.run('encryptSyncDocument', { data, exportedKey, salt, context: 'collection:history' }),
      jobs.run('clone', { value: data }),
      jobs.run('stringify', { value: { history: data } }),
    ])
    assert.deepEqual(copy, data)
    assert.deepEqual(JSON.parse(serialized), { history: data })
    assert.deepEqual(await jobs.run('decryptSyncDocument', { payload, exportedKey, context: 'collection:history' }), data)
  } finally { jobs.dispose() }
})

test('foreground Local API parsing returns the recorded channel feed', async () => {
  const jobs = createJobs()
  try {
    const bytes = await readFile(new URL('../../e2e/fixtures/innertube/channel/shows-channel-info-and-videos/browse-43cf009333cb.0.json.gz', import.meta.url))
    const data = JSON.parse(gunzipSync(bytes))
    const result = await jobs.run('subscriptionFeed', { format: 'local', data: JSON.stringify(data), feedType: 'videos', channelId: 'UCtest' })
    assert.equal(result.name, 'Blender')
    assert.equal(result.videos.length, 30)
    assert.ok(result.videos.every(video => video.author === 'Blender' && typeof video.videoId === 'string'))
    assert.equal(result.channelId, result.videos[0].authorId)
    delete data.header
    const posts = await jobs.run('subscriptionFeed', { format: 'local', data: JSON.stringify(data), feedType: 'posts', channelId: 'UCtest' })
    assert.deepEqual(posts, { posts: [] })
  } finally { jobs.dispose() }
})

test('worker processSubscriptionFeed handles RSS and closed-app background payloads off the main thread', async () => {
  const jobs = createJobs()
  try {
    const rss = '<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015"><author><name>Channel</name></author>' +
      '<entry><yt:videoId>vid1</yt:videoId><title>Video</title><published>2026-10-09T10:00:00Z</published></entry></feed>'
    const rssResult = await jobs.run('processSubscriptionFeed', { format: 'rss', text: rss, channelId: 'UCtest' })
    assert.equal(rssResult.name, 'Channel')
    assert.equal(rssResult.videos.length, 1)
    assert.equal(rssResult.videos[0].videoId, 'vid1')

    const bgRss = await jobs.run('processSubscriptionFeed', {
      format: 'backgroundPayload',
      feedType: 'videos',
      channelId: 'UCtest',
      payload: { backgroundFormat: 'rss', text: rss },
    })
    assert.equal(bgRss.entries.length, 1)
    assert.equal(bgRss.entries[0].videoId, 'vid1')

    const bytes = await readFile(new URL('../../e2e/fixtures/innertube/channel/shows-channel-info-and-videos/browse-43cf009333cb.0.json.gz', import.meta.url))
    const data = JSON.parse(gunzipSync(bytes))
    const bgLocal = await jobs.run('processSubscriptionFeed', {
      format: 'backgroundPayload',
      feedType: 'videos',
      channelId: 'UCtest',
      payload: { backgroundFormat: 'local', language: 'en', data },
      timestamp: 1_800_000_000_000,
    })
    assert.equal(bgLocal.entries.length, 30)
    assert.equal(bgLocal.entries[0].author, 'Blender')

    // Android leaves the payload in the result's file, which only the worker reads
    const resultFile = `data:application/json,${encodeURIComponent(JSON.stringify({
      id: 'result-1',
      kind: 'channel',
      payload: { backgroundFormat: 'local', language: 'en', data },
    }))}`
    const fromFile = await jobs.run('processSubscriptionFeed', {
      format: 'backgroundPayload',
      feedType: 'videos',
      channelId: 'UCtest',
      file: { url: resultFile, id: 'result-1' },
      timestamp: 1_800_000_000_000,
    })
    assert.equal(fromFile.backgroundFormat, 'local')
    assert.deepEqual(fromFile.entries.map(entry => entry.videoId), bgLocal.entries.map(entry => entry.videoId))
    assert.deepEqual(await jobs.run('processSubscriptionFeed', {
      format: 'backgroundPayload',
      feedType: 'videos',
      channelId: 'UCtest',
      file: { url: resultFile, id: 'result-0' },
    }), { replaced: true }, 'a newer result that replaced the file is imported on its own')
  } finally { jobs.dispose() }
})

test('cancelling sync during background merging prevents local and remote writes', async () => {
  const jobs = createJobs()
  let cancelled = false
  const context = await syncContext((...args) => {
    const job = jobs.run(...args)
    cancelled = true
    return job
  })
  try {
    await assert.rejects(context.syncHistory({
      getWatchHistory: async () => [],
      applyWatchHistoryChanges: () => assert.fail('Cancelled sync must not upload'),
    }, {
      state: { history: { historyCacheSorted: [{ videoId: 'local', authorId: 'UCtest', timeWatched: 1 }] } },
      assertActive: () => { if (cancelled) throw new SyncServerCancelledError() },
      dispatch: () => assert.fail('Cancelled sync must not write'),
    }), SyncServerCancelledError)
  } finally {
    jobs.dispose()
  }
})

test('worker failure rejects outstanding jobs and the next job starts a fresh worker', async () => {
  const workers = []
  const jobs = new BackgroundJobClient(() => {
    const listeners = new Map()
    const worker = {
      terminated: false,
      terminate() { this.terminated = true },
      addEventListener: (type, listener) => listeners.set(type, listener),
      fail: () => listeners.get('error')(),
      postMessage(message) {
        if (message.type !== 'run') return
        queueMicrotask(() => {
          listeners.get('message')({ data: { type: 'value', id: message.id, path: [], value: true } })
          listeners.get('message')({ data: { type: 'done', id: message.id } })
        })
      },
    }
    workers.push(worker)
    return worker
  })
  try {
    const rejected = [0, 1].map(() => assert.rejects(jobs.run('clone', { value: [] }), /worker failed/))
    workers[0].fail()
    await Promise.all(rejected)
    assert.equal(workers[0].terminated, true)
    assert.equal(await jobs.run('clone', { value: [] }), true)
    assert.equal(workers.length, 2)
  } finally { jobs.dispose() }
})

test('large history database writes yield while removing renderer proxies', async () => {
  const jobs = createJobs()
  let written
  let inputHandled = false
  const { history } = await loadElectronDatastoreHandlers({
    runBackgroundJob: (...args) => jobs.run(...args),
    window: {
      ftElectron: {
        dbHistory: async (action, value, { serialized }) => {
          assert.equal(action, 'applySyncChanges')
          assert.equal(inputHandled, true)
          assert.equal(typeof value, 'string')
          assert.equal(serialized, true)
          written = JSON.parse(value)[0]
        }
      }
    },
  })
  const changes = {
    insertions: [],
    deletions: [],
    updates: Array.from({ length: 20_000 }, (_, index) => new Proxy({ videoId: `video-${index}`, title: 'Video' }, {})),
  }
  const timer = setTimeout(() => { inputHandled = true }, 0)
  try {
    await history.applySyncChanges(changes)
    assert.deepEqual(written, changes)
    assert.doesNotThrow(() => structuredClone(written))
  } finally {
    clearTimeout(timer)
    jobs.dispose()
  }
})

test('cancelling sync during history serialization prevents the database write', async () => {
  const jobs = createJobs()
  let cancelled = false
  let written = false
  const { history } = await loadElectronDatastoreHandlers({
    runBackgroundJob: (...args) => jobs.run(...args),
    window: { ftElectron: { dbHistory: async () => { written = true } } },
  })
  const changes = {
    insertions: [],
    deletions: [],
    updates: Array.from({ length: 20_000 }, (_, index) => ({ videoId: `video-${index}`, title: 'Video' })),
  }
  const timer = setTimeout(() => { cancelled = true }, 0)
  try {
    await assert.rejects(history.applySyncChanges(changes, () => {
      if (cancelled) throw new SyncServerCancelledError()
    }), SyncServerCancelledError)
    assert.equal(written, false)
  } finally {
    clearTimeout(timer)
    jobs.dispose()
  }
})

test('datastore writes reach the main process in call order while large payloads are serialized', async () => {
  let finishSerializing
  const sent = []
  const context = await loadElectronDatastoreHandlers({
    DBActions: { GENERAL: { UPSERT: 'upsert', OVERWRITE: 'overwrite' }, PLAYLISTS: { UPSERT_VIDEO: 'upsertVideo' }, HISTORY: { UPDATE_WATCH_PROGRESS: 'progress' } },
    runBackgroundJob: (operation, { value }) => new Promise(resolve => {
      finishSerializing = () => resolve(JSON.stringify(value))
    }),
    window: {
      ftElectron: {
        dbPlaylists: async (action, value) => { sent.push([action, typeof value]) },
        dbHistory: async (action, value) => { sent.push([action, typeof value]) },
      }
    },
  })

  const videos = Array.from({ length: 2000 }, (_, index) => ({ videoId: `video-${index}` }))
  const writes = [
    context.playlists.upsert({ _id: 'large', videos }),
    context.playlists.upsertVideoByPlaylistId('large', 1, { videoId: 'added' }),
    context.playlists.upsert({ _id: 'small', videos: [] }),
  ]
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.deepEqual(sent, [], 'later writes wait for the large playlist')
  const allSent = context.playlists.sent().then(() => sent.length)
  finishSerializing()
  await Promise.all(writes)
  assert.equal(await allSent, 3, 'sent() waits for every earlier request')
  assert.deepEqual(sent, [['upsert', 'string'], ['upsertVideo', 'object'], ['upsert', 'object']])

  sent.length = 0
  const history = [
    context.history.overwrite([{ videoId: 'imported' }]),
    context.history.updateWatchProgress('imported', 10),
  ]
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.deepEqual(sent, [])
  finishSerializing()
  await Promise.all(history)
  assert.deepEqual(sent, [['overwrite', 'string'], ['progress', 'object']])
})
