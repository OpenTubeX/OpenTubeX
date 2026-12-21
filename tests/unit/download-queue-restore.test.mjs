import assert from 'node:assert/strict'
import * as fsPromises from 'node:fs/promises'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { IpcChannels } from '../../src/constants.js'
import { importWithStubs, sourceUrl } from '../helpers/module-stubs.mjs'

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

const settingValues = {
  ytDlpAutomaticDownloadConditions: ['charging'],
  ytDlpDownloadFolderPath: userData,
}
const broadcasts = []
/** Holds each restart before its replacement record is created */
let releaseRestarts
const restartsReleased = new Promise(resolve => { releaseRestarts = resolve })
let restartReached
const firstRestartReached = new Promise(resolve => { restartReached = resolve })

/** Holds the list's file checks while set */
let statGate = null

const [downloads] = await importWithStubs([sourceUrl('src/main/ytDlpDownloads.js')], {
  electron: {
    app: { getPath: name => name === 'downloads' ? userData : userData },
    powerMonitor: { isOnBatteryPower: () => true, on: () => {} },
    shell: {},
  },
  'node:fs/promises': {
    ...fsPromises,
    stat: async (...args) => {
      await statGate
      return fsPromises.stat(...args)
    },
  },
  [sourceUrl('src/datastores/handlers/base.js')]: {
    settings: { _findOne: async key => key in settingValues ? { value: settingValues[key] } : null },
  },
  [sourceUrl('src/main/utils.js')]: { isOpenTubeXUrl: () => true },
  [sourceUrl('src/main/ipc.js')]: { isTrustedSender: () => true, sendToAppWindows: (...args) => broadcasts.push(args) },
  [sourceUrl('src/main/trashPlatform.js')]: { shouldUseGioTrash: () => false },
  [sourceUrl('src/main/ytDlpBinaries.js')]: {
    prependCaptionTranslationArguments: async () => {},
    prependJsRuntimeArgument: async () => {},
    pushProxyArgument: async () => {},
    resolveExecutable: async (sourceKey) => {
      if (sourceKey === 'ytDlpSource') {
        restartReached()
        await restartsReleased
      }
      return { source: 'system', executable: sourceKey === 'ytDlpSource' ? 'yt-dlp' : 'ffmpeg' }
    },
  },
  [sourceUrl('src/main/ytDlpPlayback.js')]: {},
  [sourceUrl('src/main/ytDlpAutomaticDownloads.js')]: { showAutomaticDownloadNotification: () => {} },
}, {
  [sourceUrl('src/main/ytDlpBinaries.js')]: [
    'downloadManagedFfmpeg', 'downloadManagedYtDlp', 'resolveFfprobeExecutable', 'ytDlpEnvironment',
  ],
  [sourceUrl('src/main/ytDlpPlayback.js')]: ['pushYtDlpPlaybackAuthenticationArguments'],
  [sourceUrl('src/main/ytDlpAutomaticDownloads.js')]: ['authorizeAutomaticDownload'],
})

const event = { senderFrame: { url: 'app://bundle/index.html' }, sender: { isFocused: () => true } }
const statuses = records => Object.fromEntries(records.filter(record => record.status !== 'completed')
  .map(record => [record.id, record.status]))

test('queued downloads are listed and controllable while they restart at launch', { timeout: 10_000 }, async () => {
  // The list does not wait for the restarts, which are all held
  const listed = await downloads.handleYtDlpListDownloads(event)
  assert.deepEqual(statuses(listed), { 1: 'queued', 2: 'queued', 3: 'queued' })
  await firstRestartReached

  // Download 1 is restarting, 2 and 3 wait for their turn
  assert.equal(await downloads.handleYtDlpQueueAction(event, 'pause-all'), true)
  assert.deepEqual(statuses(await downloads.handleYtDlpListDownloads(event)), { 1: 'paused', 2: 'paused', 3: 'paused' })
  assert.equal(await downloads.handleYtDlpControlDownload(event, 3, 'resume'), true)
  downloads.handleYtDlpCancelDownload(event, 2)
  assert.equal(await downloads.handleYtDlpControlDownload(event, 3, 'move', -1), true)
  assert.deepEqual(statuses(await downloads.handleYtDlpListDownloads(event)), { 1: 'paused', 2: 'cancelled', 3: 'queued' })

  // A list that checks its files while the restarts finish returns their records
  let releaseStat
  statGate = new Promise(resolve => { releaseStat = resolve })
  const listedDuringRestarts = downloads.handleYtDlpListDownloads(event)
  releaseRestarts()
  await downloads.restoreYtDlpDownloadQueue()
  await downloads.refreshYtDlpDownloadQueue()
  await downloads.flushYtDlpDownloadRecords()
  releaseStat()
  statGate = null
  // The persisted records lack the fields a started download's record has
  const restarted = (await listedDuringRestarts).find(record => record.id === 3)
  assert.deepEqual(restarted.destinations, [])

  // The restarted downloads keep their records, so nothing was removed
  assert.equal(broadcasts.some(([channel]) => channel === IpcChannels.YT_DLP_DOWNLOADS_REMOVED), false)
  const records = await downloads.handleYtDlpListDownloads(event)
  assert.deepEqual(statuses(records), { 1: 'paused', 2: 'cancelled', 3: 'queued' })
  const [first, , third] = records.sort((left, right) => left.id - right.id)
  assert.ok(third.queuePosition < first.queuePosition)
  assert.equal(third.waitingFor, 'charging')
  const saved = JSON.parse(await readFile(join(userData, 'downloads.json'), 'utf8'))
  assert.deepEqual(statuses(saved), { 1: 'paused', 2: 'cancelled', 3: 'queued' })

  // Download 1 waits for a slot, so Resume All queues it without another restart
  assert.equal(await downloads.handleYtDlpQueueAction(event, 'resume-all'), true)
  assert.deepEqual(statuses(await downloads.handleYtDlpListDownloads(event)), { 1: 'queued', 2: 'cancelled', 3: 'queued' })
  assert.equal(broadcasts.some(([channel]) => channel === IpcChannels.YT_DLP_DOWNLOADS_REMOVED), false)
})
