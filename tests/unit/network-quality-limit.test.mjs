import assert from 'node:assert/strict'
import test from 'node:test'

import {
  getAutoQualityMaxPixels,
  getLimitedConnection,
  getNetworkQualityLimit,
  limitQuality,
  networkMetered,
  networkRoaming,
  setNetworkState
} from '../../src/renderer/helpers/player/networkQualityLimit.js'

test.afterEach(() => {
  networkMetered.value = false
  networkRoaming.value = false
})

test('applies no limit on unmetered networks that are not roaming', () => {
  assert.equal(getNetworkQualityLimit('480', '240'), 'none')
})

test('applies the metered limit on metered networks', () => {
  networkMetered.value = true
  assert.equal(getNetworkQualityLimit('480', '240'), '480')
  assert.equal(getNetworkQualityLimit('none', '240'), 'none')
})

test('applies the roaming limit while roaming, even on unmetered networks', () => {
  networkRoaming.value = true
  assert.equal(getNetworkQualityLimit('480', '240'), '240')
  assert.equal(getNetworkQualityLimit('480', 'none'), 'none')
})

test('applies the lower limit on metered networks while roaming', () => {
  networkMetered.value = true
  networkRoaming.value = true
  assert.equal(getNetworkQualityLimit('480', '240'), '240')
  assert.equal(getNetworkQualityLimit('360', '720'), '360')
  assert.equal(getNetworkQualityLimit('none', '720'), '720')
  assert.equal(getNetworkQualityLimit('360', 'none'), '360')
  assert.equal(getNetworkQualityLimit('none', 'none'), 'none')
})

test('lowers higher qualities to the limit', () => {
  assert.equal(limitQuality('1080', '480'), '480')
})

test('keeps auto quality adaptive', () => {
  assert.equal(limitQuality('auto', '480'), 'auto')
})

test('keeps qualities that are already within the limit', () => {
  assert.equal(limitQuality('480', '480'), '480')
  assert.equal(limitQuality('360', '480'), '360')
})

test('keeps every quality without a limit', () => {
  assert.equal(limitQuality('2160', 'none'), '2160')
  assert.equal(limitQuality('auto', 'none'), 'auto')
})

test('does not limit auto quality without a limit', () => {
  assert.equal(getAutoQualityMaxPixels('none'), Infinity)
})

test('limits auto quality to the pixels of the limit in any orientation', () => {
  const maxPixels = getAutoQualityMaxPixels('480')
  assert.ok(854 * 480 <= maxPixels)
  assert.ok(480 * 854 <= maxPixels)
  assert.ok(640 * 480 <= maxPixels)
  assert.ok(1280 * 720 > maxPixels)
})

test('counts each change to a metered or roaming network as a new limited connection', () => {
  const start = getLimitedConnection()
  setNetworkState({ metered: true, roaming: false })
  setNetworkState({ metered: true, roaming: false })
  assert.equal(getLimitedConnection(), start + 1)
  setNetworkState({ metered: false, roaming: false })
  setNetworkState({ metered: true, roaming: false })
  assert.equal(getLimitedConnection(), start + 2)
  // Starting to roam on a metered network applies the roaming limit afresh
  setNetworkState({ metered: true, roaming: true })
  assert.equal(getLimitedConnection(), start + 3)
  setNetworkState({ metered: true, roaming: false })
  assert.equal(getLimitedConnection(), start + 3)
})
