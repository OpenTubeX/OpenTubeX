import assert from 'node:assert/strict'
import test from 'node:test'
import { nextTick, reactive, ref } from 'vue'

import { loadModule } from '../helpers/load-module.mjs'
import { runPlayerComposables } from '../helpers/player-composables.mjs'

const { QuickPlaybackRateBar, quickPlaybackRateBarContexts, setQuickPlaybackRateBarContext } =
  await loadModule('src/renderer/components/FtShakaVideoPlayer/player-components/QuickPlaybackRateBar.js')

/**
 * @param {boolean} music whether the video is detected as music
 * @param {boolean} controllerReady whether Shaka's rate controller already exists
 * @param {{ musicMode?: boolean, playerHandoffState?: object, queueInitialRate?: boolean, defaultPlaybackRate?: number }} [options]
 */
async function fixture(music, controllerReady = false, { musicMode = false, playerHandoffState, queueInitialRate = true, defaultPlaybackRate = 1 } = {}) {
  const video = { playbackRate: 1, defaultPlaybackRate: 1, paused: true }
  const toasts = []
  const props = reactive({ currentPlaybackRate: music ? 1 : defaultPlaybackRate, videoIsMusic: music, playerHandoffState })
  const hasLoaded = ref(false)
  const calls = []
  const player = {
    getPlaybackRate: () => hasLoaded.value ? video.playbackRate : 1,
    trickPlay(rate) {
      assert.ok(controllerReady || hasLoaded.value, 'Shaka cannot apply a speed before its rate controller exists')
      video.playbackRate = rate
      calls.push(rate)
    },
    cancelTrickPlay() {
      assert.equal(hasLoaded.value, true)
      video.playbackRate = video.defaultPlaybackRate
      calls.push(video.playbackRate)
    },
  }
  const controls = {}
  const api = await runPlayerComposables(['useControlsContainerClicks', 'usePlayerControls', 'usePlaybackRate'], {
    video: ref(video),
    player,
    ui: { getControls: () => controls },
    hasLoaded,
    isLive: ref(false),
    musicMode: ref(musicMode),
    hasSponsorBlockMusicOfftopicSegment: ref(false),
    shortsNavigationSuspended: ref(false),
    props,
    defaultPlaybackRate: ref(defaultPlaybackRate),
    maxVideoPlaybackRate: ref(4),
    videoPlaybackRateInterval: ref(0.25),
    savedChannelPlaybackRate: ref(null),
    holdPlaybackRateMultiplier: ref(2),
    onPlaybackRateUpdated: rate => { props.currentPlaybackRate = rate },
    onPlaybackRateUserSet() {},
    showToast: toast => toasts.push(toast),
    setQuickPlaybackRateBarContext,
  })
  // The player queues the initial rate when it attaches to the video element.
  if (queueInitialRate) api.queuePlaybackRateRestore(api.getInitialPlaybackRate())

  api.setUpQuickPlaybackRateBar()
  const bar = { controls, player, updateButtonStates_() {} }
  return {
    props,
    hasLoaded,
    player,
    api,
    video,
    calls,
    toasts,
    selected: () => quickPlaybackRateBarContexts.get(controls).getDisplayedPlaybackRate(),
    select: rate => QuickPlaybackRateBar.prototype.setPlaybackRate_.call(bar, rate),
  }
}

test('a music default does not overwrite an explicit quick speed during loading', async () => {
  const { select, selected } = await fixture(true, true)
  select(1.5)
  await nextTick()
  assert.equal(selected(), 1.5)
})

test('music mode starts unclassified videos at normal speed despite saved defaults or recovery state', async () => {
  const { props, hasLoaded, api, video } = await fixture(false, false, { musicMode: true, queueInitialRate: false })
  props.currentPlaybackRate = 2
  props.playerHandoffState = { playbackRate: 2 }
  assert.equal(api.getInitialPlaybackRate(), 1)
  hasLoaded.value = true
  api.restorePendingPlaybackRate()
  assert.equal(video.playbackRate, 1)
})

test('music mode preserves a manual speed selected while loading', async () => {
  const { hasLoaded, api, select, selected, video } = await fixture(false, false, { musicMode: true })
  select(1.5)
  await nextTick()
  assert.equal(selected(), 1.5)
  hasLoaded.value = true
  api.restorePendingPlaybackRate()
  assert.equal(video.playbackRate, 1.5)
})

test('a speed restored after SABR recovery does not overwrite a newer selection', async () => {
  const { api, select, selected } = await fixture(false, false, { playerHandoffState: { playbackRate: 1.25 } })
  assert.equal(api.getPlaybackRateToRestore(), 1.25, 'SABR recovery queues its speed as a user choice')
  select(1.5)
  await nextTick()
  assert.equal(selected(), 1.5)
})

test('music detected during playback switches to normal speed and says so at once', async () => {
  const { props, hasLoaded, api, video, toasts } = await fixture(false, false, { defaultPlaybackRate: 2 })
  hasLoaded.value = true
  api.restorePendingPlaybackRate()
  video.paused = false
  api.handlePlaybackStarted()
  assert.equal(video.playbackRate, 2)
  assert.equal(toasts.length, 0)

  props.videoIsMusic = true
  await nextTick()
  assert.equal(video.playbackRate, 1)
  assert.equal(toasts.length, 1)
})

test('Ctrl-click resets a speed selected before loading', async () => {
  const { hasLoaded, api, select, selected, video } = await fixture(false)
  select(1.5)
  api.handleControlsContainerClick({ ctrlKey: true, stopPropagation() {} })
  await nextTick()
  assert.equal(selected(), 1)
  hasLoaded.value = true
  api.restorePendingPlaybackRate()
  assert.equal(video.playbackRate, 1)
})

test('quick presets below the native playback range are preserved until Shaka loads', async () => {
  const { hasLoaded, player, api, select, selected, video } = await fixture(false)
  let nativeRate = 1
  Object.defineProperty(video, 'playbackRate', {
    get: () => nativeRate,
    set(rate) {
      if (rate === 0.05) throw new DOMException('Unsupported playback rate', 'NotSupportedError')
      nativeRate = rate
    },
  })
  select(0.05)
  await nextTick()
  assert.equal(selected(), 0.05)
  hasLoaded.value = true
  player.trickPlay = rate => { assert.equal(rate, 0.05) }
  api.restorePendingPlaybackRate()
})

test('quick presets below the native range still apply after loading', async () => {
  const { hasLoaded, select, video } = await fixture(false)
  hasLoaded.value = true
  select(0.05)
  await nextTick()
  assert.equal(video.playbackRate, 0.05)
})

for (const music of [false, true]) {
  for (const control of ['quick bar', 'shortcut']) {
    test(`${control} preserves the latest speed before a ${music ? 'music ' : ''}video loads`, async () => {
      const { hasLoaded, api, video, calls, selected, select } = await fixture(music)
      for (const rate of [1.25, 1.5]) {
        if (control === 'quick bar') select(rate)
        else api.changePlayBackRate(0.25)
        await nextTick()
        assert.equal(selected(), rate, 'the selected speed must stay highlighted')
      }
      assert.deepEqual(calls, [], 'defer Shaka speed changes until loading completes')
      hasLoaded.value = true
      video.playbackRate = 1
      api.restorePendingPlaybackRate()
      assert.equal(video.playbackRate, 1.5, 'start playback at the selected speed')
    })
  }
}

for (const control of ['quick bar', 'shortcut']) {
  test(`${control} replaces a queued restore while the current source is still loaded`, async () => {
    const { hasLoaded, api, select, video } = await fixture(false)
    hasLoaded.value = true
    api.queuePlaybackRateRestore(1)
    if (control === 'quick bar') select(1.5)
    else api.changePlayBackRate(0.5)
    await nextTick()
    assert.equal(video.playbackRate, 1.5)
    assert.equal(api.isPlaybackRateRestoreQueued(), true)
    assert.equal(api.getPlaybackRateToRestore(), 1.5)
    api.restorePendingPlaybackRate()
    assert.equal(video.playbackRate, 1.5)
  })
}

test('speed steps continue from speeds the slider sets between them', async () => {
  const { api } = await fixture(false)
  // A 0.25 interval, the slider sets 0.05 steps
  assert.equal(api.getSteppedPlaybackRate(1.1, -0.25), 1, 'decreasing must not skip the step below')
  assert.equal(api.getSteppedPlaybackRate(1.1, 0.25), 1.25)
  assert.equal(api.getSteppedPlaybackRate(1, -0.25), 0.75)
  assert.equal(api.getSteppedPlaybackRate(1, 0.25), 1.25)
  assert.equal(api.getSteppedPlaybackRate(0.25, -0.25), 0.1, 'stop at the slider minimum')
  assert.equal(api.getSteppedPlaybackRate(0.1, 0.25), 0.25)
  assert.equal(api.getSteppedPlaybackRate(4, 0.25), 4)
})
