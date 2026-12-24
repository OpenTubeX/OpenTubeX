import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import { reactive, toRaw } from 'vue'
import { strToU8, zipSync } from 'fflate'

import { DEFAULT_CHANNEL_AVATAR, UNKNOWN_SYNC_UPLOADER_ID, uploaderToLocal, normalizeChannelAvatar, enrichSyncVideo, mergeHistory, mergeIds as mergeSyncIds, videoToRemote as syncVideoToRemote } from '../../src/renderer/helpers/sync-history-merge.js'
import { createEmptySyncDocument, EncryptedSyncAdapter } from '../../src/renderer/helpers/sync-server-privacy.js'
import { forEachSelectedTakeoutZipEntry, parseTakeoutPlaylistCsv } from '../../src/renderer/helpers/youtube-takeout-zip.js'
import { isPlaylistSortOrder } from '../../src/renderer/helpers/playlists.js'
import { historyToRemote as releasedHistoryToRemote, syncPlaylists as syncReleasedPlaylists } from '../helpers/released-sync-playlists.mjs'
import { isExternalMediaHistoryId, isValidExternalMediaId } from '../../src/renderer/helpers/externalMediaHistory.js'

const source = await readFile(new URL('../../src/renderer/helpers/sync-server.js', import.meta.url), 'utf8')
const context = vm.createContext({
  toRaw,
  DEFAULT_CHANNEL_AVATAR,
  UNKNOWN_SYNC_UPLOADER_ID,
  uploaderToLocal,
  normalizeChannelAvatar,
  enrichSyncVideo,
  mergeSyncIds,
  syncVideoToRemote,
  isPlaylistSortOrder,
  isExternalMediaHistoryId,
  isValidExternalMediaId,
  generateRandomUniqueId: randomUUID,
  deepCopy: value => JSON.parse(JSON.stringify(value)),
  normalizePlaylistThumbnail: async value => {
    if (['data:image/png;base64,AAAA', 'data:image/gif;base64,AAAA'].includes(value)) throw new Error('Invalid image')
    return value
  },
})
vm.runInContext(source
  .replace(/^import[\s\S]*? from ['"][^'"]+['"]\n/gm, '')
  .replace(/^export \{[\s\S]*?\}\n/gm, '')
  .replace(/^export (?=(async )?(function|class|const))/gm, ''), context)

function createStore(playlists = []) {
  const state = reactive({ playlists: { playlists } })
  return {
    state,
    async persistPlaylistSyncBaseline() {},
    async dispatch(action, payload) {
      const playlist = action === 'updatePlaylistFromSync' ? payload.playlist : payload
      if (action === 'addPlaylist') state.playlists.playlists.push(playlist)
      else if (action === 'updatePlaylist' || action === 'updatePlaylistFromSync') {
        const index = state.playlists.playlists.findIndex(item => item._id === playlist._id)
        state.playlists.playlists[index] = playlist
      } else assert.fail(`Unexpected action: ${action}`)
      return true
    },
  }
}

test('concurrent edits merge each playlist metadata field independently', async () => {
  const original = { playlistName: 'Original title', description: 'Original description', customThumbnail: 'data:image/webp;base64,b3JpZ2luYWw=', sortOrder: 'video_title_ascending' }
  const edits = { playlistName: 'Edited title', description: 'Edited description', customThumbnail: '', sortOrder: 'custom' }
  for (const localField of Object.keys(edits)) {
    for (const remoteField of Object.keys(edits)) {
      const first = createStore([{ _id: 'concurrent', ...original, videos: [] }])
      const second = createStore()
      const adapter = new EncryptedSyncAdapter(createEmptySyncDocument())
      let firstSnapshot = await context.syncPlaylists(adapter, first)
      let secondSnapshot = await context.syncPlaylists(adapter, second)
      first.state.playlists.playlists[0][localField] = edits[localField]
      second.state.playlists.playlists[0][remoteField] = edits[remoteField]
      secondSnapshot = await context.syncPlaylists(adapter, second, secondSnapshot)
      firstSnapshot = await context.syncPlaylists(adapter, first, firstSnapshot)
      await context.syncPlaylists(adapter, second, secondSnapshot)
      for (const store of [first, second]) {
        for (const field of Object.keys(edits)) {
          assert.equal(store.state.playlists.playlists[0][field], field === localField || field === remoteField ? edits[field] : original[field], `${localField} locally, ${remoteField} remotely: ${field}`)
        }
      }
      adapter.updatePlaylist = async () => assert.fail('Merged metadata must remain stable')
      await context.syncPlaylists(adapter, first, firstSnapshot)
    }
  }
})

test('invalid remote covers fall back to defaults without blocking later playlists', async () => {
  const adapter = new EncryptedSyncAdapter(createEmptySyncDocument())
  await adapter.createPlaylist({ id: 'invalid', title: 'Invalid cover', custom_thumbnail: 'data:image/png;base64,AAAA' })
  await adapter.createPlaylist({ id: 'later', title: 'Later playlist' })
  const store = createStore()
  const snapshot = await context.syncPlaylists(adapter, store)
  assert.equal(store.state.playlists.playlists.find(playlist => playlist._id === 'invalid').customThumbnail, '')
  assert.equal(store.state.playlists.playlists.find(playlist => playlist._id === 'later').playlistName, 'Later playlist')
  assert.equal(snapshot.invalid.metadata.custom_thumbnail, null)
  assert.equal((await adapter.getPlaylist('invalid')).playlist.custom_thumbnail, null)
})

test('invalid remote images preserve a valid saved cover and repair the remote record', async () => {
  const original = 'data:image/webp;base64,b3JpZ2luYWw='
  const adapter = new EncryptedSyncAdapter(createEmptySyncDocument())
  const store = createStore([{ _id: 'saved', playlistName: 'Saved cover', customThumbnail: original, videos: [] }])
  let previous = await context.syncPlaylists(adapter, store)
  for (const invalid of ['data:image/png;base64,AAAA', 'data:image/gif;base64,AAAA']) {
    await adapter.updatePlaylist('saved', { custom_thumbnail: invalid })
    previous = await context.syncPlaylists(adapter, store, previous)
    assert.equal(store.state.playlists.playlists[0].customThumbnail, original)
    assert.equal(previous.saved.metadata.custom_thumbnail, context.thumbnailFingerprint(original))
    assert.equal((await adapter.getPlaylist('saved')).playlist.custom_thumbnail, original)
  }
  await adapter.updatePlaylist('saved', { custom_thumbnail: '' })
  await context.syncPlaylists(adapter, store, previous)
  assert.equal(store.state.playlists.playlists[0].customThumbnail, '')
})

test('invalid local and remote covers fall back to defaults without persisting invalid data', async () => {
  const invalid = 'data:image/png;base64,AAAA'
  const adapter = new EncryptedSyncAdapter(createEmptySyncDocument())
  await adapter.createPlaylist({ id: 'invalid', title: 'Invalid cover', custom_thumbnail: invalid })
  const store = createStore([{ _id: 'invalid', playlistName: 'Invalid cover', customThumbnail: invalid, videos: [] }])
  const snapshot = await context.syncPlaylists(adapter, store)
  assert.equal(store.state.playlists.playlists[0].customThumbnail, '')
  assert.equal(snapshot.invalid.metadata.custom_thumbnail, null)
  assert.equal((await adapter.getPlaylist('invalid')).playlist.custom_thumbnail, null)
})

test('simultaneous changes to the same metadata field keep the local edit', async () => {
  const adapter = new EncryptedSyncAdapter(createEmptySyncDocument())
  const store = createStore([{ _id: 'conflict', playlistName: 'Original', videos: [] }])
  const previous = await context.syncPlaylists(adapter, store)
  store.state.playlists.playlists[0].playlistName = 'Local title'
  await adapter.updatePlaylist('conflict', { title: 'Remote title', description: 'Remote description' })
  await context.syncPlaylists(adapter, store, previous)
  assert.equal(store.state.playlists.playlists[0].playlistName, 'Local title')
  assert.equal(store.state.playlists.playlists[0].description, 'Remote description')
})

test('local thumbnail replacements and resets repair invalid remote images', async () => {
  for (const replacement of ['data:image/webp;base64,cmVwbGFjZW1lbnQ=', '']) {
    const original = 'data:image/webp;base64,b3JpZ2luYWw='
    const adapter = new EncryptedSyncAdapter(createEmptySyncDocument())
    const store = createStore([{ _id: 'repair', playlistName: 'Repair cover', customThumbnail: original, videos: [] }])
    const previous = await context.syncPlaylists(adapter, store)
    await adapter.updatePlaylist('repair', { custom_thumbnail: 'data:image/png;base64,AAAA' })
    store.state.playlists.playlists[0].customThumbnail = replacement
    const snapshot = await context.syncPlaylists(adapter, store, previous)
    assert.equal((await adapter.getPlaylist('repair')).playlist.custom_thumbnail, replacement || null)
    assert.equal(store.state.playlists.playlists[0].customThumbnail, replacement)
    assert.equal(snapshot.repair.metadata.custom_thumbnail, context.thumbnailFingerprint(replacement))
  }
})

test('released clients preserve covers through repeated syncs and title edits', async () => {
  const image = 'data:image/webp;base64,b3JpZ2luYWw='
  const adapter = new EncryptedSyncAdapter(createEmptySyncDocument())
  const upgraded = createStore([{ _id: 'mixed', playlistName: 'Mixed versions', customThumbnail: image, videos: [] }])
  let upgradedSnapshot = await context.syncPlaylists(adapter, upgraded)
  const released = createStore()
  let releasedSnapshot = await syncReleasedPlaylists(adapter, released)
  releasedSnapshot = await syncReleasedPlaylists(adapter, released, releasedSnapshot)
  assert.equal((await adapter.getPlaylist('mixed')).playlist.custom_thumbnail, image)
  released.state.playlists.playlists[0].playlistName = 'Renamed by released client'
  await syncReleasedPlaylists(adapter, released, releasedSnapshot)
  upgradedSnapshot = await context.syncPlaylists(adapter, upgraded, upgradedSnapshot)
  assert.equal(upgraded.state.playlists.playlists[0].customThumbnail, image)
  assert.equal(upgraded.state.playlists.playlists[0].playlistName, 'Renamed by released client')
  upgraded.state.playlists.playlists[0].customThumbnail = ''
  await context.syncPlaylists(adapter, upgraded, upgradedSnapshot)
  assert.equal((await adapter.getPlaylist('mixed')).playlist.custom_thumbnail, null)
})

test('released clients preserve sort orders through repeated syncs and title edits', async () => {
  const adapter = new EncryptedSyncAdapter(createEmptySyncDocument())
  const upgraded = createStore([{ _id: 'mixed', playlistName: 'Mixed versions', sortOrder: 'author_ascending', videos: [] }])
  const upgradedSnapshot = await context.syncPlaylists(adapter, upgraded)
  const released = createStore()
  let releasedSnapshot = await syncReleasedPlaylists(adapter, released)
  released.state.playlists.playlists[0].playlistName = 'Renamed by released client'
  releasedSnapshot = await syncReleasedPlaylists(adapter, released, releasedSnapshot)
  await syncReleasedPlaylists(adapter, released, releasedSnapshot)
  assert.equal((await adapter.getPlaylist('mixed')).playlist.sort_order, 'author_ascending')
  await context.syncPlaylists(adapter, upgraded, upgradedSnapshot)
  assert.equal(upgraded.state.playlists.playlists[0].sortOrder, 'author_ascending')
  assert.equal(upgraded.state.playlists.playlists[0].playlistName, 'Renamed by released client')
})

test('playlist sort orders sync between devices and unknown values follow the default', async () => {
  const first = createStore([{ _id: 'sorted', playlistName: 'Sorted', sortOrder: 'video_title_descending', videos: [] }])
  const second = createStore()
  const adapter = new EncryptedSyncAdapter(createEmptySyncDocument())
  let firstSnapshot = await context.syncPlaylists(adapter, first)
  let secondSnapshot = await context.syncPlaylists(adapter, second)
  assert.equal(second.state.playlists.playlists[0].sortOrder, 'video_title_descending')

  const syncUpdates = []
  const dispatch = first.dispatch
  first.dispatch = (action, payload) => {
    if (action === 'updatePlaylistFromSync') syncUpdates.push(payload.keepLastUpdatedAt)
    return dispatch(action, payload)
  }
  second.state.playlists.playlists[0].sortOrder = 'custom'
  secondSnapshot = await context.syncPlaylists(adapter, second, secondSnapshot)
  firstSnapshot = await context.syncPlaylists(adapter, first, firstSnapshot)
  assert.equal(first.state.playlists.playlists[0].sortOrder, 'custom')
  second.state.playlists.playlists[0].playlistName = 'Renamed'
  await context.syncPlaylists(adapter, second, secondSnapshot)
  firstSnapshot = await context.syncPlaylists(adapter, first, firstSnapshot)
  assert.deepEqual(syncUpdates, [true, false], 'only a sort order change keeps the update time')

  await adapter.updatePlaylist('sorted', { sort_order: 'sorted_by_a_newer_client' })
  await context.syncPlaylists(adapter, first, firstSnapshot)
  assert.equal(first.state.playlists.playlists[0].sortOrder, null)

  const legacy = new EncryptedSyncAdapter(createEmptySyncDocument())
  legacy.supportsPlaylistSortOrder = undefined
  const local = createStore([{ _id: 'legacy', playlistName: 'Legacy server', sortOrder: 'author_ascending', videos: [] }])
  const previous = await context.syncPlaylists(legacy, local)
  assert.ok(!Object.hasOwn((await legacy.getPlaylist('legacy')).playlist, 'sort_order'))
  await legacy.updatePlaylist('legacy', { description: 'Remote description' })
  await context.syncPlaylists(legacy, local, previous)
  assert.equal(local.state.playlists.playlists[0].sortOrder, 'author_ascending')
  assert.equal(local.state.playlists.playlists[0].description, 'Remote description')
})

function orderedVideo(videoId) {
  return { videoId, title: videoId, authorId: 'channel', author: 'Channel', lengthSeconds: 60, published: 1, timeAdded: 1, playlistItemId: `item-${videoId}`, type: 'video' }
}

test('custom video orders sync between devices, keep a simultaneous local reorder, and place new videos by their neighbors', async () => {
  const adapter = new EncryptedSyncAdapter(createEmptySyncDocument())
  const first = createStore([{ _id: 'ordered', playlistName: 'Ordered', sortOrder: 'custom', videos: ['a', 'b', 'c', 'd'].map(orderedVideo) }])
  const second = createStore()
  const order = async store => Array.from(store.state.playlists.playlists[0].videos, video => video.videoId)
  const remoteOrder = async () => (await adapter.getPlaylist('ordered')).videos.map(video => video.id)
  const reorder = (store, ids) => {
    const playlist = store.state.playlists.playlists[0]
    playlist.videos = ids.map(id => playlist.videos.find(video => video.videoId === id) ?? orderedVideo(id))
  }
  let firstSnapshot = await context.syncPlaylists(adapter, first)
  let secondSnapshot = await context.syncPlaylists(adapter, second)
  assert.deepEqual(await order(second), ['a', 'b', 'c', 'd'])

  reorder(second, ['d', 'c', 'b', 'a'])
  secondSnapshot = await context.syncPlaylists(adapter, second, secondSnapshot)
  assert.deepEqual(await remoteOrder(), ['d', 'c', 'b', 'a'])
  firstSnapshot = await context.syncPlaylists(adapter, first, firstSnapshot)
  assert.deepEqual(await order(first), ['d', 'c', 'b', 'a'])
  assert.equal(first.state.playlists.playlists[0].videos[0].playlistItemId, 'item-d')

  // Both devices reorder. The second also adds a video after `c` and keeps a
  // video that does not sync after `b`.
  const unsynced = { videoId: 'unsynced', title: 'Not synced', playlistItemId: 'item-unsynced' }
  reorder(first, ['a', 'b', 'c', 'd'])
  reorder(second, ['c', 'e', 'b', 'd', 'a'])
  second.state.playlists.playlists[0].videos.splice(3, 0, unsynced)
  secondSnapshot = await context.syncPlaylists(adapter, second, secondSnapshot)
  firstSnapshot = await context.syncPlaylists(adapter, first, firstSnapshot)
  assert.deepEqual(await order(first), ['a', 'b', 'c', 'e', 'd'])
  assert.deepEqual(await remoteOrder(), ['a', 'b', 'c', 'e', 'd'])
  secondSnapshot = await context.syncPlaylists(adapter, second, secondSnapshot)
  assert.deepEqual(await order(second), ['a', 'b', 'unsynced', 'c', 'e', 'd'])

  // In playlists that add videos to the top, a video moved after adding it stays where it was moved.
  first.state.playlists.playlists[0].addVideosToTop = true
  second.state.playlists.playlists[0].addVideosToTop = true
  reorder(second, ['b', 'a', 'unsynced', 'c', 'e', 'd', 'f'])
  secondSnapshot = await context.syncPlaylists(adapter, second, secondSnapshot)
  firstSnapshot = await context.syncPlaylists(adapter, first, firstSnapshot)
  assert.deepEqual(await order(first), ['b', 'a', 'c', 'e', 'd', 'f'])
  reorder(first, ['b', 'a', 'c', 'e', 'd', 'f', 'g'])
  firstSnapshot = await context.syncPlaylists(adapter, first, firstSnapshot)
  assert.deepEqual(await order(first), ['b', 'a', 'c', 'e', 'd', 'f', 'g'])
  assert.deepEqual(await remoteOrder(), ['b', 'a', 'c', 'e', 'd', 'f', 'g'])

  // A repeated entry does not get ahead of the first one when another device moves that.
  first.state.playlists.playlists[0].videos.splice(3, 0, { ...orderedVideo('a'), playlistItemId: 'item-a-again' })
  firstSnapshot = await context.syncPlaylists(adapter, first, firstSnapshot)
  secondSnapshot = await context.syncPlaylists(adapter, second, secondSnapshot)
  reorder(second, ['b', 'unsynced', 'c', 'e', 'd', 'f', 'g', 'a'])
  await context.syncPlaylists(adapter, second, secondSnapshot)
  firstSnapshot = await context.syncPlaylists(adapter, first, firstSnapshot)
  assert.deepEqual(await order(first), ['b', 'c', 'e', 'd', 'f', 'g', 'a', 'a'])
  assert.equal(first.state.playlists.playlists[0].videos.at(-1).playlistItemId, 'item-a-again')

  // An unchanged order writes nothing.
  adapter.reorderPlaylistVideos = async () => assert.fail('A synced order must remain stable')
  await context.syncPlaylists(adapter, first, firstSnapshot)
})

test('released clients keep a synced video order, and devices upgrading from them adopt it', async () => {
  const adapter = new EncryptedSyncAdapter(createEmptySyncDocument())
  const released = createStore([{ _id: 'mixed', playlistName: 'Mixed versions', videos: ['a', 'b', 'c'].map(orderedVideo) }])
  let releasedSnapshot = await syncReleasedPlaylists(adapter, released)
  const upgraded = createStore()
  let upgradedSnapshot = await context.syncPlaylists(adapter, upgraded)
  const playlist = upgraded.state.playlists.playlists[0]
  playlist.videos = [playlist.videos[2], playlist.videos[0], playlist.videos[1]]
  upgradedSnapshot = await context.syncPlaylists(adapter, upgraded, upgradedSnapshot)

  released.state.playlists.playlists[0].videos.push(orderedVideo('d'))
  releasedSnapshot = await syncReleasedPlaylists(adapter, released, releasedSnapshot)
  assert.deepEqual((await adapter.getPlaylist('mixed')).videos.map(video => video.id), ['c', 'a', 'b', 'd'])
  upgradedSnapshot = await context.syncPlaylists(adapter, upgraded, upgradedSnapshot)
  assert.deepEqual(Array.from(upgraded.state.playlists.playlists[0].videos, video => video.videoId), ['c', 'a', 'b', 'd'])

  // A video a released client appends goes to the top of a playlist that adds videos there.
  upgraded.state.playlists.playlists[0].addVideosToTop = true
  released.state.playlists.playlists[0].videos.push(orderedVideo('e'))
  releasedSnapshot = await syncReleasedPlaylists(adapter, released, releasedSnapshot)
  upgradedSnapshot = await context.syncPlaylists(adapter, upgraded, upgradedSnapshot)
  assert.deepEqual(Array.from(upgraded.state.playlists.playlists[0].videos, video => video.videoId), ['e', 'c', 'a', 'b', 'd'])

  // That also holds when this device removes the last video it ordered, or a released client does.
  released.state.playlists.playlists[0].videos.push(orderedVideo('f'))
  releasedSnapshot = await syncReleasedPlaylists(adapter, released, releasedSnapshot)
  upgraded.state.playlists.playlists[0].videos.pop()
  upgradedSnapshot = await context.syncPlaylists(adapter, upgraded, upgradedSnapshot)
  assert.deepEqual(Array.from(upgraded.state.playlists.playlists[0].videos, video => video.videoId), ['f', 'e', 'c', 'a', 'b'])
  releasedSnapshot = await syncReleasedPlaylists(adapter, released, releasedSnapshot)
  const releasedVideos = released.state.playlists.playlists[0].videos
  releasedVideos.splice(releasedVideos.findIndex(video => video.videoId === 'b'), 1, orderedVideo('g'))
  releasedSnapshot = await syncReleasedPlaylists(adapter, released, releasedSnapshot)
  upgradedSnapshot = await context.syncPlaylists(adapter, upgraded, upgradedSnapshot)
  assert.deepEqual(Array.from(upgraded.state.playlists.playlists[0].videos, video => video.videoId), ['g', 'f', 'e', 'c', 'a'])

  // A video another upgraded device placed keeps its place after a released client removes the last video.
  const another = createStore()
  const anotherSnapshot = await context.syncPlaylists(adapter, another)
  another.state.playlists.playlists[0].videos.splice(4, 0, orderedVideo('x'))
  await context.syncPlaylists(adapter, another, anotherSnapshot)
  releasedSnapshot = await syncReleasedPlaylists(adapter, released, releasedSnapshot)
  released.state.playlists.playlists[0].videos = released.state.playlists.playlists[0].videos.filter(video => video.videoId !== 'a')
  releasedSnapshot = await syncReleasedPlaylists(adapter, released, releasedSnapshot)
  await context.syncPlaylists(adapter, upgraded, upgradedSnapshot)
  assert.deepEqual(Array.from(upgraded.state.playlists.playlists[0].videos, video => video.videoId), ['g', 'f', 'e', 'c', 'x'])

  // The released device's first sync after updating takes the synced order.
  await context.syncPlaylists(adapter, released, releasedSnapshot)
  assert.deepEqual(Array.from(released.state.playlists.playlists[0].videos, video => video.videoId), ['g', 'f', 'e', 'c', 'x'])
})

test('times added sync between devices and repair the times of devices that synced before they did', async () => {
  const adapter = new EncryptedSyncAdapter(createEmptySyncDocument())
  const timed = (videoId, timeAdded) => ({ ...orderedVideo(videoId), timeAdded, playlistItemId: `item-${videoId}-${timeAdded}` })
  const times = store => Array.from(store.state.playlists.playlists[0].videos, video => [video.videoId, video.timeAdded])
  const original = [['a', 1000], ['b', 2000], ['c', 3000]]
  // A released client syncs no times, so a device that synced with one saved the time of that sync.
  const released = createStore([{ _id: 'timed', playlistName: 'Timed', videos: original.map(([id, time]) => timed(id, time)) }])
  let releasedSnapshot = await syncReleasedPlaylists(adapter, released)
  const affected = createStore()
  let affectedSnapshot = await syncReleasedPlaylists(adapter, affected)
  for (const video of affected.state.playlists.playlists[0].videos) video.timeAdded = 9000

  // Both update. The earlier time wins wherever it was saved.
  affectedSnapshot = await context.syncPlaylists(adapter, affected, affectedSnapshot)
  releasedSnapshot = await context.syncPlaylists(adapter, released, releasedSnapshot)
  assert.deepEqual(times(released), original)
  affectedSnapshot = await context.syncPlaylists(adapter, affected, affectedSnapshot)
  assert.deepEqual(times(affected), original)

  const added = createStore()
  await context.syncPlaylists(adapter, added)
  assert.deepEqual(times(added), original)

  // A repeated entry keeps its own time.
  released.state.playlists.playlists[0].videos.push(timed('a', 4000))
  adapter.addPlaylistVideos = async () => assert.fail('Synced times must remain stable')
  releasedSnapshot = await context.syncPlaylists(adapter, released, releasedSnapshot)
  await context.syncPlaylists(adapter, released, releasedSnapshot)
  assert.deepEqual(times(released), [...original, ['a', 4000]])
  affectedSnapshot = await context.syncPlaylists(adapter, affected, affectedSnapshot)
  assert.deepEqual(times(affected), original)

  // Removing the earlier entry leaves the time of the other one, also on other devices.
  delete adapter.addPlaylistVideos
  released.state.playlists.playlists[0].videos.shift()
  releasedSnapshot = await context.syncPlaylists(adapter, released, releasedSnapshot)
  affectedSnapshot = await context.syncPlaylists(adapter, affected, affectedSnapshot)
  assert.deepEqual(times(released), [['b', 2000], ['c', 3000], ['a', 4000]])
  assert.deepEqual(times(affected), [['b', 2000], ['c', 3000], ['a', 4000]])

  // Times outside the range of dates fall back to the time of the sync.
  await adapter.addPlaylistVideos('timed', [{ ...(await adapter.getPlaylist('timed')).videos[0], id: 'late', time_added: 8.64e15 + 1 }])
  const syncStart = Date.now()
  affectedSnapshot = await context.syncPlaylists(adapter, affected, affectedSnapshot)
  const fallback = affected.state.playlists.playlists[0].videos.find(video => video.videoId === 'late').timeAdded
  assert.ok(fallback >= syncStart && fallback <= Date.now())
  affectedSnapshot = await context.syncPlaylists(adapter, affected, affectedSnapshot)
  releasedSnapshot = await context.syncPlaylists(adapter, released, releasedSnapshot)
  assert.equal(released.state.playlists.playlists[0].videos.find(video => video.videoId === 'late').timeAdded, fallback)

  // A later time from another device goes to this device's earliest entry. When
  // that makes another entry the earliest, its time syncs, and the times stay put.
  released.state.playlists.playlists[0].videos.push(timed('b', 5000))
  releasedSnapshot = await context.syncPlaylists(adapter, released, releasedSnapshot)
  affected.state.playlists.playlists[0].videos.push(timed('b', 3000))
  affectedSnapshot = await context.syncPlaylists(adapter, affected, affectedSnapshot)
  released.state.playlists.playlists[0].videos.shift()
  releasedSnapshot = await context.syncPlaylists(adapter, released, releasedSnapshot)
  affectedSnapshot = await context.syncPlaylists(adapter, affected, affectedSnapshot)
  const timesOf = (store, videoId) => times(store).filter(([id]) => id === videoId).map(([, time]) => time)
  assert.deepEqual(timesOf(affected, 'b'), [5000, 3000])
  releasedSnapshot = await context.syncPlaylists(adapter, released, releasedSnapshot)
  assert.deepEqual(timesOf(released, 'b'), [3000])

  adapter.addPlaylistVideos = async () => assert.fail('Synced times must remain stable')
  await context.syncPlaylists(adapter, affected, affectedSnapshot)
  await context.syncPlaylists(adapter, released, releasedSnapshot)
  assert.deepEqual(timesOf(affected, 'b'), [5000, 3000])
})

test('servers without thumbnail support keep local covers out of synced metadata', async () => {
  const image = 'data:image/webp;base64,b3JpZ2luYWw='
  const adapter = new EncryptedSyncAdapter(createEmptySyncDocument())
  adapter.supportsPlaylistThumbnails = async () => false
  const store = createStore([{ _id: 'unsupported', playlistName: 'Unsupported server', customThumbnail: image, videos: [] }])
  let previous = await context.syncPlaylists(adapter, store)
  assert.ok(!Object.hasOwn((await adapter.getPlaylist('unsupported')).playlist, 'custom_thumbnail'))
  assert.ok(!Object.hasOwn(previous.unsupported.metadata, 'custom_thumbnail'))
  store.state.playlists.playlists[0].playlistName = 'Local rename'
  previous = await context.syncPlaylists(adapter, store, previous)
  await adapter.updatePlaylist('unsupported', { description: 'Remote description' })
  await context.syncPlaylists(adapter, store, previous)
  assert.equal(store.state.playlists.playlists[0].customThumbnail, image)
  assert.equal(store.state.playlists.playlists[0].description, 'Remote description')
  assert.ok(!Object.hasOwn((await adapter.getPlaylist('unsupported')).playlist, 'custom_thumbnail'))
})

test('custom playlist thumbnails sync between devices, including replacement and restoring defaults', async () => {
  const original = 'data:image/webp;base64,b3JpZ2luYWw='
  const replacement = 'data:image/png;base64,cmVwbGFjZW1lbnQ='
  const first = createStore([{ _id: 'cover', playlistName: 'Custom cover', description: 'Keep this description', customThumbnail: original, videos: [] }])
  const second = createStore()
  const adapter = new EncryptedSyncAdapter(createEmptySyncDocument())
  let writes = 0
  const update = adapter.updatePlaylist.bind(adapter)
  adapter.updatePlaylist = async (...args) => { writes++; return update(...args) }

  let firstSnapshot = await context.syncPlaylists(adapter, first)
  assert.equal((await adapter.getPlaylist('cover')).playlist.custom_thumbnail, original)
  let secondSnapshot = await context.syncPlaylists(adapter, second)
  assert.equal(second.state.playlists.playlists[0].customThumbnail, original)

  second.state.playlists.playlists[0].customThumbnail = replacement
  secondSnapshot = await context.syncPlaylists(adapter, second, secondSnapshot)
  firstSnapshot = await context.syncPlaylists(adapter, first, firstSnapshot)
  assert.equal(first.state.playlists.playlists[0].customThumbnail, replacement)
  assert.equal(first.state.playlists.playlists[0].description, 'Keep this description')
  assert.equal(writes, 1)
  firstSnapshot = await context.syncPlaylists(adapter, first, firstSnapshot)
  secondSnapshot = await context.syncPlaylists(adapter, second, secondSnapshot)
  assert.equal(writes, 1, 'unchanged images should not be uploaded again')

  first.state.playlists.playlists[0].customThumbnail = ''
  firstSnapshot = await context.syncPlaylists(adapter, first, firstSnapshot)
  assert.equal((await adapter.getPlaylist('cover')).playlist.custom_thumbnail, null)
  secondSnapshot = await context.syncPlaylists(adapter, second, secondSnapshot)
  assert.equal(second.state.playlists.playlists[0].customThumbnail, '')
  await context.syncPlaylists(adapter, first, firstSnapshot)
  await context.syncPlaylists(adapter, second, secondSnapshot)
  assert.equal(writes, 2)
})

test('server-generated playlist thumbnails remain automatic defaults without repeated writes', async () => {
  const adapter = new EncryptedSyncAdapter(createEmptySyncDocument())
  await adapter.createPlaylist({ id: 'automatic', title: 'Automatic cover', description: '', thumbnail_url: 'https://i.ytimg.com/vi/abcdefghijk/maxresdefault.jpg' })
  adapter.updatePlaylist = async () => assert.fail('An automatic cover should not trigger a metadata upload')
  const store = createStore()
  const snapshot = await context.syncPlaylists(adapter, store)
  assert.equal(store.state.playlists.playlists[0].customThumbnail, '')
  assert.equal(snapshot.automatic.metadata.custom_thumbnail, null)
  await context.syncPlaylists(adapter, store, snapshot)
})

test('a released HTTP-thumbnail baseline does not overwrite a remote-only custom cover', async () => {
  const original = { id: 'legacy-cover', title: 'Legacy cover', description: '', thumbnail_url: 'https://i.ytimg.com/vi/abcdefghijk/maxresdefault.jpg' }
  const image = 'data:image/webp;base64,Y292ZXI='
  const adapter = new EncryptedSyncAdapter(createEmptySyncDocument())
  await adapter.createPlaylist({ ...original, custom_thumbnail: image })
  adapter.updatePlaylist = async () => assert.fail('A remote-only cover change must not be overwritten')
  const store = createStore([{ _id: original.id, playlistName: original.title, description: '', videos: [] }])
  const snapshot = await context.syncPlaylists(adapter, store, {
    [original.id]: { metadata: original, videos: [] },
  })
  assert.equal(store.state.playlists.playlists[0].customThumbnail, image)
  assert.equal(snapshot[original.id].metadata.custom_thumbnail, context.thumbnailFingerprint(image))
})

test('syncs videos imported from a Takeout ZIP to a second device and repairs an empty remote playlist', async () => {
  const file = new Blob([zipSync({
    'Takeout/YouTube/playlists/Imported-videos.csv': strToU8(
      'Video ID,Playlist Video Creation Timestamp\nabcdefghijk,2025-01-01T00:00:00Z\n-abcdefghij,2025-01-02T00:00:00Z\nabcdefghijk,2025-01-03T00:00:00Z'
    ),
  })])
  let imported
  await forEachSelectedTakeoutZipEntry(file, new Set(['playlists']), entry => {
    imported = { _id: 'imported', ...parseTakeoutPlaylistCsv(entry.content, 'Imported-videos.csv') }
  })
  imported.videos.forEach((video, index) => { video.playlistItemId = `item-${index}` })
  const originalVideos = structuredClone(imported.videos)
  const expectedIds = [...new Set(imported.videos.map(video => video.videoId))]
  const firstDevice = createStore([imported])
  const adapter = new EncryptedSyncAdapter(createEmptySyncDocument())
  // Previous versions uploaded the header but silently excluded its videos.
  await adapter.createPlaylist({ id: imported._id, title: imported.playlistName, description: '' })
  const previous = { imported: { metadata: { id: 'imported', title: 'Imported', description: '', thumbnail_url: null }, videos: [] } }
  const options = { allowMissingUploader: true }
  const snapshot = await context.syncPlaylists(adapter, firstDevice, previous, options)
  assert.deepEqual(Array.from(firstDevice.state.playlists.playlists[0].videos, video => structuredClone({ ...video })), originalVideos)
  assert.deepEqual((await adapter.getPlaylist(imported._id)).videos.map(video => video.id), expectedIds)
  assert.deepEqual(Array.from(snapshot.imported.videos), expectedIds)

  const secondDevice = createStore()
  const secondSnapshot = await context.syncPlaylists(adapter, secondDevice, {}, options)
  assert.deepEqual(Array.from(secondDevice.state.playlists.playlists[0].videos, video => video.videoId), expectedIds)
  for (const video of secondDevice.state.playlists.playlists[0].videos) {
    assert.equal(video.author, undefined)
    assert.equal(video.authorId, undefined)
  }
  await context.syncPlaylists(adapter, secondDevice, secondSnapshot, options)
  await context.syncPlaylists(adapter, firstDevice, snapshot, options)
  assert.deepEqual(Array.from(firstDevice.state.playlists.playlists[0].videos, video => structuredClone({ ...video })), originalVideos)
  assert.deepEqual((await adapter.getPlaylist(imported._id)).videos.map(video => video.id), expectedIds)

  await adapter.addPlaylistVideos(imported._id, [syncVideoToRemote({ videoId: 'remote-only', authorId: 'known-channel' })])
  const withRemote = await context.syncPlaylists(adapter, firstDevice, snapshot, options)
  const localVideos = () => Array.from(firstDevice.state.playlists.playlists[0].videos, video => structuredClone({ ...video }))
  assert.deepEqual(localVideos().slice(0, originalVideos.length), originalVideos)
  assert.equal(localVideos().at(-1).videoId, 'remote-only')
  const remoteAddition = localVideos().at(-1)
  await adapter.removePlaylistVideo(imported._id, '-abcdefghij')
  await context.syncPlaylists(adapter, firstDevice, withRemote, options)
  assert.deepEqual(localVideos(), [originalVideos[0], originalVideos[2], remoteAddition])
})

test('only permits unknown uploaders when encrypted playlist sync opts in', () => {
  const video = { videoId: 'abcdefghijk', title: 'Imported video' }
  assert.equal(syncVideoToRemote(video), null)
  const remote = syncVideoToRemote(video, { allowMissingUploader: true })
  assert.equal(remote.id, video.videoId)
  assert.equal(remote.uploader.id, UNKNOWN_SYNC_UPLOADER_ID)
  assert.equal(remote.uploader.name, '')
  assert.equal(syncVideoToRemote({ ...video, authorId: UNKNOWN_SYNC_UPLOADER_ID }), null)
  assert.equal(syncVideoToRemote({}, { allowMissingUploader: true }), null)
  const known = { ...video, authorId: 'known-channel', author: 'Known channel' }
  assert.deepEqual(syncVideoToRemote(known, { allowMissingUploader: true }), syncVideoToRemote(known))
  const namedLikeMarker = { ...known, author: UNKNOWN_SYNC_UPLOADER_ID }
  assert.equal(syncVideoToRemote(namedLikeMarker).uploader.name, UNKNOWN_SYNC_UPLOADER_ID)
  assert.deepEqual(uploaderToLocal(syncVideoToRemote(namedLikeMarker).uploader), {
    authorId: known.authorId, author: UNKNOWN_SYNC_UPLOADER_ID,
  })
})

test('repaired Takeout metadata replaces encrypted unknown uploaders and fills the receiving device', async () => {
  const options = { allowMissingUploader: true }
  const imported = {
    _id: 'repaired',
    playlistName: 'Imported',
    videos: [
      { videoId: 'abcdefghijk', title: 'abcdefghijk', playlistItemId: 'first', timeAdded: 1 },
      { videoId: 'abcdefghijk', title: 'abcdefghijk', playlistItemId: 'duplicate', timeAdded: 2 },
    ]
  }
  const sender = createStore([imported])
  const adapter = new EncryptedSyncAdapter(createEmptySyncDocument())
  const sent = await context.syncPlaylists(adapter, sender, {}, options)
  const receiver = createStore()
  const received = await context.syncPlaylists(adapter, receiver, {}, options)
  const receivingId = receiver.state.playlists.playlists[0].videos[0].playlistItemId
  for (const video of sender.state.playlists.playlists[0].videos) {
    Object.assign(video, { title: 'Fetched title', authorId: 'known-channel', author: 'Known channel', published: 100, lengthSeconds: 120 })
  }
  await context.syncPlaylists(adapter, sender, sent, options)
  const remote = (await adapter.getPlaylist(imported._id)).videos
  assert.equal(remote.length, 1)
  assert.equal(remote[0].uploader.id, 'known-channel')
  assert.equal(remote[0].uploader.name, 'Known channel')
  await context.syncPlaylists(adapter, receiver, received, options)
  const restored = receiver.state.playlists.playlists[0].videos[0]
  assert.equal(restored.playlistItemId, receivingId)
  assert.equal(restored.title, 'Fetched title')
  assert.equal(restored.authorId, 'known-channel')
  assert.equal(restored.author, 'Known channel')
  assert.equal(restored.lengthSeconds, 120)
  assert.deepEqual(Array.from(sender.state.playlists.playlists[0].videos, video => video.playlistItemId), ['first', 'duplicate'])
})

test('released clients preserve imported memberships during mixed-version sync', async () => {
  const imported = parseTakeoutPlaylistCsv(
    'Video ID,Playlist Video Creation Timestamp\nabcdefghijk,2025-01-01T00:00:00Z', 'Imported.csv'
  )
  imported._id = 'mixed-versions'
  imported.videos.push({ videoId: 'known-video', authorId: 'known-channel', author: 'Known channel' })
  const expected = imported.videos.map(video => video.videoId)
  const upgraded = createStore([imported])
  const adapter = new EncryptedSyncAdapter(createEmptySyncDocument())
  const options = { allowMissingUploader: true }
  const upgradedSnapshot = await context.syncPlaylists(adapter, upgraded, {}, options)

  const released = createStore()
  let releasedSnapshot = await syncReleasedPlaylists(adapter, released)
  releasedSnapshot = await syncReleasedPlaylists(adapter, released, releasedSnapshot)
  assert.deepEqual((await adapter.getPlaylist(imported._id)).videos.map(video => video.id), expected)
  await context.syncPlaylists(adapter, upgraded, upgradedSnapshot, options)
  assert.deepEqual(Array.from(upgraded.state.playlists.playlists[0].videos, video => video.videoId), expected)

  // A released client re-uploads the unknown uploader using its ID as the name.
  released.state.playlists.playlists.push({
    _id: 'released-copy',
    playlistName: 'Released copy',
    videos: [{ ...released.state.playlists.playlists[0].videos[0] }],
  })
  await syncReleasedPlaylists(adapter, released, releasedSnapshot)
  const receiver = createStore()
  await context.syncPlaylists(adapter, receiver, {}, options)
  const copied = receiver.state.playlists.playlists.find(playlist => playlist._id === 'released-copy').videos[0]
  assert.equal(copied.videoId, expected[0])
  assert.equal(copied.authorId, undefined)
  assert.equal(copied.author, undefined)

  // Marking a downloaded video watched on an older app copies its uploader to history.
  const releasedHistory = released.state.playlists.playlists[0].videos.map(video => ({
    ...video, timeWatched: 100, isWatched: true,
  }))
  const remoteHistory = releasedHistory.map(releasedHistoryToRemote)
  const receivedHistory = mergeHistory({ localHistory: [], remoteHistory, options })
  const repeatedHistory = mergeHistory({
    localHistory: receivedHistory.insertions, remoteHistory, previous: receivedHistory.next, options,
  })
  assert.deepEqual(repeatedHistory.remoteDeletions, [])
  assert.deepEqual(Object.keys(repeatedHistory.next), expected)
  assert.equal(receivedHistory.insertions[0].authorId, undefined)
  assert.equal(receivedHistory.insertions[0].author, undefined)

  remoteHistory[0].video.duration = 500
  const upgradedHistory = mergeHistory({
    localHistory: releasedHistory, remoteHistory, previous: receivedHistory.next, options,
  })
  const historyUpdates = upgradedHistory.updates.filter(video => video.videoId === expected[0])
  assert.equal(historyUpdates.length, 1)
  assert.equal(historyUpdates[0].authorId, undefined)
  assert.equal(historyUpdates[0].author, undefined)
  assert.equal(historyUpdates[0].lengthSeconds, 500)

  await context.syncPlaylists(adapter, released, releasedSnapshot, options)
  const upgradedEntry = released.state.playlists.playlists[0].videos.find(video => video.videoId === expected[0])
  assert.equal(upgradedEntry.authorId, undefined)
  assert.equal(upgradedEntry.author, undefined)
})

test('newer imported history preserves known remote uploader metadata and local progress', () => {
  const local = {
    videoId: 'abcdefghijk',
    title: 'Imported',
    timeWatched: 200,
    watchProgress: 42,
    isWatched: false,
    lengthSeconds: 0,
  }
  const remote = releasedHistoryToRemote({
    ...local,
    timeWatched: 100,
    watchProgress: 10,
    isWatched: true,
    authorId: 'known-channel',
    author: 'Known channel',
    lengthSeconds: 500,
  })
  const result = mergeHistory({ localHistory: [local], remoteHistory: [remote], options: { allowMissingUploader: true } })
  assert.equal(result.historyToUpload[0].video.uploader.id, remote.video.uploader.id)
  assert.equal(result.historyToUpload[0].video.uploader.name, remote.video.uploader.name)
  assert.equal(result.historyToUpload[0].metadata.added_date, local.timeWatched)
  assert.equal(result.historyToUpload[0].metadata.position_millis, 42_000)
  assert.equal(result.historyToUpload[0].metadata.watched_state, 'watching')
  assert.equal(result.updates.length, 1)
  assert.equal(result.updates[0].lengthSeconds, 500)
  assert.equal(local.authorId, undefined)
  const knownLocal = { ...local, authorId: 'known-channel', author: 'Locally renamed channel' }
  const knownResult = mergeHistory({ localHistory: [knownLocal], remoteHistory: [remote], options: { allowMissingUploader: true } })
  assert.equal(knownResult.historyToUpload[0].video.uploader.name, knownLocal.author)
})

test('newer imported history preserves richer remote video metadata through repeated syncs', () => {
  const imported = parseTakeoutPlaylistCsv(
    'Video ID,Playlist Video Creation Timestamp\nabcdefghijk,2025-01-01T00:00:00Z', 'Imported.csv'
  ).videos[0]
  const local = { ...imported, timeWatched: 200, watchProgress: 42, isWatched: false }
  const known = {
    ...local,
    title: 'Actual video title',
    published: 123,
    thumbnail: 'https://example.com/video.jpg',
    authorThumbnail: 'https://example.com/channel.jpg',
    authorId: 'known-channel',
    author: 'Known channel',
    lengthSeconds: 500,
    timeWatched: 100,
    watchProgress: 10,
  }
  const options = { allowMissingUploader: true }
  const remote = releasedHistoryToRemote(known)
  const result = mergeHistory({ localHistory: [local], remoteHistory: [remote], options })
  assert.equal(result.updates.length, 1)
  assert.deepEqual(result.historyToUpload[0].video, remote.video)
  assert.equal(result.historyToUpload[0].metadata.position_millis, 42_000)
  const repeated = mergeHistory({
    localHistory: result.updates, remoteHistory: result.historyToUpload, previous: result.next, options,
  })
  assert.deepEqual(repeated.updates, [])
  assert.deepEqual(repeated.historyToUpload, [])
  const edited = { ...result.updates[0], timeWatched: 300, watchProgress: 50 }
  const next = mergeHistory({ localHistory: [edited], remoteHistory: result.historyToUpload, previous: result.next, options })
  assert.deepEqual(next.historyToUpload[0].video, remote.video)
  const renamed = { ...edited, title: 'Local title', thumbnail: 'https://example.com/local.jpg', published: 456 }
  const renamedResult = mergeHistory({ localHistory: [renamed], remoteHistory: [remote], options })
  assert.equal(renamedResult.historyToUpload[0].video.title, renamed.title)
  assert.equal(renamedResult.historyToUpload[0].video.thumbnail_url, renamed.thumbnail)
  assert.equal(renamedResult.historyToUpload[0].video.upload_date, renamed.published)
})

test('newer unknown remote history preserves locally known video metadata', () => {
  const local = {
    videoId: 'abcdefghijk',
    title: 'Actual video title',
    published: 123,
    thumbnail: 'https://example.com/video.jpg',
    authorThumbnail: 'https://example.com/channel.jpg',
    authorId: 'known-channel',
    author: 'Known channel',
    lengthSeconds: 500,
    timeWatched: 100,
    watchProgress: 10,
    isWatched: false,
  }
  const options = { allowMissingUploader: true }
  const remote = {
    video: syncVideoToRemote({ videoId: local.videoId }, options),
    metadata: { added_date: 200, watched_state: 'completed', position_millis: 42_000 },
  }
  const result = mergeHistory({ localHistory: [local], remoteHistory: [remote], options })
  assert.equal(result.updates.length, 1)
  const updated = result.updates[0]
  assert.deepEqual(syncVideoToRemote(updated), syncVideoToRemote(local))
  assert.equal(updated.timeWatched, 200)
  assert.equal(updated.watchProgress, 42)
  assert.equal(updated.isWatched, true)
  const repeated = mergeHistory({ localHistory: [updated], remoteHistory: [remote], previous: result.next, options })
  assert.deepEqual(repeated.updates, [])
  const edited = { ...updated, timeWatched: 300 }
  const next = mergeHistory({ localHistory: [edited], remoteHistory: [remote], previous: result.next, options })
  assert.deepEqual(next.historyToUpload[0].video, syncVideoToRemote(local))
  const received = mergeHistory({ localHistory: [], remoteHistory: next.historyToUpload, options })
  assert.deepEqual(syncVideoToRemote(received.insertions[0]), syncVideoToRemote(local))
})

test('sync snapshots store cover fingerprints and still merge cover edits', async () => {
  const original = 'data:image/webp;base64,b3JpZ2luYWw='
  const remote = 'data:image/webp;base64,cmVtb3Rl'
  const adapter = new EncryptedSyncAdapter(createEmptySyncDocument())
  const store = createStore([{ _id: 'cover', playlistName: 'Cover', customThumbnail: original, videos: [] }])
  const previous = await context.syncPlaylists(adapter, store)
  // Repeating the image in every snapshot write bloats the settings database.
  assert.ok(!JSON.stringify(previous).includes(original))
  await adapter.updatePlaylist('cover', { custom_thumbnail: remote })
  const next = await context.syncPlaylists(adapter, store, previous)
  assert.equal(store.state.playlists.playlists[0].customThumbnail, remote)
  assert.equal(next.cover.metadata.custom_thumbnail, context.thumbnailFingerprint(remote))
})

test('history merges report whether the saved baseline changed', () => {
  const remote = { video: { id: 'video', title: 'Video', duration: 120, upload_date: 1, uploader: { id: 'channel', name: 'Channel' } }, metadata: { added_date: 5, watched_state: 'watching', position_millis: 10_000 } }
  const local = { videoId: 'video', title: 'Video', authorId: 'channel', author: 'Channel', timeWatched: 5, watchProgress: 10, lengthSeconds: 120 }
  const first = mergeHistory({ localHistory: [local], remoteHistory: [remote] })
  assert.equal(first.baselineChanged, true)
  assert.equal(mergeHistory({ localHistory: [local], remoteHistory: [remote], previous: first.next }).baselineChanged, false)
  assert.equal(mergeHistory({ localHistory: [local], remoteHistory: [remote], previous: ['video'] }).baselineChanged, true, 'legacy ID-only baselines gain watch state')
  assert.equal(mergeHistory({ localHistory: [{ ...local, timeWatched: 6, watchProgress: 20 }], remoteHistory: [remote], previous: first.next }).baselineChanged, true)
  assert.equal(mergeHistory({ localHistory: [], remoteHistory: [], previous: first.next, options: { allowDataLoss: true } }).baselineChanged, true)
})

test('playlist entries of media from other sites sync only with encryption and stay saved without it', async () => {
  const youTubeVideo = { videoId: 'abcdefghijk', title: 'Video', author: 'Channel', authorId: 'UCaaaaaaaaaaaaaaaaaaaaaa', lengthSeconds: 60, published: 1, timeAdded: 1, playlistItemId: 'item-video', type: 'video' }
  const episode = { videoId: 'https://podcast.example.test/episode-1.mp3', title: 'Episode', author: 'Streamer', authorId: 'twitch:examplestreamer', thumbnail: 'https://podcast.example.test/cover.jpg', lengthSeconds: 1800, published: 2, timeAdded: 2, playlistItemId: 'item-episode', type: 'video' }
  const localVideos = store => Array.from(store.state.playlists.playlists[0].videos, video => structuredClone({ ...video }))

  // Servers without encryption share playlists with apps that only know YouTube videos.
  const plainAdapter = new EncryptedSyncAdapter(createEmptySyncDocument())
  const plainOptions = { allowMissingUploader: false, allowExternalMedia: false }
  const plainDevice = createStore([{ _id: 'mixed', playlistName: 'Mixed', videos: [structuredClone(youTubeVideo), structuredClone(episode)] }])
  const plainSnapshot = await context.syncPlaylists(plainAdapter, plainDevice, {}, plainOptions)
  assert.deepEqual((await plainAdapter.getPlaylist('mixed')).videos.map(video => video.id), [youTubeVideo.videoId])
  await context.syncPlaylists(plainAdapter, plainDevice, plainSnapshot, plainOptions)
  assert.deepEqual(localVideos(plainDevice), [youTubeVideo, episode])

  const adapter = new EncryptedSyncAdapter(createEmptySyncDocument())
  const options = { allowMissingUploader: true, allowExternalMedia: true }
  const firstDevice = createStore([{ _id: 'mixed', playlistName: 'Mixed', videos: [structuredClone(youTubeVideo), structuredClone(episode)] }])
  const firstSnapshot = await context.syncPlaylists(adapter, firstDevice, {}, options)
  // Only plain web addresses play on the media page.
  await adapter.addPlaylistVideos('mixed', [syncVideoToRemote({ videoId: 'https://user:secret@podcast.example.test/episode-2.mp3', title: 'Episode 2' }, options)])
  const secondDevice = createStore()
  const secondSnapshot = await context.syncPlaylists(adapter, secondDevice, {}, options)
  const received = localVideos(secondDevice)
  assert.deepEqual(received.map(video => video.videoId), [youTubeVideo.videoId, episode.videoId])
  assert.equal(received[1].thumbnail, episode.thumbnail)
  assert.equal(received[1].title, episode.title)

  // A removal on one device removes the entry on the other.
  secondDevice.state.playlists.playlists[0].videos = secondDevice.state.playlists.playlists[0].videos.filter(video => video.videoId !== episode.videoId)
  await context.syncPlaylists(adapter, secondDevice, secondSnapshot, options)
  await context.syncPlaylists(adapter, firstDevice, firstSnapshot, options)
  assert.deepEqual(localVideos(firstDevice), [youTubeVideo])

  // A device with the thumbnail that another one saved the episode without uploads it.
  const { thumbnail: _thumbnail, ...withoutThumbnail } = episode
  await context.syncPlaylists(adapter, createStore([{ _id: 'covers', playlistName: 'Covers', videos: [withoutThumbnail] }]), {}, options)
  await context.syncPlaylists(adapter, createStore([{ _id: 'covers', playlistName: 'Covers', videos: [structuredClone(episode)] }]), {}, options)
  assert.equal((await adapter.getPlaylist('covers')).videos[0].thumbnail_url, episode.thumbnail)
})
