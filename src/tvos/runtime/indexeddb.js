// @ts-check
// The part of IndexedDB that shared code uses: object stores with get, put,
// delete, clear and getAll in transactions. Each database is kept in memory
// and written to a file of the app when a read-write transaction completes.
// The core is the only user of its databases, so transactions run one after
// another.

import { native } from './native.js'
import { DOMException, Event, EventTarget } from './events.js'
import { setTimeout } from './timers.js'

/** @param {string} name */
function fileName(name) {
  return `indexeddb-${encodeURIComponent(name).replaceAll('%', '_')}.json`
}

/** Keeps Dates and binary data, which structured cloning preserves and JSON does not. */
function serialize(value) {
  return JSON.stringify(value, function (key, item) {
    const original = this[key]
    if (original instanceof Date) return { $date: original.getTime() }
    if (original instanceof ArrayBuffer) return { $buffer: Array.from(new Uint8Array(original)) }
    if (original instanceof Uint8Array) return { $bytes: Array.from(original) }
    return item
  })
}

/** @param {string} text */
function deserialize(text) {
  return JSON.parse(text, (key, item) => {
    if (item === null || typeof item !== 'object' || Object.keys(item).length !== 1) return item
    if (typeof item.$date === 'number') return new Date(item.$date)
    if (Array.isArray(item.$buffer)) return new Uint8Array(item.$buffer).buffer
    if (Array.isArray(item.$bytes)) return new Uint8Array(item.$bytes)
    return item
  })
}

/** @param {any} value */
function clone(value) {
  return value === undefined ? undefined : deserialize(serialize(value))
}

/** @param {any} key */
function keyString(key) {
  if (typeof key === 'string') return `s${key}`
  if (typeof key === 'number') return `n${key}`
  if (key instanceof Date) return `d${key.getTime()}`
  if (Array.isArray(key)) return `a${JSON.stringify(key.map(keyString))}`
  throw new DOMException('The key is not a valid key', 'DataError')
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

  /** @param {any} error */
  _fail(error) {
    this.error = error
    this.readyState = 'done'
    this.dispatchEvent(new Event('error', { cancelable: true }))
  }
}

class ObjectStore {
  /**
   * @param {Transaction} transaction
   * @param {string} name
   * @param {{ keyPath: string | null, records: Map<string, { key: any, value: any }> }} data
   */
  constructor(transaction, name, data) {
    this.transaction = transaction
    this.name = name
    this._data = data
    this.keyPath = data.keyPath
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
    if (this.keyPath) return value?.[this.keyPath]
    return key
  }

  /** @param {any} key */
  get(key) {
    return this._request(() => clone(this._data.records.get(keyString(key))?.value))
  }

  getAll() {
    return this._request(() => [...this._data.records.entries()]
      .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([, record]) => clone(record.value)))
  }

  getAllKeys() {
    return this._request(() => [...this._data.records.values()].map(record => clone(record.key)))
  }

  count() {
    return this._request(() => this._data.records.size)
  }

  /** @param {any} value @param {any} [key] */
  put(value, key) {
    const recordKey = this._keyOf(value, key)
    if (recordKey === undefined) throw new DOMException('The object store requires a key', 'DataError')
    const stored = clone(value)
    return this._request(() => {
      this._data.records.set(keyString(recordKey), { key: recordKey, value: stored })
      return recordKey
    }, true)
  }

  /** @param {any} value @param {any} [key] */
  add(value, key) {
    const recordKey = this._keyOf(value, key)
    if (this._data.records.has(keyString(recordKey))) throw new DOMException('The key already exists', 'ConstraintError')
    return this.put(value, key)
  }

  /** @param {any} key */
  delete(key) {
    return this._request(() => {
      this._data.records.delete(keyString(key))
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
   * @param {string[]} storeNames
   * @param {string} mode
   */
  constructor(database, storeNames, mode) {
    super()
    this.db = database
    this.mode = mode
    this.objectStoreNames = storeNames
    this.error = null
    /** @type {((event: Event) => void) | null} */
    this.oncomplete = null
    /** @type {((event: Event) => void) | null} */
    this.onabort = null
    /** @type {((event: Event) => void) | null} */
    this.onerror = null
    this._pending = 0
    this._finished = false
    // Changes apply to a copy, which replaces the database's data on commit.
    this._stores = new Map(storeNames.map(name => {
      const store = database._stores.get(name)
      if (!store) throw new DOMException(`No object store named ${name}`, 'NotFoundError')
      return [name, { keyPath: store.keyPath, records: new Map(store.records) }]
    }))
    // A transaction without requests completes once the creator's task ends.
    Promise.resolve().then(() => this._maybeComplete())
  }

  /** @param {string} name */
  objectStore(name) {
    const data = this._stores.get(name)
    if (!data) throw new DOMException(`The transaction has no object store named ${name}`, 'NotFoundError')
    return new ObjectStore(this, name, data)
  }

  /** @param {() => any} operation */
  _schedule(operation) {
    if (this._finished) throw new DOMException('The transaction has finished', 'TransactionInactiveError')
    const request = new Request()
    request.transaction = this
    this._pending++
    Promise.resolve().then(() => {
      if (this._finished) return
      try {
        request._succeed(operation())
      } catch (error) {
        request._fail(error)
        this.abort(error)
      } finally {
        this._pending--
        // Requests made in the success handler run before the commit.
        Promise.resolve().then(() => this._maybeComplete())
      }
    })
    return request
  }

  _maybeComplete() {
    if (this._finished || this._pending > 0) return
    this._finished = true
    if (this.mode !== 'readonly') {
      for (const [name, data] of this._stores) this.db._stores.set(name, data)
      this.db._save()
    }
    this.dispatchEvent(new Event('complete'))
  }

  /** @param {any} [error] */
  abort(error) {
    if (this._finished) return
    this._finished = true
    this.error = error ?? new DOMException('The transaction was aborted', 'AbortError')
    this.dispatchEvent(new Event('abort'))
  }

  commit() {
    this._maybeComplete()
  }
}

class Database extends EventTarget {
  /**
   * @param {string} name
   * @param {number} version
   * @param {Map<string, { keyPath: string | null, records: Map<string, { key: any, value: any }> }>} stores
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
    this._saveScheduled = false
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
    return new Transaction(this, Array.isArray(storeNames) ? storeNames : [storeNames], mode)
  }

  /**
   * @param {string} name
   * @param {{ keyPath?: string | null }} [options]
   */
  createObjectStore(name, options = {}) {
    if (this._stores.has(name)) throw new DOMException(`An object store named ${name} exists`, 'ConstraintError')
    const data = { keyPath: options.keyPath ?? null, records: new Map() }
    this._stores.set(name, data)
    return new ObjectStore(/** @type {any} */ ({ mode: 'versionchange', _schedule: () => new Request() }), name, data)
  }

  /** @param {string} name */
  deleteObjectStore(name) {
    this._stores.delete(name)
  }

  close() {}

  // Saves coalesce, as a feed refresh updates one channel after another.
  _save() {
    if (this._saveScheduled) return
    this._saveScheduled = true
    setTimeout(() => {
      if (!this._saveScheduled) return
      this._saveScheduled = false
      this._write()
    }, 1000)
  }

  _write() {
    const stores = Object.fromEntries([...this._stores].map(([name, data]) => [name, {
      keyPath: data.keyPath,
      records: [...data.records.values()],
    }]))
    native.writeFile(fileName(this.name), serialize({ version: this.version, stores }))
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
  for (const database of databases.values()) {
    if (database._saveScheduled) {
      database._saveScheduled = false
      database._write()
    }
  }
}

export const indexedDB = {
  /**
   * @param {string} name
   * @param {number} [version]
   */
  open(name, version) {
    const request = new Request()
    // @ts-ignore handlers of open requests
    request.onupgradeneeded = null
    // @ts-ignore
    request.onblocked = null
    Promise.resolve().then(() => {
      try {
        let database = load(name)
        const oldVersion = database?.version ?? 0
        const newVersion = version ?? (oldVersion || 1)
        if (newVersion < oldVersion) throw new DOMException('The requested version is older than the existing one', 'VersionError')
        if (!database) {
          database = new Database(name, newVersion, new Map())
          databases.set(name, database)
        }
        if (newVersion > oldVersion) {
          database.version = newVersion
          request.result = database
          const event = Object.assign(new Event('upgradeneeded'), { oldVersion, newVersion })
          request.dispatchEvent(event)
          database._save()
        }
        request._succeed(database)
      } catch (error) {
        request._fail(error)
      }
    })
    return request
  },

  /** @param {string} name */
  deleteDatabase(name) {
    const request = new Request()
    Promise.resolve().then(() => {
      databases.delete(name)
      native.removeFile(fileName(name))
      request._succeed(undefined)
    })
    return request
  },

  async databases() {
    return [...databases.values()].map(database => ({ name: database.name, version: database.version }))
  },

  /** @param {any} a @param {any} b */
  cmp(a, b) {
    const left = keyString(a)
    const right = keyString(b)
    return left < right ? -1 : left > right ? 1 : 0
  },
}
