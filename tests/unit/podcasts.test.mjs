import assert from 'node:assert/strict'
import test from 'node:test'

import {
  isMediaFileTitle,
  parseApplePodcastEpisodes,
  parseApplePodcastSearch,
  parseNormalPlayTime,
  parsePodcastChapters,
  parsePodcastDuration,
  toMediaChapters,
  withMediaFileMetadata
} from '../../src/renderer/helpers/podcasts.js'

test('reads episode durations in seconds and as timestamps', () => {
  assert.equal(parsePodcastDuration('3600'), 3600)
  assert.equal(parsePodcastDuration(' 1:02:03 '), 3723)
  assert.equal(parsePodcastDuration('45:30.6'), 2731)
  for (const invalid of ['', '0', 'one hour', '1:2:3:4', '-5']) {
    assert.equal(parsePodcastDuration(invalid), undefined, invalid)
  }
})

test('reads the podcasts of an Apple Podcasts search that can be followed', () => {
  const show = {
    collectionName: ' Show ',
    artistName: 'Host',
    feedUrl: 'https://podcast.example.test/rss',
    artworkUrl100: 'https://images.example.test/100.jpg',
  }
  assert.deepEqual(parseApplePodcastSearch({
    resultCount: 5,
    results: [
      show,
      // Listed twice
      { ...show, collectionName: 'Show again' },
      // Without a public feed
      { collectionName: 'Private show', artistName: 'Host' },
      { collectionName: 'Unsafe feed', feedUrl: 'javascript:alert(1)' },
      { collectionName: 'Other show', feedUrl: 'http://other.example.test/feed', artworkUrl100: 'file:///etc/passwd' },
    ],
  }), [
    { feedUrl: 'https://podcast.example.test/rss', title: 'Show', author: 'Host', artwork: 'https://images.example.test/100.jpg' },
    { feedUrl: 'http://other.example.test/feed', title: 'Other show', author: '', artwork: null },
  ])
  assert.throws(() => parseApplePodcastSearch({ errorMessage: 'Invalid term' }))
})

test('replaces what yt-dlp knows about a media file with the metadata of its feed', () => {
  const url = 'https://cdn.example.test/shows/Episode%2012.mp3?token=1'
  assert.equal(isMediaFileTitle('Episode 12', url), true)
  assert.equal(isMediaFileTitle('Episode 12.mp3', url), true)
  assert.equal(isMediaFileTitle(null, url), true)
  assert.equal(isMediaFileTitle('A real title', url), false)
  // yt-dlp adds the start time to the titles of live streams
  assert.equal(isMediaFileTitle('playlist 2026-01-01 12:00', 'https://cdn.example.test/live/playlist.m3u8'), true)

  const info = {
    title: 'Episode 12',
    channel: null,
    channelUrl: null,
    channelThumbnail: null,
    thumbnail: null,
    duration: 3600,
    // The file's last modification
    externalMetadata: { timestamp: 1_800_000_000, chapters: [] },
  }
  assert.deepEqual(withMediaFileMetadata(info, {
    title: 'Episode 12: A title',
    creator: 'Example Podcast',
    creatorAvatar: 'https://images.example.test/cover.jpg',
    thumbnail: 'https://images.example.test/episode.jpg',
    published: 1_700_000_000_500,
    duration: 3500,
  }), {
    title: 'Episode 12: A title',
    channel: 'Example Podcast',
    channelUrl: null,
    channelThumbnail: 'https://images.example.test/cover.jpg',
    thumbnail: 'https://images.example.test/episode.jpg',
    // The file's own length wins over the feed's
    duration: 3600,
    description: null,
    externalMetadata: { timestamp: 1_700_000_000, chapters: [] },
  })

  // The feed's show notes and chapters fill in what the file lacks
  const feedMetadata = {
    title: 'Episode 12',
    creator: '',
    creatorAvatar: null,
    thumbnail: '',
    published: null,
    duration: null,
    description: 'Show notes',
    chapters: [{ startSeconds: 0, title: 'Intro' }, { startSeconds: 600, title: 'Topic' }],
  }
  const filled = withMediaFileMetadata({ ...info, description: null }, feedMetadata)
  assert.equal(filled.description, 'Show notes')
  assert.deepEqual(filled.externalMetadata.chapters, [
    { startSeconds: 0, endSeconds: 600, title: 'Intro' },
    { startSeconds: 600, endSeconds: 3600, title: 'Topic' },
  ])
  const fileChapters = [{ startSeconds: 0, endSeconds: 3600, title: 'Embedded' }]
  const embedded = withMediaFileMetadata({ ...info, description: 'File notes', externalMetadata: { timestamp: null, chapters: fileChapters } }, feedMetadata)
  assert.equal(embedded.description, 'File notes')
  assert.deepEqual(embedded.externalMetadata.chapters, fileChapters)
})

test('reads the start times of Podlove Simple Chapters', () => {
  assert.equal(parseNormalPlayTime('01:02:03.500'), 3723.5)
  assert.equal(parseNormalPlayTime(' 2:03 '), 123)
  assert.equal(parseNormalPlayTime('12.25'), 12.25)
  for (const invalid of ['', '1:2:3:4', '-5', '1.5:00', 'soon', '1e3']) {
    assert.equal(parseNormalPlayTime(invalid), undefined, invalid)
  }
})

test('reads Podcasting 2.0 chapter files, whatever they contain', () => {
  assert.deepEqual(parsePodcastChapters({
    version: '1.2.0',
    chapters: [
      { startTime: 300, title: 'Second', img: 'https://images.example.test/second.jpg', endTime: 200 },
      { startTime: 0, title: ' Intro ', img: 'file:///etc/passwd', endTime: 100 },
      // Only for its artwork
      { startTime: 120, title: 'Sponsor artwork', toc: false },
      { startTime: -1, title: 'Before the start' },
      { startTime: '400', title: 'Not a number' },
      { startTime: 500, title: { html: '<b>Not text</b>' } },
      null,
      'chapter',
    ],
  }), [
    { startSeconds: 0, endSeconds: 100, title: 'Intro' },
    // An end before the start is ignored
    { startSeconds: 300, title: 'Second', image: 'https://images.example.test/second.jpg' },
    { startSeconds: 500, title: '6' },
  ])
  for (const invalid of [null, [], { chapters: 'none' }, 'chapters']) {
    assert.throws(() => parsePodcastChapters(invalid))
  }
  // Large files are cut to the most chapters a player lists
  const chapters = parsePodcastChapters({ chapters: Array.from({ length: 5000 }, (_, index) => ({ startTime: index, title: 'Chapter' })) })
  assert.equal(chapters.length, 500)
  // Chapters that only change the artwork don't push the listed ones out
  const artwork = Array.from({ length: 1000 }, (_, index) => ({ startTime: index, toc: false }))
  assert.deepEqual(parsePodcastChapters({ chapters: [...artwork, { startTime: 5, title: 'Listed' }] }).map(chapter => chapter.title), ['Listed'])
})

test('ends each chapter where the next one starts or the media ends', () => {
  assert.deepEqual(toMediaChapters([
    { startSeconds: 0, endSeconds: 50, title: 'Gap after' },
    { startSeconds: 100, endSeconds: 500, title: 'Overlaps the next' },
    { startSeconds: 200, title: 'Last' },
    { startSeconds: 4000, title: 'After the end' },
  ], 3600), [
    { startSeconds: 0, endSeconds: 50, title: 'Gap after' },
    { startSeconds: 100, endSeconds: 200, title: 'Overlaps the next' },
    { startSeconds: 200, endSeconds: 3600, title: 'Last' },
  ])
  // Without a length, the last chapter has no end
  assert.deepEqual(toMediaChapters([{ startSeconds: 10, title: 'Only' }], null), [{ startSeconds: 10, endSeconds: null, title: 'Only' }])
})

test('reads the episodes of an Apple Podcasts search like feed items, without those the app can not play or follow', () => {
  const episode = { trackName: ' Episode 1 ', collectionName: 'Example Podcast', episodeUrl: 'https://media.example.test/1.mp3', feedUrl: 'https://example.test/feed.xml', episodeGuid: 'guid-1', releaseDate: '2026-12-20T03:00:00Z', trackTimeMillis: 4587000, artworkUrl600: 'https://images.example.test/600.jpg' }
  assert.deepEqual(parseApplePodcastEpisodes({
    results: [
      episode,
      { ...episode, trackName: 'The same file' },
      { ...episode, episodeUrl: 'javascript:alert(1)' },
      { ...episode, episodeUrl: 'https://media.example.test/2.mp3', feedUrl: undefined },
      { trackName: 'Bare', episodeUrl: 'https://media.example.test/3.mp3', feedUrl: 'https://example.test/feed.xml' }
    ]
  }), [
    { id: 'guid-1', url: 'https://media.example.test/1.mp3', title: 'Episode 1', author: 'Example Podcast', thumbnail: 'https://images.example.test/600.jpg', published: Date.UTC(2026, 11, 20, 3), feedUrl: 'https://example.test/feed.xml', duration: 4587, enclosure: true },
    { id: 'https://media.example.test/3.mp3', url: 'https://media.example.test/3.mp3', title: 'Bare', author: '', thumbnail: '', published: null, feedUrl: 'https://example.test/feed.xml', enclosure: true }
  ])
  assert.throws(() => parseApplePodcastEpisodes({ errorMessage: 'Invalid term' }))
})
