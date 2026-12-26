// @ts-check
// The part of IndexedDB that shared code uses: object stores with get, put,
// delete, clear and getAll in transactions. Each database is kept in memory
// and written to a file of the app when a read-write transaction completes.
// The core is the only user of its databases, so the transactions of a
// database run one after another, in the order they were created.

import { native } from './native.js'
import { DOMException, Event, EventTarget } from './events.js'
import { setTimeout } from './timers.js'

/** @param {string} name */
function fileName(name) {
  // Only letters, digits, dots, dashes and underscores, which the native host
  // allows. Literal underscores are encoded too, so that no two names share a file.
  const encoded = encodeURIComponent(name).replaceAll(/[!'()*~_]/g, character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`)
  return `indexeddb-${encoded.replaceAll('%', '_')}.json`
}

const MARKERS = ['$date', '$buffer', '$bytes', '$number', '$object']

/**
 * Keeps Dates, binary data and infinite numbers, which structured cloning
 * preserves and JSON does not.
 */
function serialize(value) {
  return JSON.stringify(value, function (key, item) {
    const original = this[key]
    if (typeof original === 'number' && !Number.isFinite(original)) return { $number: String(original) }
    if (original instanceof Date) return { $date: original.getTime() }
    if (original instanceof ArrayBuffer) return { $buffer: Array.from(new Uint8Array(original)) }
    if (original instanceof Uint8Array) return { $bytes: Array.from(original) }
    // An object that looks like one of these markers keeps its own shape.
    if (item !== null && typeof item === 'object' && !Array.isArray(item)) {
      const keys = Object.keys(item)
      if (keys.length === 1 && MARKERS.includes(keys[0])) return { $object: Object.entries(item) }
    }
    return item
  })
}

/** @param {string} text */
function deserialize(text) {
  return JSON.parse(text, (key, item) => {
    if (item === null || typeof item !== 'object' || Array.isArray(item) || Object.keys(item).length !== 1) return item
    if (typeof item.$date === 'number') return new Date(item.$date)
    if (typeof item.$number === 'string') return Number(item.$number)
    if (Array.isArray(item.$buffer)) return new Uint8Array(item.$buffer).buffer
    if (Array.isArray(item.$bytes)) return new Uint8Array(item.$bytes)
    if (Array.isArray(item.$object)) return Object.fromEntries(item.$object)
    return item
  })
}

/**
 * Copies a value as writing it to the file and reading it back would, which
 * drops undefined fields and keeps Dates and binary data.
 * @param {any} value
 * @returns {any}
 */
function clone(value) {
  if (typeof value === 'function' || typeof value === 'symbol') return undefined
  if (typeof value === 'bigint') throw new DOMException('The value could not be cloned.', 'DataCloneError')
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return Array.from(value, item => clone(item) ?? null)
  if (value instanceof Date) return new Date(value.getTime())
  if (value instanceof ArrayBuffer) return value.slice(0)
  if (value instanceof Uint8Array) return new Uint8Array(value)
  /** @type {Record<string, any>} */
  const copy = {}
  for (const key of Object.keys(value)) {
    const item = clone(value[key])
    if (item === undefined) continue
    // Assigning `__proto__` would set the prototype instead. Defining every field takes several times as long.
    if (key === '__proto__') Object.defineProperty(copy, key, { value: item, writable: true, enumerable: true, configurable: true })
    else copy[key] = item
  }
  return copy
}

/** @param {any} key */
function keyString(key) {
  if (typeof key === 'string') return `s${key}`
  if (typeof key === 'number' && !Number.isNaN(key)) return `n${key}`
  if (key instanceof Date) return `d${key.getTime()}`
  if (Array.isArray(key)) return `a${JSON.stringify(key.map(keyString))}`
  throw new DOMException('The key is not a valid key', 'DataError')
}

/** @param {any} key */
function keyType(key) {
  if (typeof key === 'number') return 0
  if (key instanceof Date) return 1
  if (typeof key === 'string') return 2
  if (Array.isArray(key)) return 3
  throw new DOMException('The key is not a valid key', 'DataError')
}

/**
 * IndexedDB's key order: numbers, then dates, strings and arrays.
 * @param {any} a
 * @param {any} b
 * @returns {number}
 */
function compareKeys(a, b) {
  const type = keyType(a) - keyType(b)
  if (type !== 0) return Math.sign(type)
  if (Array.isArray(a)) {
    for (let index = 0; index < Math.min(a.length, b.length); index++) {
      const order = compareKeys(a[index], b[index])
      if (order !== 0) return order
    }
    return Math.sign(a.length - b.length)
  }
  const left = a instanceof Date ? a.getTime() : a
  const right = b instanceof Date ? b.getTime() : b
  return left < right ? -1 : left > right ? 1 : 0
}

/**
 * @typedef {{ keyPath: string | null, records: Map<string, { key: any, value: any }> }} StoreData
 */

/** @param {Map<string, StoreData>} stores */
function copyStores(stores) {
  return new Map([...stores].map(([name, data]) => [name, { keyPath: data.keyPath, records: new Map(data.records) }]))
}

class Request extends EventTarget {
  constructor() {
    super()
    /** @type {any} */
    this.result = undefined
    /** @type {any} */
    this.error = null
    this.readyState = 'pending'
    /** @type {any} */
    this.transaction = null
    /** @type {((event: Event) => void) | null} */
    this.onsuccess = null
    /** @type {((event: Event) => void) | null} */
    this.onerror = null
  }

  /** @param {any} result */
  _succeed(result) {
    this.result = result
    this.readyState = 'done'
    this.dispatchEvent(new Event('success'))
  }

  /**
   * @param {any} error
   * @returns {boolean} whether no handler prevented the default, which aborts the transaction
   */
  _fail(error) {
    this.error = error
    this.readyState = 'done'
    return this.dispatchEvent(new Event('error', { cancelable: true }))
  }
}

class OpenRequest extends Request {
  constructor() {
    super()
    /** @type {((event: Event) => void) | null} */
    this._onupgradeneeded = null
    /** @type {((event: Event) => void) | null} */
    this.onblocked = null
    /** @type {unknown} */
    this._upgradeError = undefined
    this._upgradeFailed = false
  }

  get onupgradeneeded() {
    return this._onupgradeneeded
  }

  // An upgrade handler that throws aborts the upgrade, so the next open runs it again.
  set onupgradeneeded(handler) {
    this._onupgradeneeded = typeof handler === 'function'
      ? (/** @type {Event} */ event) => {
          try {
            return handler.call(this, event)
          } catch (error) {
            // A handler may throw anything, even `undefined`.
            if (!this._upgradeFailed) this._upgradeError = error
            this._upgradeFailed = true
            throw error
          }
        }
      : null
  }
}

class ObjectStore {
  /**
   * @param {Transaction} transaction
   * @param {string} name
   */
  constructor(transaction, name) {
    this.transaction = transaction
    this.name = name
    this.keyPath = transaction.db._stores.get(name)?.keyPath ?? null
  }

  /** The store's data, once the transaction runs. */
  get _data() {
    const data = this.transaction.db._stores.get(this.name)
    if (!data) throw new DOMException(`No object store named ${this.name}`, 'NotFoundError')
    return data
  }

  /**
   * @param {() => any} operation
   * @param {boolean} [writes]
   */
  _request(operation, writes = false) {
    if (writes && this.transaction.mode === 'readonly') throw new DOMException('The transaction is read-only', 'ReadOnlyError')
    return this.transaction._schedule(operation)
  }

  /** @param {any} value @param {any} [key] */
  _keyOf(value, key) {
    const recordKey = this.keyPath ? value?.[this.keyPath] : key
    if (recordKey === undefined) throw new DOMException('The object store requires a key', 'DataError')
    keyString(recordKey)
    return clone(recordKey)
  }

  /** @param {any} key */
  get(key) {
    const id = keyString(key)
    return this._request(() => clone(this._data.records.get(id)?.value))
  }

  _sortedRecords() {
    return [...this._data.records.values()].sort((a, b) => compareKeys(a.key, b.key))
  }

  getAll() {
    return this._request(() => this._sortedRecords().map(record => clone(record.value)))
  }

  getAllKeys() {
    return this._request(() => this._sortedRecords().map(record => clone(record.key)))
  }

  count() {
    return this._request(() => this._data.records.size)
  }

  /**
   * @param {any} value
   * @param {any} key
   * @param {boolean} overwrite
   */
  _store(value, key, overwrite) {
    const recordKey = this._keyOf(value, key)
    const id = keyString(recordKey)
    const stored = clone(value)
    return this._request(() => {
      const records = this._data.records
      if (!overwrite && records.has(id)) throw new DOMException('The key already exists', 'ConstraintError')
      records.set(id, { key: recordKey, value: stored })
      return clone(recordKey)
    }, true)
  }

  /** @param {any} value @param {any} [key] */
  put(value, key) {
    return this._store(value, key, true)
  }

  /** @param {any} value @param {any} [key] */
  add(value, key) {
    return this._store(value, key, false)
  }

  /** @param {any} key */
  delete(key) {
    const id = keyString(key)
    return this._request(() => {
      this._data.records.delete(id)
    }, true)
  }

  clear() {
    return this._request(() => {
      this._data.records.clear()
    }, true)
  }
}

class Transaction extends EventTarget {
  /**
   * @param {Database} database
   * @param {string[] | null} storeNames `null` for an upgrade, which covers every store
   * @param {string} mode
   * @param {() => void} [onStart]
   */
  constructor(database, storeNames, mode, onStart) {
    super()
    if (database._retired) throw new DOMException('The database was deleted', 'InvalidStateError')
    for (const name of storeNames ?? []) {
      if (!database._stores.has(name)) throw new DOMException(`No object store named ${name}`, 'NotFoundError')
    }
    this.db = database
    this.mode = mode
    this._scope = storeNames
    this.error = null
    /** @type {((event: Event) => void) | null} */
    this.oncomplete = null
    /** @type {((event: Event) => void) | null} */
    this.onabort = null
    /** @type {((event: Event) => void) | null} */
    this.onerror = null
    this._onStart = onStart
    this._started = false
    this._finished = false
    /** @type {{ request: Request, operation: () => any }[]} the requests made before the transaction started */
    this._waiting = []
    /** @type {Set<Request>} the requests that have not run yet */
    this._outstanding = new Set()
    this._pending = 0
    /** @type {{ version: number, stores: Map<string, StoreData> } | null} the data to restore on abort */
    this._backup = null
    database._queue.push(this)
    // A transaction starts once the earlier ones finished. Without requests,
    // it completes once the creator's task ends.
    Promise.resolve().then(() => database._startNext())
  }

  get objectStoreNames() {
    return this._scope ?? this.db.objectStoreNames
  }

  /** @param {string} name */
  objectStore(name) {
    if (this._scope ? !this._scope.includes(name) : !this.db._stores.has(name)) {
      throw new DOMException(`The transaction has no object store named ${name}`, 'NotFoundError')
    }
    return new ObjectStore(this, name)
  }

  _start() {
    this._started = true
    // An upgrade that ran before this transaction deleted one of its stores.
    const missing = this._scope?.find(name => !this.db._stores.has(name))
    if (missing !== undefined) {
      this.abort(new DOMException(`No object store named ${missing}`, 'NotFoundError'))
      return
    }
    if (this.mode !== 'readonly') {
      const stores = this._scope
        ? new Map(this._scope.map(name => [name, /** @type {StoreData} */ (this.db._stores.get(name))]))
        : this.db._stores
      this._backup = { version: this.db.version, stores: copyStores(stores) }
    }
    this._onStart?.()
    for (const entry of this._waiting.splice(0)) this._run(entry)
    Promise.resolve().then(() => this._maybeComplete())
  }

  /** @param {() => any} operation */
  _schedule(operation) {
    if (this._finished) throw new DOMException('The transaction has finished', 'TransactionInactiveError')
    const request = new Request()
    request.transaction = this
    this._pending++
    this._outstanding.add(request)
    const entry = { request, operation }
    if (this._started) this._run(entry)
    else this._waiting.push(entry)
    return request
  }

  /** @param {{ request: Request, operation: () => any }} entry */
  _run({ request, operation }) {
    Promise.resolve().then(() => {
      if (this._finished) return
      this._outstanding.delete(request)
      try {
        request._succeed(operation())
      } catch (error) {
        if (request._fail(error)) this.abort(error)
      } finally {
        this._pending--
        // Requests made in the success handler run before the commit.
        Promise.resolve().then(() => this._maybeComplete())
      }
    })
  }

  _maybeComplete() {
    if (!this._started || this._finished || this._pending > 0) return
    this._finished = true
    if (this.mode !== 'readonly') this.db._save()
    this.dispatchEvent(new Event('complete'))
    this.db._finish(this)
  }

  /** @param {any} [error] */
  abort(error) {
    if (this._finished) return
    this._finished = true
    if (this._backup) {
      if (this._scope) {
        for (const [name, data] of this._backup.stores) this.db._stores.set(name, data)
      } else {
        this.db._stores = this._backup.stores
        this.db.version = this._backup.version
      }
    }
    this.error = error ?? new DOMException('The transaction was aborted', 'AbortError')
    // The requests that have not run fail, without running.
    this._waiting = []
    const outstanding = [...this._outstanding]
    this._outstanding.clear()
    // As in browsers, the events follow once abort() returned, so handlers
    // attached right after it still get them.
    Promise.resolve().then(() => {
      for (const request of outstanding) request._fail(new DOMException('The transaction was aborted', 'AbortError'))
      this.dispatchEvent(new Event('abort'))
      this.db._finish(this)
    })
  }

  commit() {
    this._maybeComplete()
  }
}

class Database extends EventTarget {
  /**
   * @param {string} name
   * @param {number} version
   * @param {Map<string, StoreData>} stores
   */
  constructor(name, version, stores) {
    super()
    this.name = name
    this.version = version
    this._stores = stores
    /** @type {((event: Event) => void) | null} */
    this.onversionchange = null
    /** @type {((event: Event) => void) | null} */
    this.onclose = null
    /** @type {Transaction[]} the unfinished transactions, in creation order */
    this._queue = []
    // Committed changes not yet written to the file
    this._dirty = false
    this._saveTimer = false
    // Set when the database is deleted, so that it no longer writes its file
    this._retired = false
    // Set when a flush waits for the running write transaction to finish
    this._flushWaiting = false
  }

  get objectStoreNames() {
    const names = [...this._stores.keys()]
    return Object.assign(names, { contains: (/** @type {string} */ name) => this._stores.has(name) })
  }

  /**
   * @param {string | string[]} storeNames
   * @param {string} [mode]
   */
  transaction(storeNames, mode = 'readonly') {
    if (this._queue.some(transaction => transaction.mode === 'versionchange' && transaction._started && !transaction._finished)) {
      throw new DOMException('The database is being upgraded', 'InvalidStateError')
    }
    return new Transaction(this, Array.isArray(storeNames) ? storeNames : [storeNames], mode)
  }

  _startNext() {
    const next = this._queue[0]
    if (next && !next._started && !next._finished) next._start()
  }

  /** @param {Transaction} transaction */
  _finish(transaction) {
    const index = this._queue.indexOf(transaction)
    if (index !== -1) this._queue.splice(index, 1)
    if (this._flushWaiting) {
      this._flushWaiting = false
      this._flush()
    }
    Promise.resolve().then(() => this._startNext())
  }

  /** The upgrade transaction while it runs */
  _upgrade() {
    const upgrade = this._queue[0]
    if (!upgrade || upgrade.mode !== 'versionchange' || !upgrade._started || upgrade._finished) {
      throw new DOMException('The database is not being upgraded', 'InvalidStateError')
    }
    return upgrade
  }

  /**
   * @param {string} name
   * @param {{ keyPath?: string | null }} [options]
   */
  createObjectStore(name, options = {}) {
    const upgrade = this._upgrade()
    if (this._stores.has(name)) throw new DOMException(`An object store named ${name} exists`, 'ConstraintError')
    this._stores.set(name, { keyPath: options.keyPath ?? null, records: new Map() })
    return upgrade.objectStore(name)
  }

  /** @param {string} name */
  deleteObjectStore(name) {
    this._upgrade()
    this._stores.delete(name)
  }

  close() {}

  // Saves coalesce, as a feed refresh updates one channel after another.
  _save() {
    if (this._retired) return
    this._dirty = true
    if (this._saveTimer) return
    this._saveTimer = true
    setTimeout(() => {
      this._saveTimer = false
      this._flush()
    }, 1000)
  }

  /**
   * Writes the committed changes. While a write transaction runs, the stores
   * hold its uncommitted changes, so the write waits until it committed or
   * rolled back. A failed write keeps the changes for the next save.
   */
  _flush() {
    if (!this._dirty || this._retired) return
    if (this._queue.some(transaction => transaction.mode !== 'readonly' && transaction._started && !transaction._finished)) {
      this._flushWaiting = true
      return
    }
    try {
      const stores = Object.fromEntries([...this._stores].map(([name, data]) => [name, {
        keyPath: data.keyPath,
        records: [...data.records.values()],
      }]))
      native.writeFile(fileName(this.name), serialize({ version: this.version, stores }))
      this._dirty = false
    } catch (error) {
      native.log('error', `Could not save the database ${this.name}: ${error}`)
    }
  }
}

/** @type {Map<string, Database>} */
const databases = new Map()

/** @param {string} name */
function load(name) {
  if (databases.has(name)) return databases.get(name)
  const saved = native.readFile(fileName(name))
  if (!saved) return null
  const { version, stores } = deserialize(saved)
  const database = new Database(name, version, new Map(Object.entries(stores).map(([storeName, data]) => [storeName, {
    keyPath: data.keyPath,
    records: new Map(data.records.map((/** @type {{ key: any, value: any }} */ record) => [keyString(record.key), record])),
  }])))
  databases.set(name, database)
  return database
}

/** Writes the changes still waiting to be saved, as the app leaves the foreground. */
export function flushIndexedDB() {
  for (const database of databases.values()) database._flush()
}

/** @type {Map<string, Promise<void>>} the last open or deletion of each database */
const connectionQueues = new Map()

/**
 * Runs the opens and deletions of a database one after another, as each
 * decides from the state the previous one left.
 * @param {string} name
 * @param {() => Promise<void>} task settles once the open or deletion settled
 */
function enqueue(name, task) {
  const previous = connectionQueues.get(name) ?? Promise.resolve()
  const done = previous.then(task).catch(() => {})
  connectionQueues.set(name, done)
  done.then(() => {
    if (connectionQueues.get(name) === done) connectionQueues.delete(name)
  })
}

export const indexedDB = {
  /**
   * @param {string} name
   * @param {number} [version]
   */
  open(name, version) {
    const request = new OpenRequest()
    enqueue(name, () => new Promise(resolve => {
      try {
        let database = load(name)
        const oldVersion = database?.version ?? 0
        const newVersion = version ?? (oldVersion || 1)
        if (newVersion < oldVersion) throw new DOMException('The requested version is older than the existing one', 'VersionError')
        if (!database) {
          database = new Database(name, 0, new Map())
          databases.set(name, database)
        }
        if (newVersion === oldVersion) {
          request._succeed(database)
          resolve()
          return
        }
        const opened = database
        const upgrade = new Transaction(opened, null, 'versionchange', () => {
          opened.version = newVersion
          request.result = opened
          request.transaction = upgrade
          request.dispatchEvent(Object.assign(new Event('upgradeneeded'), { oldVersion, newVersion }))
          if (request._upgradeFailed) upgrade.abort(request._upgradeError)
        })
        upgrade.addEventListener('complete', () => {
          request.transaction = null
          request._succeed(opened)
          resolve()
        })
        upgrade.addEventListener('abort', () => {
          // The upgrade restored the previous version and stores.
          if (opened.version === 0 && databases.get(name) === opened) databases.delete(name)
          request.transaction = null
          request.result = undefined
          request._fail(upgrade.error)
          resolve()
        })
      } catch (error) {
        request._fail(error)
        resolve()
      }
    }))
    return request
  },

  /** @param {string} name */
  deleteDatabase(name) {
    const request = new Request()
    enqueue(name, async () => {
      try {
        native.removeFile(fileName(name))
      } catch (error) {
        request._fail(error)
        return
      }
      // Its pending saves and old connections no longer write the file.
      const database = databases.get(name)
      if (database) database._retired = true
      databases.delete(name)
      request._succeed(undefined)
    })
    return request
  },

  async databases() {
    return [...databases.values()].map(database => ({ name: database.name, version: database.version }))
  },

  /** @param {any} a @param {any} b */
  cmp(a, b) {
    return compareKeys(a, b)
  },
}
