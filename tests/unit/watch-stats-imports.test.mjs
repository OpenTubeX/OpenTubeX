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
    const settings = { syncServerDeviceId: deviceId, syncServerDeviceName: deviceId, syncServerWatchStatsReset: null }
    const state = structuredClone(module.state)
    const getters = {
      getSyncServerEnabled: true,
      getSyncServerToken: 'token',
      getSyncServerPrivacyMode: 'enhanced',
      getSyncServerWatchStatsSupported: true,
      getSyncServerSyncWatchStats: true,
    }
    for (const name of ['getActiveWatchStatsReset', 'getSyncedWatchStats', 'getSyncedWatchStatsImports', 'getWatchSecondsByDate', 'getWatchChannelsByDate', 'getWatchSecondsAfterReplacing']) {
      Object.defineProperty(getters, name, { get: () => module.getters[name](state, getters, { settings }, {}) })
    }
    const refresh = async () => module.mutations.setWatchStats(state, await WatchStats.find())
    return {
      watch: (date, seconds, channel = CHANNEL) => WatchStats.addWatchTime(date, seconds, channel),
      async reset() {
        settings.syncServerWatchStatsReset = JSON.parse(JSON.stringify(helpers.createWatchStatsReset(state.syncedWatchStats, deviceId, 1)))
        await WatchStats.deleteAll()
      },
      backup: async () => structuredClone({
        records: await WatchStats.find(), adjustment: null, device: { id: deviceId, resetId: settings.syncServerWatchStatsReset?.id ?? null },
      }),
      adjust: speed => WatchStats.adjustHistoricalWatchTime(speed),
      async afterReplacing(id, overlap) {
        await refresh()
        return getters.getWatchSecondsAfterReplacing(id, overlap)
      },
      restore: backup => WatchStats.mergeBackup(backup),
      saved: () => WatchStats.find(),
      sync: () => syncWatchStats(client, { state: { settings }, commit: (name, value) => module.mutations[name](state, value) }),
      disconnect: () => module.mutations.setSyncedWatchStats(state, []),
      async total(devices = 'all') {
        await refresh()
        return helpers.watchSecondsForDevice(getters.getWatchSecondsByDate, state.syncedWatchStats, deviceId, devices, settings.syncServerWatchStatsReset)
      },
      async channelSeconds() {
        await refresh()
        const days = helpers.watchChannelsForDevice(getters.getWatchChannelsByDate, state.syncedWatchStats, deviceId, 'all', settings.syncServerWatchStatsReset)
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
  const { device, ...backup } = await old.backup()
  await old.watch('2026-05-02', 20)
  await old.sync()
  const current = await connect('current')
  await current.restore(backup)
  await current.sync()
  assert.deepEqual(await current.total(), { '2026-05-01': 100.5, '2026-05-02': 70 })
  const next = await connect('next')
  await next.restore(await current.backup())
  await next.sync()
  assert.deepEqual(await next.total(), { '2026-05-01': 100.5, '2026-05-02': 70 })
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
  await device.restore({ records: [{ date: '2026-05-01', seconds: 60, imports: [null, { id: 1 }, { id: 'a', added: '5' }] }], adjustment: null, device: { id: 1 } })
  const [{ imports }] = await device.saved()
  assert.deepEqual(imports.map(({ added }) => added), [60])
})

test('a device that passes on time of one that never synced counts it for that one', async t => {
  const connect = createAccount(t)
  const offline = await connect('offline')
  await offline.watch('2026-05-01', 100)
  const old = await connect('old')
  await old.restore(await offline.backup())
  await old.watch('2026-05-01', 50)
  await old.sync()
  const current = await connect('current')
  await current.restore(await old.backup())
  await current.sync()
  assert.deepEqual(await current.total(), { '2026-05-01': 150 })
  // Once it syncs, both leave its time to it.
  await offline.sync()
  await old.sync()
  await current.sync()
  assert.deepEqual(await current.total(), { '2026-05-01': 150 })
})

test('time that a device watched after its reset does not replace imported time from before', async t => {
  const connect = createAccount(t)
  const old = await connect('old')
  await old.watch('2026-05-01', 100)
  await old.sync()
  const current = await connect('current')
  await current.restore(await old.backup())
  await old.reset()
  await old.watch('2026-05-01', 50)
  await old.sync()
  await current.sync()
  assert.deepEqual(await current.total(), { '2026-05-01': 150 })
})

test('two backups of a device share the time that it synced', async t => {
  const connect = createAccount(t)
  const old = await connect('old')
  await old.watch('2026-05-01', 100)
  await old.sync()
  const current = await connect('current')
  await current.restore(await old.backup())
  await old.watch('2026-05-01', 50)
  await current.restore(await old.backup())
  await current.sync()
  assert.deepEqual(await current.total(), { '2026-05-01': 150 })
  await old.sync()
  await current.sync()
  assert.deepEqual(await current.total(), { '2026-05-01': 150 })
})

test('imported time counts after a reset of a group that added up its device', async t => {
  const connect = createAccount(t)
  const old = await connect('old')
  await old.watch('2026-05-01', 100)
  await old.sync()
  const current = await connect('current')
  await current.sync()
  const { replaceWatchStatsDevice } = await loadModule('src/renderer/helpers/sync-watch-stats.js')
  connect.edit(devices => replaceWatchStatsDevice(devices, 'current', 'old', 'sum', 1))
  await current.sync()
  await current.reset()
  await current.sync()
  await current.restore(await old.backup())
  await current.sync()
  assert.deepEqual(await current.total(), { '2026-05-01': 100 })
})

test('the preview of replacing a device shows the days that it leads to', async t => {
  const connect = createAccount(t)
  const old = await connect('old')
  await old.watch('2026-05-01', 100)
  await old.sync()
  const current = await connect('current')
  await current.restore(await old.backup())
  await current.watch('2026-05-01', 50)
  await current.sync()
  const { replaceWatchStatsDevice } = await loadModule('src/renderer/helpers/sync-watch-stats.js')
  for (const overlap of ['max', 'sum']) assert.deepEqual(await current.afterReplacing('old', overlap), { '2026-05-01': 150 })
  connect.edit(devices => replaceWatchStatsDevice(devices, 'current', 'old', 'max', 1))
  await current.sync()
  assert.deepEqual(await current.total(), { '2026-05-01': 150 })
})

test('the preview of replacing a device keeps its time after an offline reset', async () => {
  const { createWatchStatsReset, mergeWatchStats, replaceWatchStatsDevice, replacedWatchStatsDays, watchStatsDeviceDays } =
    await loadModule('src/renderer/helpers/sync-watch-stats.js')
  const day = '2026-05-01'
  const devices = [{ deviceId: 'old', days: { [day]: 100 } }, { deviceId: 'current', days: { [day]: 70 } }]
  const reset = createWatchStatsReset([], 'current', 1)
  const records = [{ date: day, seconds: 50 }]
  for (const [overlap, seconds] of [['max', 100], ['sum', 150]]) {
    const saved = replaceWatchStatsDevice(mergeWatchStats(devices, records, 'current', 'Current', 'android', reset), 'current', 'old', overlap, 1)
    assert.deepEqual({ ...watchStatsDeviceDays(saved[0], 'current', { [day]: 50 }, reset) }, { [day]: seconds })
    assert.deepEqual({ ...replacedWatchStatsDays(devices, 'current', 'old', overlap, { days: { [day]: 50 }, imports: records, reset }) }, { [day]: seconds })
  }
})

test('adjusting an imported estimate keeps the time that this device watched', async t => {
  const connect = createAccount(t)
  const day = { date: '2026-05-01', seconds: 3600, historyEstimateApplied: true, historyEstimateSeconds: 3600, historyAdjustedSeconds: 3600, historyEstimateByChannel: { a: 3600 } }
  const old = await connect('old')
  await old.restore({ records: [day], adjustment: null })
  await old.sync()
  const current = await connect('current')
  await current.restore(await old.backup())
  await current.watch('2026-05-01', 600)
  await current.adjust(2)
  await current.sync()
  assert.deepEqual(await current.total(), { '2026-05-01': 4200 })
  current.disconnect()
  assert.deepEqual(await current.total(), { '2026-05-01': 2400 })
})

test('new time of a device that replaced and reset another one does not cover its imported time', async t => {
  const connect = createAccount(t)
  const old = await connect('old')
  await old.watch('2026-05-01', 100)
  await old.sync()
  const group = await connect('group')
  await group.sync()
  const { replaceWatchStatsDevice } = await loadModule('src/renderer/helpers/sync-watch-stats.js')
  connect.edit(devices => replaceWatchStatsDevice(devices, 'group', 'old', 'max', 1))
  await group.sync()
  await group.reset()
  await group.watch('2026-05-01', 50)
  await group.sync()
  const current = await connect('current')
  await current.restore(await old.backup())
  await current.sync()
  assert.deepEqual(await current.total(), { '2026-05-01': 150 })
})

test('a device that passes on time counts what the one it came from has not synced', async t => {
  const connect = createAccount(t)
  const first = await connect('first')
  await first.watch('2026-05-01', 50)
  await first.sync()
  await first.watch('2026-05-01', 50)
  const old = await connect('old')
  await old.restore(await first.backup())
  await old.watch('2026-05-01', 50)
  await old.sync()
  const current = await connect('current')
  await current.restore(await old.backup())
  await current.sync()
  assert.deepEqual(await current.total(), { '2026-05-01': 150 })
})

test('adjusting estimates changes only the estimated part of an import, and can be undone', async t => {
  const estimate = seconds => ({ historyEstimateApplied: true, historyEstimateSeconds: seconds, historyAdjustedSeconds: seconds, historyEstimateByChannel: { a: seconds } })
  const connect = createAccount(t)
  const old = await connect('old')
  await old.restore({ records: [{ date: '2026-05-01', seconds: 10800, ...estimate(10800) }, { date: '2026-05-02', seconds: 150, ...estimate(100) }], adjustment: null })
  await old.sync()
  const current = await connect('current')
  await current.watch('2026-05-01', 3600)
  await current.restore({ records: [{ date: '2026-05-02', seconds: 100, ...estimate(100) }], adjustment: null })
  await current.restore(await old.backup())
  const local = async () => {
    await current.sync()
    return current.total('local')
  }
  assert.deepEqual(await local(), { '2026-05-01': 3600, '2026-05-02': 100 })
  await current.adjust(4)
  assert.deepEqual(await local(), { '2026-05-01': 2700, '2026-05-02': 25 })
  await current.adjust(1)
  assert.deepEqual(await local(), { '2026-05-01': 3600, '2026-05-02': 100 })
})

test('two backups of a device count once when the newer one also has an earlier day', async t => {
  const connect = createAccount(t)
  const old = await connect('old')
  await old.watch('2026-05-02', 100)
  const current = await connect('current')
  await current.restore(await old.backup())
  await old.watch('2026-05-01', 10)
  await old.watch('2026-05-02', 50)
  await old.sync()
  await current.restore(await old.backup())
  await current.sync()
  assert.deepEqual(await current.total(), { '2026-05-01': 10, '2026-05-02': 150 })
})

test('imported time counts right after a reset of a group that was not synced yet', async t => {
  const connect = createAccount(t)
  const old = await connect('old')
  await old.watch('2026-05-01', 100)
  await old.sync()
  const current = await connect('current')
  await current.sync()
  const { replaceWatchStatsDevice } = await loadModule('src/renderer/helpers/sync-watch-stats.js')
  connect.edit(devices => replaceWatchStatsDevice(devices, 'current', 'old', 'sum', 1))
  await current.sync()
  await current.reset()
  await current.restore(await old.backup())
  await current.sync()
  assert.deepEqual(await current.total(), { '2026-05-01': 100 })
  const other = await connect('other')
  await other.sync()
  assert.deepEqual(await other.total(), { '2026-05-01': 100 })
})

test('a reset that cleared a part of a day leaves the rest of it to its device', async t => {
  const connect = createAccount(t)
  const old = await connect('old')
  await old.watch('2026-05-01', 100)
  await old.sync()
  const group = await connect('group')
  await group.sync()
  const { replaceWatchStatsDevice } = await loadModule('src/renderer/helpers/sync-watch-stats.js')
  connect.edit(devices => replaceWatchStatsDevice(devices, 'group', 'old', 'max', 1))
  await group.sync()
  await group.reset()
  await group.sync()
  // Only what the old device watches from here on still counts there.
  const current = await connect('current')
  await old.watch('2026-05-01', 20)
  await current.restore(await old.backup())
  await old.watch('2026-05-01', 30)
  await old.sync()
  await current.sync()
  assert.deepEqual(await current.total('local'), { '2026-05-01': 100 })
  assert.deepEqual(await current.total(), { '2026-05-01': 150 })
  await current.restore(await old.backup())
  await current.sync()
  assert.deepEqual(await current.total(), { '2026-05-01': 150 })
})
