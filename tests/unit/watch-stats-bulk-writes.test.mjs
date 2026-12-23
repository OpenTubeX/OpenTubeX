import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import { uid } from '@seald-io/nedb/lib/customUtils.js'
import { hasReachedWatchedThreshold } from '../../src/history.js'
import { memoryDatastore } from '../helpers/memory-datastore.mjs'
import { mergeBackupWatchStatsAdjustment, mergeBackupWatchStatsRecord, validateBackupWatchStats } from '../../src/renderer/helpers/unifiedBackup.js'
import { createSerialQueue } from '../../src/serialQueue.js'
import * as backupReaders from '../../src/datastores/backupReaders.js'

const source = await readFile(new URL('../../src/datastores/handlers/base.js', import.meta.url), 'utf8')
const classSource = source.slice(source.indexOf('class WatchStats {'), source.indexOf('\nclass ', source.indexOf('class WatchStats {') + 1))

function fixture(t) {
  const db = { watchStats: memoryDatastore('watch-stats'), history: memoryDatastore('history') }
  t.after(() => Object.values(db).forEach(store => store.driver.close()))
  const WatchStats = vm.runInNewContext(`${classSource}\nWatchStats`, {
    db, uid, createSerialQueue, ...backupReaders, hasReachedWatchedThreshold, mergeBackupWatchStatsAdjustment, mergeBackupWatchStatsRecord, validateBackupWatchStats,
  })
  return { db, WatchStats }
}

test('restoring watch statistics merges every day and the adjustment in one write', async t => {
  const { db, WatchStats } = fixture(t)
  const { _id: storedId } = await db.watchStats.insertAsync({ date: '2026-01-01', seconds: 10 })
  await db.watchStats.insertAsync({ date: '2026-01-02', seconds: 50 })
  const replaceMany = t.mock.method(db.watchStats, 'replaceManyAsync')

  await WatchStats.mergeBackup({
    records: [
      // An imported id must not replace another stored document.
      { _id: storedId, date: '2026-01-02', seconds: 20 },
      { _id: 'imported', date: '2026-01-01', seconds: 30, historyEstimateApplied: true },
      { date: '2026-01-03', seconds: 40 },
    ],
    adjustment: { defaultSpeed: 2 },
  })

  assert.equal(replaceMany.mock.callCount(), 1)
  const stored = await WatchStats.find()
  assert.deepEqual(stored.map(({ date, seconds }) => [date, seconds]), [['2026-01-01', 30], ['2026-01-02', 50], ['2026-01-03', 40]])
  assert.equal(stored[0]._id, storedId)
  assert.equal(new Set(stored.map(record => record._id)).size, 3)
  assert.deepEqual(await WatchStats.getHistoricalAdjustment(), { defaultSpeed: 2 })
})

test('adjusting the historical playback speed rewrites the estimated days in one write', async t => {
  const { db, WatchStats } = fixture(t)
  await db.watchStats.insertAsync([
    { date: '2026-01-01', seconds: 130, historyEstimateApplied: true, historyEstimateSeconds: 100, historyAdjustedSeconds: 100, historyEstimateByChannel: { a: 100 } },
    { date: '2026-01-02', seconds: 15 },
    { _id: WatchStats.migrationId, completedAt: 1, hadEstimates: true, adjustment: null },
  ])
  const replaceMany = t.mock.method(db.watchStats, 'replaceManyAsync')

  const result = await WatchStats.adjustHistoricalWatchTime(2, { a: 4 })

  assert.equal(replaceMany.mock.callCount(), 1)
  // 30 recorded seconds stay, the 100 estimated ones watched at 4x count as 25.
  assert.deepEqual(result.records.map(({ date, seconds }) => [date, seconds]), [['2026-01-01', 55], ['2026-01-02', 15]])
  assert.equal((await WatchStats.getHistoricalAdjustment()).defaultSpeed, 2)
})

test('resetting watch statistics removes every day', async t => {
  const { db, WatchStats } = fixture(t)
  await db.watchStats.insertAsync({ date: '2026-01-01', seconds: 10 })
  await WatchStats.deleteAll()
  assert.deepEqual(await WatchStats.find(), [])
})
