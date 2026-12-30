import assert from 'node:assert/strict'
import test from 'node:test'
import { ORIGINAL_AUDIO } from '../../src/renderer/helpers/player/defaultAudioTrack.js'
import { applySource } from '../../src/renderer/helpers/player/playbackSource.js'
import { getWebOnlyAudioTracks } from '../../src/renderer/helpers/player/sabrAudioTracks.js'
import { loadWatch } from '../helpers/watch.mjs'

const toasts = []
const { methods, computed } = await loadWatch({
  MANIFEST_TYPE_DASH: 'dash',
  MANIFEST_TYPE_SABR: 'sabr',
  ORIGINAL_AUDIO,
  applySource,
  autoSaveChannelPreference () {},
  getAudioFormatLoudness: () => ({}),
  getWebOnlyAudioTracks,
  showToast: toast => toasts.push(toast),
  console: { error () {}, warn () {} },
})

const VOICE_BOOST = { label: 'Voice Boost', language: null }
const ORIGINAL = { label: 'Original', language: null }

/** A view that plays visionOS streams, whose WEB streams with Voice Boost load once `load` settles */
function createView (load) {
  return {
    ...methods,
    get webAudioTracks () { return computed.webAudioTracks.call(this) },
    get webStableVolumeTrack () { return computed.webStableVolumeTrack.call(this) },
    $store: { getters: { getPreferStableVolume: true } },
    automaticAudioTracks: new Set(),
    currentAudioTrack: null,
    audioTrackReported: false,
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

test('Stable Volume that visionOS lacks replaces the track that plays when the user prefers it', async t => {
  const english = { audio_track: { display_name: 'English original' }, language: 'en-US', is_original: true }
  const formats = [
    { has_audio: true, is_vb: true, ...english },
    { has_audio: true, is_drc: true, ...english },
  ]
  const streams = createWebStreams(false)
  streams.info.streaming_data.adaptive_formats = formats
  const STABLE_VOLUME = 'English original (Stable Volume)'
  /** @param {(view: any) => void} [change] what differs from a video that plays its original audio */
  const play = async (change, load = Promise.resolve(streams)) => {
    const view = createView(load)
    view.webAudio.tracks = getWebOnlyAudioTracks(formats, [])
    view.handleAudioTrackUpdated('original')
    change?.(view)
    view.playPreferredStableVolume()
    await new Promise(setImmediate)
    return view
  }
  toasts.length = 0

  const switched = await play()
  assert.deepEqual(getState(switched), { source: 'web', sourceKey: 1, picked: STABLE_VOLUME, reloadsWeb: true, pending: null })

  // As when the WEB streams failed and the page returns to visionOS
  switched.manifestMimeType = 'dash'
  assert.equal(switched.webAudioTracks.length, 2)
  switched.playPreferredStableVolume()
  assert.equal(switched.pendingWebAudioTrack, null, 'It must not switch again')

  for (const [name, change] of [
    ['the setting is off', view => { view.$store.getters.getPreferStableVolume = false }],
    ['the user picked a track', view => view.handleAudioTrackUserSet({ label: 'English original', language: 'original' })],
    ['a dub plays', view => view.handleAudioTrackUpdated('de-DE')],
    ['the player has not reported its track', view => { view.audioTrackReported = false }],
  ]) {
    await t.test(`not when ${name}`, async () => {
      assert.equal((await play(change)).manifestSrc, 'visionos')
    })
  }

  const { promise, resolve } = Promise.withResolvers()
  const dubbed = await play(undefined, promise)
  dubbed.handleAudioTrackUpdated('de-DE')
  resolve(streams)
  await new Promise(setImmediate)
  assert.equal(dubbed.manifestSrc, 'visionos', 'The player changed to a dub while the streams loaded')

  await t.test('turning the setting off keeps later loads on visionOS, but not for picked tracks', async () => {
    const slow = Promise.withResolvers()
    const waiting = await play(undefined, slow.promise)
    waiting.forgetPreferredStableVolume(false)
    slow.resolve(streams)
    await new Promise(setImmediate)
    assert.equal(waiting.manifestSrc, 'visionos', 'The streams arrived after the change')

    const automatic = await play()
    automatic.forgetPreferredStableVolume(false)
    assert.equal(automatic.pickedAudioTracks.size, 0)
    assert.equal(automatic.needsWebStreams('video'), false)

    const picked = await play(view => view.handleAudioTrackUserSet({ label: STABLE_VOLUME, language: 'original' }))
    picked.forgetPreferredStableVolume(false)
    assert.equal(picked.needsWebStreams('video'), true)
  })

  const failed = await play(undefined, Promise.reject(new Error('no token')))
  assert.deepEqual(getState(failed), { source: 'visionos', sourceKey: 0, picked: undefined, reloadsWeb: false, pending: null })
  assert.equal(toasts.length, 0, 'The user did not ask for this track')

  const slow = Promise.withResolvers()
  const waiting = await play(undefined, slow.promise)
  const reopened = await play()
  const picked = await play(view => view.handleAudioTrackUserSet({ label: STABLE_VOLUME, language: 'original' }))
  const rejected = await play()
  rejected.performSabrReload = async () => true
  await rejected.onSabrAttestationFailed({})
  slow.resolve(streams)
  await new Promise(setImmediate)
  assert.equal(waiting.manifestSrc, 'visionos', 'Its streams arrived after the rejection')
  assert.equal(reopened.needsWebStreams('video'), false)
  assert.equal(picked.needsWebStreams('video'), true)
  const next = await play()
  assert.equal(next.manifestSrc, 'visionos', 'YouTube would interrupt the next videos too')
  next.handleAudioTrackUserSet(next.webAudioTracks[1])
  await new Promise(setImmediate)
  assert.equal(next.manifestSrc, 'web', 'The user can still pick it')
})
