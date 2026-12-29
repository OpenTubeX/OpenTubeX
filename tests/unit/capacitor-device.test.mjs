import assert from 'node:assert/strict'
import test from 'node:test'

import { loadModule } from '../helpers/load-module.mjs'

async function loadDeviceInfo(platform, info, getArchitecture) {
  const { getCapacitorDeviceInfo } = await loadModule('src/renderer/helpers/capacitorDevice.js', {
    Capacitor: { getPlatform: () => platform },
    Device: { getInfo: async () => info },
    getAndroidDeviceArchitecture: getArchitecture,
  })
  return getCapacitorDeviceInfo
}

test('combines Capacitor device details with our Android architecture', async () => {
  let architectureRequests = 0
  const getInfo = await loadDeviceInfo('android', {
    name: '  My Pixel  ', model: 'Pixel 9', platform: 'android', osVersion: '16',
  }, async () => {
    architectureRequests++
    return { architecture: 'arm64-v8a' }
  })

  assert.deepEqual(await getInfo(), {
    name: 'My Pixel', platform: 'android', architecture: 'arm64-v8a', release: '16',
  })
  assert.equal(architectureRequests, 1)
})

test('falls back to the device model for a missing name', async () => {
  const getInfo = await loadDeviceInfo('android', {
    name: undefined, model: 'Pixel 9', platform: 'android', osVersion: '16',
  }, async () => ({ architecture: '' }))

  assert.equal((await getInfo()).name, 'Pixel 9')
})
