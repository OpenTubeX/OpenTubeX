import assert from 'node:assert/strict'
import test from 'node:test'

import {
  AndroidSubscriptionRefreshIncompleteError,
  AndroidSubscriptionRefreshPayloadError,
  createAndroidSubscriptionRefreshConfiguration,
  createSubscriptionRefreshStartGuard,
  importAndroidSubscriptionRefreshChannelResults,
  normalizeAndroidSubscriptionRefreshPayload,
  processAndroidSubscriptionRefreshChannelResult,
} from '../../src/renderer/helpers/androidSubscriptionRefreshData.js'
import { createSubscriptionRefreshStartController } from '../../src/renderer/helpers/androidSubscriptionRefreshStart.js'

test('a completed refresh cannot become active after its start await resumes', async () => {
  const guard = createSubscriptionRefreshStartGuard()
  const { promise: nativeStart, resolve: releaseStart } = Promise.withResolvers()
  let inProgress

  const start = (async () => {
    const isCurrentStart = guard.begin()
    await nativeStart
    if (isCurrentStart()) inProgress = true
  })()

  guard.finish()
  inProgress = false
  releaseStart()
  await start

  assert.equal(inProgress, false)
})

test('a pending native refresh start keeps ownership until it finishes', async () => {
  const controller = createSubscriptionRefreshStartController()
  let nativeStarts = 0
  const { promise: firstNativeStart, resolve: releaseFirstStart } = Promise.withResolvers()

  const firstStart = controller.begin(1, () => {
    nativeStarts++
    return firstNativeStart
  })
  const overlappingStart = controller.begin(2, () => {
    nativeStarts++
    return Promise.resolve('second-token')
  })

  assert.equal(overlappingStart, null)
  assert.equal(nativeStarts, 1)
  assert.equal(controller.current(2), null)
  assert.equal(controller.isCurrent(2, firstStart), false)
  assert.equal(controller.finish(2), null)
  assert.equal(controller.current(1), firstStart)
  assert.equal(controller.finish(1), firstStart)

  releaseFirstStart('first-token')
  assert.equal(await firstStart, 'first-token')
  assert.equal(controller.current(1), null)
})

test('creates one closed-app schedule input per profile and enabled feed', () => {
  const configuration = createAndroidSubscriptionRefreshConfiguration({
    profiles: [
      {
        _id: 'all',
        subscriptions: [
          { id: 'UC-video' },
          { id: 'UC-short', feedTypes: ['shorts'] },
          { id: 'UC-video' }
        ]
      },
      {
        _id: 'quiet',
        subscriptions: [{ id: 'UC-post', feedTypes: ['posts'] }]
      }
    ],
    closedAppRefreshEnabled: true,
    intervals: {
      videos: '1800000',
      shorts: '3600000',
      live: '0',
      posts: '7200000'
    },
    hiddenFeedTypes: ['posts'],
    instanceUrl: 'https://example.invalid',
    authorization: 'Basic secret',
    titles: { videos: 'Videos', shorts: 'Shorts', live: 'Live', posts: 'Posts' },
    cancelLabel: 'Cancel refresh'
  })

  assert.deepEqual(configuration.intervals, {
    videos: 1800000,
    shorts: 3600000,
    live: 0,
    posts: 0
  })
  assert.deepEqual(configuration.profiles, [
    {
      id: 'all',
      channels: {
        videos: ['UC-video'],
        shorts: ['UC-video', 'UC-short'],
        live: ['UC-video'],
        posts: ['UC-video']
      }
    },
    {
      id: 'quiet',
      channels: {
        videos: [],
        shorts: [],
        live: [],
        posts: ['UC-post']
      }
    }
  ])
})

test('background refreshes request and read YouTube text in the content language', () => {
  const configuration = createAndroidSubscriptionRefreshConfiguration({
    profiles: [],
    closedAppRefreshEnabled: true,
    language: 'de',
    intervals: { videos: '1800000', shorts: '0', live: '0', posts: '0' },
    hiddenFeedTypes: [],
    instanceUrl: '',
    authorization: null,
    titles: {},
    cancelLabel: 'Cancel refresh'
  })

  const localRequest = configuration.requests.videos.find(request => request.format === 'local')
  assert.equal(JSON.parse(localRequest.body).context.client.hl, 'de')
  // Android's native parser reads relative times with these patterns
  const match = configuration.relativeTimes.find(({ pattern }) => new RegExp(pattern, 'u').test('vor 3 tagen'))
  assert.equal(match?.seconds, 86400)
})

test('closed-app refresh opt-out preserves selected intervals outside the native configuration', () => {
  const selectedIntervals = { videos: '1800000', shorts: '3600000', live: '7200000', posts: '14400000' }
  const configuration = createAndroidSubscriptionRefreshConfiguration({
    profiles: [],
    closedAppRefreshEnabled: false,
    intervals: selectedIntervals,
    hiddenFeedTypes: [],
    instanceUrl: '',
    authorization: null,
    titles: {},
    cancelLabel: 'Cancel'
  })

  assert.deepEqual(configuration.intervals, { videos: 0, shorts: 0, live: 0, posts: 0 })
  assert.deepEqual(selectedIntervals, {
    videos: '1800000',
    shorts: '3600000',
    live: '7200000',
    posts: '14400000'
  })
})

test('imports channel results concurrently, each channel in order, and stops after a failure', async () => {
  const started = []
  const finish = {}
  const importing = assert.rejects(importAndroidSubscriptionRefreshChannelResults([
    { id: 'a1', channelId: 'A' }, { id: 'b1', channelId: 'B' }, { id: 'a2', channelId: 'A' },
    { id: 'c1', channelId: 'C' }, { id: 'd1', channelId: 'D' },
  ], 2, ({ id }) => {
    started.push(id)
    return new Promise((resolve, reject) => { finish[id] = id === 'c1' ? () => reject(new Error('The cache write failed')) : resolve })
  }), /The cache write failed/)
  const settle = () => new Promise(resolve => setImmediate(resolve))
  await settle()
  assert.deepEqual(started, ['a1', 'b1'], 'two channels at a time')
  for (const [id, expected] of [
    ['b1', ['a1', 'b1', 'c1']],
    ['c1', ['a1', 'b1', 'c1']],
    // A channel that already started finishes, but no other one starts after the failure.
    ['a1', ['a1', 'b1', 'c1', 'a2']],
    ['a2', ['a1', 'b1', 'c1', 'a2']],
  ]) {
    finish[id]()
    await settle()
    assert.deepEqual(started, expected, `after ${id}`)
  }
  await importing
})

test('acknowledges malformed stored payloads and skips incomplete ones without dropping transient cache failures', async () => {
  const result = { id: 'result-1' }
  const acknowledged = []
  const acknowledge = (id, forgetFingerprint = false) => { acknowledged.push([id, forgetFingerprint]) }

  await processAndroidSubscriptionRefreshChannelResult(
    result,
    async () => {
      normalizeAndroidSubscriptionRefreshPayload(() => {
        throw new TypeError('missing post fields')
      }, 'posts', {}, 'UC-channel')
    },
    acknowledge
  )
  assert.deepEqual(acknowledged, [['result-1', false]])

  await assert.rejects(
    processAndroidSubscriptionRefreshChannelResult(
      result,
      async () => { throw new Error('cache write failed') },
      acknowledge
    ),
    error => !(error instanceof AndroidSubscriptionRefreshPayloadError) && error.message === 'cache write failed'
  )
  assert.deepEqual(acknowledged, [['result-1', false]])

  // A failed Shorts date lookup must not hold up the results queued after it,
  // and the skipped feed has to be queued again even if it is unchanged.
  const skipped = await processAndroidSubscriptionRefreshChannelResult(
    { id: 'result-2', feedType: 'shorts', channelId: 'UC-channel' },
    async () => { throw new AndroidSubscriptionRefreshIncompleteError(new Error('watch page unavailable')) },
    acknowledge
  )
  assert.ok(skipped instanceof AndroidSubscriptionRefreshIncompleteError)
  assert.deepEqual(acknowledged, [['result-1', false], ['result-2', true]])
})

test('closed-app refresh includes subscribed automatic-download channels filtered out of a profile', () => {
  const configuration = createAndroidSubscriptionRefreshConfiguration({
    profiles: [
      { _id: 'all', subscriptions: [{ id: 'UC-auto', feedTypes: ['posts'] }] },
      { _id: 'filtered', subscriptions: [] },
      // A separate profile's channels aren't in the all channels profile.
      { _id: 'separate', separate: true, subscriptions: [{ id: 'UC-separate', name: 'Separate channel', feedTypes: [] }] }
    ],
    automaticDownloadRules: {
      'UC-auto': { includeVideos: true, includeShorts: true, includeLivestreams: false },
      'UC-separate': { includeVideos: true, saveThumbnail: true, enabledAt: 1000, saveThumbnailEnabledAt: 2000 },
      'UC-unsubscribed': { includeVideos: true, saveThumbnail: true, enabledAt: 1000 }
    },
    thumbnails: { folder: 'content://folder', pattern: '%c - %v', baseUrl: 'https://i.ytimg.com' },
    closedAppRefreshEnabled: true,
    intervals: { videos: 1800000, shorts: 1800000, live: 0, posts: 0 },
    hiddenFeedTypes: [],
    instanceUrl: 'https://example.invalid',
    authorization: null,
    titles: {},
    cancelLabel: 'Cancel'
  })
  assert.deepEqual(configuration.profiles[1].channels, {
    videos: ['UC-auto'], shorts: ['UC-auto'], live: [], posts: []
  })
  assert.deepEqual(configuration.profiles[2].channels, {
    videos: ['UC-separate'], shorts: [], live: [], posts: []
  })
  // Thumbnails are saved for subscribed channels, named like in the app.
  const { channels, ...thumbnails } = configuration.thumbnails
  assert.deepEqual(thumbnails, { folder: 'content://folder', pattern: '%c - %v', baseUrl: 'https://i.ytimg.com' })
  assert.deepEqual(Object.keys(channels), ['UC-separate'])
  assert.equal(channels['UC-separate'].name, 'Separate channel')
  assert.equal(channels['UC-separate'].rule.enabledAt, 2000)
})
