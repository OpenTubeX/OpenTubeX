import assert from 'node:assert/strict'
import test from 'node:test'

import { chooseStartVariant, loadBandwidthEstimate, saveBandwidthEstimate } from '../../src/renderer/helpers/player/startQuality.js'
import { memoryStorage, stubGlobals } from '../helpers/globals.mjs'

const variant = (width, height, audioBandwidth = 128_000) => ({ video: { width, height }, audio: { bandwidth: audioBandwidth } })

test('playback starts in the chosen quality, with its best audio', () => {
  const low = variant(854, 480)
  const chosen = variant(1280, 720, 160_000)
  const variants = [variant(1920, 1080), low, variant(1280, 720, 64_000), chosen]
  assert.equal(chooseStartVariant(variants, 720), chosen)
  // Without it, the closest one below, else the lowest
  assert.equal(chooseStartVariant(variants, 600), low)
  assert.equal(chooseStartVariant([variant(1920, 1080), low], 360), low)
  assert.equal(chooseStartVariant([{ video: null, audio: { bandwidth: 1 } }], 720), null)
})

test('an ultrawide video does not start above the chosen quality', () => {
  const lower = variant(1280, 512)
  // Its height is below 1080, but it counts as 1440p.
  assert.equal(chooseStartVariant([variant(2560, 1024), lower], 1080), lower)
})

test('a portrait video starts in the quality of its width', () => {
  const chosen = variant(720, 1280)
  assert.equal(chooseStartVariant([variant(1080, 1920), chosen, variant(480, 854)], 720), chosen)
})

test('automatic quality starts from the last estimate of the same kind of connection, for an hour', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 })
  stubGlobals(t, { localStorage: memoryStorage(), navigator: { connection: { type: 'wifi' } } })

  saveBandwidthEstimate(12_345_678.4)
  assert.equal(loadBandwidthEstimate(), 12_345_678)
  globalThis.navigator.connection.type = 'cellular'
  assert.equal(loadBandwidthEstimate(), null)
  globalThis.navigator.connection.type = 'wifi'
  t.mock.timers.tick(60 * 60 * 1000)
  assert.equal(loadBandwidthEstimate(), null)
  saveBandwidthEstimate(NaN)
  assert.equal(loadBandwidthEstimate(), null)
})
