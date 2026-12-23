import assert from 'node:assert/strict'
import test from 'node:test'

import {
  findWatchedDownloadIds,
  getCleanupKinds,
  holdMedia,
  MEDIA_LOCK_PREFIX,
  newlyWatchedHistoryIds,
  watchedDownloadAction
} from '../../src/renderer/helpers/watchedDownloads.js'
import { withGlobalSectionsFlag } from '../../src/ytDlpArguments.js'

const EPISODE_URL = 'https://cdn.example.test/episode.mp3'
const FEED_URL = 'https://podcast.example.test/feed.xml'

function episodeDownload(id, overrides = {}) {
  return {
    id,
    status: 'completed',
    mode: 'audio',
    retryPayload: { externalUrl: EPISODE_URL, rssFeedUrl: FEED_URL },
    files: [{ videoId: 'episode', path: `/downloads/${id}.mp3` }],
    ...overrides,
  }
}

test('only writes that make an episode count as listened remove its download', () => {
  const unwatched = { videoId: EPISODE_URL, watchProgress: 60, lengthSeconds: 3600, isWatched: false }
  const watched = { ...unwatched, watchProgress: 3500, isWatched: true }
  const ids = [EPISODE_URL]
  assert.deepEqual([...newlyWatchedHistoryIds(ids, { [EPISODE_URL]: unwatched }, { [EPISODE_URL]: watched })], [EPISODE_URL])
  // Joining the history watched, such as at a 0% threshold or by marking it from the feed
  assert.deepEqual([...newlyWatchedHistoryIds(ids, {}, { [EPISODE_URL]: watched })], [EPISODE_URL])
  // Listening again to an episode that was watched before keeps the download it was downloaded for
  assert.equal(newlyWatchedHistoryIds(ids, { [EPISODE_URL]: watched }, { [EPISODE_URL]: { ...watched, watchProgress: 10 } }).size, 0)
  // Unmarking it, or only saving progress
  assert.equal(newlyWatchedHistoryIds(ids, { [EPISODE_URL]: watched }, { [EPISODE_URL]: unwatched }).size, 0)
  assert.equal(newlyWatchedHistoryIds(ids, { [EPISODE_URL]: unwatched }, { [EPISODE_URL]: { ...unwatched, watchProgress: 120 } }).size, 0)
  // Live streams never count as watched
  assert.equal(newlyWatchedHistoryIds(ids, {}, { [EPISODE_URL]: { ...watched, isLive: true } }).size, 0)
  // Marking the whole history as watched is a bulk change, not listening
  const other = 'https://cdn.example.test/other.mp3'
  assert.equal(newlyWatchedHistoryIds([EPISODE_URL, other], {}, { [EPISODE_URL]: watched, [other]: { ...watched, videoId: other } }).size, 0)
})

const EPISODES = { episodes: true, videos: false }
const VIDEOS = { episodes: false, videos: true }
const NONE = { episodes: false, videos: false }

test('the cleanup only runs where its settings show', () => {
  const getters = { getDeleteListenedEpisodeDownloads: true, getDeleteWatchedVideoDownloads: true, getEnableDownloads: true, getEnableRssFeeds: true }
  assert.deepEqual(getCleanupKinds(getters), { episodes: true, videos: true })
  // The settings are synced, also to devices that hide them
  assert.deepEqual(getCleanupKinds({ ...getters, getEnableRssFeeds: false }), VIDEOS)
  assert.deepEqual(getCleanupKinds({ ...getters, getEnableDownloads: false }), NONE)
  assert.deepEqual(getCleanupKinds({ ...getters, getDeleteListenedEpisodeDownloads: false }), VIDEOS)
  assert.deepEqual(getCleanupKinds({ ...getters, getDeleteWatchedVideoDownloads: false }), EPISODES)
  // Arguments for every download that save sections, by an abbreviation of the option too
  assert.deepEqual(getCleanupKinds({ ...getters, getYtDlpDownloadCustomArgs: '--download-sec "*0:30-1:00"' }), EPISODES)
  assert.deepEqual(getCleanupKinds({ ...getters, getYtDlpDownloadCustomArgs: '--download-archive archive.txt' }), { episodes: true, videos: true })
})

const VIDEO_ID = 'abcdefghijk'
const TRACK_URL = 'https://soundcloud.com/artist/track'

function videoDownload(id, overrides = {}) {
  return { id, status: 'completed', mode: 'video', videoId: VIDEO_ID, playlistId: '', files: [{ videoId: VIDEO_ID, path: `/downloads/${id}.mp4` }], ...overrides }
}

test('removes the downloads of the kinds whose setting is on', () => {
  const downloads = {
    1: episodeDownload(1),
    // Opened from elsewhere than a feed
    2: episodeDownload(2, { retryPayload: { externalUrl: EPISODE_URL } }),
    // Watched while it still downloads
    3: episodeDownload(3, { status: 'downloading' }),
    4: episodeDownload(4, { retryPayload: { externalUrl: 'https://cdn.example.test/other.mp3', rssFeedUrl: FEED_URL } }),
    5: videoDownload(5),
    // A YouTube video that a feed linked to stays a YouTube download
    6: episodeDownload(6, { retryPayload: { externalUrl: `https://www.youtube.com/watch?v=${VIDEO_ID}`, rssFeedUrl: FEED_URL } }),
    7: episodeDownload(7),
    8: episodeDownload(8, { status: 'failed' }),
    // Playlists, sections and subtitles aren't the video
    9: videoDownload(9, { videoId: '', playlistId: 'PLabcdefghijklmnop', files: [{ videoId: VIDEO_ID, path: '/downloads/9.mp4' }] }),
    10: videoDownload(10, { retryPayload: { startTime: '01:00' } }),
    11: videoDownload(11, { mode: 'subtitles', files: [{ videoId: VIDEO_ID, path: '/downloads/11.vtt' }] }),
    12: { id: 12, status: 'completed', mode: 'audio', videoId: '', retryPayload: { externalUrl: TRACK_URL }, files: [{ videoId: 'track', path: '/downloads/12.mp3' }] },
    13: videoDownload(13, { retryPayload: { customArgs: '--download-sections=*1:00-2:00' } }),
    // Global arguments that saved sections, which were changed since
    14: videoDownload(14, { retryPayload: withGlobalSectionsFlag({}, '--download-sections "*1:00-2:00"') }),
    15: videoDownload(15, { retryPayload: withGlobalSectionsFlag({ globalSections: true }, '') }),
    // The user's own file, which the app didn't download
    16: { id: 16, status: 'completed', imported: true, mode: 'video', videoId: '', retryPayload: { externalUrl: TRACK_URL }, files: [{ videoId: 'track', path: '/videos/16.mp4' }] },
  }
  const watched = new Set([EPISODE_URL, VIDEO_ID, `https://www.youtube.com/watch?v=${VIDEO_ID}`, TRACK_URL])
  assert.deepEqual(findWatchedDownloadIds(downloads, watched, EPISODES), [1, 3, 7])
  assert.deepEqual(findWatchedDownloadIds(downloads, watched, VIDEOS), [2, 5, 12, 15])
  assert.deepEqual(findWatchedDownloadIds(downloads, watched, NONE), [])
  assert.deepEqual(findWatchedDownloadIds(downloads, new Set(), EPISODES), [])
})

test('checks again before removing a download that waited for its playback or download to end', () => {
  const watched = { videoId: EPISODE_URL, watchProgress: 3500, lengthSeconds: 3600, isWatched: true }
  assert.equal(watchedDownloadAction(episodeDownload(1), watched, EPISODES), 'remove')
  assert.equal(watchedDownloadAction(episodeDownload(1, { status: 'paused' }), watched, EPISODES), 'wait')
  // The image that a feed linked instead of media
  assert.equal(watchedDownloadAction(episodeDownload(1, { mode: 'video', files: [{ videoId: 'cover', path: '/downloads/cover.jpg' }] }), watched, EPISODES), 'keep')
  // The setting was turned off, the episode unmarked, or the download removed or stopped meanwhile
  assert.equal(watchedDownloadAction(episodeDownload(1), watched, VIDEOS), 'keep')
  assert.equal(watchedDownloadAction(episodeDownload(1, { status: 'downloading' }), { ...watched, isWatched: false }, EPISODES), 'keep')
  assert.equal(watchedDownloadAction(episodeDownload(1), undefined, EPISODES), 'keep')
  assert.equal(watchedDownloadAction(episodeDownload(1, { status: 'cancelled' }), watched, EPISODES), 'keep')
  assert.equal(watchedDownloadAction(undefined, watched, EPISODES), 'keep')
  assert.equal(watchedDownloadAction(videoDownload(1), { ...watched, videoId: VIDEO_ID }, VIDEOS), 'remove')
  assert.equal(watchedDownloadAction(videoDownload(1), { ...watched, videoId: VIDEO_ID }, EPISODES), 'keep')
})

test('a page waits to know whether the cleanup is removing the media before playing its file', async () => {
  let releaseCleanup
  let cleanupHolds
  const cleanupHeld = new Promise(resolve => { cleanupHolds = resolve })
  const cleanup = navigator.locks.request(`${MEDIA_LOCK_PREFIX}removed`, { mode: 'exclusive' }, () => {
    cleanupHolds()
    return new Promise(resolve => { releaseCleanup = resolve })
  })
  await cleanupHeld
  const blocked = holdMedia('removed')
  // Not known yet, so the page can't open the file
  assert.equal(blocked.pending, true)
  await blocked.ready
  assert.deepEqual({ pending: blocked.pending, blocked: blocked.blocked, held: blocked.held }, { pending: false, blocked: true, held: false })
  releaseCleanup()
  await cleanup
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual({ blocked: blocked.blocked, held: blocked.held }, { blocked: false, held: true })
  blocked.release()

  const free = holdMedia('free')
  await free.ready
  assert.deepEqual({ pending: free.pending, blocked: free.blocked, held: free.held }, { pending: false, blocked: false, held: true })
  free.release()
})
