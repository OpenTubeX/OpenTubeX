import assert from 'node:assert/strict'
import test from 'node:test'

import { loadModule } from '../helpers/load-module.mjs'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const NOW = Date.now()
const CHANNEL_URL = 'https://www.twitch.tv/examplestreamer'
const START = NOW - 6 * HOUR

const liveEntry = overrides => ({
  videoId: CHANNEL_URL,
  title: 'Live now',
  author: 'ExampleStreamer',
  authorId: 'twitch:1234',
  thumbnail: 'https://thumbnails.example.test/live.jpg',
  published: START,
  lengthSeconds: 0,
  watchProgress: 0,
  isWatched: false,
  isLive: true,
  timeWatched: START + HOUR,
  type: 'video',
  ...overrides,
})
const iso = timestamp => new Date(timestamp).toISOString()
const video = (id, publishedAt, hours, createdAt = publishedAt) => ({
  id,
  title: `Recording ${id}`,
  publishedAt: iso(publishedAt),
  createdAt: iso(createdAt),
  lengthSeconds: hours * 3600,
  previewThumbnailURL: `https://thumbnails.example.test/${id}.jpg`,
})

/** The history after the check, with the videos and the live stream that Twitch lists for the channel. */
async function check(entries, videos, { streamStart = null, failure } = {}) {
  const history = new Map(entries.map(entry => [entry.videoId, entry]))
  const requested = []
  const user = {
    id: '1234',
    login: 'examplestreamer',
    displayName: 'ExampleStreamer',
    stream: streamStart === null ? null : { id: '9', title: 'Live', createdAt: iso(streamStart) },
    videos: { edges: videos.map(node => ({ node })) },
  }
  const { replaceEndedLiveStreams } = await loadModule('src/renderer/helpers/endedLiveStreams.js', {
    supportsYtDlp: true,
    isPlatformEnabled: () => true,
    getPlatformFetch: () => async (_url, { body }) => {
      const { query, variables } = JSON.parse(body)
      if (query.includes('guestStar')) return Response.json({ data: { guestStarChannelCollaboration: [] } })
      requested.push(variables.login)
      if (failure) throw failure
      return Response.json({ data: { user } })
    },
    withLock: (_name, callback) => callback(),
    store: {
      getters: {
        get getHistoryCacheSorted() { return [...history.values()] },
        get getHistoryCacheById() { return Object.fromEntries(history) },
        getWatchedProgressSavingMode: 'auto',
        getWatchedPercentageThreshold: 90,
      },
      async dispatch(action, payload) {
        if (action === 'mergeHistoryBackup') payload.forEach(record => history.set(record.videoId, record))
        if (action === 'removeFromHistory') history.delete(payload)
        return true
      },
    },
  })
  await replaceEndedLiveStreams()
  return { history: [...history.values()], requested }
}

test('the recording of an ended stream takes over its history entry and position', async () => {
  const videos = [
    video('3', START + 5 * HOUR, 0.5),
    video('2', START + 5000, 4),
    video('1', START - 24 * HOUR, 4),
  ]
  const { history, requested } = await check([liveEntry({ watchProgress: 2 * 3600 })], videos)
  assert.deepEqual(requested, ['examplestreamer'])
  assert.equal(history.length, 1)
  const [{ videoId, title, thumbnail, lengthSeconds, watchProgress, isLive, isWatched, timeWatched, author }] = history
  assert.deepEqual({ videoId, title, thumbnail, lengthSeconds, isLive, isWatched, timeWatched, author }, {
    videoId: 'https://www.twitch.tv/videos/2',
    title: 'Recording 2',
    thumbnail: 'https://thumbnails.example.test/2.jpg',
    lengthSeconds: 4 * 3600,
    isLive: false,
    isWatched: false,
    timeWatched: START + HOUR,
    author: 'ExampleStreamer',
  })
  assert.ok(watchProgress <= 2 * 3600 && watchProgress > 2 * 3600 - 60, String(watchProgress))

  // Entries of earlier versions only tell when the stream was watched
  const { history: [legacy] } = await check([liveEntry()], videos)
  assert.ok(legacy.watchProgress <= 3600 && legacy.watchProgress > 3600 - 60, String(legacy.watchProgress))
})

test('a recording published by hand hours later is still found', async () => {
  const { history } = await check([liveEntry()], [video('2', START + 5 * HOUR, 4, START)])
  assert.deepEqual(history.map(entry => entry.videoId), ['https://www.twitch.tv/videos/2'])
})

test('entries stay while their stream runs, and while its recording can still appear', async () => {
  const entry = liveEntry()
  assert.deepEqual((await check([entry], [], { streamStart: START })).history, [entry])
  // The channel streams again, and the recording of the earlier stream is missing
  assert.deepEqual((await check([entry], [], { streamStart: NOW - HOUR })).history, [entry])
  assert.deepEqual((await check([entry], [])).history, [entry])
})

test('entries without a recording are removed after a day, but not when the lookup fails', async () => {
  const old = liveEntry({ published: NOW - 50 * HOUR, timeWatched: NOW - 49 * HOUR })
  assert.deepEqual((await check([old], [video('1', NOW - 30 * HOUR, 2)])).history, [])
  assert.deepEqual((await check([old], [], { failure: new Error('Offline') })).history, [old])
})

test('only live streams that play from their channel are looked up', async () => {
  const entries = [
    liveEntry({ videoId: 'aaaaaaaaaaa' }),
    liveEntry({ videoId: 'https://videos.example.test/w/live' }),
    liveEntry({ videoId: 'https://www.twitch.tv/videos/5', isLive: false }),
  ]
  const { history, requested } = await check(entries, [])
  assert.deepEqual(history, entries)
  assert.deepEqual(requested, [])
})
