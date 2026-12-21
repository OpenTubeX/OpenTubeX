import assert from 'node:assert/strict'
import * as childProcess from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { importWithStubs, sourceUrl } from '../helpers/module-stubs.mjs'

const userData = await mkdtemp(join(tmpdir(), 'opentubex-download-quit-live-'))
test.after(() => rm(userData, { recursive: true, force: true }))

/** @type {{ child: EventEmitter, signals: (string | undefined)[] }[]} */
const spawned = []

function fakeChild(args) {
  const child = new EventEmitter()
  child.stdout = Object.assign(new EventEmitter(), { setEncoding: () => {} })
  child.stderr = Object.assign(new EventEmitter(), { setEncoding: () => {} })
  child.exitCode = null
  child.signalCode = null
  const signals = []
  child.kill = (signal) => {
    signals.push(signal)
    return true
  }
  spawned.push({ child, signals, args })
  return child
}

const [downloads] = await importWithStubs([sourceUrl('src/main/ytDlpDownloads.js')], {
  electron: {
    app: { getPath: () => userData },
    powerMonitor: { isOnBatteryPower: () => false, on: () => {} },
    shell: {},
  },
  'node:child_process': { ...childProcess, spawn: (_command, args) => fakeChild(args) },
  [sourceUrl('src/datastores/handlers/base.js')]: {
    settings: { _findOne: async key => key === 'ytDlpDownloadFolderPath' ? { value: userData } : null },
  },
  // Signals reach the fake process the same way on every platform
  [sourceUrl('src/main/processTree.js')]: {
    interruptProcess: async child => child.kill('SIGINT'),
    killProcessTreeSync: () => {},
    PROCESS_TREE_SPAWN_OPTIONS: {},
    signalProcessTree: (child, signal = 'SIGTERM') => child.kill(signal),
  },
  [sourceUrl('src/main/utils.js')]: { isOpenTubeXUrl: () => true },
  [sourceUrl('src/main/ipc.js')]: { isTrustedSender: () => true, sendToAppWindows: () => {} },
  [sourceUrl('src/main/trashPlatform.js')]: { shouldUseGioTrash: () => false },
  [sourceUrl('src/main/ytDlpCookieFile.js')]: { checkOutYtDlpCookies: args => ({ args, release: () => {} }) },
  [sourceUrl('src/main/ytDlpBinaries.js')]: {
    prependCaptionTranslationArguments: async () => {},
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

const event = { senderFrame: { url: 'app://bundle/index.html' }, sender: { isFocused: () => true } }

test('quitting during a live recording keeps what it recorded', { timeout: 10_000 }, async () => {
  const result = await downloads.handleYtDlpDownload(event, { videoId: 'aaaaaaaaaaa', title: 'Live stream', mode: 'video' })
  for (const deadline = Date.now() + 5000; spawned.length === 0 && Date.now() < deadline;) {
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  const [{ child, signals, args }] = spawned
  // The prefixes carry the download's token
  const prefix = name => new RegExp(`__OPENTUBEX_${name}_\\w+__:`).exec(args.find(arg => arg.includes(`__OPENTUBEX_${name}_`)))[0]
  child.stdout.emit('data', `__OPENTUBEX_PREPARING__:aaaaaaaaaaa\t\t\t"Live stream"\n${prefix('LIVE')}True\nprogress=continue\n`)
  assert.equal(downloads.getRunningYtDlpDownloadCount(), 1)

  const shutdown = downloads.shutdownYtDlpDownloads()
  // Interrupted like its Stop button instead of terminated
  while (signals.length === 0) await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(signals, ['SIGINT'])

  // yt-dlp finishes the file with what it recorded
  const recording = join(userData, 'Live stream [aaaaaaaaaaa].mp4')
  await writeFile(recording, 'recorded')
  child.stdout.emit('data', `${prefix('FILE')}"aaaaaaaaaaa"\tNA\tNA\tNA\t${JSON.stringify(recording)}\n`)
  child.exitCode = 0
  child.emit('close', 0)
  await shutdown
  await downloads.flushYtDlpDownloadRecords()

  const records = JSON.parse(await readFile(join(userData, 'downloads.json'), 'utf8'))
  const record = records.find(download => download.id === result.id)
  assert.equal(record.status, 'completed')
  assert.deepEqual(record.destinations, [recording])
  assert.deepEqual(signals, ['SIGINT'])
})
