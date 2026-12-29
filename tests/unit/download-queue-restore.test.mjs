import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { IpcChannels } from '../../src/constants.js'
import { appEvent, loadDownloads } from '../helpers/yt-dlp-downloads.mjs'

const userData = await mkdtemp(join(tmpdir(), 'opentubex-download-queue-restore-'))
test.after(() => rm(userData, { recursive: true, force: true }))

// Automatic downloads that wait for charging never start a yt-dlp process.
const queuedRecords = ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc'].map((videoId, index) => ({
  id: index + 1,
  videoId,
  title: `Video ${index + 1}`,
  mode: 'video',
  automatic: true,
  status: 'queued',
  queuePosition: index + 1,
  retryPayload: { videoId, title: `Video ${index + 1}`, mode: 'video', automatic: true },
}))
const completedFile = join(userData, 'completed.mp4')
await writeFile(completedFile, '')
const completedRecord = { id: 4, videoId: 'ddddddddddd', title: 'Video 4', mode: 'video', status: 'completed', destination: completedFile }
await writeFile(join(userData, 'downloads.json'), JSON.stringify([...queuedRecords, completedRecord]))

const broadcasts = []
/** Holds each restart before its replacement record is created */
const restartsReleased = Promise.withResolvers()
const restartReached = Promise.withResolvers()

/** Holds the list's file checks while set */
let statGate = null

const { downloads } = await loadDownloads(userData, {
  settings: { ytDlpAutomaticDownloadConditions: ['charging'] },
  stand: {
    powerMonitor: { isOnBatteryPower: () => true, on: () => {} },
    resolveExecutable: async (sourceKey) => {
      if (sourceKey === 'ytDlpSource') {
        restartReached.resolve()
        await restartsReleased.promise
      }
      return { source: 'system', executable: sourceKey === 'ytDlpSource' ? 'yt-dlp' : 'ffmpeg' }
    },
    sendToAppWindows: (...args) => broadcasts.push(args),
    stat: async (...args) => {
      await statGate
      return stat(...args)
    },
  },
})

const statuses = records => Object.fromEntries(records.filter(record => record.status !== 'completed')
  .map(record => [record.id, record.status]))

test('queued downloads are listed and controllable while they restart at launch', { timeout: 10_000 }, async () => {
  // The list does not wait for the restarts, which are all held
  const listed = await downloads.handleYtDlpListDownloads(appEvent)
  assert.deepEqual(statuses(listed), { 1: 'queued', 2: 'queued', 3: 'queued' })
  await restartReached.promise

  // Download 1 is restarting, 2 and 3 wait for their turn
  assert.equal(await downloads.handleYtDlpQueueAction(appEvent, 'pause-all'), true)
  assert.deepEqual(statuses(await downloads.handleYtDlpListDownloads(appEvent)), { 1: 'paused', 2: 'paused', 3: 'paused' })
  assert.equal(await downloads.handleYtDlpControlDownload(appEvent, 3, 'resume'), true)
  downloads.handleYtDlpCancelDownload(appEvent, 2)
  assert.equal(await downloads.handleYtDlpControlDownload(appEvent, 3, 'move', -1), true)
  assert.deepEqual(statuses(await downloads.handleYtDlpListDownloads(appEvent)), { 1: 'paused', 2: 'cancelled', 3: 'queued' })

  // A list that checks its files while the restarts finish returns their records
  let releaseStat
  statGate = new Promise(resolve => { releaseStat = resolve })
  const listedDuringRestarts = downloads.handleYtDlpListDownloads(appEvent)
  restartsReleased.resolve()
  await downloads.restoreYtDlpDownloadQueue()
  await downloads.requestDownloadQueueDrain()
  await downloads.flushYtDlpDownloadRecords()
  releaseStat()
  statGate = null
  // The persisted records lack the fields a started download's record has
  const restarted = (await listedDuringRestarts).find(record => record.id === 3)
  assert.deepEqual(restarted.destinations, [])

  // The restarted downloads keep their records, so nothing was removed
  assert.equal(broadcasts.some(([channel]) => channel === IpcChannels.YT_DLP_DOWNLOADS_REMOVED), false)
  const records = await downloads.handleYtDlpListDownloads(appEvent)
  assert.deepEqual(statuses(records), { 1: 'paused', 2: 'cancelled', 3: 'queued' })
  const [first, , third] = records.sort((left, right) => left.id - right.id)
  assert.ok(third.queuePosition < first.queuePosition)
  assert.equal(third.waitingFor, 'charging')
  const saved = JSON.parse(await readFile(join(userData, 'downloads.json'), 'utf8'))
  assert.deepEqual(statuses(saved), { 1: 'paused', 2: 'cancelled', 3: 'queued' })

  // Download 1 waits for a slot, so Resume All queues it without another restart
  assert.equal(await downloads.handleYtDlpQueueAction(appEvent, 'resume-all'), true)
  assert.deepEqual(statuses(await downloads.handleYtDlpListDownloads(appEvent)), { 1: 'queued', 2: 'cancelled', 3: 'queued' })
  assert.equal(broadcasts.some(([channel]) => channel === IpcChannels.YT_DLP_DOWNLOADS_REMOVED), false)
})
