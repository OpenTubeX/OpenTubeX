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
 * @property {string} [deviceId] the sync ID of the device that made the backup, which older backups lack
 * @property {number} seconds the day's watch time on that device
 * @property {number} added how much of it this device did not have yet
 * @property {Record<string, number>} channels the same by channel
 */

/** @typedef {import('./watchStatsChannels.js').ChannelWatchTime} ChannelWatchTime */

/**
 * @typedef {object} ImportSource Another synced device
 * @property {string} deviceId
 * @property {Record<string, number>} days what it recorded
 * @property {Record<string, number>} counted what the statistics count of the
 *   device and the ones combined with it, which a reset can have cleared
 */

/**
 * @typedef {object} SyncedImport What another synced device already counts of a day
 * @property {number} seconds
 * @property {Record<string, number>} channels
 */

const isSeconds = (/** @type {unknown} */ value) => Number.isFinite(value) && /** @type {number} */ (value) >= 0

/** @param {unknown} value @returns {WatchStatsImport[]} */
function normalizeImports(value) {
  return Array.isArray(value)
    ? value
        .filter(entry => entry !== null && typeof entry === 'object' && typeof entry.id === 'string' && entry.id !== '' &&
        isSeconds(entry.seconds) && isSeconds(entry.added))
        .map(({ id, deviceId, seconds, added, channels }) => ({
          id,
          ...(typeof deviceId === 'string' && deviceId !== '' ? { deviceId } : {}),
          seconds,
          added,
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

/**
 * The merged day with what the import added to it. A backup can hold earlier
 * imports of its device, which keep their own entries.
 * @template {{ seconds: number, channels?: unknown }} T
 * @param {T} merged
 * @param {{ seconds: number, channels?: unknown, imports?: unknown } | undefined} current
 * @param {{ seconds: number, channels?: unknown, imports?: unknown }} imported
 * @param {{ id: string, deviceId?: unknown }} source
 * @returns {T & { imports: WatchStatsImport[] }}
 */
export function recordWatchStatsImport(merged, current, imported, { id, deviceId }) {
  const earlier = normalizeImports(imported.imports)
  let own = imported.seconds
  let ownChannels = channelSeconds(imported.channels)
  for (const { added, channels } of earlier) {
    own = Math.max(0, own - added)
    ownChannels = subtract(ownChannels, channels)
  }
  let remaining = Math.max(0, merged.seconds - (current?.seconds ?? 0))
  let remainingChannels = subtract(channelSeconds(merged.channels), channelSeconds(current?.channels))
  const imports = new Map(normalizeImports(current?.imports).map(entry => [entry.id, entry]))
  for (const part of [...normalizeImports([{ id, deviceId, seconds: own, added: own, channels: ownChannels }]), ...earlier]) {
    const added = Math.min(remaining, part.added)
    const channels = Object.fromEntries(Object.entries(part.channels)
      .map(([channel, seconds]) => /** @type {[string, number]} */ ([channel, Math.min(remainingChannels[channel] ?? 0, seconds)]))
      .filter(([, seconds]) => seconds > 0))
    remaining -= added
    remainingChannels = subtract(remainingChannels, channels)
    const known = imports.get(part.id)
    if (known) addTo(channels, known.channels)
    imports.set(part.id, { ...part, added: (known?.added ?? 0) + added, channels })
  }
  return { ...merged, imports: [...imports.values()] }
}

/**
 * Whether a synced device is the one that a backup without an ID came from.
 * Its past days never change, and only the day of the backup can have grown.
 * @param {[string, WatchStatsImport][]} days in the order of their dates
 * @param {Record<string, number>} deviceDays
 */
function hasDaysOfImport(days, deviceDays) {
  let matches = false
  for (const [index, [date, { seconds }]] of days.entries()) {
    const difference = (deviceDays[date] ?? 0) - seconds
    const equal = Math.abs(difference) < TOLERANCE_SECONDS
    if (!equal && (index < days.length - 1 || difference < 0)) return false
    matches ||= equal && seconds > 0
  }
  return matches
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
  /** @type {Map<string, SyncedImport>} */
  const synced = new Map()
  for (const days of byImport.values()) {
    days.sort(([a], [b]) => a < b ? -1 : 1)
    const [[, { deviceId }]] = days
    const source = sources.find(candidate => candidate.deviceId === deviceId) ??
      sources.find(candidate => hasDaysOfImport(days, candidate.days))
    if (!source) continue
    for (const [date, { added, channels }] of days) {
      const seconds = Math.min(added, source.days[date] ?? 0, source.counted[date] ?? 0)
      if (seconds === 0) continue
      const day = synced.get(date) ?? { seconds: 0, channels: {} }
      synced.set(date, day)
      day.seconds += seconds
      addTo(day.channels, channels, seconds / added)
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
