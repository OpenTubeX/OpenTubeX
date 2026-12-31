import assert from 'node:assert/strict'
import test from 'node:test'
import { createStore } from 'vuex'

import {
  cardDownloadId,
  downloadQueueVideos,
  findExternalMediaDownload,
  isDownloadPlaybackSupported,
  isExternalMediaDownload,
  isRssEpisodeDownload,
  localEpisodeDownloadIds,
  localPlaybackDownloadIds,
  playDownloadedFile,
  playDownloadsInOrder,
  refreshDownloadRecords
} from '../../src/renderer/helpers/downloadPlayback.js'
import { takeQueuedPlayback } from '../../src/renderer/helpers/queuedPlayback.js'
import watchQueue from '../../src/renderer/store/modules/watch-queue.js'

test('queues a downloaded video with its saved-file route and metadata', () => {
  const [video] = downloadQueueVideos({
    id: 42,
    videoId: 'saved',
    title: 'Saved video',
    thumbnail: 'data:image/png;base64,thumbnail',
    files: [{ videoId: 'saved', path: '/downloads/video.webm', author: 'Channel', authorId: 'channel' }],
  })
  assert.deepEqual(video, {
    videoId: 'saved',
    title: 'Saved video',
    author: 'Channel',
    authorId: 'channel',
    thumbnail: 'data:image/png;base64,thumbnail',
    route: { path: '/watch/saved', query: { downloadId: '42', downloadFilePath: '/downloads/video.webm' } },
  })
})

test('queues available playlist files in order and keeps their playlist context', () => {
  const videos = downloadQueueVideos({
    id: 7,
    playlistId: 'playlist',
    title: 'Playlist title',
    mode: 'audio',
    files: [
      { videoId: 'first', path: '/downloads/First.m4a', title: 'First track' },
      { videoId: 'missing', path: '/downloads/Missing.m4a', available: false },
      { videoId: 'second', path: '/downloads/Second track.m4a' },
      { path: '/downloads/subtitles.vtt' },
    ],
  })
  assert.deepEqual(videos.map(video => video.title), ['First track', 'Second track'])
  assert.deepEqual(videos.map(video => video.route), [
    { path: '/watch/first', query: { downloadId: '7', playlistId: 'playlist', downloadFilePath: '/downloads/First.m4a' } },
    { path: '/watch/second', query: { downloadId: '7', playlistId: 'playlist', downloadFilePath: '/downloads/Second track.m4a' } },
  ])
  assert.deepEqual(downloadQueueVideos({ id: 8 }), [])
  assert.deepEqual(downloadQueueVideos({ files: [{ videoId: 'missing', available: false }] }), [])
})

test('plays downloaded episodes on their media page under the episode address', async () => {
  const episodeUrl = 'https://cdn.example.test/episode.mp3'
  const download = {
    id: 9,
    status: 'completed',
    mode: 'audio',
    title: 'Episode title',
    thumbnail: 'https://images.example.test/cover.jpg',
    retryPayload: { externalUrl: episodeUrl, rssFeedUrl: 'https://podcast.example.test/feed.xml' },
    // yt-dlp names the file and its ID after the media file
    files: [{ videoId: 'episode', path: '/downloads/episode.mp3', title: 'episode', duration: 1800, available: true }],
  }
  assert.equal(isDownloadPlaybackSupported(download), true)
  assert.equal(isExternalMediaDownload(download), true)
  assert.equal(isRssEpisodeDownload(download), true)
  assert.equal(isRssEpisodeDownload({ ...download, retryPayload: { externalUrl: episodeUrl } }), false)
  // A YouTube address plays on the watch page like other YouTube downloads
  assert.equal(isExternalMediaDownload({ ...download, retryPayload: { externalUrl: 'https://www.youtube.com/watch?v=abcdefghijk' } }), false)
  // Extractor IDs of other sites never stand for YouTube videos
  assert.equal(localPlaybackDownloadIds({ 9: { ...download, files: [{ ...download.files[0], videoId: 'abcdefghijk' }] } }).size, 0)

  const route = { path: '/external-media', query: { url: episodeUrl, downloadId: '9', downloadFilePath: '/downloads/episode.mp3' } }
  assert.deepEqual(downloadQueueVideos(download), [{
    videoId: episodeUrl,
    title: 'Episode title',
    author: '',
    authorId: '',
    thumbnail: 'https://images.example.test/cover.jpg',
    lengthSeconds: 1800,
    route,
  }])
  // The media page streams files of a type it doesn't know instead, so they aren't queued
  assert.deepEqual(downloadQueueVideos({ ...download, files: [{ ...download.files[0], path: '/downloads/episode.m4b' }] }), [])
  const navigations = []
  await playDownloadedFile(9, null, {
    refreshDownloads: async () => [download],
    navigate: route => navigations.push(route),
    playNative: async () => { throw new Error('Desktop playback must use the media page') },
    fileNotFound: () => { throw new Error('The file exists') },
  })
  assert.deepEqual(navigations, [{ ...route, state: { tabTitle: 'Episode title' } }])
})

test('finds the download that plays external media offline', () => {
  const episodeUrl = 'https://cdn.example.test/episode.mp3'
  const episode = (id, overrides = {}) => ({
    id,
    status: 'completed',
    mode: 'audio',
    retryPayload: { externalUrl: episodeUrl, rssFeedUrl: 'https://podcast.example.test/feed.xml' },
    files: [{ videoId: 'episode', path: `/downloads/${id}.mp3`, available: true }],
    ...overrides,
  })
  const downloads = {
    1: episode(1),
    2: episode(2),
    3: episode(3, { files: [{ videoId: 'episode', path: '/downloads/3.mp3', available: false }] }),
    4: episode(4, { status: 'downloading' }),
    5: episode(5, { files: [{ videoId: 'episode', path: '/downloads/5.mkv-part', available: true }] }),
    6: episode(6, { retryPayload: { externalUrl: 'https://video.example.test/watch/1' } }),
    7: episode(7, { retryPayload: { ...episode(7).retryPayload, startTime: '', endTime: '0:30' } }),
  }
  // The newest download of the whole episode that can play, not of its first seconds
  assert.equal(findExternalMediaDownload(downloads, episodeUrl)?.download.id, 2)
  assert.equal(findExternalMediaDownload(downloads, episodeUrl, { downloadId: '7' })?.download.id, 7)
  // A time the download ignored, as it isn't one, saved the whole episode
  const ignoredTime = { 8: episode(8, { retryPayload: { ...episode(8).retryPayload, startTime: '5' } }) }
  assert.equal(findExternalMediaDownload(ignoredTime, episodeUrl)?.download.id, 8)
  // The route's download, also of media that isn't an RSS episode
  assert.equal(findExternalMediaDownload(downloads, episodeUrl, { downloadId: '1', filePath: '/downloads/1.mp3' })?.download.id, 1)
  assert.equal(findExternalMediaDownload(downloads, 'https://video.example.test/watch/1', { downloadId: '6' })?.download.id, 6)
  assert.equal(findExternalMediaDownload(downloads, 'https://video.example.test/watch/1'), null)
  // Unless its site doesn't have the media anymore, such as Twitch's VODs after some weeks
  assert.equal(findExternalMediaDownload(downloads, 'https://video.example.test/watch/1', { unavailable: true })?.download.id, 6)
  const vodUrl = 'https://www.twitch.tv/videos/123'
  const vod = (id, overrides) => episode(id, { mode: 'video', files: [{ videoId: 'v123', path: `/downloads/${id}.mp4`, available: true }], ...overrides, retryPayload: { externalUrl: vodUrl, ...overrides?.retryPayload } })
  const vods = {
    1: vod(1),
    // Only a clip of it, and a newer download of its audio
    2: vod(2, { retryPayload: { startTime: '0:10:00', endTime: '0:10:30' } }),
    3: vod(3, { mode: 'audio', files: [{ videoId: 'v123', path: '/downloads/3.m4a', available: true }] })
  }
  assert.equal(findExternalMediaDownload(vods, vodUrl, { unavailable: true })?.download.id, 1)
  assert.equal(findExternalMediaDownload({ 2: vods[2] }, vodUrl, { unavailable: true }), null)
  // A download of other media or a missing file falls back to the episode's other downloads
  assert.equal(findExternalMediaDownload(downloads, episodeUrl, { downloadId: '6' })?.download.id, 2)
  assert.equal(findExternalMediaDownload(downloads, episodeUrl, { downloadId: '3' })?.download.id, 2)
  assert.equal(findExternalMediaDownload({ 3: downloads[3], 4: downloads[4], 5: downloads[5] }, episodeUrl), null)
  assert.equal(findExternalMediaDownload(downloads, 'file:///downloads/1.mp3'), null)
  // Cards mark the episode with the download its media page plays
  assert.deepEqual([...localEpisodeDownloadIds(downloads)], [[episodeUrl, 2]])
  assert.equal(localEpisodeDownloadIds({ 3: downloads[3], 4: downloads[4], 5: downloads[5], 6: downloads[6], 7: downloads[7] }).size, 0)
})

test('refreshes selected file availability and preserves its current playlist route', async () => {
  const selected = { videoId: 'second', path: '/downloads/second.webm', available: true }
  const download = {
    id: 42,
    status: 'completed',
    mode: 'video',
    playlistKey: 'current-playlist',
    files: [
      { videoId: 'first', path: '/downloads/first.webm', available: true },
      { ...selected, isShort: false },
    ]
  }
  const commits = []
  const navigations = []
  await playDownloadedFile(42, selected, {
    refreshDownloads: () => refreshDownloadRecords({ ytDlpListDownloads: async () => [download] }, {
      commit: (type, record) => commits.push([type, record.id]),
    }),
    navigate: route => navigations.push(route),
    playNative: async () => { throw new Error('Desktop playback must use the watch route') },
    fileNotFound: () => { throw new Error('The selected file exists') },
  })
  assert.deepEqual(commits, [['upsertYtDlpDownload', 42]])
  assert.deepEqual(navigations, [{ path: '/watch/second', query: { downloadId: '42', playlistId: 'current-playlist', playlistType: 'user', downloadFilePath: '/downloads/second.webm', short: 'false' }, state: { tabTitle: 'second' } }])
})

test('rejects deleted or moved files without navigating to another file', async () => {
  for (const files of [[], [{ videoId: 'saved', path: '/old.mp4', available: false }], [{ videoId: 'saved', path: '/new.mp4', available: true }]]) {
    let missing = 0
    await playDownloadedFile(42, { videoId: 'saved', path: '/old.mp4', available: true }, {
      refreshDownloads: async () => [{ id: 42, status: 'completed', mode: 'video', files }],
      navigate: () => { throw new Error('Missing files must not navigate') },
      playNative: async () => { throw new Error('Missing files must not play') },
      fileNotFound: () => { missing++ },
    })
    assert.equal(missing, 1)
  }
})

test('iOS opens the selected external file through the native player and reports native failures', async t => {
  const previous = process.env.IS_IOS
  process.env.IS_IOS = 'true'
  t.after(() => {
    if (previous === undefined) delete process.env.IS_IOS
    else process.env.IS_IOS = previous
  })
  const selected = { videoId: 'external', path: '/native.mp4', extension: 'mp4', available: true }
  const nativeCalls = []
  let missing = 0
  for (const success of [true, false]) {
    await playDownloadedFile(42, selected, {
      refreshDownloads: async () => [{ id: 42, status: 'completed', mode: 'video', retryPayload: { externalUrl: 'https://vimeo.com/123' }, files: [selected] }],
      playNative: async (id, path) => { nativeCalls.push([id, path]); return success },
      navigate: () => { throw new Error('iOS must not open a YouTube watch route') },
      fileNotFound: () => { missing++ },
    })
  }
  assert.deepEqual(nativeCalls, [[42, '/native.mp4'], [42, '/native.mp4']])

  // The media page shows the saved chat of a Twitch VOD, which the native player can't
  const routes = []
  await playDownloadedFile(42, selected, {
    refreshDownloads: async () => [{
      id: 42,
      status: 'completed',
      mode: 'video',
      title: 'A stream',
      chatFile: '/native.chat.json',
      retryPayload: { externalUrl: 'https://www.twitch.tv/videos/123' },
      files: [selected, { videoId: 'external', path: '/native.chat.json', extension: 'json', available: true }]
    }],
    playNative: async () => { throw new Error('The native player has no chat') },
    navigate: route => routes.push(route),
    fileNotFound: () => { throw new Error('The selected file exists') },
  })
  assert.deepEqual(routes, [{ path: '/external-media', query: { url: 'https://www.twitch.tv/videos/123', downloadId: '42', downloadFilePath: '/native.mp4' }, state: { tabTitle: 'A stream' } }])
  assert.equal(missing, 1)
})

test('preserves the selected path when a download repeats a video ID', async () => {
  const files = [
    { videoId: 'dupevideo01', path: '/downloads/First.webm', available: true },
    { videoId: 'dupevideo01', path: '/downloads/Later #2.webm', available: true },
  ]
  const download = { id: 43, status: 'completed', mode: 'video', files }
  let route
  await playDownloadedFile(43, files[1], {
    refreshDownloads: async () => [download],
    navigate: value => { route = value },
    fileNotFound: () => assert.fail('The selected file exists'),
  })
  assert.equal(route.query.downloadFilePath, files[1].path)
})

test('maps each downloaded video to its newest playable download, preferring video files', () => {
  const file = (videoId, extra = {}) => ({ videoId, path: `/downloads/${videoId}.webm`, ...extra })
  assert.deepEqual([...localPlaybackDownloadIds({
    1: { id: 1, status: 'completed', mode: 'video', files: [file('both'), file('older')] },
    2: { id: 2, status: 'completed', mode: 'audio', files: [file('both'), file('audio')] },
    3: { id: 3, status: 'completed', mode: 'video', files: [file('older')] },
    4: { id: 4, status: 'completed', mode: 'video', files: [file('missing', { available: false }), { path: '/downloads/subtitles.vtt' }] },
    5: { id: 5, status: 'downloading', mode: 'video', files: [file('active')] },
    6: { id: 6, status: 'completed', mode: 'subtitles', files: [file('subtitles')] },
    7: { id: 7, status: 'completed', mode: 'video', retryPayload: { externalUrl: 'https://vimeo.com/123' }, files: [file('external')] },
    8: { id: 8, status: 'completed', mode: 'video', files: [file('avi', { path: '/downloads/avi.avi' }), file('upper', { path: '/downloads/upper.MKV' })] },
    // A newer section of a video doesn't stand in for it, nor marks a video as downloaded
    9: { id: 9, status: 'completed', mode: 'video', retryPayload: { startTime: '1:00' }, files: [file('older'), file('section')] },
    // Starting at 00:00 without an end saves the whole video
    10: { id: 10, status: 'completed', mode: 'video', retryPayload: { startTime: '00:00' }, files: [file('fromStart')] },
  })].toSorted(), [['audio', 2], ['both', 1], ['fromStart', 10], ['older', 3], ['upper', 8]])
})

test('opens a card with its own download unless the inherited playlist download contains it', () => {
  const downloads = {
    1: { id: 1, files: [{ videoId: 'first', path: '/downloads/first.webm' }, { videoId: 'gone', path: '/downloads/gone.webm', available: false }] },
  }
  assert.equal(cardDownloadId(downloads, 'first', '1', 2), '1')
  assert.equal(cardDownloadId(downloads, 'second', '1', 2), '2')
  assert.equal(cardDownloadId(downloads, 'gone', '1', 2), '2')
  assert.equal(cardDownloadId(downloads, 'second', '1', undefined), '1')
  assert.equal(cardDownloadId(downloads, 'second', '', undefined), '')
})

test('plays downloads in the given order before the queue, and moves those that were queued', async () => {
  const saved = (id, ...files) => ({ id, title: `Download ${id}`, status: 'completed', mode: 'video', files: files.map(file => ({ videoId: file, path: `/${file}.mp4`, extension: 'mp4' })) })
  const records = [
    saved(1, 'one'),
    { ...saved(2, 'two', 'three'), playlistId: 'playlist' },
    { ...saved(3, 'gone'), files: [{ videoId: 'gone', path: '/gone.mp4', available: false }] },
    { ...saved(4, 'subtitles'), mode: 'subtitles' },
    saved(5, 'one'),
  ]
  const store = createStore({ modules: { watchQueue }, getters: { getPresentedTabId: () => 'tab' } })
  store.commit('addVideosToWatchQueue', { videos: [{ videoId: 'other' }, ...downloadQueueVideos(records[1]), { videoId: 'one' }] })
  const opened = []
  const options = {
    store,
    refreshDownloads: async ids => records.filter(({ id }) => ids.includes(id)),
    toFullPath: ({ path, query }) => `${path}?${new URLSearchParams(query)}`,
    navigate: route => opened.push(route),
    fileNotFound: () => opened.push('missing'),
  }
  const queued = () => store.getters.getWatchQueue.map(({ videoId, route }) => [videoId, route?.query.downloadId])

  await playDownloadsInOrder([5, 3, 4, 2, 1], options)
  assert.deepEqual([opened[0].path, opened[0].query], ['/watch/one', { downloadId: '5', downloadFilePath: '/one.mp4' }])
  assert.deepEqual(queued(), [['two', '2'], ['three', '2'], ['one', '1'], ['other', undefined], ['one', undefined]])
  assert.equal(takeQueuedPlayback('tab', '/watch/one?downloadId=5&downloadFilePath=%2Fone.mp4'), true)
  // The rest of the playlist must not play again after the queue
  assert.equal(store.getters.getWatchQueue.some(({ route }) => route?.query.playlistId), false)

  await playDownloadsInOrder([1, 2], options)
  assert.equal(opened[1].query.downloadId, '1')
  assert.deepEqual(queued(), [['two', '2'], ['three', '2'], ['other', undefined], ['one', undefined]])

  await playDownloadsInOrder([3], options)
  assert.equal(opened[2], 'missing')
  assert.equal(queued().length, 4)
})
