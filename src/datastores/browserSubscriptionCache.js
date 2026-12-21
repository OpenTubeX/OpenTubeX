import { OLDER_UPLOADS_FEED_FIELDS, isOlderCollaborationCheck, keepOlderSubscriptionUploads, keepStoredSubscriptionCollaborations, preserveSubscriptionSeenEntries, subscriptionFeedField } from '../subscriptionFeedState'

// An unused prefetch holds the whole cache, so drop it after a while.
const PREFETCH_LIFETIME_MS = 30_000
const STARTUP_SNAPSHOT_KEY = 'startupSnapshot'
const STARTUP_SNAPSHOT_DELTA_PREFIX = 'delta:'
// Changes with every cache clear, so older snapshots can't be saved after it
const CLEAR_KEY = 'cleared'
const STARTUP_SNAPSHOT_VERSION = 1
const STARTUP_SNAPSHOT_LIMITS = {
  videos: 150,
  shorts: 60,
  liveStreams: 60,
  communityPosts: 40,
}
const STARTUP_SNAPSHOT_CHANNEL_LIMITS = {
  videos: 10,
  shorts: 5,
  liveStreams: 5,
  communityPosts: 5,
}

function entryTimestamp(entry) {
  if (typeof entry?.published === 'number') return entry.published
  if (typeof entry?.publishedTime === 'number') return entry.publishedTime
  return 0
}

function isAlwaysIncludedInStartupSnapshot(entry) {
  return entry?.isNewInSubscriptionFeed === true ||
    entry?.arrivedNewInSubscriptionFeed === true ||
    entry?.separateProfileFeedStates != null
}

/**
 * Compacts one channel record for delta persistence in `metadata`, keeping
 * every entry that can appear in the New feed plus the newest entries for that
 * channel so incremental writes never invalidate the full startup snapshot.
 * @param {object} record
 */
function compactSingleChannelRecord(record) {
  const compact = { _id: record._id }
  if (typeof record.collaborationsCheckedAt === 'number') {
    compact.collaborationsCheckedAt = record.collaborationsCheckedAt
  }
  for (const [field, limit] of Object.entries(STARTUP_SNAPSHOT_CHANNEL_LIMITS)) {
    const list = record[field]
    if (!Array.isArray(list)) continue
    const keep = new Set()
    const candidates = []
    for (let i = 0; i < list.length; i++) {
      const entry = list[i]
      if (isAlwaysIncludedInStartupSnapshot(entry)) {
        keep.add(entry)
      } else {
        candidates.push([entryTimestamp(entry), entry])
      }
    }
    if (candidates.length > limit) {
      candidates.sort((a, b) => b[0] - a[0])
      for (let i = 0; i < limit; i++) keep.add(candidates[i][1])
    } else {
      for (let i = 0; i < candidates.length; i++) keep.add(candidates[i][1])
    }
    compact[field] = list.filter(entry => keep.has(entry))
    const tsField = `${field}Timestamp`
    if (record[tsField] !== undefined) compact[tsField] = record[tsField]
  }
  return compact
}

/**
 * Builds a compact startup snapshot from full subscription cache records:
 * keeps every channel's timestamps (so cache completeness checks stay exact),
 * every entry that can appear in the New feed, and the newest entries per feed
 * for instant first-page rendering.
 * @param {object[]} records
 */
function buildSubscriptionCacheStartupSnapshot(records) {
  const selectedByFeed = {}
  for (const [field, limit] of Object.entries(STARTUP_SNAPSHOT_LIMITS)) {
    const keep = new Set()
    const candidates = []
    for (let c = 0; c < records.length; c++) {
      const list = records[c]?.[field]
      if (!Array.isArray(list)) continue
      for (let i = 0; i < list.length; i++) {
        const entry = list[i]
        if (isAlwaysIncludedInStartupSnapshot(entry)) {
          keep.add(entry)
        } else {
          candidates.push([entryTimestamp(entry), entry])
        }
      }
    }
    if (candidates.length > limit) {
      candidates.sort((a, b) => b[0] - a[0])
      for (let i = 0; i < limit; i++) keep.add(candidates[i][1])
    } else {
      for (let i = 0; i < candidates.length; i++) keep.add(candidates[i][1])
    }
    selectedByFeed[field] = keep
  }

  const compactRecords = records.map(record => {
    const compact = { _id: record._id }
    if (typeof record.collaborationsCheckedAt === 'number') {
      compact.collaborationsCheckedAt = record.collaborationsCheckedAt
    }
    for (const field of Object.keys(STARTUP_SNAPSHOT_LIMITS)) {
      if (Array.isArray(record[field])) {
        const keep = selectedByFeed[field]
        compact[field] = record[field].filter(entry => keep.has(entry))
        const tsField = `${field}Timestamp`
        if (record[tsField] !== undefined) compact[tsField] = record[tsField]
      }
    }
    return compact
  })

  return {
    version: STARTUP_SNAPSHOT_VERSION,
    records: compactRecords,
  }
}

/**
 * Browser NeDB rewrites its entire append log for every channel update. Keep
 * channels in separate IndexedDB records instead, with atomic read/write
 * transactions so refreshes and seen-state updates cannot overwrite each other.
 * @param {() => Promise<object[]>} loadLegacyRecords
 * @param {string} name
 * @param {() => Promise<void>} removeLegacyRecords
 */
export function createBrowserSubscriptionCache(loadLegacyRecords, name = 'opentubex-subscription-cache', removeLegacyRecords = async () => {}) {
  let ready = null
  // Counts started writes, so a prefetched read is only used while none came after it.
  let writes = 0
  // Per-instance sequence assigned synchronously as each mutating transaction is
  // created, so snapshot compaction can drop older deltas without losing newer ones.
  const instanceToken = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  let txSeq = 0
  // The sequence each full read's records include writes up to, when the read
  // started, which bounds the other instances' writes it includes, and the
  // cache clear it came after.
  /** @type {WeakMap<object[], { seq: number, at: number, cleared: string | null }>} */
  const fullReadSeqs = new WeakMap()
  // The cache clear the store's state comes after: that of its latest full
  // read, or of this instance's own clear. Unknown until the first full read.
  /** @type {string | null | undefined} */
  let stateCleared
  /** @type {{ writes: number, records: Promise<() => object[]>, expiry: ReturnType<typeof setTimeout> } | null} */
  let prefetched = null
  /** @type {{ writes: number, snapshot: Promise<object[] | null>, expiry: ReturnType<typeof setTimeout> } | null} */
  let prefetchedSnapshot = null

  function putDelta(metadata, seq, channelId, record) {
    metadata.put(
      { kind: 'delta', channelId, token: instanceToken, seq, at: Date.now(), record: record === null ? null : compactSingleChannelRecord(record) },
      `${STARTUP_SNAPSHOT_DELTA_PREFIX}${channelId}`
    )
  }

  /**
   * Drops the deltas a full read's records include: this instance's writes up
   * to the read, and other instances' writes, such as the background sync's,
   * from before it started.
   */
  function compactDeltas(metadata, source) {
    if (typeof IDBKeyRange === 'undefined' || typeof metadata.openCursor !== 'function') return
    const range = IDBKeyRange.bound(STARTUP_SNAPSHOT_DELTA_PREFIX, `${STARTUP_SNAPSHOT_DELTA_PREFIX}\uffff`)
    const cursorRequest = metadata.openCursor(range)
    cursorRequest.onsuccess = () => {
      const cursor = cursorRequest.result
      if (!cursor) return
      const value = cursor.value
      const included = value?.token === instanceToken
        ? value.seq <= source.seq
        : typeof value?.at === 'number' && value.at < source.at
      if (included) cursor.delete()
      cursor.continue()
    }
  }

  function transaction(database, stores, mode, operation) {
    return new Promise((resolve, reject) => {
      const tx = database.transaction(stores, mode)
      let result
      let failure
      const fail = error => {
        failure = error
        tx.abort()
      }
      tx.oncomplete = () => resolve(result)
      tx.onabort = () => reject(failure ?? tx.error)
      try {
        operation(tx, value => { result = value }, fail)
      } catch (error) {
        fail(error)
      }
    })
  }

  async function open(onClose) {
    const database = await new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1)
      request.onupgradeneeded = () => {
        request.result.createObjectStore('channels', { keyPath: '_id' })
        request.result.createObjectStore('metadata')
      }
      request.onerror = () => reject(request.error)
      request.onsuccess = () => resolve(request.result)
    })
    database.onversionchange = () => {
      onClose()
      database.close()
    }
    database.onclose = onClose

    try {
      const imported = await transaction(database, ['metadata'], 'readonly', (tx, done) => {
        const request = tx.objectStore('metadata').get('imported')
        request.onsuccess = () => done(request.result)
      })
      if (!imported) {
        const records = await loadLegacyRecords()
        await transaction(database, ['channels', 'metadata'], 'readwrite', (tx, done, fail) => {
          const metadata = tx.objectStore('metadata')
          const request = metadata.get('imported')
          request.onsuccess = () => {
            // Another window may have completed the import while we loaded NeDB.
            if (request.result) return
            try {
              const channels = tx.objectStore('channels')
              for (const record of records) channels.put(record)
              metadata.put('imported', 'imported')
            } catch (error) {
              fail(error)
            }
          }
        })
      }
      // Versions that marked it 'complete' left the WebView copies of the old
      // log on Android, which deleting it again now removes.
      if (imported !== 'removed') {
        // Delete the old log only after the import commits. If interrupted,
        // retry cleanup on startup without importing stale records again.
        await removeLegacyRecords()
        await transaction(database, ['metadata'], 'readwrite', tx => {
          tx.objectStore('metadata').put('removed', 'imported')
        })
      }
      return database
    } catch (error) {
      database.close()
      throw error
    }
  }

  function database() {
    if (!ready) {
      const forget = () => {
        if (ready === pending) ready = null
      }
      const pending = open(forget).catch(error => {
        forget()
        throw error
      })
      ready = pending
    }
    return ready
  }

  /**
   * @param {boolean} [deferred] Return a function that returns the records.
   * Reading the result decodes every record on the main thread, so a prefetch
   * leaves that to the read that uses it.
   */
  async function readAll(deferred = false) {
    const db = await database()
    const readSeq = txSeq
    const readAt = Date.now()
    return transaction(db, ['channels', 'metadata'], 'readonly', (tx, done) => {
      const request = tx.objectStore('channels').getAll()
      const clearRequest = tx.objectStore('metadata').get(CLEAR_KEY)
      let pending = 2
      const finish = () => {
        if (--pending > 0) return
        const cleared = clearRequest.result ?? null
        fullReadSeqs.set(request.result, { seq: readSeq, at: readAt, cleared })
        stateCleared = cleared
        done(deferred ? () => request.result : request.result)
      }
      request.onsuccess = finish
      clearRequest.onsuccess = finish
    })
  }

  async function readStartupSnapshot() {
    return transaction(await database(), ['metadata'], 'readonly', (tx, done) => {
      const request = tx.objectStore('metadata').getAll()
      request.onsuccess = () => {
        const entries = request.result
        if (!Array.isArray(entries)) {
          done(null)
          return
        }
        let base = null
        const deltas = []
        for (let i = 0; i < entries.length; i++) {
          const entry = entries[i]
          if (entry?.version === STARTUP_SNAPSHOT_VERSION && Array.isArray(entry.records)) {
            base = entry
          } else if (entry?.kind === 'delta' && typeof entry.channelId === 'string') {
            deltas.push(entry)
          }
        }
        if (base === null) {
          done(null)
          return
        }
        if (deltas.length === 0) {
          done(base.records)
          return
        }
        const byId = new Map()
        for (let i = 0; i < base.records.length; i++) {
          byId.set(base.records[i]._id, base.records[i])
        }
        for (let i = 0; i < deltas.length; i++) {
          const delta = deltas[i]
          if (delta.record === null) {
            byId.delete(delta.channelId)
          } else {
            byId.set(delta.channelId, delta.record)
          }
        }
        done([...byId.values()])
      }
    })
  }

  async function updateChannel(channelId, change) {
    writes++
    const db = await database()
    const seq = ++txSeq
    return transaction(db, ['channels', 'metadata'], 'readwrite', (tx, done, fail) => {
      const channels = tx.objectStore('channels')
      const metadata = tx.objectStore('metadata')
      const request = channels.get(channelId)
      request.onsuccess = () => {
        try {
          const record = request.result ?? { _id: channelId }
          const applied = change(record)
          if (applied) {
            channels.put(record)
            putDelta(metadata, seq, channelId, record)
          }
          done(applied)
        } catch (error) {
          fail(error)
        }
      }
    })
  }

  function updateFeed(channelId, entries, timestamp, field, collaborationsCheckedAt) {
    // Vue proxies cannot cross IndexedDB's structured-clone boundary. Snapshot
    // only this channel, as Electron's datastore IPC does for its payloads.
    let snapshot = JSON.parse(JSON.stringify(entries))
    const date = new Date(timestamp)
    return updateChannel(channelId, record => {
      const timestampField = `${field}Timestamp`
      if (new Date(record[timestampField]).getTime() > date.getTime() ||
        isOlderCollaborationCheck(collaborationsCheckedAt, record.collaborationsCheckedAt)) return false
      // Without a check time, the write keeps the stored collaborations
      if (field === 'videos' && collaborationsCheckedAt === undefined) snapshot = keepStoredSubscriptionCollaborations(snapshot, record.videos)
      const entries = preserveSubscriptionSeenEntries(snapshot, record[field], field === 'communityPosts' ? 'postId' : 'videoId')
      record[field] = OLDER_UPLOADS_FEED_FIELDS.has(field) ? keepOlderSubscriptionUploads(entries, record[field], record[timestampField]) : entries
      record[timestampField] = date
      if (collaborationsCheckedAt !== undefined) record.collaborationsCheckedAt = collaborationsCheckedAt
      // Tabs share no state, so the tab that wrote the feed takes these over
      return record[field]
    })
  }

  function markRecordAsSeen(record, tab, entries) {
    const field = subscriptionFeedField(tab)
    if (!record[field]) return false
    const marked = preserveSubscriptionSeenEntries(record[field], entries, tab === 'posts' ? 'postId' : 'videoId')
    if (marked === record[field]) return false
    record[field] = marked
    return true
  }

  return {
    markEntriesAsSeen(channelId, tab, entries) {
      const snapshot = JSON.parse(JSON.stringify(entries))
      return updateChannel(channelId, record => markRecordAsSeen(record, tab, snapshot))
    },
    async markEntriesAsSeenMany(marks) {
      // One transaction for the whole feed. Marks are grouped by channel so
      // that each record is read and written once.
      const marksByChannel = new Map()
      writes++
      for (const { channelId, tab, entries } of JSON.parse(JSON.stringify(marks))) {
        if (!marksByChannel.has(channelId)) marksByChannel.set(channelId, [])
        marksByChannel.get(channelId).push({ tab, entries })
      }
      const db = await database()
      const seq = ++txSeq
      return transaction(db, ['channels', 'metadata'], 'readwrite', (tx, done, fail) => {
        const channels = tx.objectStore('channels')
        const metadata = tx.objectStore('metadata')
        for (const [channelId, channelMarks] of marksByChannel) {
          const request = channels.get(channelId)
          request.onsuccess = () => {
            try {
              const record = request.result
              if (!record) return
              let changed = false
              for (const { tab, entries } of channelMarks) {
                changed = markRecordAsSeen(record, tab, entries) || changed
              }
              if (changed) {
                channels.put(record)
                putDelta(metadata, seq, channelId, record)
              }
            } catch (error) {
              fail(error)
            }
          }
        }
      })
    },
    prefetchStartupSnapshot() {
      if (prefetchedSnapshot) return
      const snapshot = readStartupSnapshot()
      snapshot.catch(() => {})
      const current = {
        writes,
        snapshot,
        expiry: setTimeout(() => {
          if (prefetchedSnapshot === current) prefetchedSnapshot = null
        }, PREFETCH_LIFETIME_MS),
      }
      prefetchedSnapshot = current
    },
    findStartupSnapshot() {
      const current = prefetchedSnapshot
      prefetchedSnapshot = null
      if (current) clearTimeout(current.expiry)
      if (current?.writes !== writes) return readStartupSnapshot()
      return current.snapshot.catch(() => readStartupSnapshot())
    },
    /**
     * @param {object[]} records the channels to keep for the next startup
     * @param {{ readFrom?: object[] }} [options] `readFrom` is the full read
     * `records` came from. Without it, `records` are the store's state, which
     * has every completed write.
     */
    async saveStartupSnapshot(records, { readFrom } = {}) {
      const source = readFrom ? fullReadSeqs.get(readFrom) : null
      // Records from before a cache clear, including another window's, would
      // bring the cleared channels back, and those of an unknown read may.
      const cleared = readFrom ? source?.cleared : stateCleared
      if (cleared === undefined) return
      const snapshot = buildSubscriptionCacheStartupSnapshot(records)
      if (!readFrom) {
        // The store's entries can be Vue proxies, which IndexedDB cannot clone
        for (const record of snapshot.records) {
          for (const field of Object.keys(STARTUP_SNAPSHOT_LIMITS)) {
            if (record[field]?.length > 0) record[field] = JSON.parse(JSON.stringify(record[field]))
          }
        }
      }
      const db = await database()
      return transaction(db, ['metadata'], 'readwrite', tx => {
        const metadata = tx.objectStore('metadata')
        const clearRequest = metadata.get(CLEAR_KEY)
        clearRequest.onsuccess = () => {
          if ((clearRequest.result ?? null) !== cleared) return
          metadata.put(snapshot, STARTUP_SNAPSHOT_KEY)
          // Only a full read is known to hold whole channels as saved. Deltas
          // stay over the store's state, which can lack another window's
          // changes that a delta of this window includes.
          if (source) compactDeltas(metadata, source)
        }
      })
    },
    /**
     * Starts reading every channel, for the next `find` to use instead of
     * waiting for its own read. A write started meanwhile discards it.
     */
    prefetchAll() {
      if (prefetched) return
      const records = readAll(true)
      records.catch(() => {})
      const current = {
        writes,
        records,
        expiry: setTimeout(() => {
          if (prefetched === current) prefetched = null
        }, PREFETCH_LIFETIME_MS),
      }
      prefetched = current
    },
    find() {
      const current = prefetched
      prefetched = null
      // The timer would keep the records in memory until it fires.
      if (current) clearTimeout(current.expiry)
      // Transactions run in the order they are created, so a write started
      // after the prefetch is missing from it, and one before it is included.
      if (current?.writes !== writes) return readAll()
      return current.records.then(records => records(), () => readAll())
    },
    updateVideosByChannelId: (id, entries, timestamp, collaborationsCheckedAt) => updateFeed(id, entries, timestamp, 'videos', collaborationsCheckedAt),
    updateShortsByChannelId: (id, entries, timestamp) => updateFeed(id, entries, timestamp, 'shorts'),
    updateLiveStreamsByChannelId: (id, entries, timestamp) => updateFeed(id, entries, timestamp, 'liveStreams'),
    updateCommunityPostsByChannelId: (id, entries, timestamp) => updateFeed(id, entries, timestamp, 'communityPosts'),
    updateShortsWithChannelPageShortsByChannelId(channelId, entries) {
      const snapshot = JSON.parse(JSON.stringify(entries))
      const entriesByVideoId = new Map()
      for (let i = 0; i < snapshot.length; i++) {
        const short = snapshot[i]
        if (!entriesByVideoId.has(short.videoId)) entriesByVideoId.set(short.videoId, short)
      }
      return updateChannel(channelId, record => {
        let changed = false
        for (const cached of record.shorts ?? []) {
          const entry = entriesByVideoId.get(cached.videoId)
          if (!entry) continue
          changed = true
          cached.title = entry.title
          cached.author = entry.author
          if (entry.viewCount > cached.viewCount) cached.viewCount = entry.viewCount
        }
        return changed
      })
    },
    async deleteMultipleChannels(channelIds) {
      writes++
      const db = await database()
      const seq = ++txSeq
      return transaction(db, ['channels', 'metadata'], 'readwrite', tx => {
        const channels = tx.objectStore('channels')
        const metadata = tx.objectStore('metadata')
        for (const channelId of channelIds) {
          channels.delete(channelId)
          putDelta(metadata, seq, channelId, null)
        }
      })
    },
    async deleteAll() {
      writes++
      const db = await database()
      ++txSeq
      // Snapshot saves of records from before this clear compare against it.
      const cleared = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
      const clearing = transaction(db, ['channels', 'metadata'], 'readwrite', tx => {
        tx.objectStore('channels').clear()
        const metadata = tx.objectStore('metadata')
        metadata.put(cleared, CLEAR_KEY)
        metadata.put({ version: STARTUP_SNAPSHOT_VERSION, records: [] }, STARTUP_SNAPSHOT_KEY)
        if (typeof IDBKeyRange !== 'undefined' && typeof metadata.delete === 'function') {
          metadata.delete(IDBKeyRange.bound(STARTUP_SNAPSHOT_DELTA_PREFIX, `${STARTUP_SNAPSHOT_DELTA_PREFIX}\uffff`))
        }
      })
      // The store clears its state along with this.
      await clearing
      stateCleared = cleared
    }
  }
}
