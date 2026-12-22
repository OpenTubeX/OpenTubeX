import assert from 'node:assert/strict'
import * as childProcess from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { importWithStubs, sourceUrl } from '../helpers/module-stubs.mjs'

const userData = await mkdtemp(join(tmpdir(), 'opentubex-download-queue-resume-'))
test.after(() => rm(userData, { recursive: true, force: true }))

await writeFile(join(userData, 'downloads.json'), JSON.stringify([{
  id: 1,
  videoId: 'aaaaaaaaaaa',
  title: 'Video 1',
  mode: 'video',
  status: 'queued',
  queuePosition: 1,
  retryPayload: { videoId: 'aaaaaaaaaaa', title: 'Video 1', mode: 'video' },
}]))

let downloadSetups = 0
const spawned = []
/** Holds the download between its slot grant and its start */
let releasePreparation
const preparationReleased = new Promise(resolve => { releasePreparation = resolve })
let preparationReached
const preparationHeld = new Promise(resolve => { preparationReached = resolve })

function fakeChild() {
  const child = new EventEmitter()
  child.stdout = Object.assign(new EventEmitter(), { setEncoding: () => {} })
  child.stderr = Object.assign(new EventEmitter(), { setEncoding: () => {} })
  child.exitCode = null
  child.signalCode = null
  return child
}

const [downloads] = await importWithStubs([sourceUrl('src/main/ytDlpDownloads.js')], {
  electron: {
    app: { getPath: () => userData },
    powerMonitor: { isOnBatteryPower: () => false, on: () => {} },
    shell: {},
  },
  'node:child_process': {
    ...childProcess,
    spawn: () => {
      const child = fakeChild()
      spawned.push(child)
      return child
    },
  },
  [sourceUrl('src/datastores/handlers/base.js')]: {
    settings: {
      _findOne: async key => {
        if (key === 'ytDlpDownloadBandwidthLimit') {
          preparationReached()
          await preparationReleased
        }
        return key === 'ytDlpDownloadFolderPath' ? { value: userData } : null
      },
    },
  },
  [sourceUrl('src/main/utils.js')]: { isOpenTubeXUrl: () => true },
  [sourceUrl('src/main/ipc.js')]: { isTrustedSender: () => true, sendToAppWindows: () => {} },
  [sourceUrl('src/main/trashPlatform.js')]: { shouldUseGioTrash: () => false },
  [sourceUrl('src/main/ytDlpCookieFile.js')]: { checkOutYtDlpCookies: () => ({ args: [], release: () => {} }) },
  [sourceUrl('src/main/ytDlpBinaries.js')]: {
    prependCaptionTranslationArguments: async () => {},
    prependJsRuntimeArgument: async () => {},
    pushProxyArgument: async () => {},
    resolveExecutable: async (sourceKey) => {
      if (sourceKey === 'ytDlpSource') downloadSetups++
      return { source: 'system', executable: sourceKey === 'ytDlpSource' ? 'yt-dlp' : 'ffmpeg' }
    },
    ytDlpEnvironment: () => ({}),
  },
  [sourceUrl('src/main/ytDlpPlayback.js')]: {},
  [sourceUrl('src/main/ytDlpAutomaticDownloads.js')]: { showAutomaticDownloadNotification: () => {} },
}, {
  [sourceUrl('src/main/ytDlpBinaries.js')]: ['downloadManagedFfmpeg', 'downloadManagedYtDlp', 'resolveFfprobeExecutable'],
  [sourceUrl('src/main/ytDlpPlayback.js')]: ['pushYtDlpPlaybackAuthenticationArguments'],
  [sourceUrl('src/main/ytDlpAutomaticDownloads.js')]: ['authorizeAutomaticDownload'],
})

const event = { senderFrame: { url: 'app://bundle/index.html' }, sender: { isFocused: () => true } }

test('a download paused and resumed while it prepares to start runs once', { timeout: 10_000 }, async () => {
  await downloads.restoreYtDlpDownloadQueue()
  await preparationHeld
  assert.equal(downloadSetups, 1)

  assert.equal(await downloads.handleYtDlpControlDownload(event, 1, 'pause'), true)
  assert.equal(await downloads.handleYtDlpControlDownload(event, 1, 'resume'), true)
  // Resuming lets the preparing download continue instead of starting another
  assert.equal(downloadSetups, 1)

  releasePreparation()
  while (spawned.length === 0) await new Promise(resolve => setImmediate(resolve))
  const [record] = await downloads.handleYtDlpListDownloads(event)
  assert.equal(record.status, 'preparing')
  spawned[0].emit('close', 1)
  await downloads.flushYtDlpDownloadRecords()
  assert.equal(spawned.length, 1)
  assert.equal(downloadSetups, 1)
})
