import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

const source = readFileSync(new URL('../../src/renderer/components/FtShakaVideoPlayer/FtShakaVideoPlayer.vue', import.meta.url), 'utf8')

function fixture(t, { time = 50, live = false, capacitor = false } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const writes = []
  const state = {
    accumulatedSeekSeconds: 0,
    accumulatedSeekOrigin: 0,
    hasPlaybackPosition: { value: false },
    hasLoaded: { value: true },
    videoLayoutReady: { value: true },
    pendingMetadataSeek: null,
    pendingSeek: { value: null },
    endSeekTarget: null,
    heldSeekKey: null,
    mobileMiniBarSeekDisabled: { value: false },
    HTMLInputElement: class {},
    updateMobileMiniBarProgress() {},
    video: { value: { readyState: 4, get currentTime() { return time }, set currentTime(value) { time = value; writes.push(value) } } },
    player: { seekRange: () => ({ start: 0, end: 100 }), goToLive: () => { time = 100; writes.push(time) } },
    isLive: { value: live },
    canSeek: () => true,
    valueChangeMessage: { value: '' },
    valueChangeIcons: { value: [] },
    showValueChangePopup: { value: false },
    invertValueChangeContentOrder: { value: false },
    valueChangeLevel: { value: null },
    valueChangeTimeout: null,
    showOverlayControls() {},
    noteSeekHistoryJump() {},
    emit() {},
    setTimeout,
    clearTimeout,
    process: { env: { IS_CAPACITOR: capacitor } },
  }
  const names = ['seekBySeconds', 'applySeek', 'commitPendingSeek', 'formatSeekOffset', 'rememberSeekPosition', 'showValueChange', 'handleMobileMiniBarSeekInput']
  const functions = names.map(name => {
    const match = source.match(new RegExp(`^function ${name}\\([^]*?\\n}`, 'm'))
    assert.ok(match, `missing ${name}`)
    return match[0]
  }).join('\n')
  const api = vm.runInNewContext(`${functions}\n({ ${names.join(', ')} })`, state)
  return { state, writes, ...api }
}

test('repeated 5s seeks happen immediately and accumulate in the OSD', t => {
  const step = 5
  const { state, writes, seekBySeconds } = fixture(t)
  for (let press = 1; press <= 3; press++) {
    seekBySeconds(step, false, true)
    assert.equal(writes.at(-1), 50 + press * step)
    assert.equal(state.valueChangeMessage.value, `${press * 5}s`)
    assert.equal(state.valueChangeIcons.value[0], 'arrow-right')
    assert.equal(state.invertValueChangeContentOrder.value, true)
  }
  assert.equal(writes.length, 3)
})

test('phones show the signed seek offset without an icon', t => {
  const { state, seekBySeconds } = fixture(t, { capacitor: true })
  seekBySeconds(5, false, true)
  assert.equal(state.valueChangeMessage.value, '+5s')
  assert.equal(state.valueChangeIcons.value.length, 0)
  seekBySeconds(-15, false, true)
  assert.equal(state.valueChangeMessage.value, '-10s')
  assert.equal(state.valueChangeIcons.value.length, 0)
})

for (const live of [false, true]) {
  test(`seeks still respect the seek range with live=${live}`, t => {
    const { state, writes, seekBySeconds } = fixture(t, { time: 98, live })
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

test('held seeks only preview their target and seek once when committed', t => {
  const { state, writes, seekBySeconds, commitPendingSeek } = fixture(t)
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

test('an immediate seek continues from a pending target', t => {
  const { writes, seekBySeconds, commitPendingSeek } = fixture(t)
  seekBySeconds(-5, false, true, true, true)
  seekBySeconds(-5, false, true)
  assert.deepEqual(writes, [40])
  commitPendingSeek()
  assert.deepEqual(writes, [40])
})

test('a held seek past a live stream\'s end goes to the live edge', t => {
  const { state, writes, seekBySeconds, commitPendingSeek } = fixture(t, { time: 90, live: true })
  seekBySeconds(30, false, true, true, true)
  assert.equal(state.valueChangeMessage.value, '10s')
  assert.deepEqual(writes, [])
  commitPendingSeek()
  assert.deepEqual(writes, [100])
})

test('the mini player\'s seek slider seeks to its position, not from a pending target', t => {
  const { state, writes, seekBySeconds, handleMobileMiniBarSeekInput } = fixture(t)
  seekBySeconds(10, false, true, true, true)
  const target = Object.assign(new state.HTMLInputElement(), { valueAsNumber: 30 })
  handleMobileMiniBarSeekInput({ target })
  assert.deepEqual(writes, [30])
  assert.equal(state.pendingSeek.value, null)
})
