// @ts-check
import { getSearchHistoryEntryKeyFromEntry, normalizeSearchHistoryEntry } from '../../search-history.js'
import { withLock } from './locks.js'

/**
 * A synced search. Devices give the same search their own `_id`, so the
 * collection names each one by its query and filters, see
 * `getSearchHistoryEntryKey`.
 * @typedef {Omit<ReturnType<typeof normalizeSearchHistoryEntry>, '_id'>} SyncedSearch
 */

/**
 * The searches of the `searchHistory` collection, and the removals that every
 * device applies to its own copies. A removal or a clear hides the searches
 * last made at or before its time.
 * @typedef {object} SearchHistorySync
 * @property {SyncedSearch[]} entries Newest first
 * @property {{ key: string, at: number }[]} removals Searches removed by key
 * @property {number} clearedAt When the history was last cleared, or 0
 */

/**
 * Removals and the last clear of this device that sync has not shared yet.
 * @typedef {{ removals: { key: string, at: number }[], clearedAt: number }} SearchHistorySyncMarks
 */

/**
 * @param {unknown} value
 * @returns {value is Record<string, any>}
 */
function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * The collection as devices store it. Versions from before searches on other
 * platforms were saved would take them for searches on YouTube, and upload them
 * as such. They ignore `platformEntries` and drop it from the collection, which
 * the next sync of a device that has the searches puts back.
 * @param {SearchHistorySync} sync
 */
function toCollection({ entries, removals, clearedAt }) {
  const platformEntries = entries.filter(entry => entry.searchSettings.platform !== undefined)
  return {
    entries: entries.filter(entry => entry.searchSettings.platform === undefined),
    ...(platformEntries.length > 0 ? { platformEntries } : {}),
    removals,
    clearedAt,
  }
}

const isTime = (/** @type {unknown} */ value) => typeof value === 'number' && Number.isFinite(value) && value > 0
const compareText = (/** @type {string} */ a, /** @type {string} */ b) => a < b ? -1 : a > b ? 1 : 0

/**
 * @param {Map<string, number>} removals
 * @param {unknown} list
 */
function addRemovals(removals, list) {
  if (!Array.isArray(list)) return
  for (const removal of list) {
    if (!isRecord(removal) || typeof removal.key !== 'string' || !isTime(removal.at)) continue
    removals.set(removal.key, Math.max(removals.get(removal.key) ?? 0, removal.at))
  }
}

/**
 * @param {Map<string, number>} removals
 * @param {number} clearedAt
 * @param {number | null} cutoff
 * @returns {{ key: string, at: number }[]}
 */
function liveRemovals(removals, clearedAt, cutoff) {
  // A removal at or before the clear, or the retention cutoff, hides no search
  // that the clear or the retention leaves.
  return [...removals]
    .filter(([, at]) => at > clearedAt && (cutoff === null || at >= cutoff))
    .map(([key, at]) => ({ key, at }))
    .sort((a, b) => compareText(a.key, b.key))
}

/**
 * Whether the removals and the clear hide a search.
 * @param {{ lastUpdatedAt: number }} entry
 * @param {string} key
 * @param {{ removals: ReadonlyMap<string, number>, clearedAt: number, cutoff: number | null }} marks
 */
export function isSearchRemoved(entry, key, { removals, clearedAt, cutoff }) {
  return entry.lastUpdatedAt <= clearedAt ||
    entry.lastUpdatedAt <= (removals.get(key) ?? 0) ||
    (cutoff !== null && entry.lastUpdatedAt < cutoff)
}

/**
 * @param {unknown} entry
 * @returns {SyncedSearch | null}
 */
function syncedSearch(entry) {
  if (!isRecord(entry) || typeof entry.query !== 'string' || !isTime(entry.lastUpdatedAt)) return null
  const normalized = normalizeSearchHistoryEntry(/** @type {any} */ ({ ...entry, _id: entry.query }))
  // The same fields in the same order on every device, so devices compare
  // their merges by their text.
  /** @type {SyncedSearch} */
  const search = { query: normalized.query, searchSettings: normalized.searchSettings, lastUpdatedAt: normalized.lastUpdatedAt }
  if (normalized.linkType !== undefined) search.linkType = normalized.linkType
  if (normalized.title !== undefined) search.title = normalized.title
  return search
}

/**
 * Orders two copies of the same use of a search, the preferred one first.
 * @param {SyncedSearch} a
 * @param {SyncedSearch} b
 */
function compareSameUse(a, b) {
  if ((a.title === undefined) !== (b.title === undefined)) return a.title === undefined ? 1 : -1
  return compareText(JSON.stringify(a), JSON.stringify(b))
}

/**
 * Combines the searches, removals and clears of devices, which any of them may
 * hold: the newest use of each search, unless a later removal or clear, or the
 * retention period, hides it.
 * @param {unknown[]} values Collections, see `toCollection`, or this device's searches with its removals
 * @param {number | null} [cutoff] Searches last made before it have expired
 * @returns {SearchHistorySync}
 */
export function mergeSearchHistorySync(values, cutoff = null) {
  /** @type {Map<string, SyncedSearch>} */
  const entries = new Map()
  /** @type {Map<string, number>} */
  const removals = new Map()
  let clearedAt = 0
  for (const value of values) {
    if (!isRecord(value)) continue
    if (isTime(value.clearedAt)) clearedAt = Math.max(clearedAt, /** @type {number} */ (value.clearedAt))
    addRemovals(removals, value.removals)
    for (const entry of [value.entries, value.platformEntries].flatMap(list => Array.isArray(list) ? list : [])) {
      const search = syncedSearch(entry)
      if (!search) continue
      const key = getSearchHistoryEntryKeyFromEntry(/** @type {any} */ (search))
      const existing = entries.get(key)
      // The same use can differ by the title that a link save waited for.
      // Prefer the one with a title, and pick alike on every device.
      if (!existing || search.lastUpdatedAt > existing.lastUpdatedAt ||
          (search.lastUpdatedAt === existing.lastUpdatedAt && compareSameUse(search, existing) < 0)) {
        entries.set(key, search)
      }
    }
  }
  const marks = { removals, clearedAt, cutoff }
  return {
    entries: [...entries]
      .filter(([key, entry]) => !isSearchRemoved(entry, key, marks))
      .sort(([keyA, a], [keyB, b]) => b.lastUpdatedAt - a.lastUpdatedAt || compareText(keyA, keyB))
      .map(([, entry]) => entry),
    removals: liveRemovals(removals, clearedAt, cutoff),
    clearedAt,
  }
}

/**
 * @param {SearchHistorySync} left
 * @param {SearchHistorySync} right
 */
function isSameSearchHistorySync(left, right) {
  return JSON.stringify(left) === JSON.stringify(right)
}

const MARKS_STORAGE_KEY = 'opentubex.search-history-sync-marks'

/**
 * @param {string} scope A `searchHistoryMarksScope`
 * @param {Set<string>} dataScopes
 */
function isOfDataScopes(scope, dataScopes) {
  if (dataScopes.size === 0) return false
  try {
    const parsed = JSON.parse(scope)
    return Array.isArray(parsed) && dataScopes.has(parsed[2])
  } catch {
    return false
  }
}
// The marks scopes whose searches a sync shared with their account
const SYNCED_SCOPES_STORAGE_KEY = 'opentubex.search-history-synced-scopes'

/**
 * Where removal marks are kept: each sync account's data scope has its own,
 * so another account never receives them.
 * @param {{ syncServerUrl?: string, syncServerUsername?: string }} settings
 * @param {string | null} dataScope
 */
export function searchHistoryMarksScope(settings, dataScope) {
  return JSON.stringify([settings.syncServerUrl ?? '', settings.syncServerUsername ?? '', dataScope])
}

/**
 * The removals and clears of each data scope that the next sync shares. Every
 * window and the Android background sync share them through the storage.
 * @param {Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null} storage
 */
export function createSearchHistorySyncMarks(storage) {
  /**
   * @param {Record<string, SearchHistorySyncMarks>} left
   * @param {Record<string, SearchHistorySyncMarks>} right
   */
  function combineAll(left, right) {
    /** @type {Record<string, SearchHistorySyncMarks>} */
    const all = {}
    for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
      const removals = new Map()
      addRemovals(removals, left[key]?.removals)
      addRemovals(removals, right[key]?.removals)
      const clearedAt = Math.max(isTime(left[key]?.clearedAt) ? left[key].clearedAt : 0, isTime(right[key]?.clearedAt) ? right[key].clearedAt : 0)
      all[key] = { removals: liveRemovals(removals, clearedAt, null), clearedAt }
    }
    return all
  }

  // Without a working storage, the marks stay in this window until it closes.
  /** @type {Record<string, SearchHistorySyncMarks>} */
  let unsaved = {}
  // Set while the storage refuses writes, so reads include the refused ones
  let writeFailed = false
  // Removed separate profiles whose marks, or note that their searches were
  // shared, the storage still holds because it refused to drop them
  /** @type {Set<string>} */
  let forgottenMarks = new Set()
  /** @type {Set<string>} */
  let forgottenSyncedScopes = new Set()

  /** @param {Record<string, SearchHistorySyncMarks>} all */
  const withoutForgotten = all => forgottenMarks.size === 0
    ? all
    : Object.fromEntries(Object.entries(all).filter(([scope]) => !isOfDataScopes(scope, forgottenMarks)))

  /** @returns {Record<string, SearchHistorySyncMarks>} */
  function readAll() {
    try {
      const saved = storage ? JSON.parse(storage.getItem(MARKS_STORAGE_KEY) ?? '{}') : unsaved
      // Marks only grow until a sync uploads them, so the refused ones combine
      // with the ones other windows saved meanwhile.
      return withoutForgotten(writeFailed ? combineAll(isRecord(saved) ? saved : {}, unsaved) : isRecord(saved) ? saved : {})
    } catch {
      return withoutForgotten(unsaved)
    }
  }

  /** @param {Record<string, SearchHistorySyncMarks>} all */
  function writeAll(all) {
    unsaved = all
    try {
      if (Object.keys(all).length === 0) storage?.removeItem(MARKS_STORAGE_KEY)
      else storage?.setItem(MARKS_STORAGE_KEY, JSON.stringify(all))
      writeFailed = false
      // Reads leave them out, so the storage no longer holds them.
      if (storage) forgottenMarks = new Set()
    } catch {
      writeFailed = true
    }
  }

  // Scopes the storage refused to save, which a later sync saves again
  /** @type {Set<string>} */
  let unsavedSyncedScopes = new Set()

  /** @returns {string[]} */
  function readSavedSyncedScopes() {
    try {
      const saved = storage ? JSON.parse(storage.getItem(SYNCED_SCOPES_STORAGE_KEY) ?? '[]') : []
      return Array.isArray(saved) ? saved.filter(scope => typeof scope === 'string' && !isOfDataScopes(scope, forgottenSyncedScopes)) : []
    } catch {
      return []
    }
  }

  // A `searchHistoryMarksScope`, so never an inherited property's name
  const scopeKey = (/** @type {string | null} */ scope) => scope ?? ''

  /**
   * @param {string | null} scope
   * @returns {SearchHistorySyncMarks}
   */
  function read(scope) {
    const saved = readAll()[scopeKey(scope)]
    const removals = new Map()
    addRemovals(removals, saved?.removals)
    const clearedAt = isTime(saved?.clearedAt) ? /** @type {number} */ (saved?.clearedAt) : 0
    return { removals: liveRemovals(removals, clearedAt, null), clearedAt }
  }

  /**
   * Other windows change the marks too, so changes read and write them while
   * holding a lock all windows share.
   * @param {string | null} scope
   * @param {(marks: SearchHistorySyncMarks) => SearchHistorySyncMarks} update
   * @returns {Promise<void>}
   */
  async function update(scope, update) {
    await withLock(MARKS_STORAGE_KEY, () => {
      const all = readAll()
      const next = update(read(scope))
      if (next.removals.length === 0 && next.clearedAt === 0) delete all[scopeKey(scope)]
      else all[scopeKey(scope)] = next
      writeAll(all)
    })
  }

  return {
    read,

    /**
     * @param {string | null} scope
     * @param {string} key The removed search's key
     * @param {number} [at]
     */
    remove(scope, key, at = Date.now()) {
      return update(scope, marks => {
        // A stale window or a clock set back must not shorten a removal.
        const previous = marks.removals.find(removal => removal.key === key)?.at ?? 0
        return { ...marks, removals: [...marks.removals.filter(removal => removal.key !== key), { key, at: Math.max(previous, at) }] }
      })
    },

    /**
     * Records a clear, which replaces the removals it covers.
     * @param {string | null} scope
     * @param {number} [at]
     */
    clear(scope, at = Date.now()) {
      return update(scope, marks => ({ removals: marks.removals.filter(removal => removal.at > at), clearedAt: Math.max(marks.clearedAt, at) }))
    },

    /**
     * Forgets the marks a sync uploaded, keeping the ones made since.
     * @param {string | null} scope
     * @param {SearchHistorySyncMarks} sent
     */
    forget(scope, sent) {
      const sentAt = new Map(sent.removals.map(removal => [removal.key, removal.at]))
      return update(scope, marks => ({
        removals: marks.removals.filter(removal => removal.at > (sentAt.get(removal.key) ?? 0)),
        clearedAt: marks.clearedAt > sent.clearedAt ? marks.clearedAt : 0,
      }))
    },

    /**
     * Records that a sync is about to share this scope's searches with its
     * account. Before the upload, so removals made while it runs are marked too.
     * Rejects when the storage refuses it.
     * @param {string | null} scope
     */
    markSynced(scope) {
      if (scope === null) return Promise.resolve()
      // Async, so a refused write rejects instead of throwing inside the lock
      return withLock(MARKS_STORAGE_KEY, async () => {
        const saved = readSavedSyncedScopes()
        if (storage && saved.includes(scope)) return
        unsavedSyncedScopes.add(scope)
        // A refused write throws, so the sync uploads nothing it would not
        // remember after a restart. A later sync saves it again.
        storage?.setItem(SYNCED_SCOPES_STORAGE_KEY, JSON.stringify([...new Set([...saved, ...unsavedSyncedScopes])]))
        if (storage) {
          unsavedSyncedScopes = new Set()
          forgottenSyncedScopes = new Set()
        }
      })
    },

    /**
     * Whether a sync shared, or began to share, this scope's searches with
     * its account, which then needs removals made while search sync is off.
     * @param {string | null} scope
     */
    hasSynced(scope) {
      return scope !== null && (unsavedSyncedScopes.has(scope) || readSavedSyncedScopes().includes(scope))
    },

    /**
     * Forgets the marks of a removed separate profile, so a profile restored
     * with its ID later starts without them.
     * @param {string} dataScope
     */
    forgetDataScope(dataScope) {
      const dataScopes = new Set([dataScope])
      return withLock(MARKS_STORAGE_KEY, async () => {
        // Until the storage drops them, reads leave them out.
        forgottenMarks.add(dataScope)
        forgottenSyncedScopes.add(dataScope)
        writeAll(readAll())
        unsavedSyncedScopes = new Set([...unsavedSyncedScopes].filter(scope => !isOfDataScopes(scope, dataScopes)))
        try {
          storage?.setItem(SYNCED_SCOPES_STORAGE_KEY, JSON.stringify(readSavedSyncedScopes()))
          if (storage) forgottenSyncedScopes = new Set()
        } catch {}
      })
    },

    /** Forgets every account's marks, for when the device leaves its account. */
    clearAll() {
      return withLock(MARKS_STORAGE_KEY, () => {
        writeAll({})
        unsavedSyncedScopes = new Set()
        try {
          storage?.removeItem(SYNCED_SCOPES_STORAGE_KEY)
        } catch {}
      })
    },
  }
}

export const searchHistorySyncMarks = createSearchHistorySyncMarks(typeof localStorage === 'undefined' ? null : localStorage)

/**
 * Merges this device's search history with the synced one. The searches the
 * removals hide go on this device too, and the merged collection keeps the
 * removals so devices that sync later remove them as well.
 * @param {{ getSearchHistory: () => Promise<unknown>, putSearchHistory: (value: ReturnType<typeof toCollection>) => Promise<void> }} client
 * @param {{ dispatch: (type: string, payload?: unknown) => Promise<any> }} store
 * @param {{ dataScope: string | null, marksScope: string, cutoff: number | null, marks?: ReturnType<typeof createSearchHistorySyncMarks>, handlers: { find: () => Promise<any[]> } }} options
 *   `dataScope` is the profile data the sync merges, `marksScope` its
 *   `searchHistoryMarksScope`, `handlers` the search history's datastore handlers
 * @returns {Promise<{ merged: SearchHistorySync, sent: SearchHistorySyncMarks }>} the merged
 *   collection, and the marks of this device it holds
 */
export async function syncSearchHistory(client, store, { dataScope, marksScope, cutoff, marks = searchHistorySyncMarks, handlers }) {
  // The saved searches, as the Android background sync loads none into the store
  await marks.markSynced(marksScope)
  const [remoteValue, local] = await Promise.all([client.getSearchHistory(), handlers.find()])
  const remote = mergeSearchHistorySync([remoteValue])
  // Searches saved after this read are newer than every removal, so applying
  // the merge keeps them, and the sync they schedule uploads them.
  const applied = mergeSearchHistorySync([
    { entries: local, ...marks.read(marksScope) },
    remote,
  ], cutoff)
  // The datastore leaves out searches removed in any window since the read.
  await store.dispatch('applySyncedSearchHistory', {
    scope: dataScope,
    entries: applied.entries,
    removals: applied.removals,
    clearedAt: applied.clearedAt,
    cutoff,
  })
  // So does the upload, with the marks of those removals.
  const sent = marks.read(marksScope)
  const merged = mergeSearchHistorySync([applied, sent], cutoff)
  if (!isSameSearchHistorySync(merged, remote)) await client.putSearchHistory(toCollection(merged))
  return { merged, sent }
}
