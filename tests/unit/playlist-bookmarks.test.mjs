import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createPlaylistBookmark,
  mergePlaylistBookmarkConflict,
  parseLocalPlaylistLastUpdated,
  playlistBookmarkForSync,
  playlistBookmarkToListData,
  updatePlaylistBookmarkMetadata,
} from '../../src/renderer/helpers/playlist-bookmarks.js'

function bookmark (id, savedAt = 123) {
  return createPlaylistBookmark({
    id,
    title: `Playlist ${id}`,
    description: 'A saved YouTube playlist',
    thumbnailUrl: `https://invidious.test/vi/${id}/hqdefault.jpg`,
    videoCount: 4,
    uploaderId: `channel-${id}`,
    uploaderName: `Channel ${id}`,
    uploaderAvatar: `https://invidious.test/ggpht/avatar-${id}`,
    savedAt,
  })
}

test('creates portable bookmark metadata and read-only playlist list data', () => {
  const saved = bookmark('local')

  assert.equal(saved.playlist.thumbnail_url, 'https://i.ytimg.com/vi/local/hqdefault.jpg')
  assert.equal(saved.uploader.avatar, 'https://yt3.googleusercontent.com/avatar-local')
  assert.deepEqual(playlistBookmarkToListData(saved), {
    type: 'playlist',
    isPlaylistBookmark: true,
    title: 'Playlist local',
    playlistName: 'Playlist local',
    description: 'A saved YouTube playlist',
    playlistId: 'local',
    playlistThumbnail: 'https://i.ytimg.com/vi/local/hqdefault.jpg',
    author: 'Channel local',
    authorId: 'channel-local',
    authorVerified: false,
    authorThumbnails: [{ url: 'https://yt3.googleusercontent.com/avatar-local' }],
    videoCount: 4,
    createdAt: 123,
    lastUpdatedAt: 123,
    videos: [],
  })
})

test('saved shows reopen as shows, which links to the plain playlist keep', () => {
  const saved = bookmark('show')
  const metadata = {
    title: saved.playlist.title,
    description: saved.playlist.description,
    thumbnailUrl: saved.playlist.thumbnail_url,
    videoCount: saved.playlist.video_count,
    uploaderId: saved.uploader.id,
    uploaderName: saved.uploader.name,
    uploaderAvatar: saved.uploader.avatar,
    updatedAt: null,
  }

  const show = updatePlaylistBookmarkMetadata(saved, { ...metadata, isShow: true })
  assert.equal(playlistBookmarkToListData(show).isShow, true)
  assert.equal(updatePlaylistBookmarkMetadata(show, { ...metadata, isShow: false }), show)
  assert.deepEqual(playlistBookmarkForSync(show), playlistBookmarkForSync(saved))
  assert.equal(createPlaylistBookmark({ ...metadata, id: 'show', isShow: true }).isShow, true)
})

test('preserves playlist bookmark deletions during an encrypted sync conflict retry', () => {
  const deleted = playlistBookmarkForSync(bookmark('deleted'))
  const unchanged = playlistBookmarkForSync(bookmark('unchanged'))
  const remoteChanged = {
    ...unchanged,
    playlist: { ...unchanged.playlist, title: 'Changed remotely' },
  }
  const remoteAdded = playlistBookmarkForSync(bookmark('remote-added'))

  assert.deepEqual(mergePlaylistBookmarkConflict({
    original: [deleted, unchanged],
    local: [unchanged],
    remote: [deleted, remoteChanged, remoteAdded],
  }), [remoteChanged, remoteAdded])
})

test('parses the update date of YouTube playlist headers as a local day', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 10, 10, 15, 30).getTime() })

  assert.equal(parseLocalPlaylistLastUpdated('Last updated on Jun 17, 2014'), new Date(2014, 5, 17).getTime())
  assert.equal(parseLocalPlaylistLastUpdated('Updated today'), new Date(2026, 10, 10).getTime())
  assert.equal(parseLocalPlaylistLastUpdated('Updated yesterday'), new Date(2026, 10, 9).getTime())
  assert.equal(parseLocalPlaylistLastUpdated('Updated 3 days ago'), new Date(2026, 10, 7).getTime())
  assert.equal(parseLocalPlaylistLastUpdated('No views'), null)
  assert.equal(parseLocalPlaylistLastUpdated(undefined), null)
})

test('sorts saved playlists by the channel update date without syncing it', () => {
  const saved = bookmark('updated')
  const metadata = {
    title: saved.playlist.title,
    description: saved.playlist.description,
    thumbnailUrl: saved.playlist.thumbnail_url,
    videoCount: 5,
    uploaderId: saved.uploader.id,
    uploaderName: saved.uploader.name,
    uploaderAvatar: saved.uploader.avatar,
    updatedAt: 456,
  }

  const updated = updatePlaylistBookmarkMetadata(saved, metadata)
  assert.equal(updated.playlist.video_count, 5)
  assert.equal(playlistBookmarkToListData(updated).lastUpdatedAt, 456)
  assert.equal(playlistBookmarkToListData(updated).createdAt, 123)
  assert.deepEqual(playlistBookmarkForSync(updated), playlistBookmarkForSync({ ...saved, playlist: updated.playlist }))

  // Refreshing without changes or an update date keeps the saved entry as is
  assert.equal(updatePlaylistBookmarkMetadata(updated, metadata), updated)
  assert.equal(updatePlaylistBookmarkMetadata(updated, { ...metadata, updatedAt: null }), updated)
})
