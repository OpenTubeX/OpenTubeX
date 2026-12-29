import assert from 'node:assert/strict'
import test from 'node:test'

import { loadModules } from '../helpers/load-module.mjs'

const [{ playlistFile }] = await loadModules(['src/nativeCore/actions/playlists.js'], {
  getTodayDateStrLocalTimezone: () => '2026-01-02',
  isExternalMediaHistoryId: id => id.startsWith('https://'),
  isHistoryEntryWatched: () => false,
  deepCopy: structuredClone,
  t: key => key,
}, { shallow: true })

const playlist = {
  _id: 'p1',
  playlistName: 'Mix: 50%/50%',
  youTube: { id: 'PLremote', accountId: 'a' },
  videos: [
    { videoId: 'aaaaaaaaaaa', title: 'One', timeAdded: Date.UTC(2026, 0, 2, 3, 4, 5, 678), playlistItemId: 'i1', youTubeSetVideoId: 's1' },
    { videoId: 'https://example.com/v/2', title: 'Two', timeAdded: Date.UTC(2026, 0, 3), playlistItemId: 'i2' },
  ],
}

test('a playlist exported as a database keeps its videos, but not its link to YouTube', () => {
  const file = playlistFile(playlist, playlist.videos, 'database')
  const { youTube, ...rest } = playlist
  assert.deepEqual(JSON.parse(file.text), { ...rest, videos: playlist.videos.map(({ youTubeSetVideoId, ...video }) => video) })
  assert.equal(file.name, 'freetube-playlist-Mix__50__50_-2026-01-02.db')
  // The export works on a copy.
  assert.deepEqual([playlist.youTube.id, playlist.videos[0].youTubeSetVideoId], ['PLremote', 's1'])
})

test('a playlist exported for YouTube leaves out the videos of other sites', () => {
  assert.equal(playlistFile(playlist, playlist.videos, 'youtube').text,
    'Video ID,Playlist video creation timestamp\naaaaaaaaaaa,2026-01-02T03:04:05+00:00\n\n\n\n\n\n')
  assert.equal(playlistFile(playlist, playlist.videos, 'urls').text,
    'https://www.youtube.com/watch?v=aaaaaaaaaaa\nhttps://example.com/v/2\n')
})
