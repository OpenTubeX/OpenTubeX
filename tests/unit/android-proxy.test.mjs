import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModule } from '../helpers/load-module.mjs'

async function fixture(configure, { failWrite = false, persisted = null, permission = async () => {} } = {}) {
  const writes = []
  const errors = []
  const { default: { actions }, defaultUpdaterId } = await loadModule('src/renderer/store/modules/settings.js', {
    process: { env: { IS_CAPACITOR: true } },
    configureAndroidProxy: configure,
    ensureAndroidLocalNetworkAccess: permission,
    readAndroidProxySettings: async () => persisted,
    DBSettingHandlers: {
      upsert: async (key, value) => {
        if (failWrite) throw new Error('Renderer database is full')
        writes.push([key, value])
      }
    },
    showToast: toast => errors.push(toast),
  })
  const state = { useProxy: false, proxyHostname: 'old', proxyPort: '9050', proxyProtocol: 'socks5' }
  // A mutation sets the setting that it is named after.
  const commit = (name, value) => { state[name[3].toLowerCase() + name.slice(4)] = value }
  return {
    writes,
    errors,
    state,
    wait: () => actions.waitForAndroidProxySettings(),
    restore: () => actions.loadAndroidProxySettings({ commit }),
    update: (key, value) => actions[defaultUpdaterId(key)]({ state, commit }, value),
  }
}

test('Android proxy edits apply natively before saving and serialize across fields', async () => {
  let release
  const gate = new Promise(resolve => { release = resolve })
  const applied = []
  const settings = await fixture(async value => { applied.push(value); await gate })
  const enable = settings.update('useProxy', true)
  const host = settings.update('proxyHostname', 'new')
  const port = settings.update('proxyPort', '1080')
  let appliedAll = false
  const ready = settings.wait().then(() => { appliedAll = true })
  await Promise.resolve()
  assert.equal(applied.length, 1)
  assert.equal(applied[0].useProxy, true)
  assert.deepEqual(settings.writes, [])
  assert.equal(appliedAll, false)
  release()
  await Promise.all([enable, host, port, ready])
  assert.equal(appliedAll, true)
  assert.equal(applied[1].useProxy, true)
  assert.equal(applied[2].proxyHostname, 'new')
  assert.equal(applied[2].proxyPort, '1080')
  assert.equal(settings.state.proxyHostname, 'new')
  assert.equal(settings.state.useProxy, true)
})

test('a failed renderer database write cannot hide an enabled native proxy', async () => {
  const settings = await fixture(async () => {}, { failWrite: true })
  await settings.update('useProxy', true)
  assert.equal(settings.state.useProxy, true)
  assert.equal(settings.errors.length, 1)
})

test('denied LAN access keeps proxy edits visible and subsequent edits use the saved host', async () => {
  const applied = []
  const settings = await fixture(async value => { applied.push(value) }, {
    permission: async () => { throw Object.assign(new Error('Translated permission denial'), { code: 'LOCAL_ACCESS_DENIED' }) },
  })
  await settings.update('useProxy', true)
  await settings.update('proxyHostname', '192.168.1.2')
  await settings.update('proxyPort', '1080')
  assert.equal(settings.errors.length, 3)
  assert.ok(settings.errors.every(error => error.message === 'Translated permission denial'))
  assert.equal(settings.state.useProxy, true)
  assert.equal(settings.state.proxyHostname, '192.168.1.2')
  assert.equal(applied[2].proxyHostname, '192.168.1.2')
  assert.deepEqual(settings.writes, [['useProxy', true], ['proxyHostname', '192.168.1.2'], ['proxyPort', '1080']])
})

test('startup reads the native persisted proxy instead of applying stale renderer settings', async () => {
  let configured = false
  const persisted = { useProxy: true, proxyProtocol: 'socks5', proxyHostname: 'proxy.example', proxyPort: '1080', proxyUsername: '', proxyPassword: '' }
  const settings = await fixture(async () => { configured = true }, { persisted })
  await settings.restore()
  assert.equal(settings.state.useProxy, true)
  assert.equal(settings.state.proxyHostname, 'proxy.example')
  assert.equal(configured, false)
})

test('failed native proxy changes are reported and a subsequent edit can recover', async () => {
  let failed = false
  const settings = await fixture(async () => {
    if (!failed) { failed = true; throw new Error('Native failure') }
  })
  await settings.update('useProxy', true)
  assert.deepEqual(settings.writes, [])
  assert.equal(settings.state.useProxy, false)
  assert.equal(settings.errors.length, 1)
  await settings.update('useProxy', true)
  assert.equal(settings.state.useProxy, true)
})
