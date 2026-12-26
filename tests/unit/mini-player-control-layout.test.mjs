import assert from 'node:assert/strict'
import test from 'node:test'

import { runPlayerComposables } from '../helpers/player-composables.mjs'

test('mini-player resize preserves the inline controls', async () => {
  const player = await runPlayerComposables(['useControlBarWidth'], {
    scrollMiniPlayerEngaged: { value: true },
    ui: { isMobile: () => false },
    rememberInlinePlayerLayoutHeight() {},
    repairScrollMiniPlaceholderHeight() {},
  })
  player.resized([{ contentBoxSize: [{ inlineSize: 360 }] }])
  assert.equal(player.onlyUseOverFlowMenu.value, false)
})

test('a settled inline player still adapts its controls to the actual width', async () => {
  const { onlyUseOverFlowMenu, resized } = await runPlayerComposables(['useControlBarWidth'], {
    scrollMiniPlayerEngaged: { value: false },
    ui: { isMobile: () => false },
    rememberInlinePlayerLayoutHeight() {},
    repairScrollMiniPlaceholderHeight() {},
  })
  for (const [width, expected] of [[633.75, true], [634.25, false], [0, false]]) {
    resized([{ contentBoxSize: [{ inlineSize: width }] }])
    assert.equal(onlyUseOverFlowMenu.value, expected)
  }
})

test('swipe previews defer hidden control layout until the inline player settles', async () => {
  let frames = 0
  let layouts = 0
  const scrollMiniPlayerEngaged = { value: true }
  // A rendered control panel
  const panel = { getClientRects: () => [{}] }
  let queued
  const { scheduleControlPanelLayout: schedule } = await runPlayerComposables(['useAdaptiveControlPanelLayout'], {
    isActiveTab: { value: true },
    scrollMiniPlayerEngaged,
    requestAnimationFrame(callback) { frames++; queued = callback; return frames },
    cancelAnimationFrame() {},
    updateControlPanelLayout() { layouts++ },
  })
  schedule(panel)
  assert.equal(frames, 0, 'a held swipe does not schedule control measurements')
  scrollMiniPlayerEngaged.value = false
  schedule(panel)
  scrollMiniPlayerEngaged.value = true
  queued()
  assert.equal(layouts, 0, 'a new swipe cancels work queued before it began')
  scrollMiniPlayerEngaged.value = false
  schedule(panel)
  queued()
  assert.equal(layouts, 1, 'settled inline controls can be measured again')
})
