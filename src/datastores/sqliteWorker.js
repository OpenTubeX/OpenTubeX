// @ts-check
// Runs SQLite for the web build. OPFS synchronous access handles are only
// available in dedicated workers.
import sqlite3InitModule from '@sqlite.org/sqlite-wasm'
import { SCHEMA_VERSION } from './sqliteSchemaVersion.js'

/** @type {Promise<void> | null} */
let lock = null
/** @type {Promise<any> | null} */
let pool = null
const databases = new Map()

/**
 * Holds an exclusive lock for this worker's lifetime. The pool opens every
 * file exclusively, so only one tab can use it. A reload waits briefly for the
 * previous worker to end, and a new tab for the tab that has the library to
 * hand it over (libraryHandover.js), instead of failing.
 */
function acquireLibraryLock() {
  return /** @type {Promise<void>} */ (new Promise((resolve, reject) => {
    // A background tab's timers run at most once a second.
    navigator.locks.request('opentubex-library', { signal: AbortSignal.timeout(10_000) }, () => {
      resolve()
      return new Promise(() => {})
    }).catch(reject)
  }))
}

async function getPool() {
  // Browsers provide neither locks nor OPFS on plain http:// addresses
  if (!self.isSecureContext) {
    throw new Error('Unable to open the library. OpenTubeX can only store it when opened over HTTPS or on localhost.')
  }

  lock ??= acquireLibraryLock().catch(error => {
    lock = null
    throw error
  })
  pool ??= lock.then(async () => {
    try {
      await navigator.storage.getDirectory()
    } catch (error) {
      // Firefox refuses a site's storage once a crash or power loss damaged
      // its index of the site's files, and keeps refusing it until the site's
      // data is cleared. Retrying or closing other tabs cannot help then.
      throw Object.assign(new Error(`Unable to open the browser's storage for this site. (${error.name}: ${error.message})`, { cause: error }), { code: 'storage-unavailable' })
    }
    return sqlite3InitModule()
  }).then(sqlite3 => sqlite3.installOpfsSAHPoolVfs({
    name: 'opentubex-library',
    directory: '/opentubex-library',
    initialCapacity: 32,
    // A failed start, for example while a reloading worker still holds the
    // files, would otherwise delete every database in the pool.
    preserveOnInitFailure: true,
  })).catch(error => {
    pool = null
    if (error.code) throw error
    // The pool keeps each file open, so a second tab cannot use it.
    throw new Error(`Unable to open the library. If OpenTubeX is open in another tab, close it and try again. (${error.message})`, { cause: error })
  })
  return pool
}

// One opening per library, so concurrent first calls share a connection.
function open(name) {
  if (!databases.has(name)) {
    const opening = openDatabase(name)
    opening.catch(() => databases.delete(name))
    databases.set(name, opening)
  }
  return databases.get(name)
}

// Each database needs a file for itself and one for its journal.
const FILES_PER_DATABASE = 2

/** @type {Promise<unknown>} */
let openings = Promise.resolve()

// Each opening makes room for its files from the pool's current count, so
// openings of different databases run one at a time.
function openDatabase(name) {
  const opening = openings.then(() => openDatabaseFile(name))
  openings = opening.catch(() => {})
  return opening
}

async function openDatabaseFile(name) {
  const poolUtil = await getPool()
  // Separate profiles add databases, so the pool grows to fit every opened
  // one. It never grows on its own, and opening a file in a full pool fails.
  // An opened database creates its journal only when it first writes.
  const files = new Set(poolUtil.getFileNames())
  const pendingJournals = [...databases.keys()]
    .filter(opened => opened !== name && !files.has(`/${opened}.sqlite-journal`)).length
  await poolUtil.reserveMinimumCapacity(poolUtil.getFileCount() + pendingJournals + FILES_PER_DATABASE)
  const { OpfsSAHPoolDb } = poolUtil
  const db = new OpfsSAHPoolDb(`/${name}.sqlite`)
  try {
    // Settings that change the file apply only to a database this version can
    // use, so a newer version's database stays untouched until it is refused.
    const version = db.selectValue('PRAGMA user_version')
    if (version === 0) {
      // Takes effect only before the first table exists, whose creation
      // commits and syncs the header, so skip this write's own sync.
      db.exec('PRAGMA synchronous = OFF')
      db.exec('PRAGMA auto_vacuum = INCREMENTAL')
    }
    // This VFS has no shared memory, so it cannot use a write-ahead log.
    if (version <= SCHEMA_VERSION) db.exec('PRAGMA journal_mode = TRUNCATE')
    db.exec('PRAGMA synchronous = FULL')
  } catch (error) {
    db.close()
    throw error
  }
  db.statements = new Map()
  return db
}

function run(db, sql, params) {
  let statement = db.statements.get(sql)
  if (!statement) {
    statement = db.prepare(sql)
    db.statements.set(sql, statement)
  }
  try {
    if (params.length) statement.bind(params)
    const rows = []
    while (statement.step()) rows.push(statement.get([]))
    return rows
  } finally {
    statement.reset(true)
  }
}

const methods = {
  async execute({ name, statements, transaction }) {
    const db = await open(name)
    if (transaction) db.exec('BEGIN IMMEDIATE')
    try {
      const results = statements.map(([sql, params = []]) => run(db, sql, params))
      if (transaction) db.exec('COMMIT')
      return results
    } catch (error) {
      if (transaction) {
        try { db.exec('ROLLBACK') } catch {}
      }
      throw error
    }
  },
  async drop({ name }) {
    const db = await databases.get(name)?.catch(() => null)
    db?.statements.forEach(statement => statement.finalize())
    db?.close()
    databases.delete(name)
    // unlink() needs the pool as its receiver.
    const poolUtil = await getPool()
    for (const suffix of ['', '-journal']) poolUtil.unlink(`/${name}.sqlite${suffix}`)
  },
}

self.onmessage = async ({ data: { id, method, args } }) => {
  try {
    self.postMessage({ id, result: await methods[method](args) })
  } catch (error) {
    self.postMessage({ id, error: error?.message ?? String(error), code: error?.code })
  }
}
