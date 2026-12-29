import assert from 'node:assert/strict'
import test from 'node:test'
import { applySource } from '../../src/renderer/helpers/player/playbackSource.js'
import { getWebOnlyAudioTracks } from '../../src/renderer/helpers/player/sabrAudioTracks.js'
import { loadWatch } from '../helpers/watch.mjs'

const toasts = []
const { methods, computed } = await loadWatch({
  MANIFEST_TYPE_DASH: 'dash',
  MANIFEST_TYPE_SABR: 'sabr',
  applySource,
  autoSaveChannelPreference () {},
  getAudioFormatLoudness: () => ({}),
  getWebOnlyAudioTracks,
  showToast: toast => toasts.push(toast),
  console: { error () {} },
})

const VOICE_BOOST = { label: 'Voice Boost', language: null }
const ORIGINAL = { label: 'Original', language: null }

/** A view that plays visionOS streams, whose WEB streams with Voice Boost load once `load` settles */
function createView (load) {
  return {
    ...methods,
    get webAudioTracks () { return computed.webAudioTracks.call(this) },
    videoId: 'video',
    videoLoadGeneration: 1,
    playbackEngineSwitchGeneration: 0,
    formatSelectionGeneration: 0,
    playbackSourceKey: 0,
    tabRoute: { params: { id: 'video' } },
    $refs: {},
    activePlaybackEngine: 'built-in',
    activeFormat: 'dash',
    localFilePlayback: false,
    manifestSrc: 'visionos',
    manifestMimeType: 'dash',
    pickedAudioTracks: new Map(),
    webStreamsAudioLabels: new Map(),
    shortsPlaybackCache: new Map(),
    getShortsExtractionKey: id => id,
    webAudio: { tracks: [VOICE_BOOST], load: () => load },
    pendingWebAudioTrack: null,
    createLocalSabrManifest: () => 'web',
    t: key => key,
  }
}

/** @param {boolean} hasVoiceBoost */
const createWebStreams = hasVoiceBoost => ({
  info: {
    streaming_data: { expires: new Date(), adaptive_formats: [{ has_audio: true, is_vb: hasVoiceBoost }] },
    player_config: { audio_config: {} },
  },
})
const webStreams = createWebStreams(true)

/** @returns what decides which streams and audio track play, now and after a reload */
const getState = view => ({
  source: view.manifestSrc,
  sourceKey: view.playbackSourceKey,
  picked: view.pickedAudioTracks.get('video')?.label,
  reloadsWeb: view.needsWebStreams('video'),
  pending: view.pendingWebAudioTrack,
})

test('picking an audio track that visionOS lacks changes to the WEB streams once they have loaded', async () => {
  const { promise, resolve } = Promise.withResolvers()
  const view = createView(promise)
  view.handleAudioTrackUserSet(VOICE_BOOST)
  assert.equal(view.manifestSrc, 'visionos')
  assert.equal(view.pendingWebAudioTrack, VOICE_BOOST)

  resolve(webStreams)
  await new Promise(setImmediate)
  assert.deepEqual(getState(view), { source: 'web', sourceKey: 1, picked: 'Voice Boost', reloadsWeb: true, pending: null })
  assert.equal(view.manifestMimeType, 'sabr')
  assert.deepEqual(view.webAudioTracks, [], 'The WEB streams have the track themselves')

  view.handleAudioTrackUserSet(ORIGINAL)
  assert.equal(view.needsWebStreams('video'), false, 'Reloads return to visionOS, which has this track')
  view.handleAudioTrackUserSet(VOICE_BOOST)
  assert.equal(view.needsWebStreams('video'), true)
})

test('the visionOS streams stay when the pick is superseded or its streams fail', async t => {
  for (const [name, supersede, picked] of [
    ['another track', view => view.handleAudioTrackUserSet(ORIGINAL), 'Original'],
    ['another format', view => { view.formatSelectionGeneration++; view.activeFormat = 'legacy' }],
    ['a downloaded file', view => { view.localFilePlayback = true }],
    ['a reload', view => { view.videoLoadGeneration++ }],
  ]) {
    await t.test(name, async () => {
      const { promise, resolve } = Promise.withResolvers()
      const view = createView(promise)
      view.handleAudioTrackUserSet(VOICE_BOOST)
      supersede(view)
      resolve(webStreams)
      await new Promise(setImmediate)
      assert.deepEqual(getState(view), { source: 'visionos', sourceKey: 0, picked, reloadsWeb: false, pending: null })
    })
  }
  assert.equal(toasts.length, 0)

  // YouTube doesn't offer the track in every session
  for (const load of [Promise.reject(new Error('no token')), Promise.resolve(createWebStreams(false))]) {
    toasts.length = 0
    const view = createView(load)
    view.handleAudioTrackUserSet(VOICE_BOOST)
    await new Promise(setImmediate)
    assert.deepEqual(getState(view), { source: 'visionos', sourceKey: 0, picked: undefined, reloadsWeb: false, pending: null })
    assert.equal(toasts.length, 1)
  }
})
