import assert from 'node:assert/strict'
import test from 'node:test'
import * as coordinator from '../../src/renderer/helpers/crossTabMiniPlayer.js'
import { reactive, ref } from 'vue'
import { DEFAULT_PHONE_MINI_PLAYER_CONTROLS } from '../../src/renderer/helpers/miniPlayerControls.js'
import { runPlayerComposables } from '../helpers/player-composables.mjs'

async function mountMiniPlayer(t, { detached = false, navigatedAway = detached, keepPlaying = true, android = false, inlineVisible = false, seekRange = null, format = 'video' } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const window = Object.assign(new EventTarget(), { innerWidth: 480, innerHeight: 800 })
  window.setTimeout = t.mock.fn(setTimeout)
  const isActiveTab = ref(true)
  const isPlayerSuspended = ref(false)
  const minimized = ref(false)
  const video = ref({ paused: false, ended: false, volume: 1, currentTime: 120, play() { this.paused = false; this.ended = false }, pause() { this.paused = true } })
  const rect = { left: 10, top: 10, width: 360, height: 202 }
  video.value.getBoundingClientRect = () => ({ ...rect })
  const classes = new Set()
  // Only the layout, and what needs a page, is a stand-in. Vue's watchers, the
  // pointer events, and the volume's timeouts are real.
  const player = await runPlayerComposables(['useScrollMiniPlayer'], {
    inject: () => ({ detached: ref(navigatedAway), tabPresented: ref(true), minimized, clearMinimizePreview() {} }),
    nextTick() {},
    window,
    clearTimeout,
    process: { env: { IS_CAPACITOR: android, IS_ANDROID: android } },
    document: { documentElement: { clientWidth: 480, clientHeight: 800 }, querySelector: () => null, body: { classList: { remove() {}, contains: name => classes.has(name) } } },
    store: { getters: reactive({ getAutoPictureInPictureTriggers: [], getKeepPlayingOnNavigation: keepPlaying, getPhoneMiniPlayerControls: DEFAULT_PHONE_MINI_PLAYER_CONTROLS }) },
    getDefaultScrollMiniPlayerRect: () => ({ ...rect }),
    getSavedScrollMiniPlayerRect: () => null,
    parseScrollMiniPlayerSavedRect: () => null,
    setSavedScrollMiniPlayerRect() {},
    getViewportInsets: () => ({ left: 0, right: 0, top: 0, bottom: 0 }),
    getViewportWidth: () => window.innerWidth,
    getWindowInnerWidth: () => window.innerWidth,
    getViewportHeight: () => window.innerHeight,
    clampScrollMiniPlayerRect: value => ({ ...value }),
    pickScrollMiniVerticalAnchor: () => null,
    getScrollMiniVerticalAnchor: () => ({}),
    updateScrollMiniPlayerVolumeBarFill() {},
    getScrollMiniInlineLayoutHeight: () => 202,
    getAnchorVisibleRatio: () => 1,
    isReducedMotionEnabled: () => !inlineVisible,
    performance: { now: () => 0 },
    container: ref(inlineVisible ? { style: { removeProperty() {} }, removeAttribute() {}, hasAttribute: () => false, querySelectorAll: () => [], getBoundingClientRect: () => ({ ...rect }) } : null),
    fullWindowEnabled: ref(false),
    isFullscreenOrFullWindow: () => false,
    ui: null,
    getSeekRange: () => seekRange,
    isActiveTab,
    isPlayerSuspended,
    pictureInPictureActive: ref(false),
    props: reactive({ format, videoId: 'video' }),
    video,
    mobileMiniBarOverlay: ref(null)
  }, { modules: { 'src/renderer/helpers/crossTabMiniPlayer.js': coordinator } })
  player.scrollMiniPlayerActive.value = true
  player.scrollMiniPlaceholderHeight.value = 202
  if (inlineVisible) player.scrollMiniAnchor.value = {}
  if (detached) {
    // Register ownership through the real tab-change coordinator without layout.
    isActiveTab.value = false
  }
  t.after(() => { player.unmount(); player.teardownScrollMiniPlayer() })
  return { player, window, isActiveTab, isPlayerSuspended, minimized, video, classes }
}

for (const phase of ['androidPictureInPicture', 'androidPictureInPictureRestoring']) {
  test(`Android PiP viewport changes preserve the existing mini-player state during ${phase}`, async t => {
    const { player, classes } = await mountMiniPlayer(t, { android: true })
    classes.add(phase)
    const rect = player.scrollMiniPlayerStyle.value
    player.updateScrollMiniPlayer()
    assert.equal(player.scrollMiniPlayerActive.value, true, 'native PiP must not switch the underlying player layout')
    player.handleScrollMiniWindowResize()
    assert.deepEqual(player.scrollMiniPlayerStyle.value, rect, 'PiP dimensions must not overwrite the normal mini-player geometry')
  })
}

test('a suspended Short cannot own the mini player even when its watch view is minimized', async t => {
  const { player, video, isActiveTab, isPlayerSuspended, minimized } = await mountMiniPlayer(t)
  video.value.paused = true
  minimized.value = true
  isPlayerSuspended.value = true
  isActiveTab.value = false
  player.updateScrollMiniPlayer()
  assert.equal(coordinator.hasVisibleCrossTabMiniPlayer(), false)
  assert.equal(player.scrollMiniPlayerActive.value, false)
})

test('a paused Watch tab does not acquire the cross-tab mini player before navigating away', async t => {
  const { player, video, isActiveTab } = await mountMiniPlayer(t, { keepPlaying: true, navigatedAway: false })
  video.value.paused = true
  player.scrollMiniPlayerActive.value = false
  isActiveTab.value = false
  player.updateScrollMiniPlayer()
  assert.equal(coordinator.hasVisibleCrossTabMiniPlayer(), false)
  assert.equal(player.scrollMiniPlayerActive.value, false)
})

test('an existing detached mini player remains available after playback ends', async t => {
  const { player, video } = await mountMiniPlayer(t, { detached: true })
  video.value.paused = true
  video.value.ended = true
  player.updateScrollMiniPlayer()
  assert.equal(player.scrollMiniPlayerActive.value, true)
  assert.equal(player.scrollMiniPlayerDetached.value, true)
  player.scrollMiniTogglePlayPause()
  assert.equal(video.value.currentTime, 0)
  assert.equal(video.value.paused, false)
})

test('the ended event keeps an eligible detached mini player and reveals replay', async t => {
  const { player, video } = await mountMiniPlayer(t, { detached: true })
  video.value.ended = true
  video.value.paused = true
  player.scrollMiniPlayPauseVisible.value = false
  const { handleEnded } = await runPlayerComposables(['useMediaEvents'], {
    scrollMiniPlayerActive: player.scrollMiniPlayerActive,
    updateScrollMiniPlayer: player.updateScrollMiniPlayer,
    showScrollMiniPlayPause: player.showScrollMiniPlayPause,
    shortsPaused: ref(false),
    playbackEnded: ref(false),
    isMobilePlayer: () => false,
    promptSponsorBlockSegments: ref([]),
  })
  handleEnded()
  assert.equal(player.scrollMiniPlayerActive.value, true)
  assert.equal(player.scrollMiniPlayPauseVisible.value, true)
})

test('ending an inline scroll mini player still hides it', async t => {
  const { player, video } = await mountMiniPlayer(t)
  video.value.ended = true
  video.value.paused = true
  player.updateScrollMiniPlayer()
  assert.equal(player.scrollMiniPlayerActive.value, false)
})

test('a manually minimized mobile video remains available after ending without keep-playing enabled', async t => {
  const { player, video, minimized } = await mountMiniPlayer(t, { android: true, keepPlaying: false, detached: true })
  minimized.value = true
  video.value.ended = true
  video.value.paused = true
  player.updateScrollMiniPlayer()
  assert.equal(player.scrollMiniPlayerActive.value, true)
})

test('leaving an already ended video does not open a mini player', async t => {
  const { player, video, isActiveTab } = await mountMiniPlayer(t)
  player.scrollMiniPlayerActive.value = false
  video.value.ended = true
  video.value.paused = true
  isActiveTab.value = false
  player.updateScrollMiniPlayer()
  assert.equal(player.scrollMiniPlayerActive.value, false)
  assert.equal(player.scrollMiniPlayerDetached.value, false)
})

for (const options of [{ navigatedAway: false }, { keepPlaying: false }]) {
  test(`cross-tab playback still hides on end with ${JSON.stringify(options)}`, async t => {
    const { player, video } = await mountMiniPlayer(t, { detached: true, ...options })
    video.value.ended = true
    video.value.paused = true
    player.updateScrollMiniPlayer()
    assert.equal(player.scrollMiniPlayerActive.value, false)
  })
}

test('a rejected replay remains retryable without an unhandled rejection', async t => {
  const { player, video } = await mountMiniPlayer(t, { detached: true })
  video.value.ended = true
  video.value.paused = true
  const play = video.value.play
  video.value.play = () => Promise.reject(new Error('Playback was interrupted'))
  player.scrollMiniPlayPauseVisible.value = false
  await player.scrollMiniTogglePlayPause()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(player.scrollMiniPlayerActive.value, true)
  assert.equal(player.scrollMiniPlayPauseVisible.value, true)
  video.value.play = play
  await player.scrollMiniTogglePlayPause()
  assert.equal(video.value.currentTime, 0)
  assert.equal(video.value.paused, false)
})

test('Android restoration reanchors skipped viewport changes without animating the mini-player', async t => {
  const { player, classes, window } = await mountMiniPlayer(t, { android: true })
  classes.add('androidPictureInPictureRestoring')
  const previous = player.scrollMiniPlayerStyle.value
  window.innerWidth = 640
  window.innerHeight = 360
  player.handleScrollMiniWindowResize()
  assert.deepEqual(player.scrollMiniPlayerStyle.value, previous)
  window.dispatchEvent(new Event('opentubex:android-pip-restored'))
  assert.equal(player.scrollMiniPlayerStyle.value.width, '640px')
  assert.equal(player.scrollMiniPlayerStyle.value.top, '252px')
  assert.equal(player.scrollMiniPlayerAnimating.value, false)
})

test('Android restoration returns a visible mini-player inline without its slide animation', async t => {
  const { player, classes, window } = await mountMiniPlayer(t, { android: true, inlineVisible: true })
  classes.add('androidPictureInPictureRestoring')
  player.updateScrollMiniPlayer()
  assert.equal(player.scrollMiniPlayerActive.value, true)
  window.dispatchEvent(new Event('opentubex:android-pip-restored'))
  assert.equal(player.scrollMiniPlayerActive.value, false)
  assert.equal(player.scrollMiniPlayerAnimating.value, false)
})

test('downloaded audio keeps a visible mobile mini player after leaving Watch', async t => {
  const { player } = await mountMiniPlayer(t, { detached: true, android: true, format: 'audio' })
  player.updateScrollMiniPlayer()
  assert.equal(coordinator.hasVisibleCrossTabMiniPlayer(), true)
  assert.equal(player.scrollMiniPlayerActive.value, true)
  assert.equal(player.scrollMiniPlayerDetached.value, true)
})
