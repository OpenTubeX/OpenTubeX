import assert from 'node:assert/strict'
import * as childProcess from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { importWithStubs, sourceUrl } from '../helpers/module-stubs.mjs'

const userData = await mkdtemp(join(tmpdir(), 'opentubex-download-quit-continue-'))
test.after(() => rm(userData, { recursive: true, force: true }))

/** The PID of a process that has exited */
function exitedPid() {
  const child = childProcess.spawn(process.execPath, ['-e', ''])
  return new Promise(resolve => child.once('exit', () => resolve(child.pid)))
}

// The folder that the previous run of the app left when it quit during the download
const keptFolder = join(userData, '.opentubex-download-kept')
const partialFile = join(keptFolder, 'Video 1 [aaaaaaaaaaa].f399.mp4.part')
await mkdir(keptFolder)
await writeFile(join(keptFolder, '.opentubex-owner'), String(await exitedPid()))
await writeFile(partialFile, 'partial')
await writeFile(join(userData, 'downloads.json'), JSON.stringify([{
  id: 1,
  videoId: 'aaaaaaaaaaa',
  title: 'Video 1',
  mode: 'video',
  status: 'queued',
  queuePosition: 1,
  retryPayload: { videoId: 'aaaaaaaaaaa', title: 'Video 1', mode: 'video' },
  temporaryFolder: keptFolder,
}]))

/** @type {{ child: EventEmitter, args: string[] }[]} */
const spawned = []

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
    spawn: (_executable, args) => {
      const child = fakeChild()
      spawned.push({ child, args })
      return child
    },
  },
  [sourceUrl('src/datastores/handlers/base.js')]: {
    settings: { _findOne: async key => key === 'ytDlpDownloadFolderPath' ? { value: userData } : null },
  },
  [sourceUrl('src/main/utils.js')]: { isOpenTubeXUrl: () => true },
  [sourceUrl('src/main/ipc.js')]: { isTrustedSender: () => true },
  [sourceUrl('src/main/trashPlatform.js')]: { shouldUseGioTrash: () => false },
  [sourceUrl('src/main/ytDlpCookieFile.js')]: { checkOutYtDlpCookies: args => ({ args, release: () => {} }) },
  [sourceUrl('src/main/ytDlpBinaries.js')]: {
    broadcastToRenderers: () => {},
    prependJsRuntimeArgument: async () => {},
    pushProxyArgument: async () => {},
    resolveExecutable: async sourceKey => ({ source: 'system', executable: sourceKey === 'ytDlpSource' ? 'yt-dlp' : 'ffmpeg' }),
    ytDlpEnvironment: () => ({}),
  },
  [sourceUrl('src/main/ytDlpPlayback.js')]: {},
  [sourceUrl('src/main/ytDlpAutomaticDownloads.js')]: { showAutomaticDownloadNotification: () => {} },
}, {
  [sourceUrl('src/main/ytDlpBinaries.js')]: ['downloadManagedFfmpeg', 'downloadManagedYtDlp', 'resolveFfprobeExecutable'],
  [sourceUrl('src/main/ytDlpPlayback.js')]: ['pushYtDlpPlaybackAuthenticationArguments'],
  [sourceUrl('src/main/ytDlpAutomaticDownloads.js')]: ['authorizeAutomaticDownload'],
})

test('a download stopped by quitting continues from its partial files', { timeout: 10_000 }, async () => {
  await downloads.restoreYtDlpDownloadQueue()
  while (spawned.length === 0) await new Promise(resolve => setImmediate(resolve))

  // yt-dlp continues the partial file of the earlier run, which the startup cleanup kept
  const { child, args } = spawned[0]
  assert.deepEqual(args.filter(arg => arg.startsWith('temp:')), [`temp:${keptFolder}`])
  assert.equal(await readFile(partialFile, 'utf8'), 'partial')

  // Quitting again keeps the folder for the next launch
  const shutdown = downloads.shutdownYtDlpDownloads()
  child.emit('close', null)
  await shutdown
  await downloads.flushYtDlpDownloadRecords()
  const [record] = JSON.parse(await readFile(join(userData, 'downloads.json'), 'utf8'))
  assert.equal(record.status, 'queued')
  assert.equal(record.temporaryFolder, keptFolder)
  assert.equal(await readFile(partialFile, 'utf8'), 'partial')
})
