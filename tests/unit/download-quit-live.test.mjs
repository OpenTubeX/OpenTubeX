import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { loadDownloads } from '../helpers/yt-dlp-downloads.mjs'

const userData = await mkdtemp(join(tmpdir(), 'opentubex-download-quit-live-'))
test.after(() => rm(userData, { recursive: true, force: true }))

const { downloads, start } = await loadDownloads(userData)

test('quitting during a live recording keeps what it recorded', { timeout: 10_000 }, async () => {
  const { child, id } = await start({ title: 'Live stream' })
  child.print('__OPENTUBEX_PREPARING__:aaaaaaaaaaa\t\t\t"Live stream"')
  child.print('__OPENTUBEX_LIVE__:True')
  child.print('progress=continue')
  assert.equal(downloads.getRunningYtDlpDownloadCount(), 1)

  const shutdown = downloads.shutdownYtDlpDownloads()
  // Interrupted like its Stop button instead of terminated
  while (child.signals.length === 0) await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(child.signals, ['SIGINT'])

  // yt-dlp finishes the file with what it recorded
  const recording = join(userData, 'Live stream [aaaaaaaaaaa].mp4')
  await writeFile(recording, 'recorded')
  child.print(`__OPENTUBEX_FILE__:"aaaaaaaaaaa"\tNA\tNA\tNA\t${JSON.stringify(recording)}`)
  child.close()
  await shutdown
  await downloads.flushYtDlpDownloadRecords()

  const records = JSON.parse(await readFile(join(userData, 'downloads.json'), 'utf8'))
  const record = records.find(download => download.id === id)
  assert.equal(record.status, 'completed')
  assert.deepEqual(record.destinations, [recording])
  assert.deepEqual(child.signals, ['SIGINT'])
})
