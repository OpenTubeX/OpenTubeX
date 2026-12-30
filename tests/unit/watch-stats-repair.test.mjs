import assert from 'node:assert/strict'
import test from 'node:test'
import { decryptSyncDocument, encryptSyncDocument, syncCollectionContext } from '../../src/renderer/helpers/sync-server-privacy.js'
import { loadModule } from '../helpers/load-module.mjs'
import { loadSyncStore } from '../helpers/sync-server.mjs'

const helpers = await loadModule('src/renderer/helpers/sync-watch-stats.js')

async function fixture({ sourceChanged = false, localChanged = false, importedMeanwhile = false, conflict = false, uploadFails = false, nested = false, rootChanged = false, resetChanged = false, snapshotSavedElsewhere = null, accountReplaced = false } = {}) {
  const key = Buffer.alloc(32, 1).toString('base64')
  const salt = Buffer.alloc(16, 2).toString('base64')
  const settings = {
    syncServerEnabled: true,
    syncServerToken: 'token',
    syncServerUrl: 'https://sync.example',
    syncServerUsername: 'test',
    syncServerDeviceId: 'pixel',
    syncServerDeviceName: 'Pixel',
    syncServerPrivacyMode: 'enhanced',
    syncServerPrivacyKey: key,
    syncServerPrivacySalt: salt,
    syncServerSyncWatchStats: true,
    syncServerWatchStatsReset: null,
    syncServerSnapshot: '{}'
  }
  const localDays = { '2026-10-02': 120 }
  const source = { deviceId: 'old', deviceName: 'Pixel', platform: 'android', days: { '2026-10-01': 60, '2026-10-02': 100 } }
  let remote = [source, { deviceId: 'pixel', days: localDays, platform: 'android' }]
  if (nested) {
    remote[1] = {
      deviceId: 'root',
      days: { '2026-10-03': 100 },
      replacedDevices: [
        { ...remote[1], overlap: 'sum', replacedAt: 100 },
      ]
    }
  }
  const currentDays = helpers.watchStatsDeviceDays(remote[1], 'pixel', localDays)
  const replacedDevices = structuredClone(remote[1].replacedDevices ?? [])
  if (rootChanged) remote[1].days['2026-10-03'] = 1000
  if (resetChanged) remote[1].reset = { at: 200, generation: 1, origin: 'root', baselines: { root: { '2026-10-03': 100 }, pixel: {} } }
  let visible = remote
  let revision = 1
  let puts = 0
  const snapshot = structuredClone(source)
  if (sourceChanged) remote[0].days['2026-10-01'] = 70
  const records = [{ date: '2026-10-02', seconds: localChanged ? 130 : 120 }]
  if (importedMeanwhile) {
    // The old device counts it, so only the saved time changed.
    records[0].seconds += 30
    records[0].imports = [{ id: 'import', devices: [{ id: 'old', resetId: null, seconds: 100 }], added: 30, channels: {} }]
  }
  class Client {
    constructor(url, token) { this.token = token }

    async getEncryptedSyncCollection(collection) {
      assert.equal(collection, 'watchStats')
      return { revision, payload: await encryptSyncDocument(remote, key, salt, syncCollectionContext(collection)) }
    }

    async putEncryptedSyncCollection(collection, expectedRevision, payload) {
      assert.equal(collection, 'watchStats')
      assert.equal(expectedRevision, revision)
      puts++
      if (uploadFails) throw new Error('Upload failed')
      if (conflict && puts === 1) {
        remote = [...remote, { deviceId: 'tablet', days: { '2026-10-02': 20 } }]
        revision++
        throw Object.assign(new Error('Conflict'), { status: 409 })
      }
      remote = await decryptSyncDocument(payload, key, syncCollectionContext(collection))
      return { revision: ++revision }
    }
  }
  const { default: { actions } } = await loadSyncStore({
    DBSettingHandlers: {
      // Another window may have replaced the account.
      findValue: async id => id === 'syncServerToken' && accountReplaced ? 'other-token' : settings[id],
    },
    DBWatchStatsHandlers: { find: async () => records },
    SyncServerClient: Client,
    // Another window's last sync reaches this one only through the catch-up.
    catchUpSyncServerSnapshot: async () => {
      if (snapshotSavedElsewhere !== null) settings.syncServerSnapshot = snapshotSavedElsewhere
    },
    i18n: { global: { t: key => key } },
  }, { reuse: true })
  const context = {
    rootState: { settings },
    rootGetters: {},
    commit(name, value) {
      if (name === 'setSyncedWatchStats') visible = value
    },
    dispatch: async (name, value) => {
      assert.equal(name, 'updateSyncServerSnapshot')
      settings.syncServerSnapshot = value
    }
  }
  return {
    run: overlap => actions.replaceSyncWatchStatsDevice(context, { source: snapshot, overlap, localDays, currentDays, replacedDevices, localReset: null }),
    remote: () => remote,
    visible: () => visible,
    puts: () => puts,
    settings
  }
}

test('replacement saves encrypted histories and restores the repaired snapshot after restart', async () => {
  const f = await fixture()
  await f.run('max')
  assert.equal(f.remote().length, 1)
  assert.deepEqual(f.visible(), f.remote())
  assert.deepEqual(JSON.parse(f.settings.syncServerSnapshot).watchStats, f.remote())
  assert.deepEqual(helpers.watchSecondsForDevice({ '2026-10-02': 120 }, f.remote(), 'pixel', 'all'), {
    '2026-10-01': 60, '2026-10-02': 120,
  })
  await assert.rejects(f.run('sum'), /Replacement changed/)
  assert.equal(f.puts(), 1)
})

test('replacement keeps the baselines another window saved meanwhile', async () => {
  const savedElsewhere = { subscriptions: ['UC-kept'], pendingWrites: { history: { revision: 3, writes: [{ id: 'lost-upload-0001', baseline: {} }] } } }
  const f = await fixture({ snapshotSavedElsewhere: JSON.stringify(savedElsewhere) })
  await f.run('max')
  const { watchStats, ...rest } = JSON.parse(f.settings.syncServerSnapshot)
  assert.deepEqual(rest, savedElsewhere)
  assert.deepEqual(watchStats, f.remote())
})

test('a replacement the server saved finishes when another window replaced the account meanwhile', async () => {
  const f = await fixture({ accountReplaced: true })
  const shown = f.visible()
  // The view of the account it replaced is gone, so the caller leaves the new one alone.
  assert.equal(await f.run('max'), 'saved')
  assert.equal(f.remote().length, 1)
  assert.equal(f.visible(), shown)
  assert.equal(f.settings.syncServerSnapshot, '{}')
})

test('revision conflicts preserve concurrent changes to other devices', async () => {
  const f = await fixture({ conflict: true })
  await f.run('sum')
  assert.equal(f.puts(), 2)
  assert.equal(f.remote().length, 2)
  assert.equal(f.remote()[1].deviceId, 'tablet')
  assert.deepEqual(helpers.watchSecondsForDevice({ '2026-10-02': 120 }, f.remote(), 'pixel', 'all'), {
    '2026-10-01': 60, '2026-10-02': 240,
  })
})

for (const change of ['sourceChanged', 'localChanged', 'importedMeanwhile']) {
  test(`replacement refuses a stale preview after ${change}`, async () => {
    const f = await fixture({ [change]: true })
    await assert.rejects(f.run('max'), /Replacement changed/)
    assert.equal(f.puts(), 0)
    assert.equal(f.remote().length, 2)
  })
}

test('failed uploads leave both histories and the saved snapshot intact', async () => {
  const f = await fixture({ uploadFails: true })
  await assert.rejects(f.run('max'), /Upload failed/)
  assert.equal(f.remote().length, 2)
  assert.equal(f.settings.syncServerSnapshot, '{}')
})

for (const change of ['rootChanged', 'resetChanged']) {
  test(`replacement refuses a nested preview after ${change}`, async () => {
    const f = await fixture({ nested: true, [change]: true })
    await assert.rejects(f.run('max'), /Replacement changed/)
    assert.equal(f.puts(), 0)
    assert.equal(f.remote().length, 2)
  })
}
