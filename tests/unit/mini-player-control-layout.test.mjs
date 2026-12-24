import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

import { connectPlayerScope, playerSource as source } from '../helpers/player-source.mjs'

const resizedSource = source.slice(source.indexOf('function resized(entries) {'), source.indexOf('// Remeasure the control bar'))
const layoutSource = readFileSync(new URL('../../src/renderer/components/FtShakaVideoPlayer/opentubex/useAdaptiveControlPanelLayout.js', import.meta.url), 'utf8')

for (const [active, animating] of [[true, false], [false, true]]) {
  test(`mini-player resize preserves the inline controls with active=${active}, animating=${animating}`, () => {
    const onlyUseOverFlowMenu = { value: false }
    vm.runInNewContext(`${resizedSource}; resized([{ contentBoxSize: [{ inlineSize: 360 }] }])`, connectPlayerScope({
      onlyUseOverFlowMenu,
      scrollMiniPlayerActive: { value: active },
      scrollMiniPlayerAnimating: { value: animating },
      scrollMiniPlayerDragStyle: { value: null },
      USE_OVERFLOW_MENU_WIDTH_THRESHOLD: 634,
      ui: { isMobile: () => false },
      rememberInlinePlayerLayoutHeight() {},
      repairScrollMiniPlaceholderHeight() {},
    }))
    assert.equal(onlyUseOverFlowMenu.value, false)
  })
}

test('a settled inline player still adapts its controls to the actual width', () => {
  const onlyUseOverFlowMenu = { value: false }
  const resized = vm.runInNewContext(`${resizedSource}; resized`, connectPlayerScope({
    onlyUseOverFlowMenu,
    scrollMiniPlayerActive: { value: false },
    scrollMiniPlayerAnimating: { value: false },
    scrollMiniPlayerDragStyle: { value: null },
    USE_OVERFLOW_MENU_WIDTH_THRESHOLD: 634,
    ui: { isMobile: () => false },
    rememberInlinePlayerLayoutHeight() {},
    repairScrollMiniPlaceholderHeight() {},
  }))
  for (const [width, expected] of [[633.75, true], [0, true], [634.25, false]]) {
    resized([{ contentBoxSize: [{ inlineSize: width }] }])
    assert.equal(onlyUseOverFlowMenu.value, expected)
  }
})

test('swipe previews defer hidden control layout until the inline player settles', () => {
  const sourceStart = layoutSource.indexOf('  function scheduleControlPanelLayout(')
  const sourceEnd = layoutSource.indexOf('  function setupAdaptiveControlPanelLayout(', sourceStart)
  let frames = 0
  let layouts = 0
  const scrollMiniPlayerDragStyle = { value: {} }
  // A rendered control panel
  const panel = { getClientRects: () => [{}] }
  let queued
  const schedule = vm.runInNewContext(`${layoutSource.slice(sourceStart, sourceEnd)}\nscheduleControlPanelLayout`, connectPlayerScope({
    isActiveTab: { value: true },
    scrollMiniPlayerActive: { value: false },
    scrollMiniPlayerAnimating: { value: false },
    scrollMiniPlayerDragStyle,
    controlPanelLayoutFrame: null,
    requestAnimationFrame(callback) { frames++; queued = callback; return frames },
    cancelAnimationFrame() {},
    updateControlPanelLayout() { layouts++ },
  }))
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
