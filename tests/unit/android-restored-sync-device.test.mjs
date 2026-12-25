import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModule } from '../helpers/load-module.mjs'

const loadSyncServerActions = async stand => (await loadModule('src/renderer/store/modules/sync-server.js', stand, { shallow: true })).default.actions

async function check(native, saved) {
  const storage = new Map(saved === undefined ? [] : [['opentubex-installation-marker', saved]])
  const localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) }
  const { checkAndroidAppDataRestore } = await loadModule('src/renderer/helpers/androidStorage.js', {
    localStorage,
    AndroidStorage: { getInstallationMarker: async () => ({ marker: native }) },
  })
  return { storage, ...await checkAndroidAppDataRestore() }
}

test('app data restored from another installation is told apart from upgrades and normal launches', async () => {
  // A fresh install, or the first launch of the version that added markers
  const first = await check('this-install', undefined)
  assert.equal(first.restored, false)
  first.accept()
  assert.equal(first.storage.get('opentubex-installation-marker'), 'this-install')

  assert.equal((await check('this-install', 'this-install')).restored, false)
  // The WebView storage came with a backup or a device transfer
  const transferred = await check('new-install', 'old-install')
  assert.equal(transferred.restored, true)
  // Until the restored data is handled, the next launch checks again
  assert.equal(transferred.storage.get('opentubex-installation-marker'), 'old-install')
})

test('restored sync settings sign out and leave the old installation its device ID', async () => {
  const forgotten = []
  const { forgetRestoredSyncServerDevice } = await loadSyncServerActions({
    forgetSyncDeviceId: () => forgotten.push('legacy device ID'),
    SYNC_SERVER_RESTORED_DEVICE_MESSAGE: 'restored',
  })
  const run = async settings => {
    const calls = []
    await forgetRestoredSyncServerDevice({
      rootState: { settings },
      dispatch: async (action, value) => {
        calls.push(value === undefined ? action : [action, value])
        if (action === 'disconnectSyncServer') settings.syncServerToken = ''
      },
      commit: (mutation, value) => calls.push([mutation, value]),
    })
    return calls
  }

  assert.deepEqual(await run({ syncServerToken: 'token', syncServerDeviceId: 'old-device' }), [
    'disconnectSyncServer',
    ['updateSyncServerDeviceId', ''],
    ['updateSyncServerDeviceName', ''],
    ['setSyncServerError', 'restored'],
  ])
  assert.deepEqual(await run({ syncServerToken: '', syncServerDeviceId: '' }), [])
  assert.equal(forgotten.length, 2)

  // A token that could not be removed stays out of this session, and the restore is checked again next launch
  const settings = { syncServerToken: 'token', syncServerDeviceId: 'old-device' }
  const calls = []
  await assert.rejects(forgetRestoredSyncServerDevice({
    rootState: { settings },
    dispatch: async action => { calls.push(action) },
    commit: (mutation, value) => calls.push([mutation, value]),
  }), /Could not sign restored app data out of sync/)
  assert.deepEqual(calls, ['disconnectSyncServer', ['setSyncServerToken', '']])

  // So does one whose sign-out failed before it reached the token
  calls.length = 0
  await assert.rejects(forgetRestoredSyncServerDevice({
    rootState: { settings },
    dispatch: async action => {
      calls.push(action)
      throw new Error('stopping automatic sync failed')
    },
    commit: (mutation, value) => calls.push([mutation, value]),
  }), /stopping automatic sync failed/)
  assert.deepEqual(calls, ['disconnectSyncServer', ['setSyncServerToken', '']])
})

test('live sync waits for the restored-data sign-out before it uses the token', async () => {
  let releaseHold
  const hold = new Promise(resolve => { releaseHold = resolve })
  const tokens = []
  const { startSyncServerLive } = await loadSyncServerActions({
    whenSyncServerUnheld: () => hold,
    isSyncServerOffline: () => false,
    isAppHidden: () => false,
    process: { env: {} },
    SyncServerClient: class { constructor(_url, token) { tokens.push(token) } },
  })
  const settings = {
    syncServerEnabled: true,
    syncServerAutoSync: true,
    syncServerToken: 'restored-token',
    syncServerPrivacyKey: 'key',
  }
  const started = startSyncServerLive({ commit() {}, dispatch: async () => {}, rootState: { settings } })
  // The startup check signs the restored data out of sync meanwhile
  settings.syncServerToken = ''
  releaseHold()
  await started
  assert.deepEqual(tokens, [])
})
