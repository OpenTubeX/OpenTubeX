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
 * @property {number} seconds the day's watch time on the device that made the backup
 * @property {number} added how much of it this device did not have yet
 */

/**
 * @typedef {object} SyncedImport What another synced device already counts of a day
 * @property {number} seconds
 * @property {import('./watchStatsChannels.js').ChannelWatchTime[]} channels
 */

/** @param {unknown} value @returns {WatchStatsImport[]} */
function normalizeImports(value) {
  const valid = (/** @type {unknown} */ seconds) => Number.isFinite(seconds) && /** @type {number} */ (seconds) >= 0
  return Array.isArray(value)
    ? value
        .filter(entry => entry !== null && typeof entry === 'object' && typeof entry.id === 'string' && entry.id !== '' &&
        valid(entry.seconds) && valid(entry.added))
        .map(({ id, seconds, added }) => ({ id, seconds, added }))
    : []
}

/**
 * The merged day with what the import added to it. A backup can hold earlier
 * imports of its device, which keep their own entries.
 * @template {{ seconds: number }} T
 * @param {T} merged
 * @param {{ seconds: number, imports?: unknown } | undefined} current
 * @param {{ seconds: number, imports?: unknown }} imported
 * @param {string} id
 * @returns {T & { imports: WatchStatsImport[] }}
 */
export function recordWatchStatsImport(merged, current, imported, id) {
  const earlier = normalizeImports(imported.imports)
  const own = Math.max(0, imported.seconds - earlier.reduce((total, { added }) => total + added, 0))
  const imports = new Map(normalizeImports(current?.imports).map(entry => [entry.id, entry]))
  let remaining = Math.max(0, merged.seconds - (current?.seconds ?? 0))
  for (const part of [{ id, seconds: own, added: own }, ...earlier]) {
    const added = Math.min(remaining, part.added)
    remaining -= added
    imports.set(part.id, { ...part, added: (imports.get(part.id)?.added ?? 0) + added })
  }
  return { ...merged, imports: [...imports.values()] }
}

/**
 * Whether a synced device is the one a backup came from. Its past days never
 * change, and only the day of the backup can have grown since.
 * @param {[string, WatchStatsImport][]} days in the order of their dates
 * @param {Record<string, number>} deviceDays
 */
function isImportSource(days, deviceDays) {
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
 * @param {{ days?: Record<string, number>, channels?: Record<string, import('./watchStatsChannels.js').ChannelWatchTime[]> }[]} devices
 * @returns {Map<string, SyncedImport>}
 */
export function findSyncedImports(records, devices) {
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
    const source = devices.find(device => isImportSource(days, device.days ?? {}))
    if (!source) continue
    for (const [date, { added }] of days) {
      const sourceSeconds = source.days?.[date] ?? 0
      const seconds = Math.min(added, sourceSeconds)
      if (seconds === 0) continue
      // The source can have watched more since, so its channels count by the imported share.
      const channels = normalizeChannelWatchTimes(source.channels?.[date])
        .map(channel => ({ ...channel, seconds: channel.seconds * seconds / sourceSeconds }))
      const known = synced.get(date)
      synced.set(date, {
        seconds: (known?.seconds ?? 0) + seconds,
        channels: [...known?.channels ?? [], ...channels],
      })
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
 * @param {Record<string, import('./watchStatsChannels.js').ChannelWatchTime[]>} days
 * @param {Map<string, SyncedImport>} synced
 * @returns {Record<string, import('./watchStatsChannels.js').ChannelWatchTime[]>}
 */
export function channelsWithoutSyncedImports(days, synced) {
  if (synced.size === 0) return days
  return Object.fromEntries(Object.entries(days).flatMap(([date, channels]) => {
    const imported = synced.get(date)
    if (!imported) return [[date, channels]]
    /** @type {Map<string, number>} */
    const importedSeconds = new Map()
    for (const { id, seconds } of imported.channels) importedSeconds.set(id, (importedSeconds.get(id) ?? 0) + seconds)
    const own = channels
      .map(channel => ({ ...channel, seconds: channel.seconds - (importedSeconds.get(channel.id) ?? 0) }))
      .filter(channel => channel.seconds >= TOLERANCE_SECONDS || !importedSeconds.has(channel.id))
    return own.length > 0 ? [[date, own]] : []
  }))
}
