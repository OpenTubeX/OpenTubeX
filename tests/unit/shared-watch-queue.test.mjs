import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createStore } from 'vuex'
import { createSharedWatchQueue, createFileWatchQueue, createScopedFileWatchQueues } from '../../src/main/watchQueue.js'
import watchQueue, { persistWatchQueue } from '../../src/renderer/store/modules/watch-queue.js'
import { setUpComponent } from '../helpers/mount-component.mjs'

function sharedWindows() {
  let saved = '[]'
  const storage = { read: () => JSON.parse(saved), write: items => { saved = JSON.stringify(items) } }
  const update = createSharedWatchQueue(storage)
  const listeners = []
  const snapshots = []
  const requests = []
  const adapter = {
    async update(request) {
      if (request.type) requests.push(request.type)
      const snapshot = await update(request)
      if (request.type) snapshots.push(snapshot)
      return snapshot
    },
    onUpdated: handler => listeners.push(handler),
  }
  return {
    window: () => createStore({ modules: { watchQueue }, plugins: [store => persistWatchQueue(store, null, adapter)] }),
    restored: async () => (await createSharedWatchQueue(storage)({})).items.map(item => item.videoId),
    deliverUpdates: () => snapshots.splice(0).forEach(snapshot => listeners.forEach(listener => listener(structuredClone(snapshot)))),
    requests,
  }
}

const addVideo = (store, videoId) => store.commit('addVideoToWatchQueue', { video: { videoId, title: videoId } })
const settle = () => new Promise(setImmediate)

test('an async failure rolls back only the failed edit while keeping newer pending edits', async () => {
  const requests = []
  const initial = { revision: 1, items: [{ videoId: 'saved', queueItemId: 'saved-id' }] }
  const adapter = {
    update: request => new Promise((resolve, reject) => requests.push({ request, resolve, reject })),
    onUpdated() {},
  }
  const store = createStore({ modules: { watchQueue }, plugins: [store => persistWatchQueue(store, null, adapter)] })
  requests.shift().resolve(initial)
  await new Promise(setImmediate)
  addVideo(store, 'failed')
  addVideo(store, 'pending')
  requests.shift().reject(new Error('Transaction aborted'))
  await new Promise(setImmediate)
  assert.deepEqual(store.getters.getWatchQueue.map(item => item.videoId), ['saved', 'pending'])
  const next = requests.shift()
  next.resolve({ revision: 2, items: [...initial.items, { ...next.request.payload.video, queueItemId: next.request.payload.queueItemId }] })
  await new Promise(setImmediate)
  assert.deepEqual(store.getters.getWatchQueue.map(item => item.videoId), ['saved', 'pending'])
})

test('a failed restore blocks writes and retries before applying the next change', async () => {
  let unreadable = true
  let saved = [{ videoId: 'saved', title: 'Saved' }]
  let writes = 0
  const update = createSharedWatchQueue({
    read() {
      if (unreadable) throw new Error('Temporary read failure')
      return structuredClone(saved)
    },
    write(items) { saved = structuredClone(items); writes++ },
  })
  await assert.rejects(update({}), /Temporary read failure/)
  await assert.rejects(update({ type: 'clearWatchQueue' }), /Temporary read failure/)
  assert.equal(writes, 0)
  unreadable = false
  const snapshot = await update({ type: 'addVideoToWatchQueue', payload: { video: { videoId: 'new' } } })
  assert.deepEqual(snapshot.items.map(item => item.videoId), ['saved', 'new'])
  assert.equal(snapshot.revision, 1)
  assert.deepEqual(saved, snapshot.items)
})

test('failed writes roll back every window to the durable queue with a newer revision', async () => {
  let unwritable = false
  let saved = [{ videoId: 'saved', title: 'Saved' }]
  const update = createSharedWatchQueue({
    read: () => structuredClone(saved),
    write(items) {
      if (unwritable) throw new Error('Disk full')
      saved = structuredClone(items)
    },
  })
  const listeners = []
  const adapter = {
    async update(request) {
      const snapshot = await update(request)
      listeners.forEach(handler => handler(snapshot))
      return snapshot
    },
    onUpdated: handler => listeners.push(handler),
  }
  const window = () => createStore({ modules: { watchQueue }, plugins: [store => persistWatchQueue(store, null, adapter)] })
  const first = window()
  const second = window()
  await settle()
  const initial = JSON.parse(JSON.stringify(first.getters.getWatchQueue))
  unwritable = true
  addVideo(first, 'unsaved')
  await settle()
  for (const store of [first, second]) assert.deepEqual(store.getters.getWatchQueue, initial)
  first.commit('clearWatchQueue')
  await settle()
  for (const store of [first, second]) assert.deepEqual(store.getters.getWatchQueue, initial)
  assert.equal((await update({})).revision, 2)
  unwritable = false
  addVideo(second, 'new')
  await settle()
  assert.deepEqual(saved.map(item => item.videoId), ['saved', 'new'])
})

test('a restore error allows app startup and a later edit retries the shared queue', async () => {
  let unavailable = true
  const update = createSharedWatchQueue({
    read: () => [{ videoId: 'saved' }],
    write() {},
  })
  const adapter = {
    update(request) {
      if (unavailable) throw new Error('Queue unavailable')
      return update(request)
    },
    onUpdated() {},
  }
  const store = createStore({ modules: { watchQueue }, plugins: [store => persistWatchQueue(store, null, adapter)] })
  assert.equal(store.getters.getWatchQueueLength, 0)
  unavailable = false
  addVideo(store, 'new')
  await settle()
  assert.deepEqual(store.getters.getWatchQueue.map(item => item.videoId), ['saved', 'new'])
})

for (const upwards of [true, false]) {
  test(`a stale window's ${upwards ? 'upward' : 'downward'} drag keeps its target after another window removes an intervening item`, async () => {
    const windows = sharedWindows()
    const first = windows.window()
    for (const id of ['one', 'two', 'three', 'four']) addVideo(first, id)
    const second = windows.window()
    await settle()
    second.commit('removeVideoFromWatchQueue', second.getters.getWatchQueue[1].queueItemId)
    await settle()
    const movedItem = first.getters.getWatchQueue[upwards ? 3 : 0]
    let drag
    await setUpComponent('src/renderer/components/WatchVideoQueue/WatchVideoQueue.vue', {
      stand: { store: first, useGridReorder: options => { drag = options; return {} } },
    })
    drag.commit(String(movedItem.queueItemId), [], upwards ? -3 : 3)
    await settle()
    assert.deepEqual(await windows.restored(), upwards ? ['four', 'one', 'three'] : ['three', 'four', 'one'])
  })
}

test('a stale window cannot resurrect a cleared item when adding another video', async () => {
  const windows = sharedWindows()
  const first = windows.window()
  addVideo(first, 'one')
  const second = windows.window()
  await settle()
  first.commit('clearWatchQueue')
  addVideo(second, 'two')
  await settle()
  assert.deepEqual(await windows.restored(), ['two'])
  windows.deliverUpdates()
  for (const store of [first, second]) assert.deepEqual(store.getters.getWatchQueue.map(item => item.videoId), ['two'])
})

test('additions from two stale windows both persist and delayed events cannot roll back newer state', async () => {
  const windows = sharedWindows()
  const first = windows.window()
  const second = windows.window()
  await settle()
  addVideo(first, 'one')
  addVideo(second, 'two')
  await settle()
  assert.deepEqual(await windows.restored(), ['one', 'two'])
  windows.deliverUpdates()
  first.commit('removeVideoFromWatchQueue', first.getters.getWatchQueue[0].queueItemId)
  second.commit('removeVideoFromWatchQueue', second.getters.getWatchQueue[1].queueItemId)
  await settle()
  assert.deepEqual(await windows.restored(), [])
  windows.deliverUpdates()
  for (const store of [first, second]) assert.equal(store.getters.getWatchQueueLength, 0)
})

test('a playlist batch is one shared write whose item IDs match in every window', async () => {
  const windows = sharedWindows()
  const first = windows.window()
  const second = windows.window()
  await settle()
  addVideo(first, 'queued')
  first.commit('addVideosToWatchQueue', { videos: ['one', 'two', 'three'].map(videoId => ({ videoId, title: videoId })) })
  const pendingIds = first.getters.getWatchQueue.map(item => item.queueItemId)
  await settle()
  assert.deepEqual(windows.requests, ['addVideoToWatchQueue', 'addVideosToWatchQueue'])
  assert.deepEqual(await windows.restored(), ['queued', 'one', 'two', 'three'])
  windows.deliverUpdates()
  for (const store of [first, second]) assert.deepEqual(store.getters.getWatchQueue.map(item => item.queueItemId), pendingIds)
  second.commit('removeVideoFromWatchQueue', second.getters.getWatchQueue[2].queueItemId)
  await settle()
  assert.deepEqual(await windows.restored(), ['queued', 'one', 'three'])
})

test('a batch with caller IDs skips queued IDs identically in every window', async () => {
  const windows = sharedWindows()
  const first = windows.window()
  const second = windows.window()
  await settle()
  addVideo(first, 'queued')
  const queuedId = first.getters.getWatchQueue[0].queueItemId
  first.commit('addVideosToWatchQueue', { videos: [{ videoId: 'new' }, { videoId: 'again' }], queueItemIds: ['new-id', queuedId] })
  await settle()
  assert.deepEqual(await windows.restored(), ['queued', 'new'])
  windows.deliverUpdates()
  for (const store of [first, second]) assert.deepEqual(store.getters.getWatchQueue.map(item => item.videoId), ['queued', 'new'])
})

test('the desktop queue persists to disk before replying and restores download routes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'opentubex-queue-test-'))
  try {
    const filename = join(directory, 'watch-queue.json')
    const update = createFileWatchQueue(filename)
    const video = { videoId: 'download', title: 'Saved video', route: { path: '/watch/download', query: { downloadId: '42' } } }
    await update({ type: 'addVideoToWatchQueue', payload: { video } })
    const restored = await createFileWatchQueue(filename)({})
    assert.deepEqual(restored.items.map(({ queueItemId, ...item }) => item), [video])
    await update({ type: 'clearWatchQueue' })
    assert.deepEqual((await createFileWatchQueue(filename)({})).items, [])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('a corrupt saved queue is kept as a backup and the queue works again', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'opentubex-queue-test-'))
  try {
    const filename = join(directory, 'watch-queue.json')
    await writeFile(filename, '[{"videoId": "truncated"')
    const update = createFileWatchQueue(filename)
    await update({ type: 'addVideoToWatchQueue', payload: { video: { videoId: 'next' } } })

    assert.deepEqual(JSON.parse(await readFile(filename, 'utf8')).map(item => item.videoId), ['next'])
    const [backup] = (await readdir(directory)).filter(name => name.startsWith('watch-queue.json.corrupt-'))
    assert.equal(await readFile(join(directory, backup), 'utf8'), '[{"videoId": "truncated"')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('a restore request waits for pending queue writes so quitting can drain them', async () => {
  let finishWrite
  let saved = []
  const update = createSharedWatchQueue({
    read: () => saved,
    write: items => new Promise(resolve => { finishWrite = () => { saved = items; resolve() } }),
  })
  await update({})
  const write = update({ type: 'addVideoToWatchQueue', payload: { video: { videoId: 'last' } } })
  let drained = false
  const drain = update({}).then(() => { drained = true })
  await settle()
  assert.equal(drained, false)
  finishWrite()
  await Promise.all([write, drain])
  assert.deepEqual(saved.map(item => item.videoId), ['last'])
})

test('a reply for the previous profile’s queue keeps the next profile’s pending edits', async () => {
  const requests = []
  const adapter = {
    update: (request, scope) => new Promise(resolve => requests.push({ request, scope, resolve })),
    onUpdated() {},
  }
  const store = createStore({ modules: { watchQueue }, plugins: [store => persistWatchQueue(store, null, adapter)] })
  const shared = requests.shift()
  // The switch finishes once the queue shows the next profile's.
  let loaded = false
  const loading = store.dispatch('loadWatchQueueScope', 'separate').then(() => { loaded = true })
  await settle()
  const read = requests.shift()
  addVideo(store, 'added')
  const addition = requests.shift()
  shared.resolve({ revision: 1, items: [], scope: null })
  await settle()
  assert.equal(loaded, false)
  read.resolve({ revision: 1, items: [], scope: 'separate' })
  await loading
  assert.deepEqual(store.getters.getWatchQueue.map(item => item.videoId), ['added'])
  addition.resolve({ revision: 2, items: [{ ...addition.request.payload.video, queueItemId: addition.request.payload.queueItemId }], scope: 'separate' })
  await settle()
  assert.deepEqual(store.getters.getWatchQueue.map(item => item.videoId), ['added'])
})

test('unsaved items stay in their window, where the shared ones move around them', async () => {
  const { window, restored, deliverUpdates } = sharedWindows()
  const first = window()
  const second = window()
  await settle()
  addVideo(first, 'one')
  addVideo(first, 'two')
  await settle()
  first.commit('addVideosToWatchQueue', { playNext: true, videos: [{ videoId: 'private', title: 'private', unsaved: true }] })
  addVideo(second, 'three')
  await settle()
  deliverUpdates()
  await settle()
  const ids = store => store.getters.getWatchQueue.map(item => item.videoId)
  assert.deepEqual(ids(first), ['private', 'one', 'two', 'three'])

  const [secret, one, , three] = first.getters.getWatchQueue
  first.commit('moveVideoInWatchQueue', { queueItemId: three.queueItemId, targetQueueItemId: secret.queueItemId, after: false })
  first.commit('moveVideoInWatchQueue', { queueItemId: secret.queueItemId, targetQueueItemId: one.queueItemId, after: true })
  await settle()
  deliverUpdates()
  await settle()
  assert.deepEqual(ids(first), ['three', 'one', 'private', 'two'])
  assert.deepEqual(ids(second), ['three', 'one', 'two'])
  assert.deepEqual(await restored(), ['three', 'one', 'two'])

  // The move still counts when another window has removed the item after the target
  const [moved, target] = first.getters.getWatchQueue
  second.commit('removeVideoFromWatchQueue', second.getters.getWatchQueue[2].queueItemId)
  first.commit('moveVideoInWatchQueue', { queueItemId: moved.queueItemId, targetQueueItemId: target.queueItemId, after: true })
  await settle()
  assert.deepEqual(await restored(), ['one', 'three'])
})

test('all queues include that of a profile no window has shown yet', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'opentubex-queue-test-'))
  t.after(() => rm(directory, { recursive: true }))
  const open = () => createScopedFileWatchQueues(directory, scope => `profile-${scope}`)
  const add = (queues, videoId, scope) => queues.update({ type: 'addVideoToWatchQueue', payload: { video: { videoId } } }, scope)
  await add(open(), 'other profile', 'other')
  const restarted = open()
  add(restarted, 'shared')
  assert.deepEqual((await restarted.readAll()).map(item => item.videoId).toSorted(), ['other profile', 'shared'])
})

test('a batch at the front replaces queued items the same way in every window', async () => {
  const shared = sharedWindows()
  const [first, second] = [shared.window(), shared.window()]
  await settle()
  for (const id of ['one', 'two', 'three']) addVideo(first, id)
  await settle()
  shared.deliverUpdates()
  first.commit('addVideosToWatchQueue', {
    videos: [{ videoId: 'new' }, { videoId: 'two' }],
    playNext: true,
    replacedItemIds: [first.getters.getWatchQueue[1].queueItemId],
  })
  await settle()
  shared.deliverUpdates()
  const items = store => store.getters.getWatchQueue.map(item => [item.videoId, item.queueItemId])
  assert.deepEqual(items(first).map(([id]) => id), ['new', 'two', 'one', 'three'])
  assert.deepEqual(items(second), items(first))
  assert.deepEqual(await shared.restored(), ['new', 'two', 'one', 'three'])
})
