// @ts-check

/**
 * The sync server snapshot holds the last synced state of every collection,
 * which each sync merges against. It is one JSON document of several
 * megabytes, most of it one baseline per synced history entry. Saved as one
 * setting, every change rewrote all of it, so it is stored in parts instead,
 * and a save writes only the parts that changed.
 *
 * Its collections are its top-level entries and, under `scopes`, those of
 * each separate profile. Each entry of a collection that is an object is a
 * part of its own; other collections are one part. Parts are rows whose ID
 * is the JSON of their path in the snapshot, and whose text is the JSON of
 * `[position, value]`. The value of an object that is split into parts is
 * `{}`. Positions keep the order of keys within each object: a save keeps
 * the positions of the keys still in the same order and gives new positions
 * only to the others.
 */

// Changes whenever any process writes the parts, see `writeRowsAsync`
const REVISION_KEY = 'snapshotRevision'
// A write that keeps losing to other processes gives up instead of spinning.
const WRITE_ATTEMPTS = 5

/**
 * A part of a saved snapshot: an object split into parts, with its entries
 * in order, or a value. The snapshot itself has no position.
 * @typedef {{ position: number, value?: unknown, entries?: Map<string, Part> }} Part
 */

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * How many levels below a top-level entry of the snapshot are split into
 * parts: a separate profile's collections are two levels below `scopes`.
 * @param {string} key
 */
function splitLevels(key) {
  return key === 'scopes' ? 3 : 1
}

/**
 * Whether two parsed JSON values have the same JSON
 * @param {unknown} a
 * @param {unknown} b
 * @returns {boolean}
 */
function equal(a, b) {
  if (a === b) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false
    for (let index = 0; index < a.length; index++) {
      if (!equal(a[index], b[index])) return false
    }
    return true
  }
  if (Array.isArray(b)) return false
  const keys = Object.keys(a)
  const otherKeys = Object.keys(b)
  if (keys.length !== otherKeys.length) return false
  for (let index = 0; index < keys.length; index++) {
    if (keys[index] !== otherKeys[index] || !equal(a[keys[index]], b[keys[index]])) return false
  }
  return true
}

/**
 * Which of the positions to keep: the most that are already in order.
 * @param {(number | undefined)[]} positions undefined for keys without one
 * @returns {boolean[]}
 */
function keptPositions(positions) {
  const kept = positions.map(position => position !== undefined)
  let previous = -Infinity
  let ordered = true
  for (const position of positions) {
    if (position === undefined) continue
    if (position <= previous) {
      ordered = false
      break
    }
    previous = position
  }
  if (ordered) return kept
  // The longest increasing subsequence, see Patience sorting
  /** @type {number[]} the index that ends each length's best subsequence */
  const ends = []
  /** @type {number[]} */
  const before = new Array(positions.length)
  for (let index = 0; index < positions.length; index++) {
    const position = positions[index]
    if (position === undefined) continue
    let low = 0
    let high = ends.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (/** @type {number} */ (positions[ends[middle]]) < position) low = middle + 1
      else high = middle
    }
    before[index] = low > 0 ? ends[low - 1] : -1
    ends[low] = index
  }
  kept.fill(false)
  for (let index = ends.length > 0 ? ends[ends.length - 1] : -1; index >= 0; index = before[index]) kept[index] = true
  return kept
}

/**
 * The positions of keys in their order, keeping as many of their saved
 * positions as possible.
 * @param {(number | undefined)[]} previous the saved position of each key
 * @returns {number[]}
 */
function positionsOf(previous) {
  const kept = keptPositions(previous)
  /** @type {number[]} */
  const positions = new Array(previous.length)
  for (let start = 0; start < previous.length;) {
    if (kept[start]) {
      positions[start] = /** @type {number} */ (previous[start])
      start++
      continue
    }
    let end = start
    while (end < previous.length && !kept[end]) end++
    const low = start > 0 ? positions[start - 1] : undefined
    const high = end < previous.length ? /** @type {number} */ (previous[end]) : undefined
    const count = end - start
    for (let offset = 0; offset < count; offset++) {
      positions[start + offset] = low === undefined
        ? (high === undefined ? offset : high - count + offset)
        : high === undefined ? low + 1 + offset : low + (high - low) * (offset + 1) / (count + 1)
    }
    start = end
  }
  for (let index = 1; index < positions.length; index++) {
    // Positions between two others ran out of precision, so start over.
    if (!(positions[index] > positions[index - 1])) return previous.map((_, position) => position)
  }
  return positions
}

/**
 * @param {string} value the snapshot's JSON
 * @returns {Record<string, unknown>}
 */
function parseSnapshot(value) {
  let snapshot
  try {
    snapshot = JSON.parse(value)
  } catch {}
  // Readers take anything else for an empty snapshot.
  return isPlainObject(snapshot) ? snapshot : {}
}

/**
 * The parts that store `snapshot`, and the rows that turn the parts of
 * `saved` into them. Unchanged values are compared, not serialized.
 * @param {Map<string, Part>} saved the snapshot's entries as saved
 * @param {Record<string, unknown>} snapshot
 */
export function diffSnapshot(saved, snapshot) {
  /** @type {[string, string][]} */
  const changed = []
  /** @type {string[]} */
  const removed = []
  /**
   * @param {Part} part
   * @param {string[]} path
   */
  const remove = (part, path) => {
    removed.push(JSON.stringify(path))
    for (const [key, entry] of part.entries ?? []) remove(entry, [...path, key])
  }
  /**
   * @param {Map<string, Part> | undefined} before
   * @param {Record<string, unknown>} after
   * @param {string[]} path
   * @param {(key: string) => number} levelsOf
   * @returns {Map<string, Part>}
   */
  const compareEntries = (before, after, path, levelsOf) => {
    const keys = Object.keys(after)
    const parts = keys.map(key => before?.get(key))
    const positions = positionsOf(parts.map(part => part?.position))
    /** @type {Map<string, Part>} */
    const entries = new Map()
    for (let index = 0; index < keys.length; index++) {
      const key = keys[index]
      entries.set(key, compare(parts[index], after[key], path, key, positions[index], levelsOf(key)))
    }
    for (const [key, part] of before ?? []) {
      if (!entries.has(key)) remove(part, [...path, key])
    }
    return entries
  }
  /**
   * @param {Part | undefined} before
   * @param {unknown} value
   * @param {string[]} parent
   * @param {string} key
   * @param {number} position
   * @param {number} levels
   * @returns {Part}
   */
  const compare = (before, value, parent, key, position, levels) => {
    const moved = before?.position !== position
    if (levels > 0 && isPlainObject(value)) {
      const path = [...parent, key]
      if (moved || !before?.entries) changed.push([JSON.stringify(path), JSON.stringify([position, {}])])
      return { position, entries: compareEntries(before?.entries, value, path, () => levels - 1) }
    }
    // Most parts are unchanged, so their path is only built for a change.
    // An empty object read from a row is the same as a split one.
    if (!moved && before && (before.entries
      ? before.entries.size === 0 && isPlainObject(value) && Object.keys(value).length === 0
      : equal(before.value, value))) return before
    const path = [...parent, key]
    for (const [entry, part] of before?.entries ?? []) remove(part, [...path, entry])
    changed.push([JSON.stringify(path), JSON.stringify([position, value])])
    return { position, value }
  }
  const entries = compareEntries(saved, snapshot, [], splitLevels)
  return { entries, changed, removed }
}

/**
 * The parts that rows store
 * @param {Iterable<[string, string]>} rows
 * @returns {Map<string, Part>} the snapshot's entries
 */
export function partsFromRows(rows) {
  /** @type {Part} */
  const root = { position: 0, entries: new Map() }
  for (const [id, data] of rows) {
    /** @type {string[]} */
    const path = JSON.parse(id)
    const [position, value] = JSON.parse(data)
    let parent = root
    for (let index = 0; index < path.length - 1; index++) {
      const entries = /** @type {Map<string, Part>} */ (parent.entries)
      let part = entries.get(path[index])
      // An object's entries can come before its own row.
      if (!part?.entries) entries.set(path[index], part = { position: part?.position ?? 0, entries: new Map() })
      parent = part
    }
    const entries = /** @type {Map<string, Part>} */ (parent.entries)
    const key = path[path.length - 1]
    const part = entries.get(key)
    if (isPlainObject(value) && Object.keys(value).length === 0) {
      entries.set(key, { position, entries: part?.entries ?? new Map() })
    } else {
      entries.set(key, { position, value })
    }
  }
  /** @param {Part} part */
  const sort = part => {
    if (!part.entries) return
    part.entries = new Map([...part.entries].sort(([, a], [, b]) => a.position - b.position))
    for (const entry of part.entries.values()) sort(entry)
  }
  sort(root)
  return /** @type {Map<string, Part>} */ (root.entries)
}

/**
 * The JSON of the snapshot that parts store
 * @param {Map<string, Part>} entries
 * @returns {string}
 */
export function snapshotJson(entries) {
  return `{${Array.from(entries, ([key, part]) => (
    `${JSON.stringify(key)}:${part.entries ? snapshotJson(part.entries) : JSON.stringify(part.value)}`
  )).join(',')}}`
}

function newRevision() {
  const bytes = crypto.getRandomValues(new Uint8Array(12))
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * Keeps the snapshot in a datastore of its own. The parts saved last are
 * kept in memory, so a save only compares the new ones with them. When
 * another process saved meanwhile, such as another browser tab, the write
 * fails and the save reads the parts again.
 *
 * Earlier versions kept the snapshot as a setting. Before its first read or
 * save, the store takes it over from there.
 * @param {() => import('./sqlite.js').SqliteDatastore} getDatastore
 * @param {{ read: () => Promise<unknown>, remove: () => Promise<void> }} legacySetting
 *   the snapshot setting of earlier versions: its value, if it has one, and its removal
 */
export function createSyncSnapshotStore(getDatastore, legacySetting) {
  /** @type {{ revision: unknown, entries: Map<string, Part>, json?: string } | null} */
  let saved = null
  /** @type {Promise<void> | null} */
  let migration = null
  let queue = Promise.resolve()

  /**
   * Runs operations one at a time, each after the snapshot setting of
   * earlier versions was taken over.
   * @template T
   * @param {() => Promise<T>} operation
   * @returns {Promise<T>}
   */
  function run(operation) {
    const result = queue.then(async () => {
      await migrate()
      return operation()
    })
    queue = result.then(() => {}, () => {})
    return result
  }

  // Reads the parts again only when another process saved them meanwhile.
  async function load() {
    const { rows, meta } = await getDatastore().readRowsAsync(REVISION_KEY, saved?.revision)
    if (!rows && saved) return saved
    saved = { revision: meta, entries: partsFromRows(rows ?? []) }
    return saved
  }

  /** @param {string} value */
  async function write(value) {
    const snapshot = parseSnapshot(value)
    for (let attempt = 1; ; attempt++) {
      // Compared with what is stored now, so a save that matches a stale copy still writes.
      const current = await load()
      const { entries, changed, removed } = diffSnapshot(current.entries, snapshot)
      if (changed.length === 0 && removed.length === 0) return
      const revision = newRevision()
      if (await getDatastore().writeRowsAsync(changed, removed, { key: REVISION_KEY, expected: current.revision, next: revision })) {
        saved = { revision, entries }
        return
      }
      saved = null
      if (attempt === WRITE_ATTEMPTS) throw new Error('Could not save the sync snapshot while others saved it')
    }
  }

  // An older version may have saved a newer snapshot as the setting after
  // this store took it over, so whenever it holds one, that one is newer.
  // Taking it over again after an interruption writes the same value.
  function migrate() {
    migration ??= (async () => {
      const value = await legacySetting.read()
      if (value === undefined) return
      await write(typeof value === 'string' ? value : '{}')
      await legacySetting.remove()
    })().catch(error => {
      // Reads and saves fail until the setting was taken over, as a store
      // that was saved first would lose to it on the next start.
      migration = null
      throw error
    })
    return migration
  }

  return {
    /**
     * The saved snapshot's JSON
     * @returns {Promise<string>}
     */
    read: () => run(async () => {
      const current = await load()
      current.json ??= snapshotJson(current.entries)
      return current.json
    }),
    /**
     * Saves a snapshot, writing only the parts that changed.
     * @param {string} value its JSON
     */
    write: value => run(() => write(value)),
  }
}
