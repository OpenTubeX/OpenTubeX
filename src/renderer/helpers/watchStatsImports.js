// @ts-check
// Watch time that a backup brought from another device. Once sync delivers the
// statistics of that device too, counting both would double it.

import { normalizeChannelWatchTimes } from './watchStatsChannels.js'

/** Sums of fractional seconds can differ in their last digits. */
const TOLERANCE_SECONDS = 0.001

/**
 * What one backup import did to a day, saved with the day's record.
 * @typedef {object} WatchStatsImport
 * @property {string} id the same for every day of the import
 * @property {ImportDevice[]} devices the device that recorded the time, and then the ones whose
 *   backups passed it on
 * @property {number} added how much of it this device did not have yet. Adjusting estimates can
 *   take it below zero, from where a later adjustment brings it back.
 * @property {number} estimated how much more of the day is estimated since the import, before any adjustment
 * @property {Record<string, number>} channels what the import added by channel
 */

/** @typedef {import('./watchStatsChannels.js').ChannelWatchTime} ChannelWatchTime */

/**
 * @typedef {object} ImportDevice A device when it made a backup
 * @property {string} id its sync ID, empty when the backup of an older version didn't name it
 * @property {string | null} resetId the last reset of its statistics
 * @property {number} seconds its watch time on the day
 */

/**
 * @typedef {object} CountedDays What the statistics count
 * @property {Record<string, number>} days
 * @property {Record<string, number>} used what imports already took of it
 */

/**
 * @typedef {object} ImportSource Another synced device
 * @property {string} deviceId
 * @property {string | null} resetId
 * @property {Record<string, number>} days what it recorded
 * @property {Record<string, number>} counted what the statistics count of it, as a reset can have cleared a part
 * @property {Record<string, [number, number][]>} free what no import took of that yet, as spans from the last
 *   recorded second at 0 to the first one
 * @property {CountedDays} group the same for all devices that are combined with it
 */

/**
 * @typedef {object} SyncedImport What another synced device already counts of a day
 * @property {number} seconds
 * @property {Record<string, number>} channels
 */

const isSeconds = (/** @type {unknown} */ value) => Number.isFinite(value) && /** @type {number} */ (value) >= 0

/** @param {unknown} value @returns {ImportDevice[]} */
const normalizeDevices = value => Array.isArray(value)
  ? value.filter(device => typeof device?.id === 'string' && isSeconds(device.seconds))
      .map(({ id, resetId, seconds }) => ({ id, resetId: typeof resetId === 'string' ? resetId : null, seconds }))
  : []

/** @param {unknown} value @returns {WatchStatsImport[]} */
function normalizeImports(value) {
  return Array.isArray(value)
    ? value
        .filter(entry => entry !== null && typeof entry === 'object' && typeof entry.id === 'string' && entry.id !== '' &&
        Number.isFinite(entry.added))
        .map(({ id, devices, added, estimated, channels }) => ({
          id,
          devices: normalizeDevices(devices),
          added,
          estimated: isSeconds(estimated) ? estimated : 0,
          channels: Object.fromEntries(Object.entries(channels ?? {}).filter(([, value]) => isSeconds(value))),
        }))
    : []
}

/** @param {unknown} channels @returns {Record<string, number>} */
const channelSeconds = channels => Object.fromEntries(normalizeChannelWatchTimes(channels).map(({ id, seconds }) => [id, seconds]))

/**
 * Subtracts other amounts, and leaves out what nothing remains of.
 * @param {Record<string, number>} amounts
 * @param {Record<string, number>} others
 * @returns {Record<string, number>}
 */
const subtract = (amounts, others) => Object.fromEntries(Object.entries(amounts)
  .map(([key, amount]) => /** @type {[string, number]} */ ([key, amount - (others[key] ?? 0)]))
  .filter(([, amount]) => amount >= TOLERANCE_SECONDS))

/** @param {Record<string, number>} amounts @param {Record<string, number>} others @param {number} [share] */
function addTo(amounts, others, share = 1) {
  for (const [key, amount] of Object.entries(others)) amounts[key] = (amounts[key] ?? 0) + amount * share
}

/** @typedef {{ seconds: number, channels?: unknown, imports?: unknown, historyEstimateSeconds?: unknown }} DayRecord */

const estimatedSeconds = (/** @type {DayRecord | undefined} */ record) => Number(record?.historyEstimateSeconds) || 0

/**
 * The merged day with what the import added to it. A backup can hold earlier
 * imports of its device, which keep their own entries.
 * @template {DayRecord} T
 * @param {T} merged
 * @param {DayRecord | undefined} current
 * @param {DayRecord} imported
 * @param {string} id
 * @param {{ id?: unknown, resetId?: unknown }} [device] the one that made the backup
 * @returns {T & { imports: WatchStatsImport[] }}
 */
export function recordWatchStatsImport(merged, current, imported, id, device) {
  const earlier = normalizeImports(imported.imports)
  let own = imported.seconds
  let ownEstimate = estimatedSeconds(imported)
  let ownChannels = channelSeconds(imported.channels)
  for (const { added, estimated, channels } of earlier) {
    own = Math.max(0, own - Math.max(0, added))
    ownEstimate = Math.max(0, ownEstimate - estimated)
    ownChannels = subtract(ownChannels, channels)
  }
  let remaining = Math.max(0, merged.seconds - (current?.seconds ?? 0))
  let remainingEstimate = remaining > 0 ? Math.max(0, estimatedSeconds(merged) - estimatedSeconds(current)) : 0
  let remainingChannels = subtract(channelSeconds(merged.channels), channelSeconds(current?.channels))
  const imports = new Map(normalizeImports(current?.imports).map(entry => [entry.id, entry]))
  const passedOn = normalizeDevices([{ id: '', ...device, seconds: imported.seconds }])
  for (const part of [{ id, devices: [], added: own, estimated: ownEstimate, channels: ownChannels }, ...earlier]) {
    const added = Math.min(remaining, Math.max(0, part.added))
    const estimated = Math.min(remainingEstimate, part.estimated)
    const channels = Object.fromEntries(Object.entries(part.channels)
      .map(([channel, seconds]) => /** @type {[string, number]} */ ([channel, Math.min(remainingChannels[channel] ?? 0, seconds)]))
      .filter(([, seconds]) => seconds > 0))
    remaining -= added
    remainingEstimate -= estimated
    remainingChannels = subtract(remainingChannels, channels)
    const known = imports.get(part.id)
    if (known) addTo(channels, known.channels)
    imports.set(part.id, {
      id: part.id,
      devices: [...part.devices, ...passedOn],
      added: (known?.added ?? 0) + added,
      estimated: (known?.estimated ?? 0) + estimated,
      channels,
    })
  }
  return { ...merged, imports: [...imports.values()] }
}

/**
 * Keeps what imports added to a day in step with its adjusted estimate.
 * @template {{ imports?: WatchStatsImport[] }} T
 * @param {T} record
 * @param {number} change of the estimate, as a share of the one before any adjustment
 * @returns {T}
 */
export function adjustWatchStatsImports(record, change) {
  if (!record.imports) return record
  return { ...record, imports: record.imports.map(entry => ({ ...entry, added: entry.added + entry.estimated * change })) }
}

/**
 * Whether a synced device is the one that a backup without its ID came from.
 * Its past days never change, and only the day of the backup can have grown.
 * @param {[string, WatchStatsImport][]} days in the order of their dates
 * @param {number} distance of the device in the `devices` of the import
 * @param {Record<string, number>} deviceDays
 */
function hasDaysOfImport(days, distance, deviceDays) {
  let matches = false
  for (const [index, [date, { devices }]] of days.entries()) {
    const seconds = devices[distance]?.seconds ?? 0
    const difference = (deviceDays[date] ?? 0) - seconds
    const equal = Math.abs(difference) < TOLERANCE_SECONDS
    if (!equal && (index < days.length - 1 || difference < 0)) return false
    matches ||= equal && seconds > 0
  }
  return matches
}

/**
 * Takes seconds of a day for an import. The time after its backup is not in
 * it, so it takes the last ones before that and leaves the earlier ones, which
 * older backups can have too.
 * @param {[number, number][]} free the spans to take from, in order
 * @param {number} later the seconds that the device recorded after the backup
 * @param {number} wanted
 * @returns {number} how many there were to take
 */
function takeSeconds(free, later, wanted) {
  let first = 0
  for (let end = free.length; first < end;) {
    const middle = (first + end) >> 1
    if (free[middle][1] > later) end = middle
    else first = middle + 1
  }
  let taken = 0
  let next = first
  /** @type {[number, number][]} */
  const rest = []
  for (; next < free.length && taken < wanted; next++) {
    const [start, end] = free[next]
    const from = Math.max(start, later)
    const to = Math.min(end, from + wanted - taken)
    taken += to - from
    if (from > start) rest.push([start, from])
    if (end > to) rest.push([to, end])
  }
  free.splice(first, next - first, ...rest)
  return taken
}

/**
 * What the given devices already count of the imported watch time, by day.
 * @param {{ date: string, imports?: WatchStatsImport[] }[]} records
 * @param {ImportSource[]} sources
 * @returns {Map<string, SyncedImport>}
 */
export function findSyncedImports(records, sources) {
  /** @type {Map<string, [string, WatchStatsImport][]>} */
  const byImport = new Map()
  for (const { date, imports = [] } of records) {
    for (const entry of imports) {
      const days = byImport.get(entry.id)
      if (days) days.push([date, entry])
      else byImport.set(entry.id, [[date, entry]])
    }
  }
  const imports = [...byImport.values()].map(days => ({
    days: days.sort(([a], [b]) => a < b ? -1 : 1),
    remaining: new Map(days.map(([date, { added }]) => [date, added])),
  }))
  /** @type {Map<string, SyncedImport>} */
  const synced = new Map()
  // The device that recorded the time counts it first, and the ones that
  // passed it on count what that one has not synced.
  const distances = Math.max(0, ...imports.map(({ days: [[, { devices }]] }) => devices.length))
  for (let distance = 0; distance < distances; distance++) {
    for (const { days, remaining } of imports) {
      const device = days[0][1].devices[distance]
      const source = device && sources.find(candidate => device.id === ''
        ? hasDaysOfImport(days, distance, candidate.days)
        : candidate.deviceId === device.id && candidate.resetId === device.resetId)
      if (!source) continue
      const { counted, free, group } = source
      for (const [date, { devices, added, channels }] of days) {
        // A reset clears the older time first.
        const later = Math.max(0, (source.days[date] ?? 0) - (devices[distance]?.seconds ?? 0))
        free[date] ??= [[0, counted[date] ?? 0]]
        const seconds = takeSeconds(free[date], later,
          Math.min(remaining.get(date) ?? 0, (group.days[date] ?? 0) - (group.used[date] ?? 0)))
        if (seconds <= 0) continue
        remaining.set(date, (remaining.get(date) ?? 0) - seconds)
        addTo(group.used, { [date]: seconds })
        const day = synced.get(date) ?? { seconds: 0, channels: {} }
        synced.set(date, day)
        day.seconds += seconds
        addTo(day.channels, channels, seconds / added)
      }
    }
  }
  return synced
}

/**
 * @param {Record<string, number>} days
 * @param {Map<string, SyncedImport>} synced
 * @returns {Record<string, number>}
 */
export function daysWithoutSyncedImports(days, synced) {
  if (synced.size === 0) return days
  return Object.fromEntries(Object.entries(days).flatMap(([date, seconds]) => {
    const own = seconds - (synced.get(date)?.seconds ?? 0)
    return own >= TOLERANCE_SECONDS || !synced.has(date) ? [[date, own]] : []
  }))
}

/**
 * @param {Record<string, ChannelWatchTime[]>} days
 * @param {Map<string, SyncedImport>} synced
 * @returns {Record<string, ChannelWatchTime[]>}
 */
export function channelsWithoutSyncedImports(days, synced) {
  if (synced.size === 0) return days
  return Object.fromEntries(Object.entries(days).flatMap(([date, channels]) => {
    const imported = synced.get(date)?.channels ?? {}
    const own = channels
      .map(channel => ({ ...channel, seconds: channel.seconds - (imported[channel.id] ?? 0) }))
      .filter(channel => channel.seconds >= TOLERANCE_SECONDS || !Object.hasOwn(imported, channel.id))
    return own.length > 0 ? [[date, own]] : []
  }))
}
