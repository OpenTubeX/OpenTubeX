import {
  DEFAULT_WATCHED_PERCENTAGE_THRESHOLD,
  WATCHED_MAX_REMAINING_SECONDS,
} from './constants.js'

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000

/** Playback after which a video joins the history, so opening it only to read its comments leaves the history unchanged */
export const HISTORY_MIN_PLAYBACK_SECONDS = 5

/**
 * The oldest timestamp history retention keeps.
 * @param {unknown} days
 * @returns {number | null} null when history is kept forever
 */
export function getRetentionCutoff(days) {
  const parsedDays = Number(days)
  if (!Number.isInteger(parsedDays) || parsedDays < 1) {
    return null
  }

  return Date.now() - parsedDays * MILLISECONDS_PER_DAY
}

/**
 * @param {object | undefined} historyEntry
 * @returns {boolean}
 */
export function canMarkHistoryEntryAsWatched(historyEntry) {
  if (historyEntry?.isLive === true) {
    return false
  }

  if (historyEntry?.isUpcoming !== true) {
    return true
  }

  if (historyEntry.premiereTimestamp == null) {
    return false
  }

  const premiereTimestamp = Number(historyEntry.premiereTimestamp) * 1000
  return Number.isFinite(premiereTimestamp) && premiereTimestamp <= Date.now()
}

/**
 * @param {object | undefined} historyEntry
 * @returns {boolean}
 */
export function isHistoryEntryWatched(historyEntry) {
  if (!historyEntry || !canMarkHistoryEntryAsWatched(historyEntry)) {
    return false
  }

  if (typeof historyEntry.isWatched === 'boolean') {
    return historyEntry.isWatched
  }

  return hasReachedWatchedThreshold(historyEntry.watchProgress, historyEntry.lengthSeconds)
}

/**
 * @param {number} watchProgress
 * @param {number} lengthSeconds
 * @param {number} watchedPercentageThreshold
 * @returns {boolean}
 */
export function hasReachedWatchedThreshold(
  watchProgress,
  lengthSeconds,
  watchedPercentageThreshold = DEFAULT_WATCHED_PERCENTAGE_THRESHOLD
) {
  if (!Number.isFinite(watchProgress) || !Number.isFinite(lengthSeconds) || lengthSeconds <= 0) {
    return false
  }

  const threshold = Number.isFinite(watchedPercentageThreshold) &&
    watchedPercentageThreshold >= 0 && watchedPercentageThreshold <= 100
    ? watchedPercentageThreshold
    : DEFAULT_WATCHED_PERCENTAGE_THRESHOLD

  const hasReachedPercentage = watchProgress / lengthSeconds * 100 >= threshold
  if (threshold === 0 || threshold === 100) {
    return hasReachedPercentage
  }

  const isWithinLastTwoMinutes = lengthSeconds - watchProgress <= WATCHED_MAX_REMAINING_SECONDS

  return hasReachedPercentage && isWithinLastTwoMinutes
}

/**
 * @param {object} record
 * @returns {boolean}
 */
function isLegacyYouTubeTakeoutRecord(record) {
  return record.lengthSeconds === null &&
    record.watchProgress === 1 &&
    record.description === '' &&
    record.published === record.timeWatched &&
    typeof record.isLive === 'boolean' &&
    record.type === 'video'
}

/**
 * LibreTube history imported before watched-status support stored progress as
 * a fraction, while OpenTubeX otherwise stores progress in seconds.
 *
 * @param {object} record
 * @returns {boolean}
 */
function isLegacyLibreTubeRecord(record) {
  return Number.isFinite(record.lengthSeconds) &&
    record.lengthSeconds > 0 &&
    Number.isFinite(record.watchProgress) &&
    record.watchProgress >= 0 &&
    record.watchProgress <= 1 &&
    record.description === '' &&
    record.published === record.timeWatched &&
    record.isLive === false &&
    record.type === 'video'
}

/**
 * The most characters of a video's description that history keeps. Every
 * window loads the whole history at startup, and only the list layout's
 * two-line snippet and recommendations read the description.
 */
export const HISTORY_DESCRIPTION_MAX_LENGTH = 500

/**
 * The start of a description that history keeps. Like SQLite's `substr`,
 * which shortens descriptions saved before the limit once (see
 * `DATASTORE_OPTIONS`), this counts code points, so both keep the same text
 * and no emoji gets split.
 * @param {unknown} description
 * @returns {unknown}
 */
export function capHistoryDescription(description) {
  if (typeof description !== 'string' || description.length <= HISTORY_DESCRIPTION_MAX_LENGTH) return description
  const start = description.slice(0, HISTORY_DESCRIPTION_MAX_LENGTH)
  // Without surrogates, each code unit is a code point
  if (!/[\uD800-\uDFFF]/.test(start)) return start
  let end = 0
  for (let count = 0; count < HISTORY_DESCRIPTION_MAX_LENGTH && end < description.length; count++) {
    end += description.codePointAt(end) > 0xFFFF ? 2 : 1
  }
  return description.slice(0, end)
}

/**
 * The record as history saves it, with the watched status older versions did
 * not save and the description shortened.
 * @param {object} record
 * @returns {object}
 */
export function migrateLegacyHistoryRecord(record) {
  const migrated = migrateWatchedStatus(record)
  const description = capHistoryDescription(migrated.description)
  if (description === migrated.description) return migrated
  return { ...migrated, description }
}

/**
 * @param {object} record
 * @returns {object}
 */
function migrateWatchedStatus(record) {
  if (typeof record.isWatched === 'boolean') {
    return record
  }

  if (isLegacyYouTubeTakeoutRecord(record)) {
    return { ...record, isWatched: true, isLive: false }
  }

  if (isLegacyLibreTubeRecord(record)) {
    const progressRatio = record.watchProgress
    const watchProgress = progressRatio * record.lengthSeconds

    return {
      ...record,
      watchProgress,
      isWatched: hasReachedWatchedThreshold(watchProgress, record.lengthSeconds),
    }
  }

  return {
    ...record,
    isWatched: hasReachedWatchedThreshold(record.watchProgress, record.lengthSeconds),
  }
}

const timeWatched = record => typeof record.timeWatched === 'number' ? record.timeWatched : -Infinity

/** Sorts history newest first, with progress-only records that have no watch time last. */
export function compareHistoryRecordsNewestFirst(a, b) {
  return (timeWatched(b) - timeWatched(a)) || 0
}

/**
 * Sorts stored history newest first and keeps one record per video: the
 * newest, or the first stored when several were watched at the same time.
 * Older sync runs could store a video twice.
 * @param {object[]} records
 * @returns {{ records: object[], duplicateIds: unknown[] }}
 */
export function newestUniqueHistoryRecords(records) {
  // Startup reads the whole history. Sorting positions by watch times copied
  // into a typed array is several times faster than comparing the records,
  // whose varying shapes make each property read slow.
  const times = new Float64Array(records.length)
  const order = new Uint32Array(records.length)
  for (let index = 0; index < records.length; index++) {
    times[index] = timeWatched(records[index])
    order[index] = index
  }
  // Like compareHistoryRecordsNewestFirst, keeping the stored order for equal times.
  order.sort((a, b) => (times[b] - times[a]) || (a - b))
  const seen = new Set()
  const duplicateIds = []
  const unique = []
  for (const index of order) {
    const record = records[index]
    if (seen.has(record.videoId)) {
      duplicateIds.push(record._id)
    } else {
      seen.add(record.videoId)
      unique.push(record)
    }
  }
  return { records: unique, duplicateIds }
}

/**
 * Takeout entries only know the title, channel and watch time, so the saved
 * record keeps its details (duration, resume position, thumbnail) and the
 * import only fills fields it lacks and moves the watch time forward.
 */
export function mergeTakeoutHistoryRecord(current, imported) {
  if (!current) return imported
  const merged = { ...current }
  // The channel name and ID only belong together, so fill neither when the saved one points elsewhere
  const sameChannel = (!current.authorId || current.authorId === imported.authorId) &&
    (!current.author || current.author === imported.author)
  for (const [key, value] of Object.entries(imported)) {
    if ((key === 'author' || key === 'authorId') && !sameChannel) continue
    if (merged[key] == null || merged[key] === '') merged[key] = value
  }
  merged.timeWatched = Math.max(current.timeWatched ?? 0, imported.timeWatched)
  merged.watchProgress = Math.max(current.watchProgress ?? 0, imported.watchProgress)
  merged.isWatched = current.isWatched === true || imported.isWatched === true
  return merged
}

/**
 * LibreTube backups, Invidious exports, and the YouTube account's watch
 * history have no watch times, and without a saved position the import counts
 * a video as watched. A saved record keeps its watch time and progress, and
 * the import only fills what it lacks.
 */
export function mergeUndatedHistoryRecord(current, imported) {
  if (!current) return imported
  const merged = mergeTakeoutHistoryRecord(current, imported)
  const watchProgress = current.watchProgress ?? imported.watchProgress
  return {
    ...merged,
    timeWatched: current.timeWatched ?? imported.timeWatched,
    watchProgress,
    // Records that only save the position have no watched status
    isWatched: current.isWatched ?? (current.watchProgress != null
      ? hasReachedWatchedThreshold(watchProgress, merged.lengthSeconds)
      : imported.isWatched),
  }
}

/**
 * The route query that reopens a video in the playlist its history entry was last played from.
 * @param {{ lastViewedPlaylistId?: string, lastViewedPlaylistType?: string, lastViewedPlaylistItemId?: string } | null | undefined} entry
 * @returns {{ playlistId?: string, playlistType?: string, playlistItemId?: string }}
 */
export function lastViewedPlaylistQuery(entry) {
  if (!entry?.lastViewedPlaylistId) return {}
  return {
    playlistId: entry.lastViewedPlaylistId,
    playlistType: entry.lastViewedPlaylistType,
    playlistItemId: entry.lastViewedPlaylistItemId,
  }
}
