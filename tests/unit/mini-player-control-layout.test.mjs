import assert from 'node:assert/strict'
import test from 'node:test'

import { runPlayerComposables } from '../helpers/player-composables.mjs'

for (const [active, animating] of [[true, false], [false, true]]) {
  test(`mini-player resize preserves the inline controls with active=${active}, animating=${animating}`, async () => {
    const player = await runPlayerComposables(['useControlBarWidth'], {
      scrollMiniPlayerActive: { value: active },
      scrollMiniPlayerAnimating: { value: animating },
      scrollMiniPlayerDragStyle: { value: null },
      ui: { isMobile: () => false },
      rememberInlinePlayerLayoutHeight() {},
      repairScrollMiniPlaceholderHeight() {},
    })
    player.resized([{ contentBoxSize: [{ inlineSize: 360 }] }])
    assert.equal(player.onlyUseOverFlowMenu.value, false)
  })
}

test('a settled inline player still adapts its controls to the actual width', async () => {
  const { onlyUseOverFlowMenu, resized } = await runPlayerComposables(['useControlBarWidth'], {
    scrollMiniPlayerActive: { value: false },
    scrollMiniPlayerAnimating: { value: false },
    scrollMiniPlayerDragStyle: { value: null },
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
  const scrollMiniPlayerDragStyle = { value: {} }
  // A rendered control panel
  const panel = { getClientRects: () => [{}] }
  let queued
  const { scheduleControlPanelLayout: schedule } = await runPlayerComposables(['useAdaptiveControlPanelLayout'], {
    isActiveTab: { value: true },
    scrollMiniPlayerActive: { value: false },
    scrollMiniPlayerAnimating: { value: false },
    scrollMiniPlayerDragStyle,
    requestAnimationFrame(callback) { frames++; queued = callback; return frames },
    cancelAnimationFrame() {},
    updateControlPanelLayout() { layouts++ },
  })
  schedule(panel)
  assert.equal(frames, 0, 'a held swipe does not schedule control measurements')
  scrollMiniPlayerDragStyle.value = null
  schedule(panel)
  scrollMiniPlayerDragStyle.value = {}
  queued()
  assert.equal(layouts, 0, 'a new swipe cancels work queued before it began')
  scrollMiniPlayerDragStyle.value = null
  schedule(panel)
  queued()
  assert.equal(layouts, 1, 'settled inline controls can be measured again')
})
