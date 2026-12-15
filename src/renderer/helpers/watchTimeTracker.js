import { localDateKey } from './digitalWellbeing.js'

// Ticks further apart than this mean a suspended or heavily delayed timer, not playback.
const MAX_TICK_GAP_MS = 5000
const FLUSH_THRESHOLD_MS = 10000

/**
 * @typedef {object} PendingWatchTime
 * @property {string} date
 * @property {number} milliseconds
 * @property {import('./watchStatsChannels.js').WatchTimeSource | null} source
 */

/**
 * Accumulates played time per local day, and per channel and video, for the watch statistics.
 *
 * @param {() => boolean} isCounting whether elapsed time currently counts as watched
 * @param {(date: string, seconds: number, retry: boolean, source: import('./watchStatsChannels.js').WatchTimeSource | null) => Promise<unknown>} record
 *   persists watched seconds for a day and resolves to `false` when the write failed. `retry` marks seconds that were
 *   already counted once and are only written again. Zero seconds only mark the source's video as completed.
 * @param {object} [options]
 * @param {() => number} [options.now]
 * @param {() => { id?: string, name?: string, videoId?: string } | null} [options.getSource]
 *   the channel and video that are playing, or null when the playback has no known channel
 */
export function createWatchTimeTracker(isCounting, record, { now = Date.now, getSource = () => null } = {}) {
  /** @type {number|null} */
  let lastTick = null
  /** @type {Map<string, PendingWatchTime>} */
  let pending = new Map()
  let pendingTotalMs = 0
  // Cache the local calendar day window and active pending entry so continuous
  // 4Hz playback ticks avoid `new Date()`, `JSON.stringify()`, and object spread.
  let cachedDayStart = 0
  let cachedDayEnd = -1
  let cachedDateKey = ''
  /** @type {PendingWatchTime | null} */
  let cachedPendingEntry = null
  let cachedPendingDate = ''
  /** @type {string | null} */
  let cachedPendingId = null
  /** @type {string | null} */
  let cachedPendingVideoId = null
  // Time that was counted but failed to save.
  /** @type {Map<string, PendingWatchTime>} */
  let unsaved = new Map()
  // Writes that fail after a clear() must not restore the cleared time.
  let generation = 0
  // Writes still running, which a flush also waits for, so quitting the app
  // right after an earlier flush does not cut that one off.
  /** @type {Set<Promise<unknown>>} */
  const writes = new Set()
  // The videos already counted as completed on their day
  /** @type {Set<string>} */
  let completed = new Set()

  function dateKeyFor(time) {
    if (time >= cachedDayStart && time < cachedDayEnd) return cachedDateKey
    const date = new Date(time)
    const start = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
    const end = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime()
    cachedDayStart = start
    cachedDayEnd = end
    cachedDateKey = localDateKey(time)
    return cachedDateKey
  }

  function resetPendingCache() {
    cachedPendingEntry = null
    cachedPendingDate = ''
    cachedPendingId = null
    cachedPendingVideoId = null
  }

  function currentSource() {
    const source = getSource()
    return source?.id && source.videoId ? { id: source.id, name: source.name ?? '', videoId: source.videoId } : null
  }

  /**
   * @param {Map<string, PendingWatchTime>} entries
   * @param {string} date
   * @param {PendingWatchTime['source']} source
   */
  function entryFor(entries, date, source) {
    const sourceId = source?.id ?? null
    const sourceVideoId = source?.videoId ?? null
    if (
      entries === pending &&
      cachedPendingEntry !== null &&
      cachedPendingDate === date &&
      cachedPendingId === sourceId &&
      cachedPendingVideoId === sourceVideoId
    ) {
      if (source) {
        const current = cachedPendingEntry.source
        if (source.name && source.name !== current?.name) {
          cachedPendingEntry.source = { ...current, name: source.name }
        }
        if (source.completed && !current?.completed) {
          cachedPendingEntry.source = { ...cachedPendingEntry.source, completed: true }
        }
      }
      return cachedPendingEntry
    }
    const key = `${date}\u0000${sourceId ?? ''}\u0000${sourceVideoId ?? ''}`
    let entry = entries.get(key)
    if (!entry) {
      entry = { date, milliseconds: 0, source }
      entries.set(key, entry)
    } else if (source) {
      // Keep the name that loaded last, and a completion counted before
      entry.source = { ...source, name: source.name || entry.source?.name || '', ...(source.completed || entry.source?.completed ? { completed: true } : {}) }
    }
    if (entries === pending) {
      cachedPendingEntry = entry
      cachedPendingDate = date
      cachedPendingId = sourceId
      cachedPendingVideoId = sourceVideoId
    }
    return entry
  }

  function persistPending() {
    // A completion goes with the failed time of its video, which can be what
    // starts the day: completing a video alone does not.
    for (const [key, entry] of pending) {
      const failed = unsaved.get(key)
      if (!failed || !entry.source?.completed) continue
      failed.source = { ...entry.source }
      if (entry.milliseconds === 0) pending.delete(key)
    }
    // Retries go first, so the datastore saves them before the new time.
    const batches = [
      ...[...unsaved.values()].map(entry => ({ entry, retry: true })),
      ...[...pending.values()].map(entry => ({ entry, retry: false })),
    ]
    pending = new Map()
    pendingTotalMs = 0
    resetPendingCache()
    unsaved = new Map()
    const written = generation
    const write = Promise.all(batches.map(async ({ entry, retry }) => {
      if (await record(entry.date, entry.milliseconds / 1000, retry, entry.source) === false && written === generation) {
        const failed = entryFor(unsaved, entry.date, entry.source)
        failed.milliseconds += entry.milliseconds
      }
    }))
    const settle = () => writes.delete(write)
    write.then(settle, settle)
    writes.add(write)
    return Promise.all(writes)
  }

  /** @param {Map<string, PendingWatchTime>} entries */
  function sum(entries) {
    let total = 0
    for (const entry of entries.values()) total += entry.milliseconds
    return total
  }

  const tracker = {
    get lastTick() {
      return lastTick
    },
    get pendingMilliseconds() {
      return pendingTotalMs + sum(unsaved)
    },
    /** Call on every playback time update. */
    track() {
      if (!isCounting()) {
        lastTick = null
        return
      }

      const time = now()
      if (lastTick !== null) {
        const elapsed = time - lastTick
        if (elapsed > 0 && elapsed <= MAX_TICK_GAP_MS) {
          entryFor(pending, dateKeyFor(time), currentSource()).milliseconds += elapsed
          pendingTotalMs += elapsed
        }
      }
      lastTick = time

      // Keep the baseline so continuous playback does not lose the next interval.
      // Only new time triggers a write, so failed writes retry with the next batch instead of on every tick.
      if (pendingTotalMs >= FLUSH_THRESHOLD_MS) {
        persistPending()
      }
    },
    /** Counts the playing video as completed today, with the next write. Later calls on the same day do nothing. */
    markCompleted() {
      const source = currentSource()
      if (!source) return
      const date = dateKeyFor(now())
      const key = `${date}\u0000${source.id}\u0000${source.videoId}`
      if (completed.has(key)) return
      completed.add(key)
      entryFor(pending, date, { ...source, completed: true })
    },
    /** Persists pending time and starts a new baseline, e.g. when playback stops. */
    flush() {
      lastTick = null
      return persistPending()
    },
    clear() {
      lastTick = null
      pending = new Map()
      pendingTotalMs = 0
      resetPendingCache()
      unsaved = new Map()
      completed = new Set()
      generation++
    },
  }

  return tracker
}
