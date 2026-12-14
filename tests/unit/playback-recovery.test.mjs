import assert from 'node:assert/strict'
import test from 'node:test'
import {
  MAX_RELOADS_PER_VIDEO,
  MAX_SABR_RELOADS,
  NOTICE_SETTLE_SECONDS,
  RELOAD_SETTLE_SECONDS,
  createPlaybackRecovery,
  createRecoveryBudget,
} from '../../src/renderer/views/Watch/playbackRecovery.js'

/** Plays `seconds` in natural time updates of a quarter second */
function play(recovery, seconds, state = { playerReloadMaySettle: true, noticeShown: false }) {
  let noticeSettled = false
  for (let played = 0; played < seconds; played += 0.25) {
    noticeSettled ||= recovery.onNaturalPlayback(0.25, state)
  }
  return noticeSettled
}

test('a recovery budget refills only after its stream settles', () => {
  const budget = createRecoveryBudget({ maxAttempts: 2, settleSeconds: 30 })
  // Playback before any attempt must not count towards the next one settling
  assert.equal(budget.onPlaybackTick(29), false)
  assert.deepEqual([budget.tryConsume(), budget.tryConsume(), budget.tryConsume()], [true, true, false])

  assert.equal(budget.onPlaybackTick(29), false)
  assert.equal(budget.available, false)
  assert.equal(budget.onPlaybackTick(1), true)
  assert.deepEqual({ attempts: budget.attempts, available: budget.available }, { attempts: 0, available: true })

  // A new attempt restarts the settle time
  budget.tryConsume()
  budget.onPlaybackTick(20)
  budget.tryConsume()
  assert.equal(budget.onPlaybackTick(20), false)

  budget.reset()
  assert.deepEqual({ attempts: budget.attempts, playedSeconds: budget.playedSeconds }, { attempts: 0, playedSeconds: 0 })
})

test('a recovery budget without a settle time stays spent until it is reset', () => {
  const budget = createRecoveryBudget({ maxAttempts: 1 })
  assert.equal(budget.tryConsume(), true)
  assert.equal(budget.onPlaybackTick(1_000_000), false)
  assert.equal(budget.tryConsume(), false)
  budget.reset()
  assert.equal(budget.tryConsume(), true)
})

test('SABR reloads settle from the reload position and ignore seeks', () => {
  const recovery = createPlaybackRecovery()
  for (let reload = 0; reload < MAX_SABR_RELOADS; reload++) assert.equal(recovery.tryConsumeSabrReload(60), true)
  assert.equal(recovery.canReloadSabr(), false)

  let position = 60
  let settled = false
  const advance = seconds => {
    position += seconds
    settled ||= recovery.onTimeUpdate(position, true)
  }
  advance(-30)
  advance(10)
  for (let played = 0; played < RELOAD_SETTLE_SECONDS - 0.25; played += 0.25) advance(0.25)
  assert.equal(settled, false, 'seeks must not count as played content')
  advance(0.25)
  assert.equal(settled, true)
  assert.equal(recovery.canReloadSabr(), true)
  assert.equal(recovery.onTimeUpdate(position + 0.25, true), false, 'a settled budget stops counting until the next reload')
})

test('paused and seek time updates do not settle SABR reloads but move their position', () => {
  const recovery = createPlaybackRecovery()
  recovery.tryConsumeSabrReload(0)
  // Seeking forward a second at a time while paused, as the seek shortcuts can
  let position = 0
  for (; position < RELOAD_SETTLE_SECONDS * 2; position += 1) assert.equal(recovery.onTimeUpdate(position + 1, false), false)
  assert.equal(recovery.sabrReload.playedSeconds, 0)
  // The next natural tick measures from where the seeks left the stream
  recovery.onTimeUpdate(position + 0.25, true)
  assert.equal(recovery.sabrReload.playedSeconds, 0.25)
})

test('the per-video caps stop reloads that keep failing just after they settle', () => {
  const recovery = createPlaybackRecovery()
  for (let reload = 0; reload < MAX_RELOADS_PER_VIDEO; reload++) {
    assert.equal(recovery.tryConsumeSabrReload(0), true)
    assert.equal(recovery.tryConsumePlayerReload(), true)
    for (let position = 0.25; position <= RELOAD_SETTLE_SECONDS; position += 0.25) recovery.onTimeUpdate(position, true)
    play(recovery, RELOAD_SETTLE_SECONDS)
  }
  assert.equal(recovery.sabrReload.available, true)
  assert.equal(recovery.playerReload.available, true)
  assert.equal(recovery.tryConsumeSabrReload(0), false)
  assert.equal(recovery.tryConsumePlayerReload(), false)
})

test('natural playback settles the player reload only on its own streams, and the notice only while shown', () => {
  const recovery = createPlaybackRecovery()
  recovery.tryConsumePlayerReload()
  recovery.networkRetry.tryConsume()
  recovery.showNotice()
  play(recovery, RELOAD_SETTLE_SECONDS, { playerReloadMaySettle: false, noticeShown: false })
  assert.deepEqual(
    { playerReload: recovery.playerReload.available, networkRetry: recovery.networkRetry.available, notice: recovery.notice.playedSeconds },
    { playerReload: false, networkRetry: true, notice: 0 }
  )
  assert.equal(play(recovery, NOTICE_SETTLE_SECONDS - 0.25, { playerReloadMaySettle: true, noticeShown: true }), false)
  assert.equal(play(recovery, 0.25, { playerReloadMaySettle: true, noticeShown: true }), true)
})

test('a new video gets every recovery budget back', () => {
  const recovery = createPlaybackRecovery()
  recovery.tryConsumeSabrReload(10)
  recovery.tryConsumePlayerReload()
  for (const name of ['withheldSabrReload', 'networkRetry', 'streamErrorReload', 'androidHttpRetry', 'visionOsRefusalRefresh',
    'engineFallback', 'ipBlockRecovery', 'rateLimitNotice', 'notice']) {
    recovery[name].tryConsume()
  }
  play(recovery, 1, { playerReloadMaySettle: false, noticeShown: false })
  assert.equal(recovery.playbackProgressed, true)

  recovery.resetForVideo()
  const budgets = Object.entries(recovery).filter(([, value]) => typeof value?.tryConsume === 'function')
  assert.equal(budgets.length, 13)
  assert.deepEqual(budgets.filter(([, budget]) => budget.attempts > 0).map(([name]) => name), [])
  assert.equal(recovery.playbackProgressed, false)
})
