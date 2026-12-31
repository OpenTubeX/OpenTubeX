import { DBWatchStatsHandlers } from '../../datastores/handlers/index.js'
import { getCurrentSyncServerDeviceInfo } from './sync-server-sessions.js'
import { channelWatchDaysFromRecords, combineChannelWatchDays, normalizeChannelWatchDays } from './watchStatsChannels.js'
import { channelsWithoutSyncedImports, daysWithoutSyncedImports, findSyncedImports } from './watchStatsImports.js'

function findWatchStatsDevice(device, deviceId) {
  if (device.deviceId === deviceId) return device
  return (device.replacedDevices ?? []).map(replaced => findWatchStatsDevice(replaced, deviceId)).find(Boolean)
}

export function containsWatchStatsDevice(device, deviceId) {
  return Boolean(findWatchStatsDevice(device, deviceId))
}

/**
 * What the other synced devices already count of the watch time that backups
 * brought to this one. Devices that this one replaced with the larger total of
 * each day are compared with all of its time instead.
 * @param {{ date: string, imports?: import('./watchStatsImports.js').WatchStatsImport[] }[]} records
 * @param {object[]} devices
 * @param {string} currentDeviceId
 * @param {object | null} [localReset] the last reset of this device, which it may not have synced yet
 */
export function syncedWatchStatsImports(records, devices, currentDeviceId, localReset = null) {
  localReset = resolveWatchStatsReset(devices, currentDeviceId, localReset)
  const sources = []
  const countedDays = (device, groupReset = null) => watchStatsDeviceDays(device, undefined, undefined, null, groupReset)
  // Time that this device's own group adds up counts in full, so it has no shared total.
  const collect = (device, groupReset, group) => {
    if (device.deviceId !== currentDeviceId) {
      const own = countedDays({ ...device, replacedDevices: [] },
        groupReset && Object.hasOwn(groupReset.baselines, device.deviceId) ? groupReset : null)
      sources.push({ deviceId: device.deviceId, resetId: device.reset?.id ?? null, days: device.days ?? {}, counted: own, free: {}, group: group ?? { days: own, used: {} } })
    }
    for (const replaced of device.replacedDevices ?? []) {
      if (group || replaced.overlap === 'sum') collect(replaced, groupReset, group)
    }
  }
  for (const device of devices) {
    collect(device, watchStatsGroupReset(device, currentDeviceId, localReset),
      containsWatchStatsDevice(device, currentDeviceId) ? null : { days: countedDays(device), used: {} })
  }
  return findSyncedImports(records, sources)
}

/** This device's seconds per day, without imported ones that another synced device counts. */
export function ownWatchStatsDays(records, devices, currentDeviceId, localReset) {
  return daysWithoutSyncedImports(
    Object.fromEntries(records.map(({ date, seconds }) => [date, seconds])),
    syncedWatchStatsImports(records, devices, currentDeviceId, localReset)
  )
}

function combineWatchStatsDays(current, previous, overlap) {
  if (!['max', 'sum'].includes(overlap)) throw new Error('Invalid watch stats overlap rule')
  const days = { ...current }
  for (const [date, seconds] of Object.entries(previous)) {
    days[date] = overlap === 'sum' ? (days[date] ?? 0) + seconds : Math.max(days[date] ?? 0, seconds)
  }
  return days
}

// A reset from any identity clears its combined group. Raw daily baselines let
// later watching from the other identities contribute without restoring old time.
export function createWatchStatsReset(devices, currentDeviceId, at) {
  const baselines = { [currentDeviceId]: {} }
  const epochs = {}
  let generation = 0
  const collect = device => {
    epochs[device.deviceId] = device.reset?.id ?? null
    generation = Math.max(generation, device.reset?.generation ?? 0)
    if (device.deviceId !== currentDeviceId) baselines[device.deviceId] = { ...device.days }
    for (const replaced of device.replacedDevices ?? []) collect(replaced)
  }
  const current = devices.find(device => containsWatchStatsDevice(device, currentDeviceId))
  if (current) collect(current)
  return { id: crypto.randomUUID(), at, epochs, generation: generation + 1, origin: currentDeviceId, baselines, ...(!current ? { pending: true } : {}) }
}

function newerWatchStatsReset(reset, previous) {
  return reset && (!previous || reset.generation > previous.generation ||
    (reset.generation === previous.generation && reset.origin > previous.origin))
}

function resolveWatchStatsReset(devices, deviceId, reset) {
  if (!reset?.pending) return reset
  const current = devices.map(device => findWatchStatsDevice(device, deviceId)).find(Boolean)
  if (current?.reset?.id === reset.id && !current.reset.pending) return current.reset
  // A disconnected reset has no repaired tree. Complete its baselines once the
  // encrypted collection is available, keeping new local watching untouched.
  const { pending, ...completed } = createWatchStatsReset(devices, deviceId, reset.at)
  return { ...completed, id: reset.id }
}

function watchStatsGroupReset(device, currentDeviceId, localReset) {
  let reset = device.deviceId === currentDeviceId ? localReset : device.reset
  for (const replaced of device.replacedDevices ?? []) {
    const childReset = watchStatsGroupReset(replaced, currentDeviceId, localReset)
    // Membership captured at reset determines its scope, independent of clocks.
    if (childReset && Object.hasOwn(childReset.baselines, device.deviceId) && newerWatchStatsReset(childReset, reset)) reset = childReset
  }
  return reset
}

/**
 * How a device's statistics combine: its seconds per day, or its watch time
 * per channel and day.
 * @typedef {object} WatchStatsKind
 * @property {(device: object) => object} read the raw values of another device
 * @property {(values: object, baseline: Record<string, number>) => object} subtract
 *   the values recorded after a reset of the device with this daily baseline
 * @property {(current: object, previous: object, overlap: 'max' | 'sum') => object} combine
 */

/** @type {WatchStatsKind} */
const DAYS = {
  read: device => device.days ?? {},
  subtract: (days, baseline) => Object.fromEntries(Object.entries(days).flatMap(([date, seconds]) => {
    const remaining = Math.max(0, seconds - (baseline[date] ?? 0))
    return remaining > 0 ? [[date, remaining]] : []
  })),
  combine: combineWatchStatsDays,
}

/** @type {WatchStatsKind} */
const CHANNELS = {
  read: device => normalizeChannelWatchDays(device.channels),
  // The baseline only has the seconds of each day, so which channels the time
  // after a reset went to is unknown on days that also had time before it.
  subtract: (days, baseline) => Object.fromEntries(Object.entries(days).filter(([date]) => !(baseline[date] > 0))),
  combine: combineChannelWatchDays,
}

/**
 * @param {WatchStatsKind} kind
 * @param {object} device
 * @param {string} [currentDeviceId]
 * @param {object} [localValues]
 * @param {object | null} [localReset]
 * @param {object | null} [groupReset]
 */
function watchStatsDeviceValues(kind, device, currentDeviceId, localValues, localReset = null, groupReset = null) {
  localReset = resolveWatchStatsReset([device], currentDeviceId, localReset)
  const reset = watchStatsGroupReset(device, currentDeviceId, localReset)
  if (newerWatchStatsReset(reset, groupReset)) groupReset = reset
  const own = device.deviceId === currentDeviceId
  const rawValues = own ? localValues : kind.read(device)
  const ownReset = own ? localReset : device.reset
  // A physical reset starts a new raw counter; a baseline from its prior epoch
  // cannot be subtracted from freshly recorded time after a concurrent reset.
  const baseline = (groupReset?.epochs?.[device.deviceId] ?? null) === (ownReset?.id ?? null)
    ? groupReset?.baselines[device.deviceId] ?? {}
    : {}
  let values = kind.subtract(rawValues ?? {}, baseline)
  for (const replaced of device.replacedDevices ?? []) {
    const inheritedReset = groupReset && Object.hasOwn(groupReset.baselines, replaced.deviceId) ? groupReset : null
    values = kind.combine(values,
      watchStatsDeviceValues(kind, replaced, currentDeviceId, localValues, localReset, inheritedReset), replaced.overlap)
  }
  return values
}

export function watchStatsDeviceDays(device, currentDeviceId, localDays, localReset = null, groupReset = null) {
  return watchStatsDeviceValues(DAYS, device, currentDeviceId, localDays, localReset, groupReset)
}

/**
 * @param {WatchStatsKind} kind
 * @param {object} localValues
 * @param {object[]} devices
 * @param {string} currentDeviceId
 * @param {string} selectedDevice `all`, `local`, or the ID of another device
 * @param {object | null} localReset
 */
function watchStatsForDevice(kind, localValues, devices, currentDeviceId, selectedDevice, localReset) {
  const current = devices.find(device => containsWatchStatsDevice(device, currentDeviceId))
  const ownValues = current ? watchStatsDeviceValues(kind, current, currentDeviceId, localValues, localReset) : localValues
  if (selectedDevice === 'local') return ownValues
  const otherDevices = devices.filter(device => device !== current)
  if (selectedDevice !== 'all') {
    const selected = otherDevices.find(device => device.deviceId === selectedDevice)
    return selected ? watchStatsDeviceValues(kind, selected) : {}
  }
  return otherDevices.reduce((values, device) => kind.combine(values, watchStatsDeviceValues(kind, device), 'sum'), ownValues)
}

export function watchSecondsForDevice(localDays, devices, currentDeviceId, selectedDevice, localReset = null) {
  return watchStatsForDevice(DAYS, localDays, devices, currentDeviceId, selectedDevice, localReset)
}

/**
 * The watch time per channel and day of the selected devices.
 * @param {Record<string, import('./watchStatsChannels.js').ChannelWatchTime[]>} localChannels
 * @param {object[]} devices
 * @param {string} currentDeviceId
 * @param {string} selectedDevice `all`, `local`, or the ID of another device
 * @param {object | null} [localReset]
 * @returns {Record<string, import('./watchStatsChannels.js').ChannelWatchTime[]>}
 */
export function watchChannelsForDevice(localChannels, devices, currentDeviceId, selectedDevice, localReset = null) {
  return watchStatsForDevice(CHANNELS, localChannels, devices, currentDeviceId, selectedDevice, localReset)
}

/** Whether watch statistics of other devices are synced and can be shown. */
export function syncedWatchStatsAvailable(getters) {
  const supported = getters.getSyncServerWatchStatsSupported
  return Boolean(getters.getSyncServerEnabled &&
    getters.getSyncServerToken &&
    getters.getSyncServerPrivacyMode === 'enhanced' &&
    supported !== false &&
    (supported === true || getters.getSyncedWatchStats.length > 0) &&
    getters.getSyncServerSyncWatchStats)
}

/**
 * Watched seconds per day that count toward the daily watch time limit.
 * @param {object} getters store getters
 * @param {'all' | 'local'} devices
 */
export function limitWatchSecondsByDate(getters, devices) {
  const localDays = getters.getWatchSecondsByDate
  if (!syncedWatchStatsAvailable(getters)) return localDays
  return watchSecondsForDevice(localDays, getters.getSyncedWatchStats, getters.getSyncServerDeviceId,
    devices, getters.getActiveWatchStatsReset)
}

function withoutChannels({ channels: _channels, ...device }) {
  return device
}

export function mergeWatchStats(remote, localRecords, deviceId, deviceName, platform, reset = null) {
  const remoteDevices = Array.isArray(remote) ? remote : []
  reset = resolveWatchStatsReset(remoteDevices, deviceId, reset)
  const days = ownWatchStatsDays(localRecords, remoteDevices, deviceId, reset)
  const channels = channelsWithoutSyncedImports(channelWatchDaysFromRecords(localRecords),
    syncedWatchStatsImports(localRecords, remoteDevices, deviceId, reset))
  const ownDevice = {
    deviceId,
    deviceName,
    platform,
    days,
    ...(Object.keys(channels).length > 0 ? { channels } : {}),
    ...(reset ? { reset: JSON.parse(JSON.stringify(reset)) } : {}),
  }
  if (!Array.isArray(remote)) return [ownDevice]
  const index = remote.findIndex(device => containsWatchStatsDevice(device, deviceId))
  if (index === -1) return [...remote, ownDevice]
  // Channels that a local reset cleared are not kept from the uploaded device.
  const update = device => device.deviceId === deviceId
    ? { ...withoutChannels(device), ...ownDevice }
    : containsWatchStatsDevice(device, deviceId)
      ? { ...device, replacedDevices: device.replacedDevices.map(update) }
      : device
  return remote.map((device, position) => position === index ? update(device) : device)
}

export function replaceWatchStatsDevice(devices, currentDeviceId, sourceDeviceId, overlap, replacedAt) {
  const target = devices.find(device => containsWatchStatsDevice(device, currentDeviceId))
  const source = devices.find(device => device.deviceId === sourceDeviceId)
  if (!target || !source || source === target || !['max', 'sum'].includes(overlap)) {
    throw new Error('Invalid watch stats replacement')
  }
  return devices.filter(device => device !== source).map(device => device === target
    ? { ...target, replacedDevices: [...(target.replacedDevices ?? []), { ...source, overlap, replacedAt }] }
    : device)
}

/**
 * What this device's days would be after replacing another one.
 * @param {object[]} devices
 * @param {string} currentDeviceId
 * @param {string} sourceDeviceId
 * @param {'max' | 'sum'} overlap
 * @param {{ days: Record<string, number>, imports: object[], reset: object | null }} local
 */
export function replacedWatchStatsDays(devices, currentDeviceId, sourceDeviceId, overlap, { days, imports, reset }) {
  const contains = device => containsWatchStatsDevice(device, currentDeviceId)
  // An offline reset clears only what was combined before the replacement.
  reset = resolveWatchStatsReset(devices, currentDeviceId, reset)
  const synced = devices.some(contains) ? devices : [...devices, { deviceId: currentDeviceId, days: {} }]
  const replaced = replaceWatchStatsDevice(synced, currentDeviceId, sourceDeviceId, overlap, 0)
  const own = daysWithoutSyncedImports(days, syncedWatchStatsImports(imports, replaced, currentDeviceId, reset))
  return watchStatsDeviceDays(replaced.find(contains), currentDeviceId, own, reset)
}

/**
 * The saved reset of the statistics of a data scope.
 * @param {Record<string, any>} settings
 * @param {string | null} dataScope The separate profile, or null for the shared statistics
 */
export function savedWatchStatsReset(settings, dataScope) {
  return dataScope === null
    ? settings.syncServerWatchStatsReset
    : settings.syncServerScopedWatchStatsResets?.[dataScope] ?? null
}

// A separate profile's statistics sync with its own reset.
export async function syncWatchStats(client, store, { dataScope = null } = {}) {
  const { syncServerDeviceId, syncServerDeviceName } = store.state.settings
  const savedReset = savedWatchStatsReset(store.state.settings, dataScope)
  const [remote, localRecords, deviceInfo] = await Promise.all([
    client.getWatchStats(),
    DBWatchStatsHandlers.find(),
    getCurrentSyncServerDeviceInfo(),
  ])
  const reset = resolveWatchStatsReset(remote, syncServerDeviceId, savedReset)
  const merged = mergeWatchStats(remote, localRecords, syncServerDeviceId, syncServerDeviceName,
    deviceInfo.platform, reset)
  if (JSON.stringify(remote) !== JSON.stringify(merged)) {
    await client.putWatchStats(merged)
  }
  // After a profile switch, these are no longer the statistics the app shows.
  store.assertActive?.()
  store.commit('setSyncedWatchStats', merged)
  return merged
}

// EncryptedSyncAdapter.putWatchStats only stages data. Persist completion after
// the server accepts the collection, so failed uploads and revision retries
// keep the offline reset pending against the refreshed remote history.
export async function persistUploadedWatchStatsReset(devices, store, dataScope = null) {
  const { syncServerDeviceId } = store.state.settings
  const saved = savedWatchStatsReset(store.state.settings, dataScope)
  if (!saved?.pending) return
  const uploaded = devices.map(device => findWatchStatsDevice(device, syncServerDeviceId)).find(Boolean)?.reset
  if (uploaded?.id === saved.id && !uploaded.pending) {
    await store.dispatch('updateWatchStatsReset', { scope: dataScope, reset: uploaded, pendingId: saved.id })
  }
}
