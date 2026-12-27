import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import {
  externalMediaPlaylistEntry,
  normalizeImportedPlaylistVideos,
  readLegacyExternalMediaPositions,
  removeLegacyExternalMediaPositions,
} from '../../src/renderer/helpers/externalMediaHistory.js'
import { mergeBackupPlaylist } from '../../src/renderer/helpers/unifiedBackup.js'
import { getContinueWatchingCandidates } from '../../src/renderer/helpers/homeSections.js'
import { mergeHistory } from '../../src/renderer/helpers/sync-history-merge.js'
import { memoryStorage } from '../helpers/globals.mjs'

let storage
beforeEach(() => {
  storage = new Map()
  globalThis.localStorage = memoryStorage(storage)
})

const position = (url, value) => storage.set(`externalMediaPosition:${url}`, typeof value === 'string' ? value : JSON.stringify(value))

test('saved external positions become history records and are then removed', () => {
  position('https://videos.example.test/partly', { seconds: 12, duration: 60, updatedAt: 3000 })
  position('https://videos.example.test/finished', { seconds: 0, watched: true, updatedAt: 2000 })
  position('https://videos.example.test/played-since', { seconds: 30, updatedAt: 2000 })
  position('https://videos.example.test/expired', { seconds: 5, updatedAt: 500 })
  position('https://videos.example.test/damaged', '{')
  position('ftp://videos.example.test/unsupported', { seconds: 5, updatedAt: 2000 })
  storage.set('unrelated', 'kept')

  const played = { videoId: 'https://videos.example.test/played-since', watchProgress: 45 }
  const { records, keys } = readLegacyExternalMediaPositions({ [played.videoId]: played }, 1000)

  assert.deepEqual(records.map(({ videoId, watchProgress, lengthSeconds, isWatched, timeWatched }) =>
    ({ videoId, watchProgress, lengthSeconds, isWatched, timeWatched })), [
    { videoId: 'https://videos.example.test/partly', watchProgress: 12, lengthSeconds: 60, isWatched: false, timeWatched: 3000 },
    { videoId: 'https://videos.example.test/finished', watchProgress: 0, lengthSeconds: 0, isWatched: true, timeWatched: 2000 },
  ])
  removeLegacyExternalMediaPositions(keys)
  assert.deepEqual([...storage.keys()], ['unrelated'])
})

test('only encrypted sync uploads media from other sites', () => {
  const record = {
    videoId: 'https://videos.example.test/episode',
    title: 'Episode',
    author: '',
    authorId: '',
    lengthSeconds: 60,
    watchProgress: 12,
    isWatched: false,
    timeWatched: 3000,
  }
  for (const encrypted of [false, true]) {
    const { historyToUpload } = mergeHistory({
      localHistory: [record],
      remoteHistory: [],
      options: { allowMissingUploader: encrypted, allowExternalMedia: encrypted },
    })
    assert.deepEqual(historyToUpload.map(entry => entry.video.id), encrypted ? [record.videoId] : [])
  }
})

test('removing a live stream on one device keeps a later one another device watched at the same address', () => {
  const videoId = 'https://www.twitch.tv/example'
  const options = {
    allowMissingUploader: true,
    allowExternalMedia: true,
    deletions: { history: { confirmed: [videoId], remote: [videoId] } },
  }
  const HOUR = 3_600_000
  const at = (published, timeWatched) => ({ videoId, title: 'Example', published, lengthSeconds: 0, watchProgress: 5, isWatched: false, isLive: true, timeWatched })
  const earlier = at(HOUR, 2 * HOUR)
  const later = at(30 * HOUR, 31 * HOUR)
  const { next: previous, historyToUpload: [earlierEntry] } = mergeHistory({ localHistory: [earlier], remoteHistory: [], options })
  const [laterEntry] = mergeHistory({ localHistory: [later], remoteHistory: [], options }).historyToUpload

  // The device that removed it
  const removed = mergeHistory({ localHistory: [], remoteHistory: [laterEntry], previous, options })
  assert.deepEqual(removed.remoteDeletions, [])
  assert.deepEqual(removed.insertions.map(record => record.timeWatched), [later.timeWatched])
  assert.deepEqual(mergeHistory({ localHistory: [], remoteHistory: [earlierEntry], previous, options }).remoteDeletions, [videoId])

  // The other device, after the removal reached the server
  const watched = mergeHistory({ localHistory: [later], remoteHistory: [], previous, options })
  assert.deepEqual(watched.deletions, [])
  assert.deepEqual(watched.historyToUpload.map(entry => entry.metadata.added_date), [later.timeWatched])

  // Watching the same stream again doesn't undo its removal
  const again = at(HOUR, 3 * HOUR)
  assert.deepEqual(mergeHistory({ localHistory: [again], remoteHistory: [], previous, options }).deletions, [videoId])
  // Baselines of earlier versions don't tell the streams apart
  for (const baseline of [[videoId], { [videoId]: earlierEntry.metadata }]) {
    assert.deepEqual(mergeHistory({ localHistory: [later], remoteHistory: [], previous: baseline, options }).deletions, [videoId])
  }

  // Other addresses always play the same media, whose date can still change
  const mediaId = 'https://videos.example.test/unknown-length'
  const { next: mediaBaseline } = mergeHistory({ localHistory: [{ ...earlier, videoId: mediaId, isLive: false }], remoteHistory: [], options })
  assert.deepEqual(mergeHistory({
    localHistory: [{ ...later, videoId: mediaId, isLive: false }], remoteHistory: [], previous: mediaBaseline, options,
  }).deletions, [mediaId])
})

test('a synced live stream stays live on other devices, so it is not offered to continue', () => {
  const entry = overrides => ({ title: 'Example', published: 1000, lengthSeconds: 0, watchProgress: 5, isWatched: false, timeWatched: 2000, ...overrides })
  const localHistory = [
    entry({ videoId: 'https://www.twitch.tv/example', isLive: true }),
    entry({ videoId: 'https://kick.com/example', isLive: true }),
    entry({ videoId: 'https://www.twitch.tv/videos/1', lengthSeconds: 60 }),
    entry({ videoId: 'https://videos.example.test/unknown-length' }),
  ]
  const options = { allowMissingUploader: true, allowExternalMedia: true }
  const { historyToUpload } = mergeHistory({ localHistory, remoteHistory: [], options })
  const { insertions } = mergeHistory({ localHistory: [], remoteHistory: historyToUpload, options })
  assert.deepEqual(insertions.map(record => record.isLive), [true, true, false, false])
  assert.deepEqual(getContinueWatchingCandidates(insertions).map(record => record.videoId), localHistory.slice(2).map(record => record.videoId))
})

test('imported playlists keep media from other sites only by a plain web address', () => {
  const youTubeVideo = { videoId: 'abcdefghijk', title: 'Video' }
  const imported = [
    youTubeVideo,
    { videoId: 'https://podcast.example.test/episode.mp3', title: 'Saved form' },
    { videoId: 'https://PODCAST.example.test', title: 'Other form' },
    { videoId: 'HTTPS://podcast.example.test/upper.mp3', title: 'Upper-case scheme' },
    { videoId: 'https://user:secret@podcast.example.test/private.mp3', title: 'Credentials' },
    { videoId: 'HTTPS://user:secret@podcast.example.test/private.mp3', title: 'Upper-case credentials' },
    { videoId: 'https://[broken', title: 'Invalid' },
  ]
  const expected = ['abcdefghijk', 'https://podcast.example.test/episode.mp3', 'https://podcast.example.test/', 'https://podcast.example.test/upper.mp3']
  assert.deepEqual(normalizeImportedPlaylistVideos(imported).map(video => video.videoId), expected)
  // Backups restore through the same check.
  assert.deepEqual(mergeBackupPlaylist(undefined, { _id: 'backup', playlistName: 'Backup', videos: imported }).videos.map(video => video.videoId), expected)
  // Playlists synced with YouTube only take YouTube videos, also from backups.
  const synced = { _id: 'backup', playlistName: 'Synced', videos: [], youTube: { playlistId: 'WL' } }
  assert.deepEqual(mergeBackupPlaylist(synced, { _id: 'backup', playlistName: 'Backup', videos: imported }).videos.map(video => video.videoId), ['abcdefghijk'])
  assert.deepEqual(mergeBackupPlaylist(undefined, { ...synced, videos: imported }).videos.map(video => video.videoId), ['abcdefghijk'])

  // Live streams play from their channel's address, which every broadcast shares.
  assert.equal(externalMediaPlaylistEntry({ url: 'https://twitch.example.test/channel', title: 'Live', isLive: true }), null)
  assert.equal(externalMediaPlaylistEntry({ url: 'https://user:secret@podcast.example.test/a.mp3', title: 'Private' }), null)
})
