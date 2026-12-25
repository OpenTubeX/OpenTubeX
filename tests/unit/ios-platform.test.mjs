import assert from 'node:assert/strict'
import test from 'node:test'
import { nextTick, ref } from 'vue'

import { loadModule } from '../helpers/load-module.mjs'
import { runPlayerComposables } from '../helpers/player-composables.mjs'

async function helper(name) {
  const registrations = []
  const calls = []
  const register = name => {
    registrations.push(name)
    return new Proxy({}, {
      get: (_, method) => async options => {
        calls.push({ name, method, options })
        return { remove() {}, attached: true }
      }
    })
  }
  const stand = {
    process: { env: { IS_CAPACITOR: true, IS_IOS: true, IS_ANDROID: false } },
    registerPlugin: register,
    registerPluginOnce: register,
    Capacitor: { getPlatform: () => 'ios', isNativePlatform: () => true, isPluginAvailable: () => false },
  }
  const module = await loadModule(`src/renderer/helpers/${name}.js`, stand, { optional: Object.keys(stand) })
  return { module, registrations, calls }
}

test('iOS startup does not register Android UI, dynamic colors or background workers', async () => {
  const ui = await helper('androidUi')
  assert.equal(await ui.module.getAndroidHardwareKeyboardState(), true)
  assert.equal((await ui.module.getAndroidDeviceArchitecture()).architecture, '')
  await ui.module.exitAndroidApp()
  assert.deepEqual(ui.registrations, ['IOSUi'])
  assert.deepEqual(ui.calls.map(call => call.method), ['getHardwareKeyboardState'])
  const colors = await helper('dynamicColors')
  assert.equal((await colors.module.getAndroidDynamicColors()).supported, false)
  assert.deepEqual(colors.registrations, [])
  const refresh = await helper('androidSubscriptionRefresh')
  assert.equal(await refresh.module.isAndroidSubscriptionRefreshActive(), false)
  assert.equal((await refresh.module.getNextAndroidSubscriptionRefreshResults()).length, 0)
  await refresh.module.configureAndroidSubscriptionRefresh({})
  assert.equal((await refresh.module.startAndroidSubscriptionRefresh('test', 'Refresh', 'Cancel')).acquired, true)
  assert.deepEqual(refresh.registrations, [])
})

test('unsupported iOS proxy configuration rejects instead of pretending it applied', async () => {
  const proxy = await helper('androidProxy')
  await assert.rejects(proxy.module.configureAndroidProxy({ useProxy: true }), /unavailable on iOS/)
  await proxy.module.configureAndroidProxy({ useProxy: false })
  assert.equal(await proxy.module.readAndroidProxySettings(), null)
  assert.deepEqual(proxy.registrations, [])
})

test('iOS pauses on app hiding when background playback is disabled', async () => {
  for (const [ios, hidden, continuePlaying, expectedPauses] of [
    [true, true, false, 1], [true, true, true, 0],
    [true, false, false, 0], [false, true, false, 0],
  ]) {
    let pauses = 0
    const player = await runPlayerComposables(['useMobileGestures'], {
      process: { env: { IS_IOS: ios } },
      isAppHidden: () => hidden,
      onMounted() {},
      mobileAdjustmentsVisible: { value: true },
      store: { getters: { getContinuePlaybackWhenScreenIsLocked: continuePlaying } },
      video: { value: { pause: () => pauses++ } },
    })
    player.handleMobileAdjustmentsVisibility()
    assert.equal(pauses, expectedPauses)
    assert.equal(player.mobileAdjustmentsVisible.value, !hidden)
  }
})

test('iOS ignores imported silence skipping preferences while other platforms retain them', async () => {
  for (const ios of [true, false]) {
    for (const enabled of [true, false]) {
      const player = await runPlayerComposables(['useMusicAudio', 'usePlayerUiConfiguration'], {
        process: { env: { IS_IOS: ios } },
        props: { captions: [], chapters: [] },
        onlyUseOverFlowMenu: { value: false },
        localCaptions: { value: [] },
        isMobilePlayer: () => false,
        store: { getters: { getControlBarButtons: [], getHiddenPlayerMenuControls: [], getPlayerMenuControls: [], getTabSkipSilence: () => enabled, getShowSkipSilenceButton: enabled } },
      })
      assert.equal(player.skipSilence.value, !ios && enabled)
      assert.equal(player.showSkipSilenceButton.value, !ios && enabled)
    }
  }
})

test('iOS rotation fullscreen stays off during PiP and background transitions', async () => {
  for (const platform of ['ios', 'android', 'desktop']) {
    const preference = ref(true)
    const pip = ref(false)
    const visible = ref(true)
    let enabled
    const player = await runPlayerComposables(['useFullscreenOrientation', 'usePlayerUiConfiguration'], {
      process: { env: { IS_IOS: platform === 'ios', IS_CAPACITOR: platform !== 'desktop', IS_ANDROID: platform === 'android' } },
      props: { captions: [], chapters: [] },
      pictureInPictureActive: pip,
      mobileAdjustmentsVisible: visible,
      onlyUseOverFlowMenu: ref(false),
      localCaptions: ref([]),
      isMobilePlayer: () => false,
      hasOwnControls: () => true,
      fadeInControls() {},
      player: {},
      container: ref(null),
      rebuildOwnControls: rebuild => rebuild(),
      document: {},
      video: ref({ muted: false, volume: 1 }),
      store: { getters: { getControlBarButtons: [], getHiddenPlayerMenuControls: [], getPlayerMenuControls: [], get getEnterFullscreenOnDisplayRotate() { return preference.value } } },
      ui: { configure: options => { enabled = options.enableFullscreenOnRotation ?? enabled }, getControls: () => ({}) },
    })
    player.configureUI(true)
    // iOS rotates the app's full window itself; Shaka's handler would request WebKit fullscreen.
    const rotates = () => {
      if (platform === 'ios') assert.equal(enabled, false, 'Shaka must not handle iOS rotation')
      return platform === 'ios' ? player.fullscreenOnRotationEnabled.value : enabled
    }
    try {
      assert.equal(rotates(), platform !== 'android')
      pip.value = true
      await nextTick()
      assert.equal(rotates(), platform === 'desktop', `${platform}: PiP must survive orientation changes`)
      visible.value = false
      pip.value = false
      await nextTick()
      assert.equal(rotates(), platform === 'desktop', `${platform}: leaving PiP while hidden must not enable fullscreen`)
      visible.value = true
      await nextTick()
      assert.equal(rotates(), platform !== 'android', `${platform}: restore foreground rotation`)
      preference.value = false
      await nextTick()
      assert.equal(rotates(), false)
      pip.value = true
      preference.value = true
      await nextTick()
      assert.equal(rotates(), platform === 'desktop', `${platform}: changing preference during PiP`)
      player.configureUI(true)
      assert.equal(enabled, platform === 'desktop', `${platform}: initial configuration during PiP`)
    } finally {
      player.unmount()
    }
  }
})
