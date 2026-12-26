// @ts-check
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, lstatSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { Worker } from 'node:worker_threads'
import Datastore from '@seald-io/nedb'
import storage from '@seald-io/nedb/lib/storage.js'
import { legacyLinesWithout, legacyRecords } from './legacyLines.js'
import { SqliteDatastore } from './sqlite.js'
import { createNodeSqliteDriver } from './sqliteNodeDriver.js'

export { createNodeSqliteDriver }

// Heavy background caches get their own worker thread so subscription refreshes,
// channel indexing, and sync snapshots never stall interactive reads/writes on
// settings, history, playlists, profiles, or tab sessions.
const BACKGROUND_CACHE_DATABASES = new Set([
  'subscription-cache',
  'channel-index',
  'video-metadata-cache',
  'sync-snapshot',
  'feed-cache',
])

// An idle worker keeps about 6 MiB. Nobody waits for the background caches, so
// their worker stops between uses. The interactive one stays, as starting it
// again would delay the next click.
const BACKGROUND_IDLE_MS = 30_000

/**
 * Runs desktop databases off the main process in dedicated worker threads
 * (interactive vs. background caches), so slow disk syncs or heavy refreshes
 * never block the main process or stall interactive library operations.
 * @param {string | URL} workerPath the bundled sqliteNodeWorker.js
 * @returns {(filename: string, backupDirectory?: string, kind?: string) => import('./sqlite.js').SqliteDriver}
 */
export function createWorkerDrivers(workerPath) {
  /** @type {Map<string, ReturnType<typeof start>>} */
  const workers = new Map()
  let nextId = 0

  function start(lane) {
    /** @type {{ worker: Worker, pending: Map<number, any>, idleTimer?: NodeJS.Timeout, stopped?: Promise<void> }} */
    const instance = { worker: new Worker(workerPath), pending: new Map() }
    // A failed worker only fails its own requests, even when its exit event
    // arrives after a replacement started.
    const fail = error => {
      if (workers.get(lane) === instance) workers.delete(lane)
      for (const request of instance.pending.values()) request.reject(error)
      instance.pending.clear()
    }
    instance.worker.on('message', ({ id, result, error }) => {
      const request = instance.pending.get(id)
      instance.pending.delete(id)
      if (error === undefined) request.resolve(result)
      else request.reject(Object.assign(new Error(error.message), { code: error.code }))
      if (lane === 'background' && instance.pending.size === 0) {
        clearTimeout(instance.idleTimer)
        instance.idleTimer = setTimeout(() => {
          instance.stopped = new Promise(resolve => instance.worker.once('exit', () => resolve()))
          instance.worker.postMessage({ method: 'stop' })
        }, BACKGROUND_IDLE_MS).unref()
      }
    })
    instance.worker.on('error', fail)
    instance.worker.on('exit', code => fail(new Error(`Library worker exited with code ${code}`)))
    // After the listeners, which would reference it again. Quitting waits
    // for pending writes through each datastore's queue instead.
    instance.worker.unref()
    return instance
  }

  function call(lane, message) {
    let instance = workers.get(lane)
    // The next worker opens the databases once this one has closed them
    if (instance?.stopped) return instance.stopped.then(() => call(lane, message))
    clearTimeout(instance?.idleTimer)
    if (!instance) {
      instance = start(lane)
      workers.set(lane, instance)
    }
    return new Promise((resolve, reject) => {
      const id = nextId++
      instance.pending.set(id, { resolve, reject })
      instance.worker.postMessage({ id, ...message })
    })
  }

  // `kind` names the datastore, which a linked or separate profile's file name may not
  return (filename, backupDirectory, kind = basename(filename, '.sqlite')) => {
    const lane = BACKGROUND_CACHE_DATABASES.has(kind) ? 'background' : 'interactive'
    const target = { filename, backupDirectory }
    return {
      inspect: () => call(lane, { ...target, method: 'inspect' }),
      execute: (statements, transaction = false) => call(lane, { ...target, method: 'execute', statements, transaction }),
      backup: () => call(lane, { ...target, method: 'backup' }),
      cleanBackups: statements => call(lane, { ...target, method: 'cleanBackups', statements }),
      drop: () => call(lane, { ...target, method: 'drop' }),
      close: () => call(lane, { ...target, method: 'close' }),
    }
  }
}

/**
 * A desktop NeDB datafile. It is only read, apart from removing secrets and
 * deleting it, so an older version keeps working with it until then; its size
 * and modification time show when an older version has written to it since.
 * @param {string} filename
 * @returns {import('./sqlite.js').LegacySource}
 */
export function createNedbFileSource(filename) {
  // NeDB recovers its temporary file only when the main file is missing.
  const source = () => [filename, `${filename}~`].find(path => existsSync(path))
  const retired = `${filename}.retired`
  return {
    async read() {
      const path = source()
      if (!path) return { data: [], indexes: [] }
      const loader = new Datastore({ inMemoryOnly: true, corruptAlertThreshold: 1 })
      const { data, indexes } = await /** @type {any} */ (loader.persistence).treatRawStreamAsync(createReadStream(path, { encoding: 'utf8' }))
      return { data, indexes: Object.keys(indexes) }
    },
    async fingerprint() {
      const path = source()
      if (!path) return null
      const { size, mtimeMs } = statSync(path)
      return JSON.stringify([path === filename ? 'db' : 'db~', size, mtimeMs])
    },
    hash: text => createHash('sha256').update(text).digest('base64'),
    async records() {
      const path = source()
      if (!path) return []
      return legacyRecords(readFileSync(path, 'utf8'))
    },
    async removeDocuments(ids) {
      const path = source()
      const lines = path ? legacyLinesWithout(readFileSync(path, 'utf8'), ids) : null
      if (!lines) return false
      await storage.crashSafeWriteFileLinesAsync(filename, lines)
      return true
    },
    async remove() {
      // The temporary file first: it holds an older state, which an
      // interrupted removal would otherwise leave to be read instead.
      rmSync(`${filename}~`, { force: true })
      rmSync(filename, { force: true })
    },
    async retire() {
      const path = source()
      // The temporary file first, unless it is the one read: it holds an
      // older state, which would otherwise be left to be read instead.
      if (path === filename) rmSync(`${filename}~`, { force: true })
      // A rename is one step, so the datafile is either complete or retired.
      if (path) renameSync(path, retired)
    },
    isRetired: async () => existsSync(retired),
    async removeRetired() {
      rmSync(retired, { force: true })
    },
  }
}

/**
 * Where a datastore and its legacy NeDB file live. A legacy file that is a
 * symbolic link, for example to another drive, keeps the library at its target.
 * @param {string} directory profile directory
 * @param {string} name
 */
export function desktopDatastorePaths(directory, name) {
  let legacy = join(directory, `${name}.db`)
  if (lstatSync(legacy, { throwIfNoEntry: false })?.isSymbolicLink()) {
    // A dangling link, for example after clearing a linked cache, points to
    // where its target was; that location simply has nothing to import.
    legacy = existsSync(legacy) ? realpathSync(legacy) : resolve(dirname(legacy), readlinkSync(legacy))
    return { legacy, filename: join(dirname(legacy), `${basename(legacy, '.db')}.sqlite`) }
  }
  return { legacy, filename: join(directory, `${name}.sqlite`) }
}

/**
 * @param {string} filename SQLite file
 * @param {string | null} [legacyFilename] NeDB file it replaces, if any
 * @param {Omit<ConstructorParameters<typeof SqliteDatastore>[0], 'driver' | 'legacy'> & { backupDirectory?: string, createDriver?: ReturnType<typeof createWorkerDrivers> }} [options]
 */
export function createDesktopDatastore(filename, legacyFilename, { backupDirectory, createDriver = createNodeSqliteDriver, ...options } = {}) {
  return new SqliteDatastore({
    driver: createDriver(filename, backupDirectory),
    legacy: legacyFilename ? createNedbFileSource(legacyFilename) : undefined,
    ...options,
  })
}
