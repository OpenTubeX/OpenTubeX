import { DEMO_MEDIA_PATH } from './media.mjs'

/** A finished video download, for `seed.downloads`. */
export function finishedDownload(id, videoId, title, filePath = DEMO_MEDIA_PATH) {
  return {
    id,
    videoId,
    title,
    status: 'completed',
    mode: 'video',
    destination: filePath,
    destinations: [filePath],
    files: [{ videoId, path: filePath, extension: 'webm' }],
  }
}

/** Seeds the playlist "Downloaded playlist", whose two videos are downloaded. */
export function downloadedPlaylistSeed() {
  const videos = [['offline0001', 'Playlist video one'], ['offline0002', 'Playlist video two']]
  return {
    playlists: [{
      _id: 'downloaded-playlist',
      playlistName: 'Downloaded playlist',
      protected: false,
      description: '',
      videos: videos.map(([videoId, title], index) => ({
        videoId,
        title,
        author: 'Test Channel',
        authorId: 'UC0000000000000000000000',
        lengthSeconds: 60,
        timeAdded: 1700000000000 - index,
        playlistItemId: `item-${index}`,
        type: 'video',
      })),
    }],
    downloads: videos.map(([videoId, title], index) => finishedDownload(index + 1, videoId, title)),
  }
}
