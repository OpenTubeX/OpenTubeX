import assert from 'node:assert/strict'
import test from 'node:test'
import { reactive } from 'vue'

import { blendHexColors } from '../../src/customTheme.js'
import { loadModule } from '../helpers/load-module.mjs'
import { mountComposable } from '../helpers/mount-component.mjs'

test('system bar icons follow the page and the header while native video makes the WebView transparent', async () => {
  const calls = []
  const backgrounds = []
  const getters = reactive({ getBaseTheme: 'system', getCustomThemes: [] })
  let theme = { '--bg-color': '#f1f1f1', '--card-bg-color': '#111111' }
  const { useAppTheme } = await loadModule('src/renderer/composables/useAppTheme.js', {
    Capacitor: { isNativePlatform: () => true, isPluginAvailable: () => true },
    document: { addEventListener() {}, body: {}, documentElement: {} },
    window: { matchMedia: () => ({ addEventListener() {} }) },
    watch() {},
    getComputedStyle: () => ({ backgroundColor: 'rgba(0, 0, 0, 0)', getPropertyValue: name => theme[name] }),
    calculateColorLuminance: color => color.startsWith('#f') ? '#000000' : '#FFFFFF',
    blendHexColors,
    setAndroidSystemBarsBackground: (color, followSystem) => { backgrounds.push([color, followSystem]); return Promise.resolve() },
    setSystemBarIcons: dark => { calls.push(dark); return Promise.resolve() }
  })
  const { bindings: { updateSystemBarsStyle: update } } = mountComposable(() => useAppTheme({ store: { state: { settings: { profileSettingsState: {} } }, getters } }))
  update()
  theme = { '--bg-color': '#111111', '--card-bg-color': '#f1f1f1' }
  getters.getBaseTheme = 'dark'
  update()
  // An almost transparent header looks like the page.
  theme = { '--bg-color': '#111111', '--card-bg-color': '#ffffff10' }
  update()
  assert.deepEqual(calls, [{ onPage: true, onHeader: false }, { onPage: false, onHeader: true }, { onPage: false, onHeader: false }])
  assert.deepEqual(backgrounds, [['#f1f1f1', true], ['#111111', false], ['#111111', false]])
})

test('native inset colors expand short hex and skip platforms without AndroidUi', async () => {
  const calls = []
  let platform = 'android'
  const setSystemBarsBackground = options => { calls.push([options.color, options.followSystem]); return Promise.resolve() }
  const { setAndroidSystemBarsBackground: update } = await loadModule('src/renderer/helpers/androidUi.js', {
    process: { env: { IS_CAPACITOR: true, IS_ANDROID: true } },
    Capacitor: { getPlatform: () => platform },
    registerPluginOnce: () => ({ setSystemBarsBackground })
  })
  await update('#000', false)
  await update('#f1f1f1', true)
  platform = 'ios'
  await update('#fff')
  assert.deepEqual(calls, [['#000000', false], ['#f1f1f1', true]])
})
