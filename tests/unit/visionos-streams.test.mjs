import assert from 'node:assert/strict'
import test from 'node:test'

import { captureLoad } from '../helpers/watch-capture-load.mjs'
import { loadPlayerErrorRecoveryMethods } from '../helpers/watch-player-error-recovery.mjs'
import {
  VISIONOS_STREAMS_RETRY_DELAY_MS,
  getVisionOsStreamsFallbackReason,
  isVisionOsStreamUrl,
  isVisionOsStreamsEnabled,
  recordVisionOsStreamsRefusal
} from '../../src/renderer/helpers/api/visionos-streams.js'
import { applySource } from '../../src/renderer/helpers/player/playbackSource.js'

const playable = {
  playabilityStatus: { status: 'OK' },
  videoDetails: { videoId: 'testVideo01' },
  // The control group of the experiment below plays in full
  streamingData: { adaptiveFormats: [{ itag: 137, url: 'https://rr1---sn-test.googlevideo.com/videoplayback?c=VISIONOS&fexp=51565115%2C52227521' }] },
}

test('a playable visionOS response provides the streams', () => {
  assert.equal(getVisionOsStreamsFallbackReason(playable, 'testVideo01'), null)
})

for (const [name, response, videoId = 'testVideo01'] of [
  ['a bot check', { ...playable, playabilityStatus: { status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm you’re not a bot' } }],
  ['another video', playable, 'otherVideo1'],
  ['an ongoing stream', { ...playable, videoDetails: { videoId: 'testVideo01', isLive: true } }],
  ['a premiere', { ...playable, videoDetails: { videoId: 'testVideo01', isUpcoming: true } }],
  ['a post-live DVR stream', { ...playable, videoDetails: { videoId: 'testVideo01', isPostLiveDvr: true } }],
  ['formats that need deciphering', { ...playable, streamingData: { adaptiveFormats: [{ itag: 137, signatureCipher: 's=a&url=b' }] } }],
  ['DRM protected formats', { ...playable, streamingData: { adaptiveFormats: [{ ...playable.streamingData.adaptiveFormats[0], drmFamilies: ['WIDEVINE'] }] } }],
  ['missing formats', { ...playable, streamingData: {} }],
  ['streams that googlevideo stops after a minute without a PO token', { ...playable, streamingData: { adaptiveFormats: [{ itag: 137, url: 'https://rr1---sn-test.googlevideo.com/videoplayback?c=VISIONOS&fexp=51565115%2C52227522' }] } }],
]) {
  test(`${name} keeps the WEB streams`, () => {
    assert.equal(typeof getVisionOsStreamsFallbackReason(response, videoId), 'string')
  })
}

test('recognizes visionOS stream URLs', () => {
  assert.equal(isVisionOsStreamUrl('https://rr1---sn-test.googlevideo.com/videoplayback?itag=137&c=VISIONOS'), true)
  assert.equal(isVisionOsStreamUrl('https://rr1---sn-test.googlevideo.com/videoplayback?itag=137&c=WEB'), false)
  assert.equal(isVisionOsStreamUrl('https://example.com/videoplayback?c=VISIONOS'), false)
  assert.equal(isVisionOsStreamUrl(undefined), false)
})

test('a refused video only plays itself through the WEB streams, until a second one turns them on for all', t => {
  const items = new Map()
  globalThis.sessionStorage = {
    getItem: key => items.get(key) ?? null,
    setItem: (key, value) => items.set(key, String(value)),
    removeItem: key => items.delete(key)
  }
  t.after(() => { delete globalThis.sessionStorage })
  t.mock.method(console, 'warn', () => {})
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 })

  assert.equal(recordVisionOsStreamsRefusal('oddVideo001', 'refused'), false)
  assert.equal(isVisionOsStreamsEnabled('oddVideo001'), false)
  assert.equal(isVisionOsStreamsEnabled('otherVideo1'), true)

  t.mock.timers.tick(VISIONOS_STREAMS_RETRY_DELAY_MS - 1)
  assert.equal(recordVisionOsStreamsRefusal('oddVideo002', 'refused'), true)
  assert.equal(isVisionOsStreamsEnabled('otherVideo1'), false)

  t.mock.timers.tick(VISIONOS_STREAMS_RETRY_DELAY_MS)
  assert.equal(isVisionOsStreamsEnabled('otherVideo1'), true)
})

const { refreshVisionOsPlaybackStreams } = loadPlayerErrorRecoveryMethods(
  { MANIFEST_TYPE_DASH: 'application/dash+xml', URL, applySource, console: { warn () {} } }
)

function createRefreshView(refreshedCaptionTracks) {
  const player = {}
  let finishRefresh
  const view = {
    videoId: 'testVideo01',
    videoLoadGeneration: 1,
    isLoading: false,
    manifestMimeType: 'application/dash+xml',
    activeFormat: 'dash',
    manifestSrc: 'expired-manifest',
    streamingDataExpiryDate: new Date(Date.now() - 1000),
    playbackSourceKey: 0,
    formatSelectionGeneration: 0,
    $refs: { player },
    captions: [{ id: '.en', language: 'en', url: 'https://www.youtube.com/api/timedtext?lang=en&expire=1' }],
    captionTranslations: [],
    captureLoad,
    isCurrentVideoLoad (generation, videoId) { return generation === this.videoLoadGeneration && videoId === this.videoId },
    createLocalDashManifest: async () => 'fresh-manifest',
    showStreamRecoveryNotice () {},
    t: key => key,
    refreshVisionOsStreams: () => new Promise(resolve => {
      finishRefresh = () => resolve({
        streaming_data: { expires: new Date(Date.now() + 21_540_000) },
        captions: { caption_tracks: refreshedCaptionTracks },
      })
    }),
  }
  return { view, finish: () => finishRefresh() }
}

test('a refresh that finishes after another source was picked keeps that source', async () => {
  const { view, finish } = createRefreshView([{ vss_id: '.en', base_url: 'https://www.youtube.com/api/timedtext?lang=en&expire=2' }])
  const refresh = refreshVisionOsPlaybackStreams.call(view, 'expired')
  // Picking a downloaded file while the request runs
  view.manifestSrc = 'file:///downloads/video.webm'
  view.playbackSourceKey++
  finish()
  assert.equal(await refresh, true)
  assert.deepEqual({ manifestSrc: view.manifestSrc, playbackSourceKey: view.playbackSourceKey }, { manifestSrc: 'file:///downloads/video.webm', playbackSourceKey: 1 })
})

test('a refresh that finishes while a picked format loads leaves the source to that format', async () => {
  const { view, finish } = createRefreshView([{ vss_id: '.en', base_url: 'https://www.youtube.com/api/timedtext?lang=en&expire=2' }])
  const refresh = refreshVisionOsPlaybackStreams.call(view, 'refused')
  // Legacy keeps the current source until its formats load
  view.formatSelectionGeneration++
  finish()
  assert.equal(await refresh, true)
  assert.deepEqual({ manifestSrc: view.manifestSrc, playbackSourceKey: view.playbackSourceKey }, { manifestSrc: 'expired-manifest', playbackSourceKey: 0 })
})

test('a refresh without fresh URLs for every caption falls back to the page reload', async () => {
  const { view, finish } = createRefreshView(undefined)
  const refresh = refreshVisionOsPlaybackStreams.call(view, 'expired')
  finish()
  assert.equal(await refresh, false)
  assert.deepEqual({ manifestSrc: view.manifestSrc, captionUrl: view.captions[0].url }, { manifestSrc: 'expired-manifest', captionUrl: 'https://www.youtube.com/api/timedtext?lang=en&expire=1' })
})
