import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { appEvent, loadDownloads } from '../helpers/yt-dlp-downloads.mjs'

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
/** Holds the download between its slot grant and its start */
const preparationReleased = Promise.withResolvers()
const preparationReached = Promise.withResolvers()

const { downloads, processes, untilStarted } = await loadDownloads(userData, {
  stand: {
    prependPluginArguments: async () => {
      preparationReached.resolve()
      await preparationReleased.promise
    },
    resolveExecutable: async (sourceKey) => {
      if (sourceKey === 'ytDlpSource') downloadSetups++
      return { source: 'system', executable: sourceKey === 'ytDlpSource' ? 'yt-dlp' : 'ffmpeg' }
    },
  },
})

test('a download paused and resumed while it prepares to start runs once', { timeout: 10_000 }, async () => {
  await downloads.restoreYtDlpDownloadQueue()
  await preparationReached.promise
  assert.equal(downloadSetups, 1)

  assert.equal(await downloads.handleYtDlpControlDownload(appEvent, 1, 'pause'), true)
  assert.equal(await downloads.handleYtDlpControlDownload(appEvent, 1, 'resume'), true)
  // Resuming lets the preparing download continue instead of starting another
  assert.equal(downloadSetups, 1)

  preparationReleased.resolve()
  await untilStarted(1)
  const [record] = await downloads.handleYtDlpListDownloads(appEvent)
  assert.equal(record.status, 'preparing')
  processes[0].close(1)
  await downloads.flushYtDlpDownloadRecords()
  assert.equal(processes.length, 1)
  assert.equal(downloadSetups, 1)
})
