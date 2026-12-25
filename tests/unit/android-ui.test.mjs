import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModule } from '../helpers/load-module.mjs'

const loadAndroidUi = ({ AndroidUi, ...stand }) => loadModule('src/renderer/helpers/androidUi.js', {
  process: { env: { IS_ANDROID: true } },
  registerPluginOnce: () => AndroidUi,
  ...stand,
})

test('Android fullscreen observes display rotation without subscribing to the physical sensor', async () => {
  let emit
  let removed = false
  const ScreenOrientation = {
    addListener: async (event, callback) => {
      assert.equal(event, 'screenOrientationChange')
      emit = callback
      return { remove: async () => { removed = true } }
    },
  }
  const { observeAndroidDisplayRotation } = await loadAndroidUi({ AndroidUi: { addListener: () => assert.fail('Physical sensing bypasses the system rotation lock') }, ScreenOrientation })
  const received = []
  const stop = observeAndroidDisplayRotation(landscape => received.push(landscape))
  await new Promise(resolve => setImmediate(resolve))
  emit({ type: 'landscape-primary' })
  emit({ type: 'portrait-primary' })
  assert.deepEqual(received, [true, false])
  stop()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(removed, true)
})

test('Android physical rotation sensing starts only for explicit subscribers and stops after the last one', async () => {
  const calls = []
  let emit
  const AndroidUi = {
    addListener: async (event, callback) => {
      assert.equal(event, 'deviceRotationChange')
      emit = callback
      return { remove: async () => { calls.push('remove') } }
    },
    setDeviceRotationEnabled: async ({ enabled }) => { calls.push(enabled) },
  }
  const { observeAndroidDeviceRotation } = await loadAndroidUi({ AndroidUi, ScreenOrientation: {} })
  const received = []
  assert.deepEqual(calls, [])
  const stop = observeAndroidDeviceRotation(landscape => received.push(landscape))
  const stopSecond = observeAndroidDeviceRotation(() => {})
  await new Promise(resolve => setImmediate(resolve))
  emit({ landscape: true })
  emit({ landscape: false })
  assert.deepEqual(received, [true, false])
  assert.deepEqual(calls, [true])
  stop()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls, [true])
  stopSecond()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls, [true, false, 'remove'])
})

test('Android cleans up a failed sensor enable so a later subscriber can retry', async () => {
  const calls = []
  let failEnable = true
  const AndroidUi = {
    addListener: async () => {
      calls.push('subscribe')
      return { remove: async () => { calls.push('remove') } }
    },
    setDeviceRotationEnabled: async ({ enabled }) => {
      calls.push(enabled)
      if (enabled && failEnable) throw new Error('Native enable failed')
    },
  }
  const warnings = []
  const { observeAndroidDeviceRotation } = await loadAndroidUi({ AndroidUi, ScreenOrientation: {}, console: { warn: (...args) => warnings.push(args) } })
  const stop = observeAndroidDeviceRotation(() => {})
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(warnings.length, 1)
  assert.deepEqual(calls, ['subscribe', true, 'remove'])
  failEnable = false
  const stopSecond = observeAndroidDeviceRotation(() => {})
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls, ['subscribe', true, 'remove', 'subscribe', true])
  stop()
  stopSecond()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls.slice(-2), [false, 'remove'])
})
