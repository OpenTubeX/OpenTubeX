import assert from 'node:assert/strict'
import test from 'node:test'

import { runPlayerComposables } from '../helpers/player-composables.mjs'

async function fixture(t, { time = 50, live = false, capacitor = false, ...settings } = {}) {
  const writes = []
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const state = await runPlayerComposables(['useValueChangePopup', 'useSeeking', 'useMiniPlayerButtons'], {
    hasPlaybackPosition: { value: false },
    hasLoaded: { value: true },
    videoLayoutReady: { value: true },
    HTMLInputElement: class {},
    video: { value: { readyState: 4, get currentTime() { return time }, set currentTime(value) { time = value; writes.push(value) } } },
    player: { seekRange: () => ({ start: 0, end: 100 }), goToLive: () => { time = 100; writes.push(time) } },
    isLive: { value: live },
    canSeek: () => true,
    showOverlayControls() {},
    noteSeekHistoryJump() {},
    seekingIsPossible: { value: true },
    mobileMiniBarHasSeekRange: { value: true },
    mobileMiniBar: { value: true },
    phoneMiniPlayerControls: { value: ['playPause'] },
    usesMobilePlayer: capacitor,
    ...settings,
  })
  const { seekBySeconds, commitPendingSeek, handleMobileMiniBarSeekInput } = state
  return { state, writes, seekBySeconds, commitPendingSeek, handleMobileMiniBarSeekInput }
}

test('repeated 5s seeks happen immediately and accumulate in the OSD', async t => {
  const step = 5
  const { state, writes, seekBySeconds } = await fixture(t)
  for (let press = 1; press <= 3; press++) {
    seekBySeconds(step, false, true)
    assert.equal(writes.at(-1), 50 + press * step)
    assert.equal(state.valueChangeMessage.value, `${press * 5}s`)
    assert.equal(state.valueChangeIcons.value[0], 'arrow-right')
    assert.equal(state.invertValueChangeContentOrder.value, true)
  }
  assert.equal(writes.length, 3)
})

test('skips go as far as the interval of their direction, farther at higher speeds if enabled', async t => {
  const multiplies = { value: false }
  const { state } = await fixture(t, {
    defaultSkipInterval: { value: 60 },
    defaultRewindInterval: { value: 20 },
    seekIntervalMultiplyByPlaybackRate: multiplies,
    getCurrentPlaybackRate: () => 1.5,
  })
  assert.deepEqual([state.getSkipDistance(1), state.getSkipDistance(-1)], [60, -20])
  multiplies.value = true
  assert.deepEqual([state.getSkipDistance(1), state.getSkipDistance(-1)], [90, -30])
})

test('phones show the signed seek offset without an icon', async t => {
  const { state, seekBySeconds } = await fixture(t, { capacitor: true })
  seekBySeconds(5, false, true)
  assert.equal(state.valueChangeMessage.value, '+5s')
  assert.equal(state.valueChangeIcons.value.length, 0)
  seekBySeconds(-15, false, true)
  assert.equal(state.valueChangeMessage.value, '-10s')
  assert.equal(state.valueChangeIcons.value.length, 0)
})

for (const live of [false, true]) {
  test(`seeks still respect the seek range with live=${live}`, async t => {
    const { state, writes, seekBySeconds } = await fixture(t, { time: 98, live })
    seekBySeconds(5, false, true)
    assert.equal(writes.at(-1), 100)
    // The OSD shows how far the position moved, not the requested seconds.
    assert.equal(state.valueChangeMessage.value, '2s')
    seekBySeconds(-200, false, true)
    assert.equal(writes.at(-1), 0)
    assert.equal(state.valueChangeMessage.value, '98s')
    assert.equal(state.valueChangeIcons.value[0], 'arrow-left')
    assert.equal(state.invertValueChangeContentOrder.value, false)
  })
}

test('held seeks only preview their target and seek once when committed', async t => {
  const { state, writes, seekBySeconds, commitPendingSeek } = await fixture(t)
  seekBySeconds(5, false, true)
  assert.deepEqual(writes, [55])
  for (const total of [10, 15, 20]) {
    seekBySeconds(5, false, true, true, true)
    assert.equal(state.valueChangeMessage.value, `${total}s`)
  }
  assert.deepEqual(writes, [55])
  assert.equal(state.pendingSeek.value.time, 70)
  commitPendingSeek()
  assert.deepEqual(writes, [55, 70])
  assert.equal(state.pendingSeek.value, null)
  commitPendingSeek()
  assert.deepEqual(writes, [55, 70])
})

test('an immediate seek continues from a pending target', async t => {
  const { writes, seekBySeconds, commitPendingSeek } = await fixture(t)
  seekBySeconds(-5, false, true, true, true)
  seekBySeconds(-5, false, true)
  assert.deepEqual(writes, [40])
  commitPendingSeek()
  assert.deepEqual(writes, [40])
})

test('a held seek past a live stream\'s end goes to the live edge', async t => {
  const { state, writes, seekBySeconds, commitPendingSeek } = await fixture(t, { time: 90, live: true })
  seekBySeconds(30, false, true, true, true)
  assert.equal(state.valueChangeMessage.value, '10s')
  assert.deepEqual(writes, [])
  commitPendingSeek()
  assert.deepEqual(writes, [100])
})

test('the mini player\'s seek slider seeks to its position, not from a pending target', async t => {
  const { state, writes, seekBySeconds, handleMobileMiniBarSeekInput } = await fixture(t)
  seekBySeconds(10, false, true, true, true)
  const target = Object.assign(new state.HTMLInputElement(), { valueAsNumber: 30 })
  handleMobileMiniBarSeekInput({ target })
  assert.deepEqual(writes, [30])
  assert.equal(state.pendingSeek.value, null)
})
