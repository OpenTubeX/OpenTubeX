import { SyncEvents } from '../../constants'
import { DBFeedCacheHandlers } from '../../datastores/handlers/index'
import { diffFeedCacheDocuments } from '../../feedCache'

/**
 * @typedef {Record<string, unknown>} FeedCacheDocument
 * @typedef {(changes: Map<string, FeedCacheDocument | null> | null) => void} RemoteChangeListener
 * receives the documents that another window changed, by key, `null` for the
 * removed ones, or `null` once the cache was cleared
 */

/**
 * Mirrors join once their window loads them, as the changes of other windows
 * apply to a loaded state only. A save compares that state with all stored
 * documents and would remove the ones a partly applied state lacks.
 * @type {Set<{ prefix: string, onChange: RemoteChangeListener }>}
 */
const mirrors = new Set()

/**
 * The stored documents by ID, as this window last read or wrote them
 * @type {Promise<Map<string, FeedCacheDocument>> | null}
 */
let storedDocuments = null
// Writes run one at a time, so a later write never reaches the datastore first
/** @type {Promise<unknown>} */
let writes = Promise.resolve()
// The IDs of the write in flight. Changes of other windows that arrive
// meanwhile reached the datastore before it, so it supersedes them.
/** @type {Set<string>} */
let writing = new Set()

/**
 * @param {Map<string, FeedCacheDocument>} documents
 * @param {{ docs: FeedCacheDocument[], removed: string[] } | null} change
 */
function applyRemoteChange(documents, change) {
  if (change === null) {
    documents.clear()
    for (const mirror of mirrors) mirror.onChange(null)
    return
  }
  /** @type {Map<string, FeedCacheDocument | null>} */
  const changes = new Map()
  for (const { _id, ...doc } of change.docs) {
    if (writing.has(/** @type {string} */ (_id))) continue
    documents.set(/** @type {string} */ (_id), doc)
    changes.set(/** @type {string} */ (_id), doc)
  }
  for (const id of change.removed) {
    if (writing.has(id)) continue
    documents.delete(id)
    changes.set(id, null)
  }
  notifyMirrors(changes)
}

/** @param {Map<string, FeedCacheDocument | null>} changes by ID */
function notifyMirrors(changes) {
  for (const { prefix, onChange } of mirrors) {
    const own = new Map([...changes].filter(([id]) => id.startsWith(prefix)).map(([id, doc]) => [id.slice(prefix.length), doc]))
    if (own.size > 0) onChange(own)
  }
}

// Whether the windows started without the stored documents
let readFailed = false

function readStoredDocuments() {
  storedDocuments ??= DBFeedCacheHandlers.find().then((docs) => {
    const documents = new Map(docs.map(({ _id, ...doc }) => [_id, doc]))
    // Only changes after the read, which can arrive here at once and win
    DBFeedCacheHandlers.onChange((event, change) => applyRemoteChange(documents, event === SyncEvents.GENERAL.DELETE_ALL ? null : change))
    if (readFailed) {
      // Windows that loaded nothing take the documents before they save over them
      notifyMirrors(new Map(documents))
    }
    return documents
  }, (error) => {
    // Read again by the next save, which never writes without the documents
    readFailed = true
    storedDocuments = null
    throw error
  })
  return storedDocuments
}

/**
 * Keeps the documents whose IDs start with `prefix` in sync with a window's
 * state, which is the source of truth: it is loaded once, then written back
 * whenever it changes, so only the documents that differ are written.
 * @param {string} prefix
 * @param {RemoteChangeListener} onChange
 */
export function createFeedCacheMirror(prefix, onChange) {
  const mirror = { prefix, onChange }
  /** @type {(() => Map<string, FeedCacheDocument>) | null} */
  let pendingBuild = null
  /** @type {Promise<boolean>} */
  let pendingWrite = Promise.resolve(true)

  /** @type {Promise<Map<string, FeedCacheDocument>> | null} */
  let loadedPromise = null
  return {
    /** @type {Promise<Map<string, FeedCacheDocument>>} the stored documents, by key */
    get loaded() {
      mirrors.add(mirror)
      loadedPromise ??= readStoredDocuments().catch((error) => {
        console.error('Failed to load the feed cache', error)
        return /** @type {Map<string, FeedCacheDocument>} */ (new Map())
      }).then(documents => new Map(
        [...documents].filter(([id]) => id.startsWith(prefix)).map(([id, doc]) => [id.slice(prefix.length), doc])
      ))
      return loadedPromise
    },

    /**
     * Saves the documents that `build` returns, by key. Saves that are made
     * before the previous one starts write once, with the latest state.
     * @param {() => Map<string, FeedCacheDocument>} build
     * @returns {Promise<boolean>} whether the documents are written
     */
    save(build) {
      const queued = pendingBuild !== null
      pendingBuild = build
      if (queued) return pendingWrite
      pendingWrite = writes.then(async () => {
        const build = /** @type {() => Map<string, FeedCacheDocument>} */ (pendingBuild)
        pendingBuild = null
        const documents = await readStoredDocuments()
        // Only after the read, which can change the window's state
        const current = build()
        const stored = new Map([...documents].filter(([id]) => id.startsWith(prefix)))
        const change = diffFeedCacheDocuments(stored, new Map([...current].map(([key, doc]) => [prefix + key, doc])))
        if (change.docs.length === 0 && change.removed.length === 0) return true
        writing = new Set([...change.docs.map(({ _id }) => /** @type {string} */ (_id)), ...change.removed])
        try {
          await DBFeedCacheHandlers.write(change)
        } finally {
          writing = new Set()
        }
        // Only once written, so that the next save retries a failed write. The
        // window's own objects, which its next save compares with.
        for (const { _id } of change.docs) documents.set(_id, current.get(_id.slice(prefix.length)))
        for (const id of change.removed) documents.delete(id)
        return true
      }).catch((error) => {
        console.error('Failed to save the feed cache', error)
        return false
      })
      writes = pendingWrite
      return pendingWrite
    }
  }
}

/**
 * Loads the documents of a mirror. While the datastore has none, it takes over
 * the cache that earlier versions kept in the local storage instead, which
 * stays there until the datastore has it, so a failed write loses nothing.
 * @param {ReturnType<typeof createFeedCacheMirror>} mirror
 * @param {object} options
 * @param {string[]} options.localStorageKeys the keys of the earlier cache
 * @param {(...values: unknown[]) => Map<string, FeedCacheDocument>} options.toDocuments
 * the documents from the parsed values of the keys, `undefined` for missing keys
 * @param {(documents: Map<string, FeedCacheDocument>) => void} options.apply takes over the documents
 * @param {() => Promise<boolean>} options.save writes the window's state
 */
export async function loadMigratedFeedCache(mirror, { localStorageKeys, toDocuments, apply, save }) {
  const documents = await mirror.loaded
  const migrated = documents.size === 0 ? readLocalStorageCache(localStorageKeys, toDocuments) : null
  apply(migrated ?? documents)
  if (migrated) {
    save().then((saved) => { if (saved) removeLocalStorageCache(localStorageKeys) })
  } else {
    removeLocalStorageCache(localStorageKeys)
  }
}

/**
 * @param {string[]} keys
 * @param {(...values: unknown[]) => Map<string, FeedCacheDocument>} toDocuments
 * @returns {Map<string, FeedCacheDocument> | null} null without an earlier cache
 */
function readLocalStorageCache(keys, toDocuments) {
  try {
    const values = keys.map(key => localStorage.getItem(key))
    if (values.every(value => value === null)) return null
    return toDocuments(...values.map(value => value === null ? undefined : JSON.parse(value)))
  } catch (error) {
    // An unreadable cache is removed, as the next start would fail on it again
    console.error('Failed to read the feed cache of an earlier version', error)
    return new Map()
  }
}

/** @param {string[]} keys */
function removeLocalStorageCache(keys) {
  try {
    for (const key of keys) localStorage.removeItem(key)
  } catch {
    // Without access, there is nothing to remove either
  }
}

/**
 * Removes the items and history of every feed and channel. The windows
 * forget theirs, and load them again on their next refresh.
 */
export async function clearFeedCache() {
  const cleared = writes.then(async () => {
    const documents = await readStoredDocuments()
    await DBFeedCacheHandlers.deleteAll()
    documents.clear()
    // Only now, after the windows applied what they loaded, and only when
    // the items are gone from the datastore too
    for (const mirror of mirrors) mirror.onChange(null)
  })
  writes = cleared.catch(() => {})
  await cleared
}
