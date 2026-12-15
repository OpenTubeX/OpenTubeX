import Datastore from '@seald-io/nedb'
import Cursor from '@seald-io/nedb/lib/cursor.js'
import model from '@seald-io/nedb/lib/model.js'
import { uid } from '@seald-io/nedb/lib/customUtils.js'
import { idQuerySelections } from './idQuery.js'
import { SCHEMA_VERSION } from './sqliteSchemaVersion.js'

const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/
// Limits for each committed batch while importing a legacy datastore. They
// keep bridge and worker messages bounded on mobile and web, and keep each
// synchronous step short on desktop, where the main process also draws frames.
const MIGRATION_BATCH_SIZE = 2000
const MIGRATION_BATCH_BYTES = 1024 * 1024

const nextTask = () => new Promise(resolve => setTimeout(resolve, 0))

const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS docs (id PRIMARY KEY NOT NULL, data TEXT NOT NULL, has_children INTEGER NOT NULL DEFAULT 0) WITHOUT ROWID',
  'CREATE TABLE IF NOT EXISTS children (parent NOT NULL, pos INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (parent, pos)) WITHOUT ROWID',
  'CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY NOT NULL, value) WITHOUT ROWID',
  // Hash of each legacy document as imported, to find what an older version
  // changed in the legacy file after this database was created.
  'CREATE TABLE IF NOT EXISTS legacy_base (id PRIMARY KEY NOT NULL, hash TEXT NOT NULL) WITHOUT ROWID',
]

// LibraryDatabasePlugin.java prefetches startup queries with this statement.
const SELECT_DOCS = 'SELECT id, data, has_children FROM docs'
const SELECT_DOCS_WITH_DATE = 'SELECT id, data, has_children, instr(data, \'"$$date"\') > 0 FROM docs'
const SELECT_CHILDREN_OF = 'SELECT parent, data FROM children'
const SELECT_CHILDREN_OF_WITH_DATE = 'SELECT parent, data, instr(data, \'"$$date"\') > 0 FROM children'
// Long enough for startup to reach the read, short enough not to keep an
// unused copy of a large datastore in memory.
const PREFETCH_LIFETIME_MS = 30_000

const SQL = {
  all: SELECT_DOCS,
  allData: 'SELECT data FROM docs',
  byId: `${SELECT_DOCS} WHERE id = ?`,
  byIds: `${SELECT_DOCS} WHERE id IN (SELECT value FROM json_each(?))`,
  existingIds: 'SELECT id FROM docs WHERE id IN (SELECT value FROM json_each(?))',
  existingId: 'SELECT id FROM docs WHERE id = ?',
  exceptIds: `${SELECT_DOCS} WHERE id NOT IN (SELECT value FROM json_each(?))`,
  upsert: 'INSERT INTO docs (id, data, has_children) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET data = excluded.data, has_children = excluded.has_children',
  insert: 'INSERT INTO docs (id, data, has_children) VALUES (?, ?, ?)',
  remove: 'DELETE FROM docs WHERE id = ?',
  removeByIds: 'DELETE FROM docs WHERE id IN (SELECT value FROM json_each(?))',
  changes: 'SELECT changes()',
  children: 'SELECT pos, data FROM children WHERE parent = ? ORDER BY pos',
  allChildren: 'SELECT parent, data FROM children ORDER BY parent, pos',
  childrenOf: 'SELECT parent, data FROM children WHERE parent IN (SELECT value FROM json_each(?)) ORDER BY parent, pos',
  childrenOfOne: 'SELECT parent, data FROM children WHERE parent = ? ORDER BY pos',
  nextChild: 'SELECT coalesce(max(pos) + 1, 0) FROM children WHERE parent = ?',
  minChild: 'SELECT coalesce(min(pos), 0) FROM children WHERE parent = ?',
  insertChild: 'INSERT INTO children (parent, pos, data) VALUES (?, ?, ?)',
  removeChild: 'DELETE FROM children WHERE parent = ? AND pos = ?',
  removeChildren: 'DELETE FROM children WHERE parent = ?',
  removeChildrenByIds: 'DELETE FROM children WHERE parent IN (SELECT value FROM json_each(?))',
  updateChild: 'UPDATE children SET data = ? WHERE parent = ? AND pos = ?',
  count: 'SELECT count(*) FROM docs',
  removeAll: 'DELETE FROM docs',
  removeAllChildren: 'DELETE FROM children',
  allRows: 'SELECT id, data FROM docs',
  getMeta: 'SELECT value FROM meta WHERE key = ?',
  // Fails the transaction it starts, as `id` is NOT NULL, unless `meta` holds the value.
  guardMeta: 'INSERT INTO docs (id, data) SELECT NULL, NULL WHERE (SELECT value FROM meta WHERE key = ?) IS NOT ?',
  getMetas: 'SELECT key, value FROM meta WHERE key IN (SELECT value FROM json_each(?))',
  setMeta: 'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
  setBase: 'INSERT INTO legacy_base (id, hash) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET hash = excluded.hash',
  removeBase: 'DELETE FROM legacy_base WHERE id = ?',
}

/** The `meta` key that keeps that an update ran, see `SqliteDatastore`. */
const updateKey = update => `update:${update.key}`

/**
 * Primary keys keep strings and numbers as native SQLite values, so `'5'` and
 * `5` stay distinct like in NeDB. Other types use a prefixed serialization;
 * the prefix is not NUL, which native string APIs would truncate.
 */
function keyOf(id) {
  return typeof id === 'string' || typeof id === 'number' ? id : `\u0001${model.serialize({ id })}`
}

/** Keys that lookups pass to SQLite as they are, which JSON keeps only for finite numbers. */
// Below this, NeDB's own matcher is as fast
const SET_MATCH_MIN_VALUES = 16

/**
 * NeDB's $in matcher compares every document with every selected value, so
 * reads of many IDs, such as of every subscribed channel, take quadratic
 * time. This matches large selections of strings and numbers with a Set
 * instead, also against members of array values, as NeDB does.
 * @param {Record<string, any>} query
 * @returns {Record<string, any>}
 */
export function withSetMatching(query) {
  if (query === null || typeof query !== 'object' || Object.hasOwn(query, '$where')) return query
  /** @type {Map<string, Set<string | number>> | null} */
  let sets = null
  for (const [field, value] of Object.entries(query)) {
    const values = value?.$in
    if (!FIELD_NAME.test(field) || !Array.isArray(values) || Object.keys(value).length !== 1 ||
      values.length < SET_MATCH_MIN_VALUES || !values.every(item => typeof item === 'string' || typeof item === 'number')) continue
    sets ??= new Map()
    sets.set(field, new Set(values))
  }
  if (sets === null) return query
  const selected = sets
  const rewritten = { ...query }
  for (const field of selected.keys()) delete rewritten[field]
  rewritten.$where = function () {
    for (const [field, set] of selected) {
      // NeDB also matches members of nested arrays
      const matches = value => Array.isArray(value) ? value.some(matches) : set.has(value)
      if (!matches(this[field])) return false
    }
    return true
  }
  return rewritten
}

function isPrimitiveKey(value) {
  return typeof value === 'string' || Number.isFinite(value)
}

/**
 * Keys that match their stored value through `json_each`. SQLite stores a
 * bound integer beyond 2^53 as a REAL but reads its JSON text as an INTEGER.
 */
function isJsonKey(value) {
  return typeof value === 'string' || Number.isSafeInteger(value)
}

// NeDB's reviver costs more than the parse itself. Only dates need it.
/** A stored document from its JSON text, or the document a driver's `read` already parsed. */
function deserialize(data) {
  if (typeof data !== 'string') return data
  return data.includes('"$$date"') ? model.deserialize(data) : JSON.parse(data)
}

/**
 * Validates NeDB's field-name rules without constructing a replacer closure.
 * @param {string} key
 * @param {unknown} value
 */
function checkFieldKey(key, value) {
  if (
    key.charCodeAt(0) === 36 &&
    !(key === '$$date' && typeof value === 'number') &&
    !(key === '$$deleted' && value === true) &&
    key !== '$$indexCreated' &&
    key !== '$$indexRemoved'
  ) {
    throw new Error('Field names cannot begin with the $ character')
  }
  if (key.includes('.')) throw new Error('Field names cannot contain a .')
}

/**
 * Validates every key in `value` and reports whether it contains a Date or
 * custom `toJSON` object that needs NeDB's replacer serializer.
 * @param {unknown} value
 * @returns {boolean}
 */
function validateAndNeedsNedbSerialize(value) {
  if (value === null || typeof value !== 'object') return false
  if (Array.isArray(value)) {
    let needs = false
    for (let index = 0; index < value.length; index++) {
      if (validateAndNeedsNedbSerialize(value[index])) needs = true
    }
    return needs
  }
  if (typeof value.getTime === 'function' || typeof value.toJSON === 'function') return true
  let needs = false
  for (const key in value) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) continue
    const field = value[key]
    checkFieldKey(key, field)
    if (validateAndNeedsNedbSerialize(field)) needs = true
  }
  return needs
}

/**
 * Validates NeDB key rules and serializes `doc` using V8's fast native
 * `JSON.stringify` whenever no Date/custom-toJSON values are present.
 * @param {unknown} doc
 * @returns {string}
 */
function serializeDocument(doc) {
  return validateAndNeedsNedbSerialize(doc) ? model.serialize(doc) : JSON.stringify(doc)
}

/** True when a query or modifier can read or write `field`. */
function references(value, field) {
  if (typeof value === 'function') return true
  if (value === null || typeof value !== 'object') return false
  if (Array.isArray(value)) return value.some(item => references(item, field))
  return Object.entries(value).some(([key, item]) => (
    key === field || key.startsWith(`${field}.`) || key === '$where' || references(item, field)
  ))
}

/**
 * True when `update` only appends to `field` with `$push`. Matching documents
 * then need neither their stored members loaded nor rewritten.
 */
function isAppend(update, field) {
  const push = update.$push?.[field]
  if (push === undefined) return false
  if (push !== null && typeof push === 'object' && Object.keys(push).some(key => key.startsWith('$') && key !== '$each')) return false
  const others = { ...update, $push: { ...update.$push } }
  delete others.$push[field]
  return !references(others, field)
}

/** True when `projection` keeps `field`, following NeDB's projection rules. */
function projects(projection = {}, field) {
  const keys = Object.keys(projection).filter(key => key !== '_id')
  if (keys.length === 0) return true
  return projection[keys[0]] === 1 ? projection[field] === 1 : !Object.hasOwn(projection, field)
}

function isModifierUpdate(update) {
  return Object.keys(update).some(key => key.startsWith('$'))
}

/**
 * NeDB follows inherited properties along modifier paths, so a path such as
 * `toString.call` would change a shared prototype. Field names cannot contain
 * dots and the app only modifies top-level fields.
 */
function checkModifierPaths(update) {
  for (const fields of Object.values(update)) {
    if (fields !== null && typeof fields === 'object' && Object.keys(fields).some(field => field.includes('.') || field === '__proto__')) {
      throw new Error('Modifier paths must be top-level fields')
    }
  }
}

/**
 * Statements that turn the stored members into `serialized`, keeping the
 * members that still surround the edit. Only the rows between the longest
 * common prefix and suffix are removed, and the new members between them go
 * into the positions that frees. A prepend therefore writes only the new
 * members, below the first stored position, and a swap or removal only the
 * rows it touches. When there is no room between the kept rows, the suffix
 * is rewritten after the new members instead.
 *
 * @param {unknown} id
 * @param {[number, string][]} stored rows of `SQL.children`, ordered by position
 * @param {string[]} serialized
 */
function memberDiffStatements(id, stored, serialized) {
  let prefix = 0
  while (prefix < stored.length && prefix < serialized.length && stored[prefix][1] === serialized[prefix]) prefix++
  let suffix = 0
  while (
    suffix < stored.length - prefix && suffix < serialized.length - prefix &&
    stored[stored.length - 1 - suffix][1] === serialized[serialized.length - 1 - suffix]
  ) suffix++

  const statements = []
  for (const [pos] of stored.slice(prefix, stored.length - suffix)) statements.push([SQL.removeChild, [id, pos]])

  let inserted = serialized.slice(prefix, serialized.length - suffix)
  let position
  if (prefix === 0 && suffix > 0) {
    position = stored[stored.length - suffix][0] - inserted.length
  } else {
    position = prefix > 0 ? stored[prefix - 1][0] + 1 : 0
    if (suffix > 0 && stored[stored.length - suffix][0] - position < inserted.length) {
      for (const [pos] of stored.slice(stored.length - suffix)) statements.push([SQL.removeChild, [id, pos]])
      inserted = serialized.slice(prefix)
    }
  }
  for (const child of inserted) statements.push([SQL.insertChild, [id, position++, child]])
  return statements
}

/** The document an upsert inserts when nothing matches, as NeDB builds it. */
function upsertedDocument(query, update) {
  try {
    model.checkObject(update)
    return update
  } catch {
    return model.modify(model.deepCopy(query, true), update)
  }
}

function uniqueViolation(key) {
  const error = new Error(`Can't insert key ${key}, it violates the unique constraint`)
  error.errorType = 'uniqueViolated'
  error.key = key
  return error
}

/**
 * Parses a legacy NeDB datafile exactly as NeDB loads it: deleted documents,
 * repeated updates and corrupted lines resolve the same way.
 * @param {string | null} raw
 */
export async function parseLegacyDatafile(raw) {
  if (!raw) return { data: [], indexes: [] }
  const loader = new Datastore({ inMemoryOnly: true, corruptAlertThreshold: 1 })
  const { data, indexes } = await loader.persistence.treatRawData(raw)
  return { data, indexes: Object.keys(indexes) }
}

/**
 * @typedef {[sql: string, params?: unknown[]]} Statement
 * @typedef {object} SqliteDriver
 * @property {() => Promise<{ userVersion: number, schemaEntries: [string, string][], meta: [string, unknown][] } | null>} [inspect]
 * @property {(statements: Statement[], transaction?: boolean) => Promise<unknown[][][]>} execute
 *   Runs statements in order and returns each statement's rows as arrays. With
 *   `transaction`, either every statement commits or none does.
 * @property {() => Promise<void>} drop Deletes the database.
 * @property {() => Promise<string>} [backup] Copies the database, returning the copy's name.
 * @property {(sql: string, params?: unknown[], documentColumn?: number, deferParse?: boolean) => Promise<unknown[][] | (() => unknown[][])>} [read]
 *   Runs a large read-only query. Values in `documentColumn` hold a document's
 *   JSON and may come back as the parsed document. With `deferParse`, it
 *   resolves with a function that parses the rows when called.
 * @property {() => void | Promise<void>} [close] Closes the connection; the next statement reopens it.
 * @property {(statements: Statement[]) => Promise<void>} [cleanBackups] Runs statements in every backup.
 *
 * @typedef {object} LegacySource The NeDB datastore this database replaces.
 * @property {() => Promise<{ data: object[], indexes: string[] }>} read
 * @property {() => Promise<string | null>} [fingerprint] Changes whenever the legacy data is written.
 * @property {(text: string) => string} [hash]
 * @property {() => Promise<void>} [remove] Deletes the legacy datastore, so it is not imported again.
 * @property {() => Promise<void>} [retire] Instead of `remove`, moves the legacy datastore aside
 *   in one step, where an older version no longer opens it.
 * @property {() => Promise<boolean>} [isRetired] Whether a retired legacy datastore is left.
 * @property {() => Promise<void>} [removeRetired] Deletes the retired legacy datastore.
 * @property {() => Promise<object[]>} [records] Every version of each document, including replaced ones.
 * @property {(ids: string[]) => Promise<boolean>} [removeDocuments] Rewrites the datafile without
 *   these documents, returning whether it had any.
 */

/**
 * Persists NeDB documents in SQLite, one row per document, and exposes the
 * subset of NeDB's async API the datastore handlers use. Matching, modifiers,
 * sorting and projection run through NeDB's own implementation, so queries
 * keep their exact semantics. Operations run one at a time, as in NeDB.
 *
 * `childField` stores one array per document (playlist videos) as separate
 * rows. Metadata edits then rewrite one small row instead of every member, and
 * array edits write only the members they add or remove.
 *
 * On first use, the legacy NeDB datastore is imported. It is deleted on a later
 * start, once this database has been read back from disk, so the library is
 * not stored twice. Until then an older version still opens it. When the
 * legacy data changes and the source can detect that, documents an older
 * version changed, added or deleted are applied here; documents it did not
 * touch keep their newer state. After the deletion, an older version starts
 * from an empty datastore, and only the documents it adds are applied.
 */
export class SqliteDatastore {
  /**
   * @param {object} options
   * @param {SqliteDriver} options.driver
   * @param {LegacySource} [options.legacy]
   * @param {string} [options.childField]
   * @param {string[]} [options.indexes] scalar fields used for indexed equality lookups
   * @param {string[]} [options.childIndexes] scalar fields indexed on `children` by `(parent, field)`
   * @param {string[][]} [options.compositeIndexes] multi-column scalar expression indexes on `docs`
   * @param {{ key: string, sql: string }[]} [options.updates] statements that bring documents
   *   saved by older versions up to date. Each runs once per database, when it opens, before
   *   any read; `meta` keeps that it ran under `update:<key>`. Any rerun must leave documents
   *   unchanged, since it can follow an interrupted run or a downgrade.
   * @param {(result: { changed: number, deleted: number, backup?: string }) => void} [options.onLegacyChanges]
   * @param {(result: { documents: number }) => void} [options.onLegacyImported] after importing an existing legacy file
   */
  constructor({ driver, legacy, childField, indexes = [], childIndexes = [], compositeIndexes = [], updates = [], onLegacyChanges, onLegacyImported }) {
    this.driver = driver
    this.updates = updates
    this.legacy = legacy
    this.childField = childField
    this.indexes = new Set(indexes)
    this.childIndexes = new Set(childIndexes)
    this.compositeIndexes = compositeIndexes
    this.onLegacyChanges = onLegacyChanges
    this.onLegacyImported = onLegacyImported
    this.openPromise = null
    /** Deletes the legacy datastore after opening, see `_removeLegacy` */
    this.legacyRemoval = Promise.resolve()
    this.pending = Promise.resolve()
    this.activeReads = new Set()
    // After dropDatabaseAsync, reads find nothing without recreating the database.
    this.dropped = false
    this.executor = { pushAsync: operation => this._exclusive(operation, 'concurrent-read') }
    // Counts queued writes, so a prefetched read is only used while none came after it.
    this.writes = 0
    /** @type {{ writes: number, started: boolean, rows: Promise<unknown[][]> } | null} */
    this.prefetched = null
    /** @type {Map<string, unknown> | null} */
    this._cachedMeta = null
  }

  /**
   * Starts reading every document, for the next read of every document to
   * use instead of waiting for its own. A write queued meanwhile discards it,
   * and so does not reading every document for a while.
   */
  prefetchAll() {
    if (this.prefetched) return
    const prefetched = { writes: this.writes, started: false, rows: null, expiry: null }
    prefetched.rows = this._exclusive(async () => {
      prefetched.started = true
      // Parsing waits for the read that uses it, so it does not hold up the
      // startup work that comes before that read.
      return this.dropped ? [] : this._query(SQL.all, [], true, 1, true)
    }, 'read')
    prefetched.rows.catch(() => {})
    this.prefetched = prefetched
    prefetched.expiry = setTimeout(() => {
      if (this.prefetched === prefetched) this.prefetched = null
    }, PREFETCH_LIFETIME_MS)
    prefetched.expiry.unref?.()
  }

  get autoloadPromise() {
    return this.loadDatabaseAsync()
  }

  loadDatabaseAsync() {
    this.openPromise ??= this._open().catch(error => {
      this.openPromise = null
      throw error
    })
    return this.openPromise
  }

  /**
   * Runs writers exclusively and allows concurrent read-only queries between
   * writes so independent reads (such as startup settings and seen marks)
   * overlap without violating read-after-write ordering.
   * @param {() => unknown} operation
   * @param {'write' | 'read' | 'concurrent-read' | 'unopened'} [access]
   */
  _exclusive(operation, access = 'write') {
    // Decided when it runs, so an operation queued behind a drop sees it.
    const open = () => access === 'write' || ((access === 'read' || access === 'concurrent-read') && !this.dropped)
    if (access === 'concurrent-read') {
      const result = this.pending.then(() => open() ? this.loadDatabaseAsync() : undefined).then(operation)
      const settled = result.catch(() => {})
      this.activeReads.add(settled)
      settled.finally(() => this.activeReads.delete(settled))
      return result
    }
    if (access !== 'read') this.writes++
    const barrier = this.activeReads.size > 0
      ? Promise.all([this.pending, ...this.activeReads])
      : this.pending
    const result = barrier.then(() => open() ? this.loadDatabaseAsync() : undefined).then(operation)
    this.pending = result.catch(() => {})
    return result
  }

  async _execute(statements, transaction = false) {
    return statements.length ? this.driver.execute(statements, transaction) : []
  }

  /**
   * @param {string} sql
   * @param {unknown[]} [params]
   * @param {boolean} [large] whether the result can be large
   * @param {number} [documentColumn] the column that holds documents, for `deserialize`
   * @param {boolean} [deferParse] whether a large read resolves with a function
   *   that parses its rows, see `read` in {@link SqliteDriver}
   */
  async _query(sql, params = [], large = false, documentColumn = undefined, deferParse = false) {
    if (large && this.driver.read) {
      let querySql = sql
      let dateColumn
      if (this.driver.readDateColumn && documentColumn === 1) {
        if (sql.startsWith(SELECT_DOCS)) {
          querySql = SELECT_DOCS_WITH_DATE + sql.slice(SELECT_DOCS.length)
          dateColumn = 3
        } else if (sql.startsWith(SELECT_CHILDREN_OF)) {
          querySql = SELECT_CHILDREN_OF_WITH_DATE + sql.slice(SELECT_CHILDREN_OF.length)
          dateColumn = 2
        }
      }
      return this.driver.read(querySql, params, documentColumn, deferParse, dateColumn)
    }
    return (await this.driver.execute([[sql, params]]))[0]
  }

  async _meta(key) {
    return (await this._query(SQL.getMeta, [key]))[0]?.[0] ?? null
  }

  async _open() {
    this.dropped = false
    this._cachedMeta = null
    const inspected = this.driver.inspect ? await this.driver.inspect() : null
    let version
    let schemaEntries
    if (inspected) {
      version = inspected.userVersion
      schemaEntries = inspected.schemaEntries
    } else {
      // Check before any schema statement, so a newer version's database stays untouched.
      [[[version]], schemaEntries] = await this.driver.execute([
        ['PRAGMA user_version'],
        ["SELECT type, name FROM sqlite_master WHERE (type = 'table' AND name = 'meta') OR (type = 'index' AND name LIKE 'docs_%')"],
      ])
    }
    if (version > SCHEMA_VERSION) {
      throw new Error(`This library was created by a newer version of OpenTubeX (schema ${version})`)
    }
    const hasMeta = schemaEntries.some(([type, name]) => type === 'table' && name === 'meta')
    let metaEntries = []
    if (hasMeta) {
      metaEntries = inspected
        ? inspected.meta
        : await this._query(SQL.getMetas, [JSON.stringify(['state', 'olderCopiesCleaned', 'legacyRemoved', 'legacyFingerprint', ...this.updates.map(updateKey)])])
    }
    const meta = new Map(metaEntries)
    this._cachedMeta = meta
    // A new database gets its tables and indexes in the import's commit transaction.
    if (meta.get('state') !== 'ready') {
      this._cachedMeta = null
      await this._import(!hasMeta)
      return
    }
    if (await this.legacy?.isRetired?.()) {
      // A removal stopped after retiring the legacy datastore. The base
      // describes that one, not one an older version created since.
      await this._finishRetirement()
    }
    if (this.legacy?.fingerprint && this.legacy.hash) {
      // Detecting changes needs both: the fingerprint to notice them, the hash to find them.
      try {
        await this._applyLegacyChanges()
      } catch (error) {
        // Applying them is optional. An unreadable legacy file must not lock
        // the library; the unchanged fingerprint makes the next start retry.
        console.error('Unable to apply library changes from an older version', error)
      }
    }
    const existingIndexes = new Set(
      schemaEntries.filter(([type]) => type === 'index').map(([, name]) => name)
    )
    const missingIndexStatements = [
      ...[...this.indexes]
        .filter(field => !existingIndexes.has(`docs_${field}`) || !existingIndexes.has(`docs_${field}_arrays`))
        .flatMap(field => this._indexStatements(field)),
      ...[...this.childIndexes]
        .filter(field => !existingIndexes.has(`docs_child_${field}`))
        .flatMap(field => this._childIndexStatements(field)),
      ...this.compositeIndexes
        .filter(fields => !existingIndexes.has(`docs_${fields.join('_')}`))
        .flatMap(fields => this._compositeIndexStatements(fields)),
    ]
    // In one commit, as each commit waits for the disk.
    await this._execute([
      ...missingIndexStatements,
      ...this._updateStatements(this.updates.filter(update => !meta.has(updateKey(update)))),
    ], true)
    if (this.legacy?.remove) {
      // Not awaited, so startup does not wait for the platform's storage to
      // delete it. Whatever reads or writes the legacy datastore waits instead.
      this.legacyRemoval = this._removeLegacy(meta.has('legacyRemoved')).catch(error => {
        // The next start tries again.
        console.error('Unable to delete the library copy of older versions', error)
      })
    }
  }

  /**
   * Deletes the legacy datastore. Only a later start than the import does
   * this, after reading back the marker that commits with the import, so the
   * imported documents are on disk.
   *
   * Applying an older version's changes treats every document of
   * `legacy_base` that is missing from the legacy datastore as deleted. An
   * older version that starts after the deletion creates a new legacy
   * datastore without the library, and only the documents it adds may be
   * applied from that, so the base must be gone by then. A source that can
   * retire the datastore keeps the base until the datastore has moved aside,
   * so edits and deletions in it are found until then. Otherwise the base
   * goes first. Until the removal is recorded, every start retries it.
   * @param {boolean} removed whether a start removed it before
   */
  async _removeLegacy(removed) {
    if (this.legacy.fingerprint) {
      // An older version can create it again after a downgrade. The opening
      // applied its changes then, which this waits for when that failed.
      const fingerprint = await this.legacy.fingerprint()
      if (fingerprint === null ? removed : fingerprint !== await this._meta('legacyFingerprint')) return
    } else if (removed) {
      return
    }
    if (this.legacy.retire) {
      await this.legacy.retire()
      await this._finishRetirement()
      return
    }
    await this._execute([['DELETE FROM legacy_base']], true)
    await this.legacy.remove()
    await this._execute([[SQL.setMeta, ['legacyFingerprint', null]], [SQL.setMeta, ['legacyRemoved', Date.now()]]], true)
  }

  /** Records that the retired legacy datastore is removed, then deletes it. */
  async _finishRetirement() {
    await this._execute([
      ['DELETE FROM legacy_base'],
      [SQL.setMeta, ['legacyFingerprint', null]],
      [SQL.setMeta, ['legacyRemoved', Date.now()]],
    ], true)
    try {
      await this.legacy.removeRetired()
    } catch (error) {
      // The library does not need it. The next start and the cleanup of
      // older copies try again.
      console.error('Unable to delete the library copy of older versions', error)
    }
  }

  /** Statements that run `updates` and keep that they ran. */
  _updateStatements(updates) {
    const now = Date.now()
    return updates.flatMap(update => [[update.sql], [SQL.setMeta, [updateKey(update), now]]])
  }

  async _readLegacy() {
    const legacy = await this.legacy.read()
    for (const field of legacy.indexes) {
      if (field !== '_id' && FIELD_NAME.test(field)) this.indexes.add(field)
    }
    return legacy.data
  }

  /** Statements that store a document and its members as new rows. */
  _insertStatements(key, doc) {
    const statements = []
    let data = doc
    const children = this.childField && Array.isArray(doc[this.childField]) ? doc[this.childField] : null
    // Keep the key in place so reassembled documents keep their key order.
    if (children) data = { ...doc, [this.childField]: [] }
    statements.push([SQL.insert, [key, serializeDocument(data), children ? 1 : 0]])
    if (children) {
      for (let position = 0; position < children.length; position++) {
        statements.push([SQL.insertChild, [key, position, serializeDocument(children[position])]])
      }
    }
    return statements
  }

  /**
   * Imports the legacy datastore. A large import commits in several batches,
   * so an interrupted one is discarded and repeated on the next start. The
   * state marker commits with the last batch, and only when every document
   * and member was stored. Each commit waits for the disk, so a small
   * datastore takes a single one.
   */
  async _import(fresh) {
    const fingerprint = await this.legacy?.fingerprint?.() ?? null
    const docs = this.legacy ? await this._readLegacy() : []
    let batch = fresh
      ? SCHEMA.map(sql => [sql])
      : [['DELETE FROM docs'], ['DELETE FROM children'], ['DELETE FROM meta'], ['DELETE FROM legacy_base']]
    let childCount = 0
    let batchBytes = 0
    for (const doc of docs) {
      const key = keyOf(doc._id)
      const statements = this._insertStatements(key, doc)
      childCount += statements.length - 1
      if (this.legacy.hash) statements.push([SQL.setBase, [key, this.legacy.hash(model.serialize(doc))]])
      // A large playlist can span batches; the import only counts once the
      // state marker commits.
      for (const statement of statements) {
        batch.push(statement)
        batchBytes += statement[1]?.reduce((total, value) => total + (typeof value === 'string' ? value.length : 8), 0) ?? 0
        if (batch.length >= MIGRATION_BATCH_SIZE || batchBytes >= MIGRATION_BATCH_BYTES) {
          await this._execute(batch, true)
          batch = []
          batchBytes = 0
          await nextTask()
        }
      }
    }
    batch.push(
      [SQL.setMeta, ['legacyFingerprint', fingerprint]],
      [SQL.setMeta, ['importedAt', Date.now()]],
      // Imported documents can come from a version before them.
      ...this._updateStatements(this.updates),
      [`PRAGMA user_version = ${SCHEMA_VERSION}`],
      ["INSERT INTO meta (key, value) SELECT 'state', 'ready' WHERE (SELECT count(*) FROM docs) = ? AND (SELECT count(*) FROM children) = ?", [docs.length, childCount]],
      // In the same commit, as each commit waits for the disk.
      ...[...this.indexes].flatMap(field => this._indexStatements(field)),
      ...[...this.childIndexes].flatMap(field => this._childIndexStatements(field)),
      ...this.compositeIndexes.flatMap(fields => this._compositeIndexStatements(fields)),
    )
    await this._execute(batch, true)

    if (await this._meta('state') !== 'ready') {
      const [[[storedDocs]], [[storedChildren]]] = await this.driver.execute([
        ['SELECT count(*) FROM docs'], ['SELECT count(*) FROM children']
      ])
      throw new Error(`Library import stored ${storedDocs}/${docs.length} documents and ${storedChildren}/${childCount} members`)
    }
    // Only sources that can tell an older version's later writes apart report
    // this; their legacy file existed when it was imported.
    if (fingerprint !== null) this.onLegacyImported?.({ documents: docs.length })
  }

  /**
   * Applies what an older version changed in the legacy datastore since it was
   * imported or last checked, after backing up the database. Documents it
   * edited or deleted are replaced or deleted here. A document it added is
   * added only when no document here has that ID, so a default the older
   * version created cannot replace existing data.
   */
  async _applyLegacyChanges() {
    const fingerprint = await this.legacy.fingerprint()
    const storedFingerprint = this._cachedMeta
      ? (this._cachedMeta.get('legacyFingerprint') ?? null)
      : await this._meta('legacyFingerprint')
    if (fingerprint === storedFingerprint) return
    const statements = []
    let changed = 0
    let deleted = 0
    if (fingerprint !== null) {
      const base = new Map(await this._query('SELECT id, hash FROM legacy_base'))
      const seen = new Set()
      const added = []
      for (const doc of await this._readLegacy()) {
        const key = keyOf(doc._id)
        const hash = this.legacy.hash(model.serialize(doc))
        seen.add(key)
        if (!base.has(key)) {
          added.push({ key, doc, hash })
        } else if (base.get(key) !== hash) {
          changed++
          statements.push([SQL.remove, [key]], [SQL.removeChildren, [key]], ...this._insertStatements(key, doc), [SQL.setBase, [key, hash]])
        }
      }
      const existing = new Set(await this._existingKeys(added.map(({ key }) => key)))
      for (const { key, doc, hash } of added) {
        if (!existing.has(key)) {
          changed++
          statements.push(...this._insertStatements(key, doc))
        }
        statements.push([SQL.setBase, [key, hash]])
      }
      for (const key of base.keys()) {
        if (seen.has(key)) continue
        deleted++
        statements.push([SQL.remove, [key]], [SQL.removeChildren, [key]], [SQL.removeBase, [key]])
      }
    }
    let backup
    if (changed || deleted) {
      try {
        // A driver without backups fails here too.
        backup = await this.driver.backup()
      } catch (error) {
        // Never apply them without a backup. The database stays as it is and
        // the next start tries again.
        console.error('Unable to back up the library before applying changes from an older version', error)
        return
      }
    }
    // The older version can have saved documents the updates would change.
    if (changed) statements.push(...this._updateStatements(this.updates))
    statements.push([SQL.setMeta, ['legacyFingerprint', fingerprint]])
    await this._execute(statements, true)
    if (changed || deleted) this.onLegacyChanges?.({ changed, deleted, backup })
  }

  _indexStatements(field) {
    if (!FIELD_NAME.test(field)) throw new Error(`Unsupported index field: ${field}`)
    return [
      [`CREATE INDEX IF NOT EXISTS "docs_${field}" ON docs (json_extract(data, '$.${field}'))`],
      [`CREATE INDEX IF NOT EXISTS "docs_${field}_arrays" ON docs (json_type(data, '$.${field}')) WHERE json_type(data, '$.${field}') = 'array'`],
    ]
  }

  _childIndexStatements(field) {
    if (!FIELD_NAME.test(field)) throw new Error(`Unsupported child index field: ${field}`)
    return [
      [`CREATE INDEX IF NOT EXISTS "docs_child_${field}" ON children (parent, json_extract(data, '$.${field}'))`],
    ]
  }

  _compositeIndexStatements(fields) {
    if (!Array.isArray(fields) || fields.length < 2 || !fields.every(field => FIELD_NAME.test(field))) {
      throw new Error(`Unsupported composite index fields: ${String(fields)}`)
    }
    const expressions = fields.map(field => `json_extract(data, '$.${field}')`).join(', ')
    return [
      [`CREATE INDEX IF NOT EXISTS "docs_${fields.join('_')}" ON docs (${expressions})`],
    ]
  }

  /**
   * @param {string} field
   * @param {boolean} multiple
   * @param {string[]} [filters] more fields that must equal a string
   */
  _indexQuery(field, multiple, filters = []) {
    // NeDB also matches members of array values, so include those documents.
    const narrowed = filters.map(filter => ` AND (json_extract(data, '$.${filter}') = ? OR json_type(data, '$.${filter}') = 'array')`).join('')
    return `${SELECT_DOCS} WHERE json_extract(data, '$.${field}') ${multiple ? 'IN (SELECT value FROM json_each(?))' : '= ?'}${narrowed}
      UNION ALL ${SELECT_DOCS} WHERE json_type(data, '$.${field}') = 'array'${narrowed}`
  }

  /**
   * An indexed read for simple equality lookups in `query`, with a check for
   * whether a document outside its rows can match, or null for a full scan.
   * @returns {{ statement: Statement, large?: boolean, mayMatch: (doc: object) => boolean } | null}
   */
  _indexedLookup(query) {
    // A large selection by createIdQuery matches with its Set, and reads its rows like a small one
    const selection = typeof query.$where === 'function' ? idQuerySelections.get(query.$where) : undefined
    if (selection && !Object.hasOwn(query, selection.field)) query = { ...query, [selection.field]: { $in: selection.values } }
    // Every document but a few, such as the settings without a large one.
    const excluded = query._id?.$nin
    if (Array.isArray(excluded) && Object.keys(query._id).length === 1 && excluded.every(isPrimitiveKey)) {
      const skipped = new Set(excluded)
      return { statement: [SQL.exceptIds, [JSON.stringify(excluded)]], large: true, mayMatch: doc => !skipped.has(doc._id) }
    }
    for (const field of ['_id', ...this.indexes]) {
      if (!Object.hasOwn(query, field)) continue
      const value = query[field]
      // Numeric range queries ($gt/$gte/$lt/$lte) on secondary indexes
      if (field !== '_id' && value !== null && typeof value === 'object' && !Array.isArray(value)) {
        const ops = Object.keys(value)
        if (ops.length > 0 && ops.every(op => (op === '$gt' || op === '$gte' || op === '$lt' || op === '$lte') &&
          typeof value[op] === 'number' && Number.isFinite(value[op]))) {
          const expr = `json_extract(data, '$.${field}')`
          const clauses = []
          const params = []
          let hasLower = false
          let hasUpper = false
          for (const op of ops) {
            if (op === '$gt') { clauses.push(`${expr} > ?`); params.push(value[op]); hasLower = true } else if (op === '$gte') { clauses.push(`${expr} >= ?`); params.push(value[op]); hasLower = true } else if (op === '$lt') { clauses.push(`${expr} < ?`); params.push(value[op]); hasUpper = true } else if (op === '$lte') { clauses.push(`${expr} <= ?`); params.push(value[op]); hasUpper = true }
          }
          // In SQLite ordering (NULL < numbers < text), bounding both sides keeps
          // the B-tree range scan strictly within numeric values.
          if (!hasLower) clauses.unshift(`${expr} >= -1.7976931348623157e+308`)
          if (!hasUpper) clauses.push(`${expr} < ''`)
          // One outer SELECT, as drivers that read a date column add it to its
          // start only. NeDB also matches members of array values.
          const sql = `${SELECT_DOCS} WHERE id IN (
            SELECT id FROM docs WHERE ${clauses.join(' AND ')}
            UNION ALL SELECT id FROM docs WHERE json_type(data, '$.${field}') = 'array'
          )`
          return {
            statement: [sql, params],
            large: true,
            mayMatch: doc => {
              const v = doc[field]
              if (Array.isArray(v)) return true
              if (typeof v !== 'number') return false
              if (value.$gt !== undefined && !(v > value.$gt)) return false
              if (value.$gte !== undefined && !(v >= value.$gte)) return false
              if (value.$lt !== undefined && !(v < value.$lt)) return false
              if (value.$lte !== undefined && !(v <= value.$lte)) return false
              return true
            },
          }
        }
      }
      const values = value?.$in
      const multiple = Array.isArray(values) && Object.keys(value).length === 1
      // Strings only for secondary indexes, as json_extract returns numbers as numbers.
      // A list of IDs is read through JSON, which only some numbers survive
      const usable = field === '_id' ? (multiple ? isJsonKey : isPrimitiveKey) : item => typeof item === 'string'
      if (multiple ? !values.every(usable) : !usable(value)) continue
      const param = multiple ? JSON.stringify(values) : value
      const matching = new Set(multiple ? values : [value])
      if (field === '_id') return { statement: [multiple ? SQL.byIds : SQL.byId, [param]], large: multiple, mayMatch: doc => matching.has(doc._id) }
      // The query's other string equalities leave out rows in SQLite, so
      // documents such as a channel's large playlists are not read and parsed.
      const filters = Object.keys(query).filter(other => other !== field && FIELD_NAME.test(other) && typeof query[other] === 'string')
      const filterValues = filters.map(filter => query[filter])
      const passesFilters = doc => filters.every(filter => Array.isArray(doc[filter]) || doc[filter] === query[filter])
      return {
        statement: [this._indexQuery(field, multiple, filters), [param, ...filterValues, ...filterValues]],
        mayMatch: doc => (Array.isArray(doc[field]) || matching.has(doc[field])) && passesFilters(doc),
      }
    }
    return null
  }

  /** Rows that can match `query`, using an index for simple equality lookups. */
  _candidateRows(query) {
    const lookup = this._indexedLookup(query)
    if (lookup) return this._query(...lookup.statement, lookup.large, 1)
    // Operations run one at a time, so one queued before the prefetch runs
    // before it, and waiting for it there would never end.
    const prefetched = this.prefetched
    if (prefetched?.started) {
      this.prefetched = null
      // The timer would keep the rows in memory until it fires.
      clearTimeout(prefetched.expiry)
      if (prefetched.writes === this.writes) {
        // A failed prefetch leaves the read to query again.
        return prefetched.rows.then(rows => typeof rows === 'function' ? rows() : rows, () => this._query(SQL.all, [], true, 1))
      }
    }
    return this._query(SQL.all, [], true, 1)
  }

  /** @returns {Promise<{ id: unknown, doc: object, hasChildren: boolean }[]>} */
  async _candidates(query, withChildren) {
    const candidates = (await this._candidateRows(query)).map(([id, data, hasChildren]) => ({
      id, doc: deserialize(data), hasChildren: hasChildren === 1
    }))
    const parents = withChildren ? candidates.filter(candidate => candidate.hasChildren) : []
    if (parents.length) {
      const byParent = new Map()
      for (const { id, doc } of parents) {
        doc[this.childField] = []
        byParent.set(id, doc[this.childField])
      }
      const keys = [...byParent.keys()]
      const rows = keys.every(isJsonKey)
        ? await this._query(SQL.childrenOf, [JSON.stringify(keys)], true, 1)
        : (await this.driver.execute(keys.map(key => [SQL.childrenOfOne, [key]]))).flat()
      for (const [parent, data] of rows) {
        byParent.get(parent).push(deserialize(data))
      }
    }
    return candidates
  }

  async _matches(query, withChildren, multi) {
    const matches = []
    const matchQuery = withSetMatching(query)
    for (const candidate of await this._candidates(query, withChildren)) {
      if (!model.match(candidate.doc, matchQuery)) continue
      matches.push(candidate)
      if (!multi) break
    }
    return matches
  }

  async _getCandidatesAsync(query, withChildren) {
    if (this.dropped) return []
    return (await this._candidates(query, withChildren)).map(candidate => candidate.doc)
  }

  /**
   * A NeDB cursor that loads the members of `childField` only when its query,
   * projection or sort uses them, so reading playlist metadata skips the videos.
   */
  _cursor(query, execFn) {
    const field = this.childField
    // The cursor matches with the rewritten query, and the lookup reads with the original one
    const cursor = new Cursor({
      executor: this.executor,
      _getCandidatesAsync: () => this._getCandidatesAsync(query, Boolean(field) && (
        projects(cursor._projection, field) || references(query, field) || references(cursor._sort, field)
      )),
    }, withSetMatching(query), execFn)
    return cursor
  }

  /**
   * Members of `childField` in the document `id` whose `field` has one of
   * `values`, read without the other members.
   * @param {unknown} id
   * @param {string} field
   * @param {unknown[]} values
   * @returns {Promise<object[]>}
   */
  findMembersAsync(id, field, values) {
    return this._exclusive(async () => {
      if (!FIELD_NAME.test(field)) throw new Error(`Unsupported member field: ${field}`)
      if (this.dropped) return []
      const rows = await this._query(
        `SELECT data FROM children WHERE parent = ? AND json_extract(data, '$.${field}') IN (SELECT value FROM json_each(?))`,
        [keyOf(id), JSON.stringify(values)]
      )
      return rows.map(([data]) => deserialize(data))
    }, 'concurrent-read')
  }

  /**
   * Replaces the members of `childField` in the document `id` whose `field`
   * has one of `values` with what `patch` returns for them, in one write that
   * no other can come between. The other members are neither read nor written.
   * @param {unknown} id
   * @param {string} field
   * @param {unknown[]} values
   * @param {(member: object) => object | null} patch the replacement, or null to keep the member
   * @returns {Promise<number>} how many members it replaced
   */
  patchMembersAsync(id, field, values, patch) {
    return this._exclusive(async () => {
      if (!FIELD_NAME.test(field)) throw new Error(`Unsupported member field: ${field}`)
      const key = keyOf(id)
      const rows = await this._query(
        `SELECT pos, data FROM children WHERE parent = ? AND json_extract(data, '$.${field}') IN (SELECT value FROM json_each(?)) ORDER BY pos`,
        [key, JSON.stringify(values)]
      )
      const statements = []
      for (const [pos, data] of rows) {
        const replacement = patch(deserialize(data))
        if (!replacement) continue
        statements.push([SQL.updateChild, [serializeDocument(replacement), key, pos]])
      }
      await this._execute(statements, true)
      return statements.length
    })
  }

  /**
   * The values at `paths` of the documents whose fields equal the strings in
   * `query`, one of the strings of an `$in` list, or a numeric range
   * (`$gt`/`$gte`/`$lt`/`$lte`), read in SQLite so large documents are not
   * parsed whole. Unlike NeDB, the query does not match members of array values.
   * @param {Record<string, string | { $in?: string[], $gt?: number, $gte?: number, $lt?: number, $lte?: number }>} query
   * @param {string[]} paths dotted field paths, such as `item.isUpcoming`
   * @returns {Promise<unknown[][]>} one array of values per document, in the
   *   order of `paths`, with null for missing ones
   */
  findFieldsAsync(query, paths) {
    return this._exclusive(async () => {
      const fields = Object.keys(query)
      const isList = value => Array.isArray(value?.$in) && Object.keys(value).length === 1 && value.$in.every(item => typeof item === 'string')
      const isRange = value => {
        if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
        const ops = Object.keys(value)
        return ops.length > 0 && ops.every(op => (op === '$gt' || op === '$gte' || op === '$lt' || op === '$lte') &&
          typeof value[op] === 'number' && Number.isFinite(value[op]))
      }
      if (!fields.every(field => FIELD_NAME.test(field) && (typeof query[field] === 'string' || isList(query[field]) || isRange(query[field])))) {
        throw new Error('Unsupported field query')
      }
      if (paths.length === 0 || !paths.every(path => path.split('.').every(part => FIELD_NAME.test(part)))) throw new Error('Unsupported field paths')
      if (this.dropped) return []
      const clauses = []
      const params = []
      for (const field of fields) {
        const value = query[field]
        const expr = `json_extract(data, '$.${field}')`
        if (typeof value === 'string') {
          clauses.push(`${expr} = ?`)
          params.push(value)
        } else if (isList(value)) {
          clauses.push(`${expr} IN (SELECT value FROM json_each(?))`)
          params.push(JSON.stringify(value.$in))
        } else {
          let hasLower = false
          let hasUpper = false
          const rangeClauses = []
          for (const op of Object.keys(value)) {
            if (op === '$gt') { rangeClauses.push(`${expr} > ?`); params.push(value[op]); hasLower = true } else if (op === '$gte') { rangeClauses.push(`${expr} >= ?`); params.push(value[op]); hasLower = true } else if (op === '$lt') { rangeClauses.push(`${expr} < ?`); params.push(value[op]); hasUpper = true } else if (op === '$lte') { rangeClauses.push(`${expr} <= ?`); params.push(value[op]); hasUpper = true }
          }
          if (!hasLower) rangeClauses.unshift(`${expr} >= -1.7976931348623157e+308`)
          if (!hasUpper) rangeClauses.push(`${expr} < ''`)
          // json_extract reads booleans as 0 and 1
          rangeClauses.push(`json_type(data, '$.${field}') IN ('integer', 'real')`)
          clauses.push(...rangeClauses)
        }
      }
      const where = clauses.join(' AND ')
      // With more than one path, json_extract returns a JSON array, which keeps booleans apart from numbers
      const selected = (paths.length === 1 ? [paths[0], paths[0]] : paths).map(path => `'$.${path}'`).join(', ')
      const rows = await this._query(
        `SELECT json_extract(data, ${selected}) FROM docs${where ? ` WHERE ${where}` : ''}`,
        params
      )
      return rows.map(([values]) => /** @type {unknown[]} */ (deserialize(values)).slice(0, paths.length))
    }, 'concurrent-read')
  }

  /**
   * Removes members of `childField` from document `id` whose `matchField`
   * matches any of `values`, without reading or rewriting the other members.
   * @param {unknown} id
   * @param {string} matchField
   * @param {unknown[]} values
   * @param {Record<string, unknown>} [parentSet]
   */
  removeMembersAsync(id, matchField, values, parentSet = {}) {
    return this._exclusive(async () => {
      if (!this.childField) throw new Error('removeMembersAsync requires a childField')
      if (!FIELD_NAME.test(matchField)) throw new Error(`Unsupported member field: ${matchField}`)
      const setEntries = Object.entries(parentSet)
      for (const [key] of setEntries) {
        if (!FIELD_NAME.test(key)) throw new Error(`Unsupported parent field: ${key}`)
      }
      if (this.dropped) return
      const key = keyOf(id)
      const statements = []
      if (values.length > 0) {
        // On a WITHOUT ROWID table, SQLite's DELETE planner prefers the
        // primary key (parent=?) over a secondary expression index, scanning
        // every member of the playlist. Looking up matching `pos` via the
        // covering expression index turns deletion from O(N) into O(K log N).
        // Through JSON, so values decode like the stored ones, also unpaired surrogates
        const matchClause = `json_extract(data, '$.${matchField}') IN (SELECT value FROM json_each(?))`
        const matchParam = JSON.stringify(values)
        const usePosSubquery = this.childIndexes.has(matchField)
        statements.push(usePosSubquery
          ? [
              `DELETE FROM children WHERE parent = ? AND pos IN (SELECT pos FROM children WHERE parent = ? AND ${matchClause})`,
              [key, key, matchParam],
            ]
          : [
              `DELETE FROM children WHERE parent = ? AND ${matchClause}`,
              [key, matchParam],
            ])
      }
      if (setEntries.length > 0) {
        const pairs = setEntries.map(([field]) => `'$.${field}', json(?)`).join(', ')
        const params = setEntries.map(([, val]) => model.serialize(val))
        statements.push([`UPDATE docs SET data = json_set(data, ${pairs}) WHERE id = ?`, [...params, key]])
      }
      await this._execute(statements, true)
    })
  }

  /**
   * Prepends `members` ahead of the stored members of `childField` in document
   * `id` when `predicate(doc)` holds, without reading or rewriting existing members.
   * @param {unknown} id
   * @param {object[]} members
   * @param {(doc: object) => boolean} predicate
   * @param {Record<string, unknown>} [parentSet]
   * @param {{ uniqueField?: string }} [options] with `uniqueField`, nothing is
   *   added if a stored member has the value of one of `members` in that field
   * @returns {Promise<{ numAffected: number }>}
   */
  prependMembersAsync(id, members, predicate, parentSet = {}, { uniqueField } = {}) {
    return this._exclusive(async () => {
      if (!this.childField) throw new Error('prependMembersAsync requires a childField')
      if (uniqueField !== undefined && !FIELD_NAME.test(uniqueField)) throw new Error(`Unsupported member field: ${uniqueField}`)
      if (this.dropped) return { numAffected: 0 }
      const key = keyOf(id)
      const rows = await this._query(SQL.byId, [key])
      if (rows.length === 0) return { numAffected: 0 }
      const doc = deserialize(rows[0][1])
      if (!predicate(doc)) return { numAffected: 0 }
      // Writes that keep the document's timestamp, such as restores, can add
      // the same members, so the check before this one may be outdated.
      if (uniqueField !== undefined) {
        const [present] = await this._query(
          `SELECT 1 FROM children WHERE parent = ? AND json_extract(data, '$.${uniqueField}') IN (SELECT value FROM json_each(?)) LIMIT 1`,
          [key, JSON.stringify(members.map(member => member[uniqueField]))]
        )
        if (present) return { numAffected: 0 }
      }
      const serialized = members.map(member => serializeDocument(member))
      const minPos = (await this._query(SQL.minChild, [key]))[0][0]
      const startPos = minPos - serialized.length
      const updatedParent = { ...doc, ...parentSet, [this.childField]: [] }
      const statements = [
        [SQL.upsert, [key, serializeDocument(updatedParent), 1]],
        ...serialized.map((child, index) => [SQL.insertChild, [key, startPos + index, child]]),
      ]
      await this._execute(statements, true)
      return { numAffected: 1 }
    })
  }

  /**
   * Statements that replace a document row. Members of `childField` are
   * written only when `childrenChanged`, and then only the members that
   * differ. With 'append', the document's members are added after the stored ones.
   */
  async _writeStatements(id, doc, childrenChanged) {
    let children = null
    let data = doc
    if (this.childField && Array.isArray(doc[this.childField])) {
      children = doc[this.childField]
      data = { ...doc, [this.childField]: [] }
    }
    const statements = [[SQL.upsert, [id, serializeDocument(data), children ? 1 : 0]]]
    if (!this.childField || !childrenChanged) return statements

    const serialized = (children ?? []).map(child => serializeDocument(child))
    if (childrenChanged === 'append') {
      let position = (await this._query(SQL.nextChild, [id]))[0][0]
      for (const child of serialized) statements.push([SQL.insertChild, [id, position++, child]])
      return statements
    }
    statements.push(...memberDiffStatements(id, await this._query(SQL.children, [id]), serialized))
    return statements
  }

  /** Validated copies of new documents and their keys, which must be unique. */
  _prepareInsert(newDocs) {
    const docs = new Array(newDocs.length)
    const keys = new Array(newDocs.length)
    const seen = new Set()
    const statements = []
    for (let index = 0; index < newDocs.length; index++) {
      const doc = newDocs[index]
      if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) throw new Error('Documents must be objects')
      const prepared = doc._id === undefined || doc._id === null ? { ...doc, _id: uid(16) } : doc
      const key = keyOf(prepared._id)
      if (seen.has(key)) throw uniqueViolation(key)
      seen.add(key)
      docs[index] = prepared
      keys[index] = key
      const insertStatements = this._insertStatements(key, prepared)
      for (let s = 0; s < insertStatements.length; s++) statements.push(insertStatements[s])
    }
    return { docs, statements, keys }
  }

  async _insert(newDoc) {
    const { docs, statements, keys } = this._prepareInsert(Array.isArray(newDoc) ? newDoc : [newDoc])
    // Copied before waiting, so the result is what the statements store
    const inserted = docs.map(doc => model.deepCopy(doc))
    const [existing] = await this._existingKeys(keys)
    if (existing !== undefined) throw uniqueViolation(existing)
    await this._execute(statements, true)
    return Array.isArray(newDoc) ? inserted : inserted[0]
  }

  insertAsync(newDoc) {
    return this._exclusive(() => this._insert(newDoc))
  }

  /**
   * Replaces every document in one transaction, so an invalid replacement
   * leaves the stored documents unchanged.
   * @param {object[]} newDocs
   */
  replaceAllAsync(newDocs) {
    return this._exclusive(async () => {
      const { statements } = this._prepareInsert(newDocs)
      await this._execute([[SQL.removeAll], [SQL.removeAllChildren], ...statements], true)
    })
  }

  /**
   * Replaces or inserts whole documents in one transaction. A feed refresh
   * writes hundreds of channels; one commit costs one disk sync instead of
   * one per channel.
   * @param {object[]} docs documents with their `_id`
   * @param {unknown[]} [removedIds] documents removed in the same transaction
   */
  replaceManyAsync(docs, removedIds = []) {
    return this._exclusive(async () => {
      const statements = []
      for (const doc of docs) {
        if (doc?._id === undefined) throw new Error('Replaced documents need an _id')
        const writeStatements = await this._writeStatements(keyOf(doc._id), doc, true)
        for (let s = 0; s < writeStatements.length; s++) statements.push(writeStatements[s])
      }
      statements.push(...this._removeStatements(removedIds.map(keyOf)))
      await this._execute(statements, true)
      return docs.length
    })
  }

  /**
   * The stored JSON text of every document, in storage order. Nothing is
   * parsed here, so a large datastore leaves this process as strings, which
   * cost far less to copy between processes than the objects they encode.
   * Dates keep NeDB's `{ "$$date": … }` form.
   * @returns {Promise<string[]>}
   */
  findSerializedAsync() {
    return this._exclusive(async () => {
      if (this.childField) throw new Error('Serialized reads do not include members stored in separate rows')
      if (this.dropped) return []
      return (await this._query(SQL.allData, [], true)).map(([data]) => data)
    }, 'concurrent-read')
  }

  /**
   * The JSON text of every document with its members of `childField`, as
   * `JSON.stringify` writes the documents `findAsync({})` returns. The stored
   * text of the members is joined without parsing it.
   * @returns {Promise<string[]>}
   */
  findSerializedWithChildrenAsync() {
    return this._exclusive(async () => {
      if (!this.childField) throw new Error('Serialized reads with members need a childField')
      if (this.dropped) return []
      const [docs, childRows] = await this.driver.execute([[SQL.all], [SQL.allChildren]])
      /** @type {Map<unknown, string[]>} */
      const childrenByParent = new Map()
      for (const [parent, data] of childRows) {
        let list = childrenByParent.get(parent)
        if (!list) {
          list = []
          childrenByParent.set(parent, list)
        }
        list.push(data)
      }
      return docs.map(([id, data, hasChildren]) => {
        const children = hasChildren === 1 ? childrenByParent.get(id) ?? [] : null
        // Dates need NeDB's reviver to be written as `JSON.stringify` writes them.
        const needsParse = text => typeof text !== 'string' || text.includes('"$$date"')
        if (needsParse(data) || children?.some(needsParse)) {
          const doc = deserialize(data)
          if (children) doc[this.childField] = children.map(deserialize)
          return JSON.stringify(doc)
        }
        if (!children) return data
        // The members take the place of their stored placeholder, so the text
        // keeps the key order that `JSON.stringify` of the document has, which
        // `upsertIfUnchanged` compares.
        const parent = JSON.parse(data)
        if (!Object.hasOwn(parent, this.childField)) parent[this.childField] = []
        const members = `[${children.join(',')}]`
        return `{${Object.entries(parent).map(([key, value]) => (
          `${JSON.stringify(key)}:${key === this.childField ? members : JSON.stringify(value)}`
        )).join(',')}}`
      })
    }, 'concurrent-read')
  }

  /**
   * Every row's ID and stored JSON text, unparsed, and the `meta` value under
   * `metaKey`, read before them. Rows another process writes in between can
   * come with the older value, which then fails the next `writeRowsAsync`.
   * For datastores whose rows are values other than documents, which
   * `writeRowsAsync` writes.
   * @param {string} metaKey
   * @param {unknown} [knownMeta] a value of `meta` whose rows the caller has
   * @returns {Promise<{ rows: [string, string][] | null, meta: unknown }>} no rows while `meta` holds `knownMeta`
   */
  readRowsAsync(metaKey, knownMeta = undefined) {
    return this._exclusive(async () => {
      if (this.dropped) return { rows: [], meta: null }
      // Read first, so rows another process writes in between fail the next
      // `writeRowsAsync` rather than pass for the value read.
      const meta = await this._meta(metaKey)
      if (meta !== null && meta === knownMeta) return { rows: null, meta }
      return { rows: /** @type {[string, string][]} */ (await this._query(SQL.allRows, [], true)), meta }
    }, 'concurrent-read')
  }

  /**
   * Writes rows of JSON text and removes rows in one transaction, if `meta`
   * still holds `expected` under `metaKey`, and stores `next` there. Another
   * process that wrote meanwhile changed that value, so nothing is written.
   * @param {[string, string][]} rows
   * @param {string[]} removedIds
   * @param {{ key: string, expected: unknown, next: string }} meta
   * @returns {Promise<boolean>} whether it wrote them
   */
  writeRowsAsync(rows, removedIds, { key, expected, next }) {
    return this._exclusive(async () => {
      try {
        await this._execute([
          [SQL.guardMeta, [key, expected]],
          ...rows.map(([id, data]) => [SQL.upsert, [id, data, 0]]),
          ...removedIds.map(id => [SQL.remove, [id]]),
          [SQL.setMeta, [key, next]],
        ], true)
        return true
      } catch (error) {
        if (await this._meta(key) !== expected) return false
        throw error
      }
    })
  }

  find(query = {}, projection = {}) {
    return this._cursor(query).projection(projection)
  }

  findAsync(query = {}, projection = {}) {
    return this.find(query, projection)
  }

  findOneAsync(query = {}, projection = {}) {
    return this._cursor(query, docs => docs.length === 1 ? docs[0] : null).projection(projection).limit(1)
  }

  async countAsync(query = {}) {
    // Everything matches an empty query, so skip reading every document.
    if (Object.keys(query).length === 0) {
      return this._exclusive(async () => {
        if (this.dropped) return 0
        const [[count]] = await this._query(SQL.count)
        return count
      }, 'concurrent-read')
    }
    return (await this.findAsync(query)).length
  }

  updateAsync(query, update, options = {}) {
    return this._exclusive(() => this._update(query, update, options))
  }

  async _update(query, update, { multi = false, upsert = false, returnUpdatedDocs = false }) {
    const modifier = isModifierUpdate(update)
    if (modifier) checkModifierPaths(update)
    const append = modifier && Boolean(this.childField) && !returnUpdatedDocs && isAppend(update, this.childField)
    const childrenChanged = Boolean(this.childField) && (!modifier || references(update, this.childField))
    const withChildren = Boolean(this.childField) && (
      returnUpdatedDocs || references(query, this.childField) || (modifier && childrenChanged && !append)
    )

    const matches = await this._matches(query, withChildren, multi)
    if (matches.length === 0 && upsert) {
      return { numAffected: 1, affectedDocuments: await this._insert(upsertedDocument(query, update)), upsert: true }
    }

    // Prepare every change before writing, as NeDB does, so an invalid
    // modifier leaves all documents unchanged. Without loaded children, the
    // modifier cannot reference them, and their placeholder is stored without
    // touching the member rows. When appending, the placeholder receives only
    // the new members.
    const modifications = matches.map(({ id, doc, hasChildren }) => {
      const newDoc = model.modify(append && hasChildren && withChildren ? { ...doc, [this.childField]: [] } : doc, update)
      if (keyOf(newDoc._id) !== id) throw new Error('You cannot change a document\'s _id')
      return { id, newDoc }
    })
    const statements = []
    for (const { id, newDoc } of modifications) {
      statements.push(...await this._writeStatements(id, newDoc, append ? 'append' : childrenChanged))
    }
    await this._execute(statements, true)

    if (!returnUpdatedDocs) return { numAffected: modifications.length, upsert: false, affectedDocuments: null }
    const updated = modifications.map(({ newDoc }) => model.deepCopy(newDoc))
    return { numAffected: modifications.length, affectedDocuments: multi ? updated : updated[0], upsert: false }
  }

  /**
   * Applies `updateAsync` calls in order and commits them in one transaction,
   * so a batch costs one disk sync instead of one per update. Each update sees
   * the ones before it. An update that cannot be applied, such as one with an
   * invalid modifier, is reported as `{ error }` and changes nothing; the
   * others still apply. Members of `childField` are never read, so updates
   * that use them, or replace or return a document that has them, fail.
   * @param {{ query: object, update: object, options?: { multi?: boolean, upsert?: boolean, returnUpdatedDocs?: boolean } }[]} updates
   * @returns {Promise<({ numAffected: number, affectedDocuments: unknown, upsert: boolean } | { error: Error })[]>}
   */
  /**
   * Returns `{ field, value }` when `query` can be satisfied by batching a
   * single indexed equality lookup alongside other updates on the same field.
   */
  _batchableFieldLookup(query) {
    if (query === null || typeof query !== 'object' || Object.hasOwn(query, '$where')) return null
    for (const field of ['_id', ...this.indexes]) {
      if (!Object.hasOwn(query, field)) continue
      const value = query[field]
      if (field === '_id' ? isJsonKey(value) : typeof value === 'string') {
        return { field, value }
      }
    }
    return null
  }

  updateManyAsync(updates) {
    return this._exclusive(async () => {
      if (updates.length === 0) return []
      // Batch single-field indexed equality reads (e.g. hundreds of `{ videoId }`
      // updates) into one SQL `IN` query per field instead of N separate SELECTs.
      const batchable = updates.map(({ query }) => this._batchableFieldLookup(query))
      /** @type {Map<string, Set<string | number>>} */
      const batchedValuesByField = new Map()
      /** @type {Map<string, number>} */
      const fieldCounts = new Map()
      for (const entry of batchable) {
        if (!entry) continue
        fieldCounts.set(entry.field, (fieldCounts.get(entry.field) ?? 0) + 1)
      }
      for (const entry of batchable) {
        if (!entry || (fieldCounts.get(entry.field) ?? 0) < 2) continue
        let set = batchedValuesByField.get(entry.field)
        if (!set) {
          set = new Set()
          batchedValuesByField.set(entry.field, set)
        }
        set.add(entry.value)
      }
      const lookups = updates.map(({ query }, index) => (
        batchable[index] && batchedValuesByField.has(batchable[index].field)
          ? null
          : this._indexedLookup(query)
      ))
      const batchedFields = [...batchedValuesByField.keys()]
      const reads = [
        ...batchedFields.map(field => {
          const json = JSON.stringify([...batchedValuesByField.get(field)])
          return field === '_id' ? [SQL.byIds, [json]] : [this._indexQuery(field, true), [json]]
        }),
        ...lookups.filter(Boolean).map(lookup => lookup.statement),
      ]
      const rowSets = reads.length ? await this.driver.execute(reads) : []
      // Partition batched field rows by lookup value for O(1) per-update access.
      /** @type {Map<string, { byValue: Map<unknown, { id: unknown, doc: object }[]>, arrays: { id: unknown, doc: object }[] }>} */
      const batchedRowsByField = new Map()
      const withMembers = new Set()
      let read = 0
      for (const field of batchedFields) {
        const rows = rowSets[read++]
        const byValue = new Map()
        const arrays = []
        // A string can also match an array's JSON text, which reads the row twice
        const seenRows = new Set()
        for (let i = 0; i < rows.length; i++) {
          const [id, data, hasChildren] = rows[i]
          if (seenRows.has(id)) continue
          seenRows.add(id)
          if (hasChildren === 1) withMembers.add(id)
          const doc = deserialize(data)
          const entry = { id, doc }
          const fieldVal = doc[field]
          if (Array.isArray(fieldVal)) {
            arrays.push(entry)
          } else {
            let bucket = byValue.get(fieldVal)
            if (!bucket) {
              bucket = []
              byValue.set(fieldVal, bucket)
            }
            bucket.push(entry)
          }
        }
        batchedRowsByField.set(field, { byValue, arrays })
      }
      // Documents as this batch leaves them, by key. Stored members of
      // `withMembers` documents are not loaded and stay untouched.
      const written = new Map()
      const inserted = new Set()
      // Secondary index over `written` for batched fields so intra-batch
      // visibility stays O(1) instead of scanning all of `written` (O(M^2)).
      /** @type {Map<string, { byValue: Map<unknown, Set<unknown>>, arrays: Set<unknown> }>} */
      const writtenByField = new Map(batchedFields.map(field => [field, { byValue: new Map(), arrays: new Set() }]))
      const indexWritten = (id, doc, previousDoc) => {
        for (const [field, index] of writtenByField) {
          if (previousDoc !== undefined) {
            const prevVal = previousDoc[field]
            if (Array.isArray(prevVal)) {
              index.arrays.delete(id)
            } else {
              index.byValue.get(prevVal)?.delete(id)
            }
          }
          const nextVal = doc[field]
          if (Array.isArray(nextVal)) {
            index.arrays.add(id)
          } else {
            let set = index.byValue.get(nextVal)
            if (!set) {
              set = new Set()
              index.byValue.set(nextVal, set)
            }
            set.add(id)
          }
        }
      }
      const results = []
      for (let index = 0; index < updates.length; index++) {
        const { query, update, options = {} } = updates[index]
        const batched = batchable[index] && batchedRowsByField.has(batchable[index].field) ? batchable[index] : null
        const lookup = lookups[index]
        let candidates
        if (batched) {
          const bucket = batchedRowsByField.get(batched.field)
          const matchedRows = bucket.byValue.get(batched.value)
          const arrayRows = bucket.arrays
          const writtenIndex = writtenByField.get(batched.field)
          const writtenMatchIds = writtenIndex.byValue.get(batched.value)
          const writtenArrayIds = writtenIndex.arrays
          candidates = []
          const seenIds = (writtenMatchIds?.size || writtenArrayIds.size) ? new Set() : null
          if (matchedRows) {
            for (let i = 0; i < matchedRows.length; i++) {
              const row = matchedRows[i]
              if (seenIds) seenIds.add(row.id)
              candidates.push({ id: row.id, doc: written.get(row.id) ?? row.doc })
            }
          }
          for (let i = 0; i < arrayRows.length; i++) {
            const row = arrayRows[i]
            if (seenIds) seenIds.add(row.id)
            candidates.push({ id: row.id, doc: written.get(row.id) ?? row.doc })
          }
          if (writtenMatchIds) {
            for (const id of writtenMatchIds) {
              if (!seenIds.has(id)) {
                seenIds.add(id)
                candidates.push({ id, doc: written.get(id) })
              }
            }
          }
          if (writtenArrayIds.size > 0) {
            for (const id of writtenArrayIds) {
              if (!seenIds.has(id)) {
                seenIds.add(id)
                candidates.push({ id, doc: written.get(id) })
              }
            }
          }
        } else {
          const rows = lookup ? rowSets[read++] : await this._query(SQL.all, [], true, 1)
          candidates = rows.map(([id, data, hasChildren]) => {
            if (hasChildren === 1) withMembers.add(id)
            return { id, doc: written.get(id) ?? deserialize(data) }
          })
          if (written.size > 0) {
            const stored = new Set(rows.map(([id]) => id))
            for (const [id, doc] of written) {
              if (!stored.has(id) && (!lookup || lookup.mayMatch(doc))) candidates.push({ id, doc })
            }
          }
        }
        try {
          const { multi = false, upsert = false, returnUpdatedDocs = false } = options
          const modifier = isModifierUpdate(update)
          if (modifier) checkModifierPaths(update)
          if (this.childField && (references(query, this.childField) || references(update, this.childField))) {
            throw new Error('Batched updates cannot use members')
          }
          const matches = []
          for (let i = 0; i < candidates.length; i++) {
            const candidate = candidates[i]
            if (!model.match(candidate.doc, query)) continue
            matches.push(candidate)
            if (!multi) break
          }
          if (matches.length === 0 && upsert) {
            const { docs: [doc], keys: [id] } = this._prepareInsert([upsertedDocument(query, update)])
            if (written.has(id)) throw uniqueViolation(id)
            written.set(id, doc)
            indexWritten(id, doc, undefined)
            inserted.add(id)
            results.push({ numAffected: 1, affectedDocuments: model.deepCopy(doc), upsert: true })
            continue
          }
          if ((!modifier || returnUpdatedDocs) && matches.some(({ id }) => withMembers.has(id))) {
            throw new Error('Batched updates cannot replace or return documents with members')
          }
          const modifications = matches.map(({ id, doc }) => {
            const newDoc = model.modify(doc, update)
            if (keyOf(newDoc._id) !== id) throw new Error('You cannot change a document\'s _id')
            return { id, newDoc }
          })
          for (const { id, newDoc } of modifications) {
            const previousDoc = written.get(id)
            written.set(id, newDoc)
            indexWritten(id, newDoc, previousDoc)
          }
          const updated = returnUpdatedDocs ? modifications.map(({ newDoc }) => model.deepCopy(newDoc)) : null
          results.push({ numAffected: modifications.length, affectedDocuments: updated && (multi ? updated : updated[0]), upsert: false })
        } catch (error) {
          results.push({ error })
        }
      }
      // A new document whose key is already stored fails the whole batch.
      const statements = []
      for (const [id, doc] of written) {
        if (inserted.has(id)) {
          const insertStatements = this._insertStatements(id, doc)
          for (let s = 0; s < insertStatements.length; s++) statements.push(insertStatements[s])
        } else {
          statements.push([SQL.upsert, [id, serializeDocument(doc), withMembers.has(id) ? 1 : 0]])
        }
      }
      await this._execute(statements, true)
      return results
    })
  }

  /**
   * The stored keys among `keys`, in one query when every key matches
   * through `json_each`.
   * @param {unknown[]} keys
   */
  async _existingKeys(keys) {
    if (keys.length === 0) return []
    if (keys.every(isJsonKey)) return (await this._query(SQL.existingIds, [JSON.stringify(keys)])).map(([id]) => id)
    return (await this.driver.execute(keys.map(key => [SQL.existingId, [key]]))).flat().map(([id]) => id)
  }

  /**
   * Deletes the documents with `keys` and their members, in one statement
   * when every key matches through `json_each`.
   * @param {unknown[]} keys stored keys
   * @returns {Statement[]}
   */
  _removeStatements(keys) {
    if (keys.length > 1 && keys.every(isJsonKey)) {
      const json = JSON.stringify(keys)
      return this.childField ? [[SQL.removeByIds, [json]], [SQL.removeChildrenByIds, [json]]] : [[SQL.removeByIds, [json]]]
    }
    return keys.flatMap(key => this.childField ? [[SQL.remove, [key]], [SQL.removeChildren, [key]]] : [[SQL.remove, [key]]])
  }

  /**
   * Returns deduplicated primitive keys when `query` selects documents solely
   * by `_id`, so `removeAsync` can delete them directly without reading or
   * deserializing their JSON.
   * @param {Record<string, any>} query
   * @returns {(string | number)[] | null}
   */
  _pureIdRemovalKeys(query) {
    if (query === null || typeof query !== 'object') return null
    // SQLite stores a lone surrogate as U+FFFD, so such keys can name another
    // document; NeDB's matcher tells them apart.
    const isDirectKey = key => isJsonKey(key) && !(typeof key === 'string' && /[\ud800-\udfff\ufffd]/.test(key))
    const keys = Object.keys(query)
    if (keys.length !== 1) return null
    if (keys[0] === '$where' && typeof query.$where === 'function') {
      const selection = idQuerySelections.get(query.$where)
      if (selection?.field === '_id' && selection.values.every(isDirectKey)) {
        return [...new Set(selection.values)]
      }
      return null
    }
    if (keys[0] !== '_id') return null
    const value = query._id
    if (isPrimitiveKey(value)) return isDirectKey(value) || typeof value === 'number' ? [value] : null
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      const ops = Object.keys(value)
      if (ops.length === 1 && ops[0] === '$in' && Array.isArray(value.$in) && value.$in.every(isDirectKey)) {
        return [...new Set(value.$in)]
      }
    }
    return null
  }

  removeAsync(query, options = {}) {
    return this._exclusive(async () => {
      // Everything matches an empty query, so skip reading every document.
      if (options.multi === true && Object.keys(query).length === 0) {
        const [[count]] = await this._query(SQL.count)
        const statements = [[SQL.removeAll]]
        if (this.childField) statements.push([SQL.removeAllChildren])
        await this._execute(statements, true)
        return count
      }
      const directIds = this._pureIdRemovalKeys(query)
      if (directIds !== null && (options.multi === true || directIds.length <= 1)) {
        if (directIds.length === 0 || this.dropped) return 0
        if (directIds.length === 1) {
          const id = directIds[0]
          const statements = [[SQL.remove, [id]], [SQL.changes]]
          if (this.childField) statements.push([SQL.removeChildren, [id]])
          const [, [[count]]] = await this._execute(statements, true)
          return count
        }
        const json = JSON.stringify(directIds)
        const statements = [[SQL.removeByIds, [json]], [SQL.changes]]
        if (this.childField) statements.push([SQL.removeChildrenByIds, [json]])
        const [, [[count]]] = await this._execute(statements, true)
        return count
      }
      const matches = await this._matches(query, Boolean(this.childField) && references(query, this.childField), options.multi === true)
      if (matches.length === 0) return 0
      await this._execute(this._removeStatements(matches.map(({ id }) => id)), true)
      return matches.length
    })
  }

  ensureIndexAsync({ fieldName }) {
    return this._exclusive(async () => {
      if (fieldName === '_id' || this.indexes.has(fieldName)) return
      await this._execute(this._indexStatements(fieldName))
      this.indexes.add(fieldName)
    })
  }

  /** Returns freed pages to the file system and truncates the write-ahead log. */
  compactDatafileAsync() {
    return this._exclusive(async () => {
      if (this.dropped) return
      await this._execute([['PRAGMA incremental_vacuum'], ['PRAGMA wal_checkpoint(TRUNCATE)']])
    }, 'read')
  }

  /**
   * Rebuilds the database file, so it keeps no content of changed or deleted
   * documents, and truncates the write-ahead log.
   */
  vacuumAsync() {
    return this._exclusive(async () => {
      if (this.dropped) return
      await this._execute([['VACUUM'], ['PRAGMA wal_checkpoint(TRUNCATE)']])
    }, 'read')
  }

  /**
   * Removes documents from the copies kept for older versions and recovery:
   * the legacy datastore an older version opens, until it is deleted, and the
   * backups made before applying its changes. This is for secrets that this
   * database now keeps encrypted. An older version then starts without them, and this one does
   * not apply their absence as a deletion.
   * @param {string} condition an SQL expression on a document's serialized `data`,
   *   so the legacy datastore and the backups follow the same rule
   * @param {unknown[]} [params] for the placeholders in `condition`
   */
  /**
   * What `olderCopiesCleaned` holds once a cleanup with this rule covered the
   * legacy data as it is now. A retired legacy datastore that is left makes
   * it differ, as it may still hold what the cleanup removes.
   * @param {string} condition
   * @param {unknown[]} params
   */
  async _olderCopiesKey(condition, params) {
    const key = [condition, params, await this.legacy?.fingerprint?.() ?? null]
    if (await this.legacy?.isRetired?.()) key.push('retired')
    return JSON.stringify(key)
  }

  async removeOlderCopiesAsync(condition, params = []) {
    if (this.dropped) return
    // Check the cached inspection marker before queuing on the exclusive lock so
    // startup migrations do not wait behind a prefetched read when already clean.
    const cachedCleaned = this._cachedMeta?.get('olderCopiesCleaned')
    if (cachedCleaned !== undefined && cachedCleaned === await this._olderCopiesKey(condition, params)) return
    return this._exclusive(async () => {
      if (this.dropped) return
      await this.legacyRemoval
      // Reading the legacy datastore can take seconds, so skip it while
      // neither the rule nor the legacy data changed since the last cleanup.
      // Backups are only made when an older version changed the legacy data.
      const cachedCleaned = this._cachedMeta?.get('olderCopiesCleaned')
      const targetCleaned = await this._olderCopiesKey(condition, params)
      if ((cachedCleaned !== undefined ? cachedCleaned : await this._meta('olderCopiesCleaned')) === targetCleaned) return
      let backupFailure = null
      try {
        await this.driver.cleanBackups?.([
          [`DELETE FROM children WHERE parent IN (SELECT id FROM docs WHERE ${condition})`, params],
          [`DELETE FROM docs WHERE ${condition}`, params],
        ])
      } catch (error) {
        // A backup that cannot be changed must not keep the secrets in the legacy datastore.
        backupFailure = error
      }
      await this._removeLegacyCopies(condition, params)
      // A retired legacy datastore that could not be deleted still has them.
      if (await this.legacy?.isRetired?.()) await this.legacy.removeRetired()
      if (backupFailure) throw backupFailure
      const updatedCleaned = await this._olderCopiesKey(condition, params)
      await this._execute([[SQL.setMeta, ['olderCopiesCleaned', updatedCleaned]]])
      ;(this._cachedMeta ??= new Map()).set('olderCopiesCleaned', updatedCleaned)
    }, 'read')
  }

  /**
   * @param {string} condition
   * @param {unknown[]} params
   */
  async _removeLegacyCopies(condition, params) {
    if (!this.legacy?.removeDocuments) return
    // Replaced versions of a document can still hold a secret.
    const data = this.legacy.records ? await this.legacy.records() : (await this.legacy.read()).data
    const [rows] = await this._execute([[
        `SELECT json_extract(data, '$._id') FROM (SELECT value AS data FROM json_each(?)) WHERE ${condition}`,
        [JSON.stringify(data), ...params],
    ]])
    const ids = [...new Set(rows.map(([id]) => id))]
    if (ids.length === 0) return
    const fingerprint = await this.legacy.fingerprint?.() ?? null
    const applied = fingerprint === await this._meta('legacyFingerprint')
    // First, so an interrupted rewrite cannot look like an older version deleted them.
    await this._execute(ids.map(id => [SQL.removeBase, [keyOf(id)]]), true)
    if (!await this.legacy.removeDocuments(ids)) return
    // Changes an older version made before still get applied on the next start.
    if (applied) await this._execute([[SQL.setMeta, ['legacyFingerprint', await this.legacy.fingerprint?.() ?? null]]])
  }

  /**
   * Deletes the database together with its legacy datastore, which would
   * otherwise be imported again. The next write starts an empty database.
   * It never opens the database, so even one that cannot be opened is removed.
   */
  dropDatabaseAsync() {
    return this._exclusive(async () => {
      await this.openPromise?.catch(() => {})
      // It would write to the dropped database.
      await this.legacyRemoval
      await this.driver.drop()
      await this.legacy?.remove?.()
      await this.legacy?.removeRetired?.()
      this.dropped = true
      this.openPromise = null
      this._cachedMeta = null
    }, 'unopened')
  }
}
