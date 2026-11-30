import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import Datastore from '@seald-io/nedb'
import { createDesktopDatastore } from '../../src/datastores/sqliteNode.js'
import * as channels from '../../src/renderer/helpers/watchStatsChannels.js'
import { createWatchTimeTracker } from '../../src/renderer/helpers/watchTimeTracker.js'
import { mergeBackupWatchStatsRecord } from '../../src/renderer/helpers/unifiedBackup.js'
import { createWatchStatsHelpers } from '../helpers/sync-watch-stats.mjs'

const { summarizeChannelWatchTime, summarizeGroupWatchTime } = channels

const source = await readFile(new URL('../../src/datastores/handlers/base.js', import.meta.url), 'utf8')
const classSource = source.slice(source.indexOf('class WatchStats {'), source.indexOf('\nclass ', source.indexOf('class WatchStats {') + 1))

const entry = (id, seconds, videos, completed = []) => ({ id, name: `Name ${id}`, seconds, videos, completed })

test('the tracker attributes time to the playing channel and video and records completions', async () => {
  let now = new Date(2026, 9, 20, 12).getTime()
  let playing = { id: 'UCa', name: 'A', videoId: 'video-a' }
  const recorded = []
  const tracker = createWatchTimeTracker(() => true, async (date, seconds, retry, source) => {
    recorded.push([date, seconds, source])
  }, { now: () => now, getSource: () => playing })

  tracker.track()
  now += 2000
  tracker.track()
  tracker.markCompleted()
  playing = { id: '', name: '', videoId: 'local-file' }
  now += 1000
  tracker.track()
  playing = { id: 'UCb', name: 'B', videoId: 'video-b' }
  tracker.markCompleted()
  await tracker.flush()

  assert.deepEqual(recorded, [
    ['2026-10-20', 2, { id: 'UCa', name: 'A', videoId: 'video-a', completed: true }],
    ['2026-10-20', 1, null],
    // Completing a video records no time of its own
    ['2026-10-20', 0, { id: 'UCb', name: 'B', videoId: 'video-b', completed: true }],
  ])

  // A completion counts once a day, so replaying the video the next day counts again.
  recorded.length = 0
  tracker.markCompleted()
  await tracker.flush()
  now += 86_400_000
  tracker.markCompleted()
  await tracker.flush()
  assert.deepEqual(recorded, [['2026-10-21', 0, { id: 'UCb', name: 'B', videoId: 'video-b', completed: true }]])
})

test('a completion goes with the failed time of its video, so it is saved with the day', async () => {
  let now = new Date(2026, 9, 20, 12).getTime()
  let fails = true
  const recorded = []
  const tracker = createWatchTimeTracker(() => true, async (date, seconds, retry, source) => {
    recorded.push([seconds, retry, source?.completed ?? false])
    return !fails
  }, { now: () => now, getSource: () => ({ id: 'UCa', name: 'A', videoId: 'video-a' }) })
  tracker.track()
  now += 2000
  tracker.track()
  await tracker.flush()
  fails = false
  recorded.length = 0
  tracker.markCompleted()
  await tracker.flush()
  assert.deepEqual(recorded, [[2, true, true]])
})

test('a restored day keeps the channels of a backup with the same total', () => {
  const plain = { date: '2026-10-20', seconds: 60 }
  const attributed = { date: '2026-10-20', seconds: 60, channels: [entry('UCa', 60, ['one'])] }
  assert.equal(mergeBackupWatchStatsRecord(plain, attributed), attributed)
  assert.equal(mergeBackupWatchStatsRecord(attributed, plain), attributed)
  assert.equal(mergeBackupWatchStatsRecord(attributed, { ...plain, seconds: 90 }).seconds, 90)
})

for (const [name, createDatastore] of Object.entries({
  NeDB: () => new Datastore({ inMemoryOnly: true }),
  SQLite: () => createDesktopDatastore(':memory:'),
})) {
  test(`${name}: watch time adds to the channels of its day`, async t => {
    const db = { watchStats: createDatastore() }
    t.after(() => db.watchStats.driver?.close())
    const WatchStats = vm.runInNewContext(`${classSource}\nWatchStats`, { db, ...channels })

    await WatchStats.addWatchTime('2026-10-20', 30, { id: 'UCa', name: 'Old name', videoId: 'one' })
    await WatchStats.addWatchTime('2026-10-20', 20, { id: 'UCa', name: 'New name', videoId: 'two', completed: true })
    await WatchStats.addWatchTime('2026-10-20', 0, { id: 'UCa', name: 'New name', videoId: 'one', completed: true })
    await WatchStats.addWatchTime('2026-10-20', 5)
    // Completing a video starts no day
    await WatchStats.addWatchTime('2026-10-21', 0, { id: 'UCa', name: 'New name', videoId: 'three', completed: true })
    await assert.rejects(WatchStats.addWatchTime('2026-10-21', -1))

    const records = await WatchStats.find()
    assert.deepEqual(records.map(({ date, seconds, channels }) => ({ date, seconds, channels })), [{
      date: '2026-10-20',
      seconds: 55,
      channels: [{ id: 'UCa', name: 'New name', seconds: 50, videos: ['one', 'two'], completed: ['two', 'one'] }],
    }])
  })
}

test('synced devices share their channels, which a reset clears with their days', () => {
  const { createWatchStatsReset, mergeWatchStats, watchChannelsForDevice } = createWatchStatsHelpers()
  const day = '2026-10-01'
  const later = '2026-10-02'
  const local = [{ date: day, seconds: 60, channels: [entry('UCa', 60, ['one'])] }]
  const remote = [{ deviceId: 'phone', days: { [day]: 40 }, channels: { [day]: [entry('UCa', 40, ['one', 'two'], ['two'])] } }]
  const merged = mergeWatchStats(remote, local, 'desktop', 'Desktop', 'linux')
  assert.deepEqual(merged[1].channels, { [day]: local[0].channels })

  const localChannels = { [day]: local[0].channels }
  assert.deepEqual(watchChannelsForDevice(localChannels, merged, 'desktop', 'all'), {
    [day]: [entry('UCa', 100, ['one', 'two'], ['two'])],
  })
  assert.deepEqual(watchChannelsForDevice(localChannels, merged, 'desktop', 'phone'), remote[0].channels)

  // A local reset uploads no cleared channels
  assert.equal(mergeWatchStats(merged, [], 'desktop', 'Desktop', 'linux')[1].channels, undefined)

  // Copies of one history keep the channels of one device, which stay within the larger daily total.
  const copies = [{
    deviceId: 'new',
    days: { [day]: 120 },
    channels: { [day]: [entry('UCa', 60, ['one']), entry('UCb', 60, ['two'])] },
    replacedDevices: [{
      deviceId: 'old',
      days: { [day]: 120 },
      channels: { [day]: [entry('UCa', 60, ['one']), entry('UCc', 50, ['three'])] },
      overlap: 'max',
      replacedAt: 1,
    }],
  }]
  assert.deepEqual(watchChannelsForDevice({}, copies, 'observer', 'new'), { [day]: copies[0].channels[day] })

  // The phone's reset covers this device: its earlier days lose their channels.
  const replaced = [{ ...merged[0], replacedDevices: [{ ...merged[1], overlap: 'max', replacedAt: 1 }] }]
  const reset = createWatchStatsReset(replaced, 'phone', 200)
  const afterReset = mergeWatchStats(replaced, [], 'phone', 'Phone', 'android', reset)
  const laterChannels = { ...localChannels, [later]: [entry('UCb', 10, ['three'])] }
  assert.deepEqual(watchChannelsForDevice(laterChannels, afterReset, 'desktop', 'local'), { [later]: laterChannels[later] })
})

test('channel totals count each video once and groups count each of their channels', () => {
  const summaries = summarizeChannelWatchTime({
    '2026-10-01': [entry('UCa', 100, ['one', 'two'], ['one']), entry('UCb', 30, ['three'])],
    '2026-10-02': [{ ...entry('UCa', 50, ['two', 'four'], ['two', 'five']), name: 'Renamed' }],
    '2026-10-03': [entry('UCc', 70, ['six'])],
  }, date => date < '2026-10-03')

  assert.deepEqual(summaries, [
    // A video completed without being started in the range does not count
    { id: 'UCa', name: 'Renamed', seconds: 150, videos: 3, completed: 2 },
    { id: 'UCb', name: 'Name UCb', seconds: 30, videos: 1, completed: 0 },
  ])
  assert.deepEqual(summarizeGroupWatchTime(summaries, [
    { id: 'music', name: 'Music', channelIds: ['UCa', 'UCb'] },
    { id: 'news', name: 'News', channelIds: ['UCa', 'UCz'] },
    { id: 'empty', name: 'Empty', channelIds: ['UCz'] },
  ]), [
    { id: 'music', name: 'Music', seconds: 180, videos: 4, completed: 2, channels: 2 },
    { id: 'news', name: 'News', seconds: 150, videos: 3, completed: 2, channels: 1 },
  ])
})
