import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import test from 'node:test'
import { compile, computed, createSSRApp, h, nextTick, ref, watch } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { normalizeSystemAccentColor } from '../../src/materialTheme.js'

async function helper(name, exports, ios = true) {
  const registrations = []
  const calls = []
  const source = (await readFile(new URL(`../../src/renderer/helpers/${name}.js`, import.meta.url), 'utf8'))
    .replace(/^import .*\n/gm, '')
    .replace(/export /g, '')
  const register = name => {
    registrations.push(name)
    return new Proxy({}, {
      get: (_, method) => async options => {
        calls.push({ name, method, options })
        return { remove() {}, attached: true }
      }
    })
  }
  const context = vm.createContext({
    process: { env: { IS_CAPACITOR: true, IS_IOS: ios, IS_ANDROID: !ios } },
    registerPlugin: name => register(name),
    registerPluginOnce: name => register(name),
    ref: value => ({ value }),
    shallowRef: value => ({ value }),
    normalizeSystemAccentColor,
    Capacitor: { getPlatform: () => ios ? 'ios' : 'android', isNativePlatform: () => true, isPluginAvailable: () => false },
    createSubscriptionRefreshStartController: () => ({}),
    runAppExitTasks: async () => {},
    Promise,
    console,
  })
  vm.runInContext(`${source}\nglobalThis.result = {${exports.join(',')}}`, context)
  return { ...context.result, registrations, calls }
}

test('iOS startup does not register Android UI, dynamic colors or background workers', async () => {
  const ui = await helper('androidUi', ['getAndroidHardwareKeyboardState', 'getAndroidDeviceArchitecture', 'exitAndroidApp'])
  assert.equal(await ui.getAndroidHardwareKeyboardState(), true)
  assert.equal((await ui.getAndroidDeviceArchitecture()).architecture, '')
  await ui.exitAndroidApp()
  assert.deepEqual(ui.registrations, ['IOSUi'])
  assert.deepEqual(ui.calls.map(call => call.method), ['getHardwareKeyboardState'])
  const colors = await helper('dynamicColors', ['getAndroidDynamicColors'])
  assert.equal((await colors.getAndroidDynamicColors()).supported, false)
  assert.deepEqual(colors.registrations, [])
  const refresh = await helper('androidSubscriptionRefresh', ['isAndroidSubscriptionRefreshActive', 'getNextAndroidSubscriptionRefreshResults', 'configureAndroidSubscriptionRefresh', 'startAndroidSubscriptionRefresh'])
  assert.equal(await refresh.isAndroidSubscriptionRefreshActive(), false)
  assert.equal((await refresh.getNextAndroidSubscriptionRefreshResults()).length, 0)
  await refresh.configureAndroidSubscriptionRefresh({})
  assert.equal((await refresh.startAndroidSubscriptionRefresh('test', 'Refresh', 'Cancel')).acquired, true)
  assert.deepEqual(refresh.registrations, [])
})

test('unsupported iOS proxy configuration rejects instead of pretending it applied', async () => {
  const proxy = await helper('androidProxy', ['configureAndroidProxy', 'readAndroidProxySettings'])
  await assert.rejects(proxy.configureAndroidProxy({ useProxy: true }), /unavailable on iOS/)
  await proxy.configureAndroidProxy({ useProxy: false })
  assert.equal(await proxy.readAndroidProxySettings(), null)
  assert.deepEqual(proxy.registrations, [])
})

test('iOS pauses on app hiding when background playback is disabled', async () => {
  const source = await readFile(new URL('../../src/renderer/components/FtShakaVideoPlayer/FtShakaVideoPlayer.vue', import.meta.url), 'utf8')
  const handler = source.match(/function handleMobileAdjustmentsVisibility\(\) \{[\s\S]*?\n\}/)?.[0]
  assert.ok(handler)
  for (const [ios, hidden, continuePlaying, expectedPauses] of [
    [true, true, false, 1], [true, true, true, 0],
    [true, false, false, 0], [false, true, false, 0],
  ]) {
    let pauses = 0
    const context = vm.createContext({
      process: { env: { IS_IOS: ios } },
      isAppHidden: () => hidden,
      mobileAdjustmentsVisible: { value: true },
      store: { getters: { getContinuePlaybackWhenScreenIsLocked: continuePlaying } },
      video: { value: { pause: () => pauses++ } },
      pauseWhenMuted: { cancelResume() {} },
    })
    vm.runInContext(`${handler}\nhandleMobileAdjustmentsVisibility()`, context)
    assert.equal(pauses, expectedPauses)
    assert.equal(context.mobileAdjustmentsVisible.value, !hidden)
  }
})

test('iOS ignores imported silence skipping preferences while other platforms retain them', async () => {
  const source = await readFile(new URL('../../src/renderer/components/FtShakaVideoPlayer/FtShakaVideoPlayer.vue', import.meta.url), 'utf8')
  const settings = await readFile(new URL('../../src/renderer/components/Settings/Playback/PlayerSettings.vue', import.meta.url), 'utf8')
  for (const ios of [true, false]) {
    for (const enabled of [true, false]) {
      const context = vm.createContext({
        process: { env: { IS_IOS: ios } },
        computed: fn => ({ value: fn() }),
        mediaTabId: 'test-tab',
        store: { getters: { getTabSkipSilence: () => enabled, getShowSkipSilenceButton: enabled } },
      })
      for (const name of ['skipSilence', 'showSkipSilenceButton']) {
        const declaration = source.match(new RegExp(`const ${name} = computed\\(\\(\\) => \\{[\\s\\S]*?\\n\\}\\)`))?.[0]
        assert.ok(declaration)
        assert.equal(vm.runInContext(`${declaration}; ${name}.value`, context), !ios && enabled)
      }
    }
  }
  // Both switches share the Skip Silence settings row, which iOS leaves out.
  const row = settings.match(/<FtSettingSwitchRow\s[^>]*?setting="showSkipSilenceButton"[^>]*?>[\s\S]*?<\/FtSettingSwitchRow>/)?.[0]
  assert.ok(row)
  const render = compile(`<div>${row}</div>`)
  for (const ios of [true, false]) {
    const app = createSSRApp({
      render,
      setup: () => ({
        IS_IOS: ios,
        t: key => key,
        showSkipSilenceButton: true,
        enableSkipSilenceByDefault: false
      })
    })
    app.component('FtSettingSwitchRow', {
      setup: (_props, { attrs, slots }) => () => h('div', [h('span', { 'data-setting-key': attrs.setting }), slots.details?.()])
    })
    app.component('FtToggleSwitch', {
      setup: (_props, { attrs }) => () => h('span', { 'data-setting-key': attrs['setting-key'] })
    })
    const html = await renderToString(app)
    for (const key of ['showSkipSilenceButton', 'enableSkipSilenceByDefault']) {
      assert.equal(html.includes(`data-setting-key="${key}"`), !ios, `${key} on ${ios ? 'iOS' : 'other platforms'}`)
    }
  }
})

test('iOS rotation fullscreen stays off during PiP and background transitions', async () => {
  const source = await readFile(new URL('../../src/renderer/components/FtShakaVideoPlayer/FtShakaVideoPlayer.vue', import.meta.url), 'utf8')
  const declaration = source.match(/const fullscreenOnRotationEnabled = computed\(\(\) => \{[\s\S]*?\n\}\)/)?.[0] ?? ''
  const shakaDeclaration = source.match(/const shakaFullscreenOnRotationEnabled = computed\([\s\S]*?\)(?=\n)/)?.[0] ?? ''
  const rotationWatch = source.match(/watch\(shakaFullscreenOnRotationEnabled, \(newValue\) => \{[\s\S]*?\n\}(?:, \{ flush: 'sync' \})?\)/)?.[0]
  const initialConfig = source.match(/enableFullscreenOnRotation: ([^\n]+),\n {6}fullScreenElement/)?.[1]
  assert.ok(shakaDeclaration)
  assert.ok(rotationWatch)
  assert.ok(initialConfig)
  for (const platform of ['ios', 'android', 'desktop']) {
    const preference = ref(true)
    const pip = ref(false)
    const visible = ref(true)
    let enabled
    const context = vm.createContext({
      process: { env: { IS_IOS: platform === 'ios', IS_CAPACITOR: platform !== 'desktop', IS_ANDROID: platform === 'android' } },
      enterFullscreenOnDisplayRotate: preference,
      pictureInPictureActive: pip,
      mobileAdjustmentsVisible: visible,
      computed,
      watch,
      configurePlayerControls: configure => configure(),
      ui: { configure: options => { enabled = options.enableFullscreenOnRotation } },
    })
    vm.runInContext(`${declaration}\n${shakaDeclaration}`, context)
    enabled = vm.runInContext(initialConfig, context)
    const stop = vm.runInContext(rotationWatch, context)
    // iOS rotates the app's full window itself; Shaka's handler would request WebKit fullscreen.
    const rotates = () => {
      if (platform === 'ios') assert.equal(enabled, false, 'Shaka must not handle iOS rotation')
      return platform === 'ios' ? vm.runInContext('fullscreenOnRotationEnabled.value', context) : enabled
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
      assert.equal(vm.runInContext(initialConfig, context), platform === 'desktop', `${platform}: initial configuration during PiP`)
    } finally {
      stop()
    }
  }
})
