import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { loadDownloads } from '../helpers/yt-dlp-downloads.mjs'

/** The PID of a process that has exited */
function exitedPid() {
  const child = spawn(process.execPath, ['-e', ''])
  return new Promise(resolve => child.once('exit', () => resolve(child.pid)))
}

test('left over temporary download folders are removed, but not ones a running or queued download may use', async t => {
  const root = await mkdtemp(join(tmpdir(), 'opentubex-temporary-folders-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const downloads = join(root, 'downloads')
  const appTemp = join(root, 'temp')
  const template = join(root, 'template')
  const outside = join(root, 'outside')
  await Promise.all([downloads, template, appTemp, outside].map(folder => mkdir(folder)))

  const folder = async (parent, name, owner) => {
    const path = join(parent, name)
    await mkdir(path)
    await writeFile(join(path, 'video.mp4.part'), 'partial')
    if (owner !== undefined) await writeFile(join(path, '.opentubex-owner'), String(owner))
    return path
  }
  const dayAgo = (Date.now() - 2 * 24 * 60 * 60 * 1000) / 1000
  const deadPid = await exitedPid()
  await folder(downloads, '.opentubex-download-crashed', deadPid)
  const kept = await folder(downloads, '.opentubex-download-kept', deadPid)
  await folder(downloads, '.opentubex-download-running', process.pid)
  await folder(appTemp, 'opentubex-download-crashed', deadPid)
  await utimes(await folder(downloads, '.opentubex-download-old-version'), dayAgo, dayAgo)
  await folder(downloads, '.opentubex-download-recent-old-version')
  await folder(downloads, 'Channel')
  await folder(template, '.opentubex-download-crashed', deadPid)
  await folder(template, '.opentubex-download-just-created', '')
  await utimes(await folder(template, '.opentubex-download-not-ours'), dayAgo, dayAgo)
  await writeFile(join(outside, 'keep'), 'keep')
  await symlink(outside, join(downloads, '.opentubex-download-link'))

  const { downloads: { removeStaleTemporaryDownloadFolders } } = await loadDownloads(appTemp)
  // A queued download continues in its folder after the quit that stopped it
  await removeStaleTemporaryDownloadFolders(downloads, '.opentubex-download-', new Set([kept]))
  await removeStaleTemporaryDownloadFolders(appTemp, 'opentubex-download-', new Set([kept]))
  await removeStaleTemporaryDownloadFolders(template, '.opentubex-download-', new Set([kept]), true)

  assert.deepEqual((await readdir(downloads)).sort(), [
    '.opentubex-download-kept', '.opentubex-download-link', '.opentubex-download-recent-old-version', '.opentubex-download-running', 'Channel',
  ])
  assert.deepEqual((await readdir(template)).sort(), ['.opentubex-download-just-created', '.opentubex-download-not-ours'])
  assert.deepEqual(await readdir(appTemp), [])
  assert.equal(await readFile(join(outside, 'keep'), 'utf8'), 'keep')
})
