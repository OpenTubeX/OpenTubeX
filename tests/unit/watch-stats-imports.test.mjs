import assert from 'node:assert/strict'
import test from 'node:test'
import { loadDatastoreHandlers } from '../helpers/datastore-handlers.mjs'
import { loadModule } from '../helpers/load-module.mjs'

const CHANNEL = { id: 'UC0000000000000000000001', name: 'Sample channel', videoId: 'sample00001' }

/** Devices with their own libraries that sync through one account. */
function createAccount(t) {
  let remote = []
  const client = {
    getWatchStats: async () => structuredClone(remote),
    putWatchStats: async devices => { remote = structuredClone(devices) },
  }
  const connect = async deviceId => {
    const { WatchStats } = await loadDatastoreHandlers(t)
    const stand = { DBWatchStatsHandlers: WatchStats, getCurrentSyncServerDeviceInfo: async () => ({ platform: 'android' }) }
    const { syncWatchStats } = await loadModule('src/renderer/helpers/sync-watch-stats.js', stand)
    const { default: module } = await loadModule('src/renderer/store/modules/watch-stats.js', { ...stand, getDataScope: () => null })
    const helpers = await loadModule('src/renderer/helpers/sync-watch-stats.js')
    const settings = { syncServerDeviceId: deviceId, syncServerDeviceName: deviceId }
    const state = structuredClone(module.state)
    const getters = {
      getSyncServerEnabled: true,
      getSyncServerToken: 'token',
      getSyncServerPrivacyMode: 'enhanced',
      getSyncServerWatchStatsSupported: true,
      getSyncServerSyncWatchStats: true,
    }
    for (const name of ['getSyncedWatchStats', 'getSyncedWatchStatsImports', 'getWatchSecondsByDate', 'getWatchChannelsByDate']) {
      Object.defineProperty(getters, name, { get: () => module.getters[name](state, getters, { settings }) })
    }
    const refresh = async () => module.mutations.setWatchStats(state, await WatchStats.find())
    return {
      watch: (date, seconds, channel = CHANNEL) => WatchStats.addWatchTime(date, seconds, channel),
      reset: () => WatchStats.deleteAll(),
      backup: async () => structuredClone({ records: await WatchStats.find(), adjustment: null, deviceId }),
      restore: backup => WatchStats.mergeBackup(backup),
      saved: () => WatchStats.find(),
      sync: () => syncWatchStats(client, { state: { settings }, commit: (name, value) => module.mutations[name](state, value) }),
      disconnect: () => module.mutations.setSyncedWatchStats(state, []),
      async total(devices = 'all') {
        await refresh()
        return helpers.watchSecondsForDevice(getters.getWatchSecondsByDate, state.syncedWatchStats, deviceId, devices)
      },
      async channelSeconds() {
        await refresh()
        const days = helpers.watchChannelsForDevice(getters.getWatchChannelsByDate, state.syncedWatchStats, deviceId, 'all')
        return Object.fromEntries(Object.entries(days).map(([date, channels]) => [date, Object.fromEntries(channels.map(({ id, seconds }) => [id, seconds]))]))
      },
    }
  }
  return Object.assign(connect, {
    /** Changes the synced statistics like another device does. */
    edit(change) { remote = JSON.parse(JSON.stringify(change(remote))) },
  })
}

test('watch time from the backup of a synced device counts once', async t => {
  const connect = createAccount(t)
  const old = await connect('old')
  await old.watch('2026-05-01', 3600.25)
  await old.watch('2026-05-02', 1800.5)
  await old.sync()

  const current = await connect('current')
  await current.watch('2026-05-02', 60)
  await current.restore(await old.backup())
  // Both go on after the backup, also on its day.
  await old.watch('2026-05-02', 100)
  await old.sync()
  await current.watch('2026-05-02', 30)
  await current.watch('2026-05-03', 5)
  await current.sync()

  const total = { '2026-05-01': 3600.25, '2026-05-02': 1990.5, '2026-05-03': 5 }
  assert.deepEqual(await current.total(), total)
  assert.deepEqual(await current.channelSeconds(), Object.fromEntries(Object.entries(total).map(([date, seconds]) => [date, { [CHANNEL.id]: seconds }])))
  assert.deepEqual(await current.total('local'), { '2026-05-02': 90, '2026-05-03': 5 })
  await old.sync()
  assert.deepEqual(await old.total(), total)

  // Importing it again after the sync, or moving on to a third device, changes nothing.
  await current.restore(await old.backup())
  await current.sync()
  assert.deepEqual(await current.total(), total)
  const next = await connect('next')
  await next.restore(await current.backup())
  await next.sync()
  assert.deepEqual(await next.total(), total)
})

test('imported watch time stays when no synced device counts it', async t => {
  const connect = createAccount(t)
  const old = await connect('old')
  await old.watch('2026-05-01', 3600)
  await old.watch('2026-05-02', 1800)
  const current = await connect('current')
  await current.restore(await old.backup())
  const other = await connect('other')
  await other.watch('2026-05-01', 700)
  await other.watch('2026-05-02', 9000)
  await other.sync()
  await current.sync()
  assert.deepEqual(await current.total(), { '2026-05-01': 4300, '2026-05-02': 10800 })

  // The old device joins later, and then leaves the account with its time.
  await old.sync()
  await current.sync()
  assert.deepEqual(await current.total(), { '2026-05-01': 4300, '2026-05-02': 10800 })
  current.disconnect()
  assert.deepEqual(await current.total(), { '2026-05-01': 3600, '2026-05-02': 1800 })

  // Its reset starts a new count, which the imported time is not part of.
  await old.reset()
  await old.watch('2026-05-03', 10)
  await old.sync()
  await current.sync()
  assert.deepEqual(await current.total(), { '2026-05-01': 4300, '2026-05-02': 10800, '2026-05-03': 10 })
})

test('a backup is recognized while its device goes on watching on the only day it holds', async t => {
  const connect = createAccount(t)
  const old = await connect('old')
  await old.watch('2026-05-01', 100)
  await old.sync()
  const current = await connect('current')
  await current.restore(await old.backup())
  await current.sync()
  assert.deepEqual(await current.total(), { '2026-05-01': 100 })
  const other = { ...CHANNEL, id: 'UC0000000000000000000002' }
  await old.watch('2026-05-01', 100, other)
  await old.sync()
  await current.sync()
  assert.deepEqual(await current.total(), { '2026-05-01': 200 })
  assert.deepEqual(await current.channelSeconds(), { '2026-05-01': { [CHANNEL.id]: 100, [other.id]: 100 } })
})

test('a backup without its device is recognized by the days it has in common with a synced one', async t => {
  const connect = createAccount(t)
  const old = await connect('old')
  await old.watch('2026-05-01', 100.5)
  await old.watch('2026-05-02', 50)
  await old.sync()
  const { deviceId, ...backup } = await old.backup()
  await old.watch('2026-05-02', 20)
  await old.sync()
  const current = await connect('current')
  await current.restore(backup)
  await current.sync()
  assert.deepEqual(await current.total(), { '2026-05-01': 100.5, '2026-05-02': 70 })
})

test('imported watch time counts when a reset of the group that replaced its device cleared it there', async t => {
  const connect = createAccount(t)
  const old = await connect('old')
  await old.watch('2026-05-01', 100)
  await old.watch('2026-05-02', 50)
  await old.sync()
  const { replaceWatchStatsDevice, createWatchStatsReset } = await loadModule('src/renderer/helpers/sync-watch-stats.js')
  const group = await connect('group')
  await group.sync()
  connect.edit(devices => {
    const replaced = replaceWatchStatsDevice(devices, 'group', 'old', 'max', 1)
    const reset = createWatchStatsReset(replaced, 'group', 2)
    return replaced.map(device => device.deviceId === 'group' ? { ...device, days: {}, reset } : device)
  })
  const current = await connect('current')
  await current.restore(await old.backup())
  await current.sync()
  assert.deepEqual(await current.total(), { '2026-05-01': 100, '2026-05-02': 50 })
})

test('malformed import notes of a backup are ignored', async t => {
  const device = await createAccount(t)('current')
  await device.restore({ records: [{ date: '2026-05-01', seconds: 60, imports: [null, { id: 1 }, { id: 'a', seconds: -1, added: 5 }] }], adjustment: null })
  const [{ imports }] = await device.saved()
  assert.deepEqual(imports.map(({ seconds, added }) => [seconds, added]), [[60, 60]])
})
