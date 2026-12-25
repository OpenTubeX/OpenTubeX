import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nextTick, reactive, ref } from 'vue'

import { isAppHidden, setAndroidAppVisible } from '../../src/renderer/helpers/appVisibility.js'
import { createMobilePlayerAdjustments } from '../../src/renderer/helpers/mobilePlayerAdjustments.js'
import { runPlayerComposables } from '../helpers/player-composables.mjs'

test('fullscreen brightness follows Android visibility when Chromium remains visible', async t => {
  const previousDocument = globalThis.document
  const document = Object.assign(new EventTarget(), { hidden: false })
  globalThis.document = document
  setAndroidAppVisible(true)
  t.after(() => {
    player.unmount()
    setAndroidAppVisible(null)
    globalThis.document = previousDocument
  })
  let brightness = 0.3
  const mobileAdjustments = createMobilePlayerAdjustments({
    read: async () => brightness,
    write: async (action, value) => { brightness = value },
    onChange() {},
    onError: error => { throw error },
  })
  const isFullscreen = ref(false)
  const miniPlayerActive = ref(false)
  const dismissing = ref(false)
  const props = reactive({ videoId: 'test' })
  const resets = []
  const player = await runPlayerComposables(['useMobileGestures'], {
    isAppHidden,
    process: { env: { IS_CAPACITOR: true } },
    isActiveTab: ref(true),
    mobileAdjustmentsVisible: ref(!isAppHidden()),
    scrollMiniPlayerActive: miniPlayerActive,
    scrollMiniPlayerDragStyle: ref(null),
    isFullscreen,
    mobileMiniPlayerDismissSettling: dismissing,
    props,
    store: { getters: { getMobileFullscreenBrightness: true } },
    mobileAdjustments,
    resetMobileAdjustments: preserve => { resets.push(preserve); mobileAdjustments.reset() },
    cancelMobileFullscreenGesture() {},
  })
  isFullscreen.value = true
  await nextTick()
  await mobileAdjustments.settled()
  assert.equal(brightness, 1)
  setAndroidAppVisible(false)
  await nextTick()
  await mobileAdjustments.settled()
  assert.equal(document.hidden, false)
  assert.equal(brightness, 0.3, 'Home restores brightness even when Chromium is still visible')
  setAndroidAppVisible(true)
  await nextTick()
  await mobileAdjustments.settled()
  assert.equal(brightness, 1, 'returning to fullscreen reapplies the preference')
  isFullscreen.value = false
  miniPlayerActive.value = true
  dismissing.value = true
  await nextTick()
  setAndroidAppVisible(false)
  await nextTick()
  assert.equal(resets.at(-1), true, 'hiding preserves a committed dismissal')
  setAndroidAppVisible(true)
  await nextTick()
  assert.equal(resets.at(-1), true, 'returning preserves the same pending close')
  props.videoId = 'replacement'
  await nextTick()
  assert.equal(resets.at(-1), false, 'changing video cancels the pending close')
})
