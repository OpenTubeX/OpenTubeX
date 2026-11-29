import assert from 'node:assert/strict'
import test from 'node:test'

import { fetchMissingPublicationDates } from '../../src/renderer/helpers/api/missing-publication.js'
import { setYouTubeTextLanguage } from '../../src/renderer/helpers/youtube-text.js'

const player = (videoId, publishDate) => ({
  videoDetails: { videoId },
  microformat: { playerMicroformatRenderer: { publishDate } }
})

const watchNext = (videoId, dateText) => ({
  currentVideoEndpoint: { watchEndpoint: { videoId } },
  contents: {
    twoColumnWatchNextResults: {
      results: { results: { contents: [{ videoPrimaryInfoRenderer: { dateText: { simpleText: dateText } } }] } }
    }
  }
})

const unexpectedWatchNext = async videoId => assert.fail(`unexpected watch page request for ${videoId}`)

test('fetches publication dates only for videos that lack one', async () => {
  const requested = []
  const dates = await fetchMissingPublicationDates([
    { type: 'video', videoId: 'topic' },
    { type: 'video', videoId: 'dated', published: 1 },
    { type: 'video', videoId: 'live', liveNow: true },
    { type: 'video', videoId: 'upcoming', isUpcoming: true },
    { type: 'video', videoId: 'short', isShort: true },
    { type: 'channel', id: 'channel' },
  ], async videoId => {
    requested.push(videoId)
    return player(videoId, '2020-01-01T00:00:00Z')
  }, unexpectedWatchNext)

  assert.deepEqual(requested, ['topic'])
  assert.deepEqual([...dates], [['topic', Date.parse('2020-01-01T00:00:00Z')]])
})

test('falls back to the watch page date when the player is bot-checked', async () => {
  const dates = await fetchMissingPublicationDates([
    { type: 'video', videoId: 'topic' },
  ], async () => ({
    playabilityStatus: { status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm you’re not a bot' }
  }), async videoId => watchNext(videoId, 'Sep 23, 2019'))

  assert.deepEqual([...dates], [['topic', Date.parse('Sep 23, 2019')]])
})

test('reads the watch page date in the language it was requested in', async (t) => {
  t.after(() => setYouTubeTextLanguage('en'))
  const dates = await fetchMissingPublicationDates([
    { type: 'video', videoId: 'topic' },
  ], async () => ({}), async videoId => {
    // The setting changes while the request loads
    setYouTubeTextLanguage('en')
    return watchNext(videoId, '03.06.2008')
  }, 'de')

  assert.deepEqual([...dates], [['topic', new Date(2008, 5, 3).getTime()]])
})

test('skips videos whose metadata fails, mismatches, or has no date', async () => {
  const requested = []
  const dates = await fetchMissingPublicationDates([
    { type: 'video', videoId: 'error' },
    { type: 'video', videoId: 'mismatch' },
    { type: 'video', videoId: 'undated' },
    { type: 'video', videoId: 'ok' },
  ], async videoId => {
    if (videoId === 'error') throw new Error('network')
    if (videoId === 'mismatch') return player('other', '2020-01-01')
    if (videoId === 'undated') return player(videoId, undefined)
    return player(videoId, '2020-01-01')
  }, async videoId => {
    requested.push(videoId)
    if (videoId === 'error') throw new Error('network')
    if (videoId === 'mismatch') return watchNext('other', 'Jan 1, 2020')
    return watchNext(videoId, undefined)
  })

  assert.deepEqual(requested, ['error', 'mismatch', 'undated'])
  assert.deepEqual([...dates], [['ok', Date.parse('2020-01-01')]])
})
