import assert from 'node:assert/strict'
import test from 'node:test'
import { nextTick, ref } from 'vue'

import { loadModule } from '../helpers/load-module.mjs'
import { mountComposable } from '../helpers/mount-component.mjs'

async function createTimer(t, stored = null) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const entries = new Map(stored ? [['OpenTubeX/sleepTimer', JSON.stringify(stored)]] : [])
  const storage = {
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
    removeItem: key => entries.delete(key),
  }
  const videoId = ref('video-one')
  const video = { currentTime: 9, playbackRate: 1, paused: false, seeking: false }
  let expired = 0
  const { useSleepTimer } = await loadModule('src/renderer/components/FtShakaVideoPlayer/opentubex/useSleepTimer.js', {
    sessionStorage: storage,
    isAppHidden: () => false,
    document: { addEventListener() {}, removeEventListener() {} },
    window: { addEventListener() {}, removeEventListener() {} },
  })
  const { bindings: timer, unmount } = mountComposable(() => useSleepTimer({
    getVideoId: () => videoId.value,
    getCurrentTime: () => video.currentTime,
    getPlaybackRate: () => video.playbackRate,
    isPaused: () => video.paused,
    isSeeking: () => video.seeking,
    onExpired: () => { expired++ },
    pausePlayback: () => { video.paused = true },
    seekTo: seconds => { video.currentTime = seconds },
  }))
  t.after(unmount)
  return { timer, video, videoId, entries, get expired() { return expired } }
}

test('stops just before the selected chapter ends and clears the one-shot timer', async t => {
  const player = await createTimer(t)
  player.timer.startEndOfChapter(10)
  assert.equal(player.timer.mode.value, 'end-of-chapter')
  assert.equal(JSON.parse(player.entries.get('OpenTubeX/sleepTimer')).endSeconds, 10)

  player.video.currentTime = 9.96
  t.mock.timers.tick(950)

  assert.equal(player.video.paused, true)
  assert.ok(player.video.currentTime < 10)
  assert.equal(player.timer.mode.value, null)
  assert.equal(player.expired, 1)
  assert.equal(player.entries.size, 0)
})

test('seeking past the selected chapter cancels its timer', async t => {
  const player = await createTimer(t)
  player.timer.startEndOfChapter(10)
  player.video.seeking = true
  player.timer.checkChapterBoundary()
  player.video.currentTime = 12
  player.video.seeking = false
  player.timer.handleSeeked()
  t.mock.timers.tick(2000)

  assert.equal(player.video.paused, false)
  assert.equal(player.timer.mode.value, null)
  assert.equal(player.expired, 0)
})

test('restores a chapter timer for the same video and suppresses autoplay at video end', async t => {
  const player = await createTimer(t, { mode: 'end-of-chapter', videoId: 'video-one', endSeconds: 10 })
  assert.equal(player.timer.mode.value, 'end-of-chapter')
  assert.equal(player.timer.consumeEndOfVideo(), true)
  assert.equal(player.expired, 1)
  assert.equal(player.entries.size, 0)
})

test('changing videos clears a selected chapter timer', async t => {
  const player = await createTimer(t)
  player.timer.startEndOfChapter(10)
  player.videoId.value = 'video-two'
  await nextTick()
  assert.equal(player.timer.mode.value, null)
  assert.equal(player.entries.size, 0)
})

test('accepts durations between the presets in five minute steps', async t => {
  const player = await createTimer(t)
  player.timer.startDuration(7)
  player.timer.startDuration(125)
  assert.equal(player.timer.mode.value, null)

  player.video.paused = true
  player.timer.startDuration(90)
  assert.deepEqual(JSON.parse(player.entries.get('OpenTubeX/sleepTimer')), {
    mode: 'duration',
    durationMinutes: 90,
    remainingMs: 90 * 60_000,
  })
})

test('restores a duration between the presets', async t => {
  const player = await createTimer(t, { mode: 'duration', durationMinutes: 25, remainingMs: 60_000 })
  assert.equal(player.timer.mode.value, 'duration')
  assert.equal(player.timer.durationMinutes.value, 25)
})
