import { legacyLinesWithout } from './legacyLines.js'

// Imports what NeDB saved in the apps before SQLite, one record per document.
// NeDB still calls these when it loads a file, but nothing writes to it any more.
const unusedByImports = {
  async crashSafeWriteFileLinesAsync() {},
  async existsAsync() { return true },
  async ensureDatafileIntegrityAsync() {},
  async ensureParentDirectoryExistsAsync() {},
}

// iOS kept the records in IndexedDB, Android moved them to its own storage.
export function createAndroidRecordStorage(factory = indexedDB, native = null) {
  if (native) {
    return createNativeRecordStorage(native, filename => readShippedRecords(factory, filename), {
      read: filename => readShippedLines(factory, filename),
      remove: (filename, ids) => removeShippedRecords(factory, filename, ids),
      removeAll: filename => removeShippedCopies(factory, filename),
    })
  }
  return {
    readFileAsync: filename => readShippedRecords(factory, filename),
    unlinkAsync: filename => removeShippedCopies(factory, filename),
    removeDocumentsAsync: (filename, ids) => removeShippedRecords(factory, filename, ids),
    ...unusedByImports,
  }
}

/**
 * Opens a migration source only if it exists, without creating an empty
 * IndexedDB: WebView may already be refusing writes under storage pressure.
 * @template T
 * @param {IDBFactory} factory
 * @param {string} name
 * @param {(database: IDBDatabase) => Promise<T>} operation
 * @returns {Promise<T | null>}
 */
export async function withExistingDatabase(factory, name, operation) {
  if (typeof factory.databases === 'function' && !(await factory.databases()).some(database => database.name === name)) return null
  const database = await new Promise((resolve, reject) => {
    let missing = false
    const request = factory.open(name)
    // Without enumeration, probe the known names but roll back an attempted
    // creation. Never leave an empty database.
    request.onupgradeneeded = () => {
      missing = true
      request.transaction.abort()
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => missing ? resolve(null) : reject(request.error)
  })
  if (!database) return null
  try { return await operation(database) } finally { database.close() }
}

/**
 * @param {IDBDatabase} database
 * @param {string} store
 * @param {string} [key] every record without one
 * @returns {Promise<any>}
 */
export function get(database, store, key) {
  return new Promise((resolve, reject) => {
    const tx = database.transaction(store)
    const request = key == null ? tx.objectStore(store).getAll() : tx.objectStore(store).get(key)
    tx.oncomplete = () => resolve(request.result)
    tx.onabort = () => reject(tx.error)
  })
}

function write(database, store, operation) {
  return new Promise((resolve, reject) => {
    const tx = database.transaction(store, 'readwrite')
    operation(tx.objectStore(store))
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
  })
}

async function readShippedRecords(factory, filename) {
  // Read migration sources without writing an import marker.
  const contents = await withExistingDatabase(factory, `opentubex-records-${filename}`, async database => {
    if (!database.objectStoreNames.contains('metadata') || !database.objectStoreNames.contains('records')) return null
    if (!await get(database, 'metadata', 'imported')) return null
    return (await get(database, 'records')).join('\n')
  })
  if (contents !== null) return contents
  const raw = await withExistingDatabase(factory, 'NeDB', database => database.objectStoreNames.contains('nedbdata')
    ? get(database, 'nedbdata', filename)
    : Promise.resolve(''))
  return (raw || '').split('\n').filter(line => {
    try {
      const record = JSON.parse(line)
      return record !== null && typeof record === 'object' && !Array.isArray(record)
    } catch { return false }
  }).join('\n')
}

/**
 * Removes documents from the WebView copies that native storage was imported
 * from, which older versions still read.
 * @param {IDBFactory} factory
 * @param {string} filename
 * @param {string[]} ids
 */
async function removeShippedRecords(factory, filename, ids) {
  await withExistingDatabase(factory, `opentubex-records-${filename}`, async database => {
    if (!database.objectStoreNames.contains('records')) return
    await write(database, 'records', store => { for (const id of ids) store.delete(`document:${id}`) })
  })
  await withExistingDatabase(factory, 'NeDB', async database => {
    if (!database.objectStoreNames.contains('nedbdata')) return
    const lines = legacyLinesWithout(await get(database, 'nedbdata', filename), ids)
    if (lines) await write(database, 'nedbdata', store => store.put(lines.join('\n') + '\n', filename))
  })
}

/**
 * @param {IDBFactory} factory
 * @param {string} name
 */
function deleteDatabase(factory, name) {
  return new Promise((resolve, reject) => {
    const request = factory.deleteDatabase(name)
    request.onsuccess = () => resolve(undefined)
    request.onerror = () => reject(request.error)
    // Another connection is open. The deletion waits for it to close, and so
    // do later attempts to open the database.
    request.onblocked = () => resolve(undefined)
  })
}

/**
 * Deletes the WebView copies of a datastore: its NeDB file, then its record
 * database, which imports the NeDB file again when it is opened without it.
 * @param {IDBFactory} factory
 * @param {string} filename
 */
async function removeShippedCopies(factory, filename) {
  const empty = await withExistingDatabase(factory, 'NeDB', async database => {
    if (!database.objectStoreNames.contains('nedbdata')) return true
    await write(database, 'nedbdata', store => store.delete(filename))
    return await new Promise((resolve, reject) => {
      const tx = database.transaction('nedbdata')
      const request = tx.objectStore('nedbdata').count()
      tx.oncomplete = () => resolve(request.result === 0)
      tx.onabort = () => reject(tx.error)
    })
  })
  // Without its last file, the database only takes up space.
  if (empty) await deleteDatabase(factory, 'NeDB')
  await deleteDatabase(factory, `opentubex-records-${filename}`)
}

/**
 * Every line of the WebView copies that native storage was imported from.
 * @param {IDBFactory} factory
 * @param {string} filename
 * @returns {Promise<string>}
 */
async function readShippedLines(factory, filename) {
  const records = await withExistingDatabase(factory, `opentubex-records-${filename}`, async database =>
    database.objectStoreNames.contains('records') ? (await get(database, 'records')).join('\n') : '')
  const raw = await withExistingDatabase(factory, 'NeDB', database => database.objectStoreNames.contains('nedbdata')
    ? get(database, 'nedbdata', filename)
    : Promise.resolve(''))
  return `${records ?? ''}\n${raw ?? ''}`
}

/** NeDB lines that delete the documents, which record storage applies by removing their records */
const deletions = ids => ids.map(_id => JSON.stringify({ $$deleted: true, _id })).join('\n') + '\n'

function createNativeRecordStorage(native, readLegacy, shipped) {
  const initialized = new Map()
  async function initialize(filename) {
    if (!initialized.has(filename)) {
      initialized.set(filename, (async () => {
        const result = await native.readRecords({ filename, metadataOnly: true })
        if (!result.initialized) {
          const contents = await readLegacy(filename)
          // Native records and the import marker commit together. Keep the
          // shipped IndexedDB copy until this succeeds; never fall back to
          // empty WebView storage when a native disk write fails.
          await native.importRecords({ filename, contents })
        }
      })().catch(error => {
        initialized.delete(filename)
        throw error
      }))
    }
    await initialized.get(filename)
  }
  return {
    async readFileAsync(filename) {
      await initialize(filename)
      return (await native.readRecords({ filename })).contents
    },
    async unlinkAsync(filename) {
      // Its import marker keeps the WebView copies from being imported again,
      // even when deleting them fails partway.
      await initialize(filename)
      await shipped.removeAll(filename)
      await native.clearRecords({ filename })
    },
    /** The lines of the WebView copies that older versions still read */
    readRetainedAsync: filename => shipped.read(filename),
    async removeDocumentsAsync(filename, ids) {
      await initialize(filename)
      // First, so a failure leaves the native records to select them again.
      await shipped.remove(filename, ids)
      await native.appendRecords({ filename, contents: deletions(ids) })
    },
    ...unusedByImports,
  }
}
