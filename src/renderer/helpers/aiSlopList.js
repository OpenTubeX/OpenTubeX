// Community lists of AI slop channels: https://github.com/Override92/AiSList
// They are licensed CC BY-NC 4.0, so they are downloaded at runtime instead of being bundled.
export const AI_SLOP_LIST_URLS = {
  blocked: 'https://raw.githubusercontent.com/Override92/AiSList/main/AiSList/aislist_blocklist_channelids.txt',
  warned: 'https://raw.githubusercontent.com/Override92/AiSList/main/AiSList/aislist_warnlist_channelids.txt',
}

export const AI_SLOP_LIST_MAX_AGE_MS = 24 * 60 * 60 * 1000

export const AI_SLOP_LIST_DATABASE = 'opentubex-ai-slop-list'
const CACHE_KEY = 'channelIds'
// Earlier versions cached the lists in localStorage, the first ones with channel handles
const LEGACY_CACHE_KEYS = ['aiSlopList', 'aiSlopChannelIds']
const CHANNEL_ID_REGEX = /^UC[\w-]{22}$/

/**
 * @param {string} text
 * @returns {string[]} channel IDs
 */
export function parseAiSlopList(text) {
  const entries = []

  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim()

    if (CHANNEL_ID_REGEX.test(line)) {
      entries.push(line)
    }
  }

  return entries
}

/**
 * Collaboration videos match when any of their channels is on the list.
 * @param {Set<string>} entries
 * @param {{ authorId?: string | null, collaborators?: { id: string }[] }} video
 */
export function isOnAiSlopList(entries, { authorId, collaborators }) {
  if (entries.size === 0) {
    return false
  }

  return (authorId != null && entries.has(authorId)) ||
    (collaborators?.some(({ id }) => entries.has(id)) ?? false)
}

function removeLegacyCaches() {
  for (const key of LEGACY_CACHE_KEYS) localStorage.removeItem(key)
}

/**
 * The lists are too large for localStorage, whose quota the whole app shares.
 * Closes the database again, so that nothing blocks its deletion.
 * @template T
 * @param {IDBTransactionMode} mode
 * @param {(store: IDBObjectStore) => IDBRequest<T>} operation
 * @returns {Promise<T>}
 */
async function accessCache(mode, operation) {
  /** @type {IDBDatabase} */
  const database = await new Promise((resolve, reject) => {
    const request = indexedDB.open(AI_SLOP_LIST_DATABASE, 1)
    request.onupgradeneeded = () => request.result.createObjectStore('lists')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  })
  try {
    return await new Promise((resolve, reject) => {
      const tx = database.transaction('lists', mode)
      const request = operation(tx.objectStore('lists'))
      tx.oncomplete = () => resolve(request.result)
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    database.close()
  }
}

/**
 * @returns {Promise<{ fetchedAt: number, blocked: string[], warned: string[] } | null>}
 */
export async function loadCachedAiSlopList() {
  try {
    removeLegacyCaches()

    const { fetchedAt, blocked, warned } = await accessCache('readonly', store => store.get(CACHE_KEY)) ?? {}

    if (typeof fetchedAt !== 'number' || typeof blocked !== 'string' || typeof warned !== 'string') {
      return null
    }

    return {
      fetchedAt,
      blocked: blocked === '' ? [] : blocked.split('\n'),
      warned: warned === '' ? [] : warned.split('\n'),
    }
  } catch (error) {
    console.error('Failed to read the cached AiSList channel lists', error)
    return null
  }
}

/**
 * @param {{ fetchedAt: number, blocked: string[], warned: string[] }} lists
 */
export async function saveCachedAiSlopList({ fetchedAt, blocked, warned }) {
  try {
    // One string per list is much faster to read and write than an array of them.
    await accessCache('readwrite', store => store.put({
      fetchedAt,
      blocked: blocked.join('\n'),
      warned: warned.join('\n'),
    }, CACHE_KEY))
  } catch (error) {
    console.error('Failed to cache the AiSList channel lists', error)
  }
}

export function removeCachedAiSlopList() {
  try {
    removeLegacyCaches()
    const request = indexedDB.deleteDatabase(AI_SLOP_LIST_DATABASE)
    request.onerror = () => console.error('Failed to remove the cached AiSList channel lists', request.error)
  } catch (error) {
    console.error('Failed to remove the cached AiSList channel lists', error)
  }
}
