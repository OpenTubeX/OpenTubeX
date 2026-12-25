import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { setUpApp } from '../helpers/app.mjs'

test('mobile startup waits for saved settings before restoring tabs', async () => {
  let finishSettings
  const settingsReady = new Promise(resolve => { finishSettings = resolve })
  let restored = false
  const connectivityChoices = []
  let mounted
  await setUpApp({
    process: { env: { IS_CAPACITOR: true, IS_ANDROID: true } },
    onMounted: callback => { mounted ??= callback },
    store: {
      dispatch: action => action === 'grabUserSettings' ? settingsReady : new Promise(() => {}),
      getters: { getInternetConnectivityChecks: false },
      watch(getter, callback) { callback(getter()); return () => {} },
    },
    initializeNetworkRecovery: () => ({ setInternetChecksEnabled: value => connectivityChoices.push(value) }),
    initializeCapacitorTabService: () => ({ initialize: async () => { restored = true } }),
    getWebViewHeapStatistics: () => null,
    loadCustomThemes: async () => [],
  })
  mounted()
  await setImmediate()
  assert.equal(restored, false)
  assert.deepEqual(connectivityChoices, [])
  finishSettings({})
  await setImmediate()
  assert.equal(restored, true)
  assert.deepEqual(connectivityChoices, [false])
})
