import assert from 'node:assert/strict'
import test from 'node:test'
import { classifyRequestFailure } from '../../src/renderer/helpers/api/requestDiagnostics.js'
import { loadModule } from '../helpers/load-module.mjs'

async function fixture (native, message = 'Nearby devices permission was denied', hiddenRenderer = false) {
  const { ensureAndroidLocalNetworkAccess } = await loadModule('src/renderer/helpers/androidLocalNetwork.js', {
    process: { env: { IS_CAPACITOR: true, IS_ANDROID: true } },
    registerPluginOnce: () => native,
    isAndroidBackgroundRenderer: hiddenRenderer,
  }, { modules: { 'src/renderer/i18n/index.js': { default: { global: { t: () => message } } } } })
  return ensureAndroidLocalNetworkAccess
}

test('LAN requests share a permission prompt and resume only after a grant', async () => {
  let finish
  let prompts = 0
  const permission = new Promise(resolve => { finish = resolve })
  const access = await fixture({
    checkAccess: async () => ({ required: true }),
    requestPermissions: () => { prompts++; return permission },
  })
  let completed = false
  const requests = Promise.all([access(), access({ url: 'http://192.168.1.2' }), access({ requestPermission: false })])
    .then(() => { completed = true })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(prompts, 1)
  assert.equal(completed, false)
  finish({ localNetwork: 'granted' })
  await requests
  assert.equal(completed, true)
})

test('the renderer that syncs while the app is closed rejects LAN requests instead of prompting', async () => {
  let prompts = 0
  const access = await fixture({
    checkAccess: async () => ({ required: true }),
    requestPermissions: async () => { prompts++; return { localNetwork: 'granted' } },
  }, undefined, true)
  // Without an activity, a permission request would crash the app's process.
  await assert.rejects(access({ url: 'http://192.168.1.2' }), error => error.code === 'LOCAL_ACCESS_DENIED')
  assert.equal(prompts, 0)
})

test('denying LAN permission rejects the request and a later request can recover', async () => {
  let permission = 'denied'
  const access = await fixture({
    checkAccess: async () => ({ required: true }),
    requestPermissions: async () => ({ localNetwork: permission }),
  })
  await assert.rejects(access(), error => {
    assert.match(error.message, /Nearby devices permission was denied/)
    assert.equal(classifyRequestFailure(error), 'api', 'Permission denial must not enter network recovery or prompt again automatically')
    return true
  })
  permission = 'granted'
  await access()
})

test('localized permission denials never enter network recovery', async () => {
  const access = await fixture({
    checkAccess: async () => ({ required: true }),
    requestPermissions: async () => ({ localNetwork: 'denied' }),
  }, 'Local network permission was denied')
  await assert.rejects(access(), error => {
    assert.equal(error.code, 'LOCAL_ACCESS_DENIED')
    assert.equal(error.message, 'Local network permission was denied')
    assert.equal(classifyRequestFailure(error), 'api')
    return true
  })
})

test('public networking skips the permission prompt', async () => {
  const received = []
  const access = await fixture({
    // Android 17 without the permission: only a check with a host can answer "not required"
    checkAccess: async options => { received.push(options); return { required: options.url === undefined } },
    requestPermissions: () => { assert.fail('No permission prompt is needed') },
  })
  await access({ url: 'https://www.youtube.com' })
  await access({ url: 'https://www.youtube.com/feed' })
  assert.deepEqual(received.map(options => options.url), [undefined, 'https://www.youtube.com', 'https://www.youtube.com/feed'])
})

test('older Android versions ask the bridge once for all requests', async () => {
  let checks = 0
  const access = await fixture({
    checkAccess: async () => { checks++; return { required: false } },
    requestPermissions: () => { assert.fail('No permission prompt is needed') },
  })
  await Promise.all([access({ url: 'https://www.youtube.com' }), access({ url: 'http://192.168.1.2' })])
  await access()
  assert.equal(checks, 1)
})

test('background permission checks do not open another system prompt after denial', async () => {
  const access = await fixture({
    checkAccess: async () => ({ required: true }),
    requestPermissions: () => assert.fail('Background retries must not request consent again'),
  })
  await assert.rejects(access({ requestPermission: false }), { code: 'LOCAL_ACCESS_DENIED' })
})

test('saving an enabled LAN proxy does not depend on access permission', async () => {
  const calls = []
  const { configureAndroidProxy } = await loadModule('src/renderer/helpers/androidProxy.js', {
    process: { env: { IS_CAPACITOR: true, IS_ANDROID: true } },
    registerPluginOnce: () => ({ configure: async options => { calls.push(['configure', options.enabled]) } }),
  })
  await configureAndroidProxy({ useProxy: true, proxyHostname: '192.168.1.2' })
  assert.deepEqual(calls, [['configure', true]])
})
