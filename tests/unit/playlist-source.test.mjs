import assert from 'node:assert/strict'
import test from 'node:test'

import { getNewSourceVideos, getPlaylistSourceRead, isSourceUnchanged, mergeSourceRead } from '../../src/renderer/helpers/playlist-source.js'

const DAY = 24 * 60 * 60 * 1000
const read = (videoIds, playlistId = 'source') => ({ playlistId, videoIds, videoCount: videoIds.length, readAt: 10 * DAY })
const videos = (...videoIds) => videoIds.map(videoId => ({ videoId }))

test('only videos the source got since the last read are new, so removed ones stay removed', () => {
  assert.deepEqual(getNewSourceVideos(null, videos('a', 'b')), videos('a', 'b'))
  assert.deepEqual(getNewSourceVideos(read(['a', 'b']), videos('new', 'a', 'b')), videos('new'))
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

test('restoring an older playlist keeps the saved read, so videos removed since stay removed', () => {
  const saved = { sourcePlaylistId: 'source', sourceRead: read(['a', 'b', 'removed']) }
  const older = { sourcePlaylistId: 'source', sourceRead: read(['a']) }
  assert.deepEqual(mergeSourceRead(saved, older), { sourceRead: saved.sourceRead })
  assert.deepEqual(mergeSourceRead({}, older), { sourceRead: older.sourceRead })
  assert.deepEqual(mergeSourceRead(saved, { sourcePlaylistId: 'other', sourceRead: read(['c'], 'other') }), { sourceRead: read(['c'], 'other') })
  assert.deepEqual(mergeSourceRead({}, { sourcePlaylistId: 'source', sourceRead: 'invalid' }), {})
})
