import assert from 'node:assert/strict'
import test from 'node:test'

import { createPlaybackStartGate, PLAYBACK_START_GATE_MAX_DELAY_MS } from '../../src/renderer/helpers/player/playbackStartGate.js'

test('held back requests go once the video plays', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const gate = createPlaybackStartGate()
  let released = false
  gate.promise.then(() => { released = true })
  await Promise.resolve()
  assert.equal(released, false)
  gate.open()
  await gate.promise
  assert.equal(released, true)
  assert.equal(gate.isOpen, true)
})

test('held back requests go anyway when the video does not start', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const gate = createPlaybackStartGate()
  t.mock.timers.tick(PLAYBACK_START_GATE_MAX_DELAY_MS)
  await gate.promise
  assert.equal(gate.isOpen, true)
})

test('a load that ended drops its held requests', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const gate = createPlaybackStartGate()
  let released = false
  gate.promise.then(() => { released = true })
  gate.cancel()
  gate.open()
  t.mock.timers.tick(PLAYBACK_START_GATE_MAX_DELAY_MS)
  await Promise.resolve()
  assert.equal(released, false)
})
