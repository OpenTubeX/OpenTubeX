import { parseLegacyDatafile, SqliteDatastore } from './sqlite.js'
import { claimLibrary, whenLibraryAvailable } from './libraryHandover.js'

/**
 * @param {() => Worker} startWorker
 * @returns {(name: string) => import('./sqlite.js').SqliteDriver}
 */
function workerDrivers(startWorker) {
  let worker = null
  /** @type {object[] | null} Requests waiting for this tab to start the worker */
  let queued = null
  let nextId = 0
  const pending = new Map()
  /** @type {(() => void)[]} */
  const idleWaiters = []

  function settle(id, settleRequest) {
    const request = pending.get(id)
    pending.delete(id)
    settleRequest(request)
    if (!pending.size) idleWaiters.splice(0).forEach(resolve => resolve())
  }

  // Lets the datastore operations this tab started finish, then ends the worker,
  // which closes the library and releases its lock for the tab that takes it over.
  async function release() {
    const timedOut = new Promise(resolve => setTimeout(() => resolve(true), 3000))
    // The writes that saving starts can take a few steps to arrive here.
    await new Promise(resolve => setTimeout(resolve, 100))
    // An operation sends its next request after the reply to the previous one.
    // Message tasks aren't throttled in background tabs like timers.
    while (pending.size) {
      if (await Promise.race([new Promise(resolve => idleWaiters.push(() => resolve(false))), timedOut])) break
      await new Promise(resolve => {
        const { port1, port2 } = new MessageChannel()
        port1.onmessage = resolve
        port2.postMessage(null)
      })
    }
    worker?.terminate()
    worker = null
  }

  function start() {
    worker = startWorker()
    claimLibrary(release)
    worker.onmessage = ({ data: { id, result, error, code } }) => {
      // The code tells the startup screen why the library cannot open.
      settle(id, request => error === undefined ? request.resolve(result) : request.reject(Object.assign(new Error(error), code && { code })))
    }
    // A worker that fails to load or crashes never answers. Fail its
    // requests, and start a new worker for the next one.
    worker.onerror = worker.onmessageerror = event => {
      event.preventDefault?.()
      worker.terminate()
      worker = null
      const error = new Error(`Library worker failed: ${event.message ?? event.type}`)
      for (const id of [...pending.keys()]) settle(id, request => request.reject(error))
    }
  }

  // Requests wait while another tab has the library, in the order they were made.
  function post(message) {
    if (worker) {
      worker.postMessage(message)
    } else if (queued) {
      queued.push(message)
    } else {
      queued = [message]
      whenLibraryAvailable().then(() => {
        const requests = queued
        queued = null
        try {
          start()
          for (const request of requests) worker.postMessage(request)
        } catch (error) {
          worker?.terminate()
          worker = null
          for (const { id } of requests) settle(id, request => request.reject(error))
        }
      })
    }
  }

  function call(method, args) {
    return new Promise((resolve, reject) => {
      const id = nextId++
      pending.set(id, { resolve, reject })
      post({ id, method, args })
    })
  }
  return name => ({
    execute: (statements, transaction = false) => call('execute', { name, statements, transaction }),
    drop: () => call('drop', { name }),
  })
}

/** @returns {{ createDriver: (name: string) => import('./sqlite.js').SqliteDriver, preinspectAll?: (names: string[]) => void }} */
function nativeDrivers() {
  const { Capacitor } = require('@capacitor/core')
  const { registerPluginOnce } = require('../renderer/helpers/capacitorPlugins.js')
  const plugin = registerPluginOnce('LibraryDatabase')
  /** @type {Map<string, Promise<any>>} */
  const preinspected = new Map()
  const preinspectAll = process.env.IS_IOS || typeof plugin.inspectAll !== 'function'
    ? undefined
    : names => {
      const missing = names.filter(name => !preinspected.has(name))
      if (missing.length === 0) return
      const batch = plugin.inspectAll({ names: missing }).then(response => response?.results ?? {})
      batch.catch(() => {})
      for (const name of missing) {
        // Inspecting is an optimization, so a failed batch lets each open read its schema.
        preinspected.set(name, batch.then(results => results[name] ?? null, () => null))
      }
    }
  const inspect = name => async () => {
    const pending = preinspected.get(name)
    if (pending) {
      preinspected.delete(name)
      return pending
    }
    if (typeof plugin.inspectAll === 'function') {
      const response = await plugin.inspectAll({ names: [name] })
      return response?.results?.[name] ?? null
    }
    return typeof plugin.inspect === 'function' ? plugin.inspect({ name }) : null
  }
  // Android returns small reads inline and writes large ones to a file:
  // fetching a multi-megabyte result from the local server is an order of
  // magnitude faster than one huge bridge message.
  // Documents come back parsed: Android writes their stored JSON into the
  // result as it is, so it is neither escaped there nor parsed twice here.
  const read = name => async (sql, params = [], documentColumn = undefined, deferParse = false, dateColumn = undefined) => {
    const result = await plugin.query({ name, sql, params, documentColumn, dateColumn })
    if (typeof result.rows === 'string') {
      const parse = () => JSON.parse(result.rows)
      return deferParse ? parse : parse()
    }
    const { path } = result
    try {
      const response = await fetch(Capacitor.convertFileSrc(path))
      if (!response.ok) throw new Error(`Unable to read library results: ${response.status}`)
      if (deferParse) {
        // Decoding the text takes the main thread too, so it waits as well.
        const bytes = await response.arrayBuffer()
        return () => JSON.parse(new TextDecoder().decode(bytes))
      }
      return await response.json()
    } finally {
      plugin.release({ path }).catch(() => {})
    }
  }
  return {
    preinspectAll,
    createDriver: name => ({
      execute: async (statements, transaction = false) => (await plugin.execute({ name, statements, transaction })).results,
      ...(process.env.IS_IOS ? {} : { read: read(name), readDateColumn: true, inspect: inspect(name) }),
      drop: () => plugin.drop({ name }),
    }),
  }
}

// Android and iOS use the system's native SQLite through an app plugin, so
// the library stays outside WebView storage. Starting the worker only in the
// other branch keeps SQLite's WebAssembly out of their bundles.
const driverFactory = process.env.IS_CAPACITOR
  ? nativeDrivers()
  : { createDriver: workerDrivers(() => new Worker(new URL('./sqliteWorker.js', import.meta.url), { type: 'module' })) }
const createDriver = driverFactory.createDriver

/**
 * Starts inspecting every listed browser datastore in a single native batch.
 * @param {string[]} names
 */
export function preinspectBrowserDatastores(names) {
  driverFactory.preinspectAll?.(names)
}

// The adapter that stored each platform's NeDB files. Capacitor builds
// replace only NeDB's own relative import of it, so choose it explicitly.
const legacyStorage = process.env.IS_CAPACITOR ? require('./androidStorage.js') : require('@seald-io/nedb/lib/storage.js')

/**
 * The NeDB datastore this database replaces. It is only read, apart from
 * removing secrets in the apps, until it is deleted.
 * @param {string} filename
 * @returns {import('./sqlite.js').LegacySource}
 */
function legacySource(filename) {
  const read = async () => parseLegacyDatafile(await legacyStorage.readFileAsync(filename))
  return {
    read,
    // Android also deletes the WebView storage it was imported from.
    remove: () => legacyStorage.unlinkAsync(filename),
    // The apps keep one record per document, which a deletion removes.
    // Android also keeps the WebView storage it was imported from.
    ...(process.env.IS_CAPACITOR && {
      async records() {
        const retained = (await legacyStorage.readRetainedAsync?.(filename) ?? '').split('\n').flatMap(line => {
          try {
            const record = JSON.parse(line)
            return record !== null && typeof record === 'object' && '_id' in record ? [record] : []
          } catch {
            return []
          }
        })
        return [...(await read()).data, ...retained]
      },
      async removeDocuments(ids) {
        await legacyStorage.removeDocumentsAsync(filename, ids)
        return true
      },
    }),
  }
}

/**
 * @param {string} name
 * @param {object} [options]
 * @param {boolean} [options.legacy] false for a datastore no NeDB version ever stored
 */
export function createBrowserDatastore(name, { legacy = true, ...options } = {}) {
  return new SqliteDatastore({ driver: createDriver(name), legacy: legacy ? legacySource(`${name}.db`) : undefined, ...options })
}
