import assert from 'node:assert/strict'
import test from 'node:test'

import {
  filterPlaylistsByGroup,
  normalizePlaylistGroups,
  playlistGroupKey,
  UNGROUPED_PLAYLIST_GROUP_ID
} from '../../src/renderer/helpers/playlist-groups.js'

test('synced playlist groups keep only well-formed entries and unique playlist keys', () => {
  assert.deepEqual(normalizePlaylistGroups([
    { id: 'music', name: ' Music ', playlistIds: ['a', 'a', '', 3, 'PLb'], icon: 'headphones' },
    { id: 'music', name: 'Duplicate ID', playlistIds: [] },
    // The Ungrouped filter's ID can't name a group.
    { id: UNGROUPED_PLAYLIST_GROUP_ID, name: 'Ungrouped', playlistIds: ['c'] },
    { id: 'empty', name: 'Empty' },
    { id: 'channels', name: 'Channels', channelIds: ['UCa'] },
    null,
  ]), [
    { id: 'music', name: 'Music', playlistIds: ['a', 'PLb'], icon: 'headphones' },
    { id: 'empty', name: 'Empty', playlistIds: [] },
    { id: 'channels', name: 'Channels', playlistIds: [] },
  ])
})

test('playlist groups filter by group, and Ungrouped shows the playlists of no group', () => {
  const playlists = [{ _id: 'a' }, { playlistId: 'PLb' }, { _id: 'c' }, { _id: 'd' }]
  const key = playlist => playlist._id ?? playlist.playlistId
  const groups = [
    { id: 'music', name: 'Music', playlistIds: ['d', 'PLb', 'gone'] },
    { id: 'study', name: 'Study', playlistIds: ['PLb'] },
  ]

  assert.equal(filterPlaylistsByGroup(playlists, key, null, groups), playlists)
  assert.deepEqual(filterPlaylistsByGroup(playlists, key, 'music', groups), [{ playlistId: 'PLb' }, { _id: 'd' }])
  assert.deepEqual(filterPlaylistsByGroup(playlists, key, UNGROUPED_PLAYLIST_GROUP_ID, groups), [{ _id: 'a' }, { _id: 'c' }])
  // Every playlist is ungrouped again once its groups are deleted.
  assert.deepEqual(filterPlaylistsByGroup(playlists, key, UNGROUPED_PLAYLIST_GROUP_ID, []), playlists)
})

test('playlists synced from a YouTube account keep their group key on every device', () => {
  const youTube = { accountKey: 'account', playlistId: 'PLa' }
  // Each device saves the synced playlist under its own ID.
  assert.equal(playlistGroupKey({ _id: 'device-1', youTube }), playlistGroupKey({ _id: 'device-2', youTube }))
  assert.equal(playlistGroupKey({ _id: 'local' }), 'local')
  assert.equal(playlistGroupKey({ playlistId: 'PLsaved' }), 'PLsaved')
})
