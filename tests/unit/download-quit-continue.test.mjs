import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { appEvent, loadDownloads } from '../helpers/yt-dlp-downloads.mjs'

const userData = await mkdtemp(join(tmpdir(), 'opentubex-download-quit-continue-'))
test.after(() => rm(userData, { recursive: true, force: true }))

/** The PID of a process that has exited */
function exitedPid() {
  const child = spawn(process.execPath, ['-e', ''])
  return new Promise(resolve => child.once('exit', () => resolve(child.pid)))
}

// The folder that the previous run of the app left when it quit during the download
const keptFolder = join(userData, '.opentubex-download-kept')
const partialFile = join(keptFolder, 'Video 1 [aaaaaaaaaaa].f399.mp4.part')
await mkdir(keptFolder)
await writeFile(join(keptFolder, '.opentubex-owner'), String(await exitedPid()))
// Too little space for the whole video, but enough for the rest of it
const partial = 'p'.repeat(600)
let freeSpace = 500
await writeFile(partialFile, partial)
// Paused downloads that are cancelled, one with a corrupted record that names a folder elsewhere
const cancelledFolder = join(userData, '.opentubex-download-cancelled')
const elsewhereFolder = join(userData, 'elsewhere', '.opentubex-download-elsewhere')
await mkdir(cancelledFolder)
await mkdir(elsewhereFolder, { recursive: true })
// Paused before the user chose another download folder
const earlierFolder = join(userData, 'earlier', '.opentubex-download-earlier')
await mkdir(earlierFolder, { recursive: true })
await writeFile(join(earlierFolder, '.opentubex-owner'), String(await exitedPid()))
// `link/..` names the download folder lexically, but the folder above the link's target on disk
const linkTarget = join(userData, 'elsewhere', 'target')
const linkedFolder = join(userData, 'elsewhere', '.opentubex-download-linked')
await mkdir(linkTarget)
await mkdir(linkedFolder)
// A junction needs no extra rights on Windows
await symlink(linkTarget, join(userData, 'link'), 'junction')
// Files in a read-only folder can't be deleted, except by root and on Windows
const lockedFolder = join(userData, '.opentubex-download-locked')
const locksFolder = process.platform !== 'win32' && process.getuid() !== 0
await mkdir(lockedFolder)
await writeFile(join(lockedFolder, 'video.mp4.part'), partial)
if (locksFolder) await chmod(lockedFolder, 0o500)
const pausedRecord = (id, temporaryFolder) => ({
  id,
  videoId: `${id}`.repeat(11),
  title: `Video ${id}`,
  mode: 'video',
  status: 'paused',
  queuePosition: id,
  retryPayload: { videoId: `${id}`.repeat(11), title: `Video ${id}`, mode: 'video' },
  temporaryFolder,
})
const queuedRecord = {
  id: 1,
  videoId: 'aaaaaaaaaaa',
  title: 'Video 1',
  mode: 'video',
  status: 'queued',
  queuePosition: 1,
  retryPayload: { videoId: 'aaaaaaaaaaa', title: 'Video 1', mode: 'video', estimatedSizeBytes: 1000 },
  temporaryFolder: keptFolder,
}
await writeFile(join(userData, 'downloads.json'), JSON.stringify([
  pausedRecord(2, cancelledFolder),
  pausedRecord(3, elsewhereFolder),
  pausedRecord(4, `${join(userData, 'link')}/../.opentubex-download-linked`),
  pausedRecord(5, earlierFolder),
  pausedRecord(6, lockedFolder),
  queuedRecord,
]))
const { downloads, processes, untilStarted } = await loadDownloads(userData, {
  stand: { statfs: async () => ({ bavail: freeSpace, bsize: 1 }) },
})

test('a download stopped by quitting continues from its partial files', { timeout: 10_000 }, async () => {
  await downloads.restoreYtDlpDownloadQueue()
  await untilStarted(1)
  assert.equal(processes.length, 1)

  // yt-dlp continues the partial file of the earlier run, which the startup cleanup kept
  const [child] = processes
  assert.deepEqual(child.args.filter(arg => arg.startsWith('temp:')), [`temp:${keptFolder}`])
  assert.equal(await readFile(partialFile, 'utf8'), partial)

  // Quitting again keeps the folder for the next launch
  const shutdown = downloads.shutdownYtDlpDownloads()
  child.close(null)
  await shutdown
  await downloads.flushYtDlpDownloadRecords()
  const record = JSON.parse(await readFile(join(userData, 'downloads.json'), 'utf8')).find(download => download.id === 1)
  assert.equal(record.status, 'queued')
  assert.equal(record.temporaryFolder, keptFolder)
  assert.equal(await readFile(partialFile, 'utf8'), partial)
})

test('cancelling a paused download deletes only its own partial files', async () => {
  downloads.handleYtDlpCancelDownload(appEvent, 2)
  downloads.handleYtDlpCancelDownload(appEvent, 3)
  downloads.handleYtDlpCancelDownload(appEvent, 4)
  downloads.handleYtDlpCancelDownload(appEvent, 5)
  downloads.handleYtDlpCancelDownload(appEvent, 6)
  for (const deadline = Date.now() + 5000; (existsSync(cancelledFolder) || existsSync(earlierFolder)) && Date.now() < deadline;) {
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.equal(existsSync(cancelledFolder), false)
  assert.equal(existsSync(earlierFolder), false)
  assert.equal(existsSync(elsewhereFolder), true)
  assert.equal(existsSync(linkedFolder), true)
})

test('downloads continue without their partial files when a factory reset cannot start', { timeout: 10_000 }, async () => {
  const startedBefore = processes.length
  // They start over
  freeSpace = 5000
  // Also reports what an earlier cancellation could not delete
  const undeletedFolders = await downloads.discardUnfinishedYtDlpDownloads()
  await chmod(lockedFolder, 0o700).catch(() => {})
  assert.deepEqual(undeletedFolders, locksFolder ? [lockedFolder] : [])
  assert.equal(existsSync(keptFolder), false)
  assert.equal(existsSync(elsewhereFolder), true)

  downloads.resumeYtDlpDownloads()
  await untilStarted(startedBefore + 1)
  assert.equal(processes.length, startedBefore + 1)
  const shutdown = downloads.shutdownYtDlpDownloads()
  processes.at(-1).close(null)
  await shutdown
})
