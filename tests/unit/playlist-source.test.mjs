import assert from 'node:assert/strict'
import test from 'node:test'

import { loadModule } from '../helpers/load-module.mjs'
import { extendSourceRead, getNewSourceVideos, getPlaylistSourceRead, isSourceUnchanged, mergeSourceRead } from '../../src/renderer/helpers/playlist-source.js'

const DAY = 24 * 60 * 60 * 1000
const read = (videoIds, playlistId = 'source') => ({ playlistId, videoIds, videoCount: videoIds.length, readAt: 10 * DAY })
const videos = (...videoIds) => videoIds.map(videoId => ({ videoId }))

test('only videos the source got since the last read are new, so removed ones stay removed', () => {
  assert.deepEqual(getNewSourceVideos(null, videos('a', 'b')), videos('a', 'b'))
  assert.deepEqual(getNewSourceVideos(read(['a', 'b']), videos('new', 'a', 'b')), videos('new'))
})

test('a read keeps the videos of the last one, which can be hidden, have left the source, or be from a newer check', () => {
  const next = extendSourceRead(read(['a', 'b']), { playlistId: 'source', videos: videos('b', 'c', 'c'), videoCount: Number.NaN })
  assert.deepEqual(next.videoIds, ['a', 'b', 'c'])
  assert.equal(next.videoCount, null)
  assert.deepEqual(getNewSourceVideos(next, videos('a', 'b', 'c')), [])
  assert.deepEqual(extendSourceRead(null, { playlistId: 'source', videos: videos('a'), videoCount: 1 }).videoIds, ['a'])
})

test('a read of another source or an invalid one from an import does not count', () => {
  assert.equal(getPlaylistSourceRead({ sourcePlaylistId: 'other', sourceRead: read(['a']) }), null)
  for (const sourceRead of [undefined, null, 'source', { playlistId: 'source' }, { ...read(['a']), videoIds: 'a' }, { ...read(['a']), readAt: null }]) {
    assert.equal(getPlaylistSourceRead({ sourcePlaylistId: 'source', sourceRead }), null)
  }
})

test('a source counts as unchanged only when the last read saw its latest update', () => {
  const last = read(['a', 'b'])
  assert.equal(isSourceUnchanged(last, { videoCount: 2, updatedAt: 7 * DAY }), true)
  // YouTube only names the day, so a change later that day keeps the same date
  assert.equal(isSourceUnchanged(last, { videoCount: 2, updatedAt: 9 * DAY }), false)
  assert.equal(isSourceUnchanged(last, { videoCount: 2, updatedAt: 12 * DAY }), false)
  assert.equal(isSourceUnchanged(last, { videoCount: 3, updatedAt: 7 * DAY }), false)
  assert.equal(isSourceUnchanged(last, { videoCount: 2, updatedAt: null }), false)
  assert.equal(isSourceUnchanged({ ...last, videoCount: null }, { videoCount: null, updatedAt: 7 * DAY }), false)
  assert.equal(isSourceUnchanged(null, { videoCount: 2, updatedAt: 7 * DAY }), false)
})

test('merging two versions of a playlist keeps the videos removed from either', () => {
  const saved = { sourcePlaylistId: 'source', sourceRead: read(['a', 'removed-here']) }
  const older = { sourcePlaylistId: 'source', sourceRead: { ...read(['a', 'removed-there']), videoCount: 9, readAt: 1 } }
  for (const [current, imported] of [[saved, older], [older, saved]]) {
    const { sourceRead } = mergeSourceRead(current, imported)
    assert.deepEqual(sourceRead.videoIds.toSorted(), ['a', 'removed-here', 'removed-there'])
    assert.equal(sourceRead.readAt, saved.sourceRead.readAt)
    assert.equal(sourceRead.videoCount, saved.sourceRead.videoCount)
  }
  assert.deepEqual(mergeSourceRead({}, older), { sourceRead: older.sourceRead })
  assert.deepEqual(mergeSourceRead(saved, { sourcePlaylistId: 'other', sourceRead: read(['c'], 'other') }), { sourceRead: read(['c'], 'other') })
  assert.deepEqual(mergeSourceRead({}, { sourcePlaylistId: 'source', sourceRead: 'invalid' }), {})
})

test('a video removed while the first check loads the source stays removed', async () => {
  const playlist = { _id: 'copy', sourcePlaylistId: 'source', addNewSourceVideos: true, videos: videos('a', 'b') }
  const added = []
  const { addNewSourceVideosToPlaylist } = await loadModule('src/renderer/helpers/playlistTasks.js', {
    DBPlaylistHandlers: { findSourceRead: async () => playlist.sourceRead ?? null },
    getDataScope: () => null,
    getPlaylistSnapshot: async () => {
      playlist.videos = videos('a')
      return { videos: videos('a', 'b'), videoCount: 2, pageCount: 1 }
    },
    isVideoHiddenByPreferences: () => false,
    waitForPageGestures: async () => {},
    withLock: (_name, callback) => callback(),
    store: {
      getters: { getPlaylist: () => playlist, getShowAddToPlaylistPrompt: false },
      dispatch: async (action, { sourceRead, videos: newVideos }) => {
        if (action === 'updatePlaylistSourceRead') playlist.sourceRead = sourceRead
        else added.push(...newVideos.map(video => video.videoId))
        return true
      },
    },
  })
  await addNewSourceVideosToPlaylist('copy')
  await addNewSourceVideosToPlaylist('copy')
  // The save skips what the playlist still has
  assert.ok(!added.includes('b'))
  assert.deepEqual(playlist.sourceRead.videoIds, ['a', 'b'])
})
