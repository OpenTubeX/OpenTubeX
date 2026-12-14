import assert from 'node:assert/strict'
import test from 'node:test'

import {
  findEpisodeDownloadIds,
  isListenedEpisodeCleanupEnabled,
  listenedEpisodeAction,
  newlyWatchedHistoryIds
} from '../../src/renderer/helpers/listenedEpisodeDownloads.js'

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

test('the cleanup only runs where its setting shows', () => {
  const getters = { getDeleteListenedEpisodeDownloads: true, getEnableDownloads: true, getEnableRssFeeds: true }
  assert.equal(isListenedEpisodeCleanupEnabled(getters), true)
  // The setting is synced, also to devices that hide it
  assert.equal(isListenedEpisodeCleanupEnabled({ ...getters, getEnableRssFeeds: false }), false)
  assert.equal(isListenedEpisodeCleanupEnabled({ ...getters, getEnableDownloads: false }), false)
  assert.equal(isListenedEpisodeCleanupEnabled({ ...getters, getDeleteListenedEpisodeDownloads: false }), false)
})

test('removes only downloads of RSS episodes, also once they complete', () => {
  const downloads = {
    1: episodeDownload(1),
    // Opened from elsewhere than a feed
    2: episodeDownload(2, { retryPayload: { externalUrl: EPISODE_URL } }),
    // Listened to while it still downloads
    3: episodeDownload(3, { status: 'downloading' }),
    4: episodeDownload(4, { retryPayload: { externalUrl: 'https://cdn.example.test/other.mp3', rssFeedUrl: FEED_URL } }),
    5: { id: 5, status: 'completed', mode: 'video', videoId: 'abcdefghijk', files: [{ videoId: 'abcdefghijk' }] },
    // A YouTube video that a feed linked to stays a YouTube download
    6: episodeDownload(6, { retryPayload: { externalUrl: 'https://www.youtube.com/watch?v=abcdefghijk', rssFeedUrl: FEED_URL } }),
    7: episodeDownload(7),
    8: episodeDownload(8, { status: 'failed' }),
  }
  assert.deepEqual(findEpisodeDownloadIds(downloads, new Set([EPISODE_URL, 'abcdefghijk', 'https://www.youtube.com/watch?v=abcdefghijk'])), [1, 3, 7])
  assert.deepEqual(findEpisodeDownloadIds(downloads, new Set()), [])
})

test('checks again before removing a download that waited for its playback or download to end', () => {
  const watched = { videoId: EPISODE_URL, watchProgress: 3500, lengthSeconds: 3600, isWatched: true }
  assert.equal(listenedEpisodeAction(episodeDownload(1), watched, true), 'remove')
  assert.equal(listenedEpisodeAction(episodeDownload(1, { status: 'paused' }), watched, true), 'wait')
  // The image that a feed linked instead of media
  assert.equal(listenedEpisodeAction(episodeDownload(1, { mode: 'video', files: [{ videoId: 'cover', path: '/downloads/cover.jpg' }] }), watched, true), 'keep')
  // The setting was turned off, the episode unmarked, or the download removed or stopped meanwhile
  assert.equal(listenedEpisodeAction(episodeDownload(1), watched, false), 'keep')
  assert.equal(listenedEpisodeAction(episodeDownload(1, { status: 'downloading' }), { ...watched, isWatched: false }, true), 'keep')
  assert.equal(listenedEpisodeAction(episodeDownload(1), undefined, true), 'keep')
  assert.equal(listenedEpisodeAction(episodeDownload(1, { status: 'cancelled' }), watched, true), 'keep')
  assert.equal(listenedEpisodeAction(undefined, watched, true), 'keep')
})
