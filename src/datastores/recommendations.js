import { RECOMMENDATION_RECORD_LIMIT, RECOMMENDATION_RETENTION_MS, updateRecommendationRecord } from '../recommendation-learning.js'
import { createIdQuery } from './idQuery.js'
import { createSerialQueue } from '../serialQueue.js'

/** Local evidence store, shared by Electron windows through its main process. */
export function createRecommendationStore(db, createEpoch = () => crypto.randomUUID()) {
  const enqueue = createSerialQueue()
  let pendingBatch = null
  // Number of evidence records, learned on the first insertion. Counting or
  // pruning reads every record, so it only runs once the limit may be exceeded.
  let recordCount = null
  const queue = operation => {
    pendingBatch = null
    return enqueue(operation)
  }
  async function meta() {
    let record = await db.findOneAsync({ _id: 'meta' })
    if (!record) {
      record = { _id: 'meta', version: 1, epoch: createEpoch(), revision: 0 }
      await db.insertAsync(record)
    }
    return record
  }
  async function snapshot() {
    const { epoch, revision } = await meta()
    return { epoch, revision, records: await db.findAsync({ _id: { $ne: 'meta' } }) }
  }
  return {
    /** @param {{ onExpired?: () => void }} [options] onExpired runs when the read removed expired records */
    find: ({ onExpired } = {}) => queue(async () => {
      const expired = await db.removeAsync({ _id: { $ne: 'meta' }, updatedAt: { $lt: Date.now() - RECOMMENDATION_RETENTION_MS } }, { multi: true })
      if (recordCount !== null) recordCount -= expired
      if (expired > 0) onExpired?.()
      return snapshot()
    }),
    record(event) {
      if (!pendingBatch) {
        const batch = { events: [], result: null }
        batch.result = queue(async () => {
          if (pendingBatch === batch) pendingBatch = null
          const { epoch, revision } = await meta()
          const changed = new Map()
          const existing = new Set()
          for (const entry of batch.events) {
            if (entry?.epoch !== epoch) continue
            const id = entry.video?.videoId ?? ''
            const previous = changed.get(id) ?? await db.findOneAsync({ _id: id })
            if (previous && !changed.has(id)) existing.add(id)
            const record = updateRecommendationRecord(previous, entry)
            if (record && record !== previous) changed.set(id, record)
          }
          let removed = []
          if (changed.size) {
            const inserted = [...changed.values()].filter(record => !existing.has(record._id))
            const updated = [...changed.values()].filter(record => existing.has(record._id))
            if (inserted.length) await db.insertAsync(inserted)
            if (updated.length) {
              if (typeof db.replaceManyAsync === 'function') {
                await db.replaceManyAsync(updated)
              } else {
                for (const record of updated) await db.updateAsync({ _id: record._id }, record)
              }
            }
            // Only insertions add records. Updates, such as watch progress
            // saved during playback, never need the full scan.
            if (recordCount !== null) recordCount += inserted.length
            if (inserted.length && (recordCount === null || recordCount > RECOMMENDATION_RECORD_LIMIT)) {
              const all = (await db.findFieldsAsync({}, ['_id', 'updatedAt'])).filter(([id]) => id !== 'meta')
              removed = all.sort(([, a], [, b]) => b - a).slice(RECOMMENDATION_RECORD_LIMIT).map(([id]) => id)
              if (removed.length) await db.removeAsync(createIdQuery('_id', removed), { multi: true })
              recordCount = all.length - removed.length
            }
            await db.updateAsync({ _id: 'meta' }, { $set: { revision: revision + 1 } })
          }
          return batch.events.map(entry => entry?.epoch !== epoch
            ? { epoch, revision, stale: true }
            : { epoch, revision: revision + Number(changed.size > 0), record: changed.get(entry.video?.videoId), removed })
        })
        pendingBatch = batch
      }
      const batch = pendingBatch
      const index = batch.events.push(event) - 1
      return batch.result.then(results => results[index])
    },
    remove: videoIds => queue(async () => {
      const { revision } = await meta()
      const removed = await db.removeAsync(createIdQuery('_id', videoIds), { multi: true })
      if (recordCount !== null) recordCount -= removed
      await db.updateAsync({ _id: 'meta' }, { _id: 'meta', version: 1, epoch: createEpoch(), revision: revision + 1 }, { upsert: true })
      return snapshot()
    }),
    reset: () => queue(async () => {
      const { revision } = await meta()
      await db.removeAsync({ _id: { $ne: 'meta' } }, { multi: true })
      recordCount = 0
      await db.updateAsync({ _id: 'meta' }, { _id: 'meta', version: 1, epoch: createEpoch(), revision: revision + 1 })
      return snapshot()
    }),
  }
}
