import { isOlderCollaborationCheck, keepStoredSubscriptionCollaborations, preserveSubscriptionSeenEntries, subscriptionFeedField } from '../subscriptionFeedState'

// An unused prefetch holds the whole cache, so drop it after a while.
const PREFETCH_LIFETIME_MS = 30_000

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
  /** @type {{ writes: number, records: Promise<() => object[]>, expiry: ReturnType<typeof setTimeout> } | null} */
  let prefetched = null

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
      if (imported !== 'complete') {
        // Delete the old log only after the import commits. If interrupted,
        // retry cleanup on startup without importing stale records again.
        await removeLegacyRecords()
        await transaction(database, ['metadata'], 'readwrite', tx => {
          tx.objectStore('metadata').put('complete', 'imported')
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
    return transaction(await database(), ['channels'], 'readonly', (tx, done) => {
      const request = tx.objectStore('channels').getAll()
      request.onsuccess = () => done(deferred ? () => request.result : request.result)
    })
  }

  async function updateChannel(channelId, change) {
    writes++
    return transaction(await database(), ['channels'], 'readwrite', (tx, done, fail) => {
      const channels = tx.objectStore('channels')
      const request = channels.get(channelId)
      request.onsuccess = () => {
        try {
          const record = request.result ?? { _id: channelId }
          const applied = change(record)
          if (applied) channels.put(record)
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
      record[field] = preserveSubscriptionSeenEntries(snapshot, record[field], field === 'communityPosts' ? 'postId' : 'videoId')
      record[timestampField] = date
      if (collaborationsCheckedAt !== undefined) record.collaborationsCheckedAt = collaborationsCheckedAt
      return true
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
      return transaction(await database(), ['channels'], 'readwrite', (tx, done, fail) => {
        const channels = tx.objectStore('channels')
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
              if (changed) channels.put(record)
            } catch (error) {
              fail(error)
            }
          }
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
      return updateChannel(channelId, record => {
        let changed = false
        for (const cached of record.shorts ?? []) {
          const entry = snapshot.find(short => short.videoId === cached.videoId)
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
      return transaction(await database(), ['channels'], 'readwrite', tx => {
        for (const channelId of channelIds) tx.objectStore('channels').delete(channelId)
      })
    },
    async deleteAll() {
      writes++
      return transaction(await database(), ['channels'], 'readwrite', tx => {
        tx.objectStore('channels').clear()
      })
    }
  }
}
