import assert from 'node:assert/strict'
import test from 'node:test'
import { reactive } from 'vue'

import { useTwitchLiveRewind } from '../../src/renderer/components/FtShakaVideoPlayer/opentubex/useTwitchLiveRewind.js'
import { runPlayerComposables } from '../helpers/player-composables.mjs'

class FakeMediaElement {
  time = 0
  seeking = false
  get currentTime() { return this.time }
  set currentTime(time) { this.time = time }
}
globalThis.HTMLMediaElement = FakeMediaElement

test('a forward nudge behind the live playlist stays live, while a seek back loads the recording', async () => {
  const startedAt = Date.now() - 3600_000
  const liveOrigin = Date.now() - 110_000
  class FakePlayer {
    seekRange() { return { start: 100, end: 110 } }
    getPlayheadTimeAsDate() { return new Date(liveOrigin + videoElement.time * 1000) }
  }
  const player = new FakePlayer()
  const videoElement = new FakeMediaElement()
  const rewind = useTwitchLiveRewind({
    getPlayer: () => player,
    getControls: () => ({ isSeeking: () => false }),
    props: { manifestSrc: 'live', twitchLiveRecording: { manifestSrc: 'recording', startedAt } },
    video: { value: videoElement },
  })
  rewind.attach(player, videoElement)
  rewind.handleLoaded()
  // The live window moved past a stalled playhead
  videoElement.time = 99
  rewind.handleTimeUpdate()

  videoElement.currentTime = 99.1
  await new Promise(resolve => setTimeout(resolve))
  assert.equal(videoElement.time, 99.1)
  assert.equal(rewind.mode.value, 'live')

  videoElement.currentTime = 50
  assert.equal(videoElement.time, 99.1)
  await new Promise(resolve => setTimeout(resolve))
  assert.equal(rewind.mode.value, 'recording')
  assert.equal(rewind.manifestSrc.value, 'recording')
})

for (const pauseDuringLoad of [false, true]) {
  test(`a source replacement before autoplay starts ${pauseDuringLoad ? 'stays paused after a pause during the load' : 'keeps playing it'}`, async () => {
    const calls = []
    // Loaded, with autoplay still waiting for enough data
    const videoElement = {
      autoplay: true,
      paused: true,
      played: { length: 0 },
      readyState: 2,
      currentTime: 0,
      pause: () => calls.push('pause'),
      play: () => calls.push('play'),
    }
    const props = reactive({
      format: 'legacy', playbackSourceKey: 0, autoplayRequested: false, captions: [], captionTranslations: [], pauseForStreamRecovery: false,
    })
    let finished
    const loaded = new Promise(resolve => { finished = resolve })
    const context = await runPlayerComposables(['usePlaybackIntent', 'usePlaybackSource'], {
      HTMLMediaElement: { HAVE_NOTHING: 0, HAVE_ENOUGH_DATA: 4 },
      onMounted() {},
      props,
      foregroundLoadAbortController: null,
      hasLoaded: { value: true },
      sourceStartTime: 0,
      video: { value: videoElement },
      getCurrentTime: () => 0,
      takeSwitchStartTime: () => undefined,
      player: { getTextTracks: () => [], getConfiguration: () => ({ abr: { enabled: true } }) },
      captionSources: new Map(),
      playMedia: element => element?.play(),
      preferAutoQuality: { value: true },
      lowersDashVideo: { value: false },
      viewerPrefersAutoQuality: () => true,
      playsLowestVideo: { value: false },
      preferredVideoQuality: { value: 1080 },
      unloadForFormatSwitch: async () => {},
      setLegacyQuality: async () => {
        calls.push('load')
        // A pause, such as from the Media Session, cancels autoplay of the paused element
        if (pauseDuringLoad) context.playbackState.initialAutoplayCanceled = true
        setTimeout(finished)
      },
    })
    props.playbackSourceKey = 1
    await loaded
    assert.deepEqual(calls, ['pause', 'load', pauseDuringLoad ? 'pause' : 'play'])
  })
}
