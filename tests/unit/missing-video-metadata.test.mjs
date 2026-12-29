import assert from 'node:assert/strict'
import test from 'node:test'

import { applyVideoMetadata, fetchMissingVideoMetadata } from '../../src/renderer/helpers/api/missing-video-metadata.js'
import { setYouTubeTextLanguage } from '../../src/renderer/helpers/youtube-text.js'

const CHANNEL_ID = 'UC' + 'x'.repeat(22)
const OTHER_CHANNEL_ID = 'UC' + 'y'.repeat(22)

const player = (videoId, publishDate, { viewCount = '42', channelId = CHANNEL_ID, author = 'Creator' } = {}) => ({
  videoDetails: { videoId, viewCount, channelId, author },
  microformat: { playerMicroformatRenderer: { publishDate } }
})

const watchNext = (videoId, dateText, { viewCount = '2,139,102 views', channelId = CHANNEL_ID, author = 'Creator' } = {}) => ({
  currentVideoEndpoint: { watchEndpoint: { videoId } },
  contents: {
    twoColumnWatchNextResults: {
      results: {
        results: {
          contents: [
            { videoPrimaryInfoRenderer: { dateText: { simpleText: dateText }, viewCount: { videoViewCountRenderer: { viewCount: { simpleText: viewCount } } } } },
            { videoSecondaryInfoRenderer: { owner: { videoOwnerRenderer: { title: { runs: [{ text: author }] }, navigationEndpoint: { browseEndpoint: { browseId: channelId } } } } } }
          ]
        }
      }
    }
  }
})

const complete = { viewCount: 1, authorId: OTHER_CHANNEL_ID }

const unexpectedWatchNext = async videoId => assert.fail(`unexpected watch page request for ${videoId}`)

test('fetches metadata only for videos that lack some', async () => {
  const requested = []
  const metadata = await fetchMissingVideoMetadata([
    { type: 'video', videoId: 'topic', ...complete },
    { type: 'video', videoId: 'dated', published: 1, ...complete },
    { type: 'video', videoId: 'live', liveNow: true, ...complete },
    { type: 'video', videoId: 'upcoming', isUpcoming: true, ...complete },
    { type: 'video', videoId: 'short', isShort: true, ...complete },
    { type: 'video', videoId: 'collab', published: 1, viewCount: 1, hasCollaborators: true },
    { type: 'channel', id: 'channel' },
  ], async videoId => {
    requested.push(videoId)
    return player(videoId, '2020-01-01T00:00:00Z')
  }, unexpectedWatchNext)

  assert.deepEqual(requested, ['topic'])
  assert.deepEqual([...metadata], [['topic', { published: Date.parse('2020-01-01T00:00:00Z') }]])
})

test('fills the views and channel of cookie search results whose layout yt-dlp could not parse', async () => {
  const entries = [{ type: 'video', videoId: 'restricted', author: '', authorId: '', viewCount: null }]
  const metadata = await fetchMissingVideoMetadata(entries, async videoId => player(videoId, '2019-04-12T09:12:04-07:00', {
    viewCount: '2139100', author: 'Original Creator'
  }), unexpectedWatchNext)

  assert.deepEqual(applyVideoMetadata(entries, metadata), [{
    type: 'video',
    videoId: 'restricted',
    author: 'Original Creator',
    authorId: CHANNEL_ID,
    viewCount: 2139100,
    published: Date.parse('2019-04-12T09:12:04-07:00'),
    isPublishedExact: true
  }])
})

test('falls back to the watch page when the player is bot-checked', async () => {
  const metadata = await fetchMissingVideoMetadata([
    { type: 'video', videoId: 'topic' },
  ], async () => ({
    playabilityStatus: { status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm you’re not a bot' }
  }), async videoId => watchNext(videoId, 'Sep 23, 2019'))

  assert.deepEqual([...metadata], [['topic', {
    published: Date.parse('Sep 23, 2019'), viewCount: 2139102, authorId: CHANNEL_ID, author: 'Creator'
  }]])
})

test('reads the watch page in the language it was requested in', async (t) => {
  t.after(() => setYouTubeTextLanguage('en'))
  const metadata = await fetchMissingVideoMetadata([
    { type: 'video', videoId: 'topic' },
  ], async () => ({}), async videoId => {
    // The setting changes while the request loads
    setYouTubeTextLanguage('en')
    return watchNext(videoId, '03.06.2008', { viewCount: '2.139.102 Aufrufe' })
  }, 'de')

  assert.deepEqual([...metadata], [['topic', {
    published: new Date(2008, 5, 3).getTime(), viewCount: 2139102, authorId: CHANNEL_ID, author: 'Creator'
  }]])
})

test('reads watch page view counts written in native digits', async () => {
  const metadata = await fetchMissingVideoMetadata([
    { type: 'video', videoId: 'arabic', published: 1, authorId: CHANNEL_ID },
  ], async () => ({}), async videoId => watchNext(videoId, undefined, { viewCount: '١٬٢٣٤ مشاهدة' }), 'ar')

  assert.deepEqual([...metadata], [['arabic', { viewCount: 1234 }]])
})

test('requests the watch page only for fields the player lacks', async () => {
  const metadata = await fetchMissingVideoMetadata([
    { type: 'video', videoId: 'undated', authorId: OTHER_CHANNEL_ID },
  ], async videoId => player(videoId, undefined), async videoId => watchNext(videoId, 'Jan 1, 2020', { viewCount: '7 views' }))

  assert.deepEqual([...metadata], [['undated', { viewCount: 42, published: Date.parse('Jan 1, 2020') }]])
})

test('skips videos whose metadata fails, mismatches, or is invalid', async () => {
  const requested = []
  const metadata = await fetchMissingVideoMetadata([
    { type: 'video', videoId: 'error' },
    { type: 'video', videoId: 'mismatch' },
    { type: 'video', videoId: 'invalid' },
    { type: 'video', videoId: 'ok' },
  ], async videoId => {
    if (videoId === 'error') throw new Error('network')
    if (videoId === 'mismatch') return player('other', '2020-01-01')
    if (videoId === 'invalid') return player(videoId, undefined, { viewCount: null, channelId: 'not a channel' })
    return player(videoId, '2020-01-01')
  }, async videoId => {
    requested.push(videoId)
    if (videoId === 'error') throw new Error('network')
    if (videoId === 'mismatch') return watchNext('other', 'Jan 1, 2020')
    return watchNext(videoId, undefined, { viewCount: null, channelId: null })
  })

  assert.deepEqual(requested, ['error', 'mismatch', 'invalid'])
  assert.deepEqual([...metadata.keys()], ['ok'])
})

test('keeps the values a result already has', () => {
  const entries = [
    { type: 'video', videoId: 'named', author: 'Translated name', viewCount: 5 },
    { type: 'channel', id: 'channel', videoId: 'named' },
  ]
  const applied = applyVideoMetadata(entries, new Map([['named', { viewCount: 9, author: 'Original name', authorId: CHANNEL_ID }]]))

  assert.deepEqual(applied[0], { type: 'video', videoId: 'named', author: 'Translated name', authorId: CHANNEL_ID, viewCount: 5 })
  assert.equal(applied[1], entries[1])
})
