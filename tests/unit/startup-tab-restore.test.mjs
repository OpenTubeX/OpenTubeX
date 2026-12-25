import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import { computed } from 'vue'

test('mobile startup waits for saved settings before restoring tabs', async () => {
  const app = await readFile(new URL('../../src/renderer/App.vue', import.meta.url), 'utf8')
  const start = app.indexOf('  let tabsReady = Promise.resolve()')
  const initialization = app.slice(start, app.indexOf('  const customThemesReady =', start))
  let finishSettings
  const settingsReady = new Promise(resolve => { finishSettings = resolve })
  let restored = false
  const connectivityChoices = []
  const { tabsReady } = vm.runInNewContext(`${initialization}; ({ tabsReady })`, {
    isElectron: false,
    isCapacitor: true,
    isAndroid: true,
    handleRestoredAndroidAppData: async () => {},
    enableCapacitorIntegrations: async () => () => {},
    DBProfileHandlers: {},
    DBSettingHandlers: {},
    pageSwipe: { value: null },
    organizerSwipeActive: { value: false },
    computed,
    supportsYtDlp: true,
    route: {},
    ytDlp: { addYtDlpBinaryUpdatedListener: () => {} },
    invalidateAllYtDlpPlaybackSources: () => {},
    store: {
      dispatch: () => settingsReady,
      getters: { getInternetConnectivityChecks: false },
      watch(getter, callback) { callback(getter()); return () => {} },
    },
    initializeNetworkRecovery: () => ({ setInternetChecksEnabled: value => connectivityChoices.push(value) }),
    initializeCapacitorYtDlp: () => {},
    initializeCapacitorTabPreviews: () => {},
    initializeCapacitorTabAvatars: () => {},
    capacitorTabService: { initialize: async () => { restored = true } },
    getWebViewHeapStatistics: () => null,
  })
  await Promise.resolve()
  assert.equal(restored, false)
  assert.deepEqual(connectivityChoices, [])
  finishSettings({})
  await tabsReady
  assert.equal(restored, true)
  assert.deepEqual(connectivityChoices, [false])
})
