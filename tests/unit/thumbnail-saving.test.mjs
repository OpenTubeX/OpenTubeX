import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { parseThumbnailFileName } from '../../src/renderer/helpers/thumbnailFileName.js'
import { createSavedThumbnailRecords } from '../../src/main/savedThumbnailRecords.js'
import { writeNewFile } from '../../src/main/writeNewFile.js'

const t = key => key
const date = new Date(2026, 0, 2, 3, 4, 5)

test('thumbnail file names keep video titles and channel names inside the folder', () => {
  assert.equal(
    parseThumbnailFileName('%c - %v [%i] %Y%M%D-%H%N%S', {
      date,
      videoId: 'abcdefghijk',
      title: '../../Part 1/2: "Intro"\u0000',
      channelName: 'Some\\Channel'
    }, t),
    'Some＼Channel - ..／..／Part 1／2： ＂Intro＂ [abcdefghijk] 20260102-030405'
  )
  assert.throws(() => parseThumbnailFileName('%v', { date, videoId: 'abcdefghijk', title: '..' }, t), /Empty File Name/)
  assert.throws(() => parseThumbnailFileName('folder/%i', { date, videoId: 'abcdefghijk' }, t), /Forbidden Characters/)
  // Names stay within the 255 bytes file systems allow, even for multibyte titles.
  const long = parseThumbnailFileName('%v', { date, videoId: 'abcdefghijk', title: '動画'.repeat(100) }, t)
  assert.ok(new TextEncoder().encode(long).length <= 200)
})

test('saving a thumbnail never replaces an existing file', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'thumbnails-'))
  try {
    await writeFile(path.join(directory, 'Channel - Title.jpg'), 'existing')
    const encoder = new TextEncoder()

    const first = await writeNewFile(directory, 'Channel - Title.jpg', encoder.encode('first').buffer)
    const second = await writeNewFile(directory, 'Channel - Title.jpg', encoder.encode('second').buffer)

    assert.equal(path.basename(first), 'Channel - Title (1).jpg')
    assert.equal(path.basename(second), 'Channel - Title (2).jpg')
    assert.equal(await readFile(path.join(directory, 'Channel - Title.jpg'), 'utf8'), 'existing')
    assert.equal(await readFile(second, 'utf8'), 'second')
    assert.equal((await readdir(directory)).length, 3)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('a failed read of the saved thumbnails keeps the record file and is retried', async (context) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'thumbnail-records-'))
  context.mock.method(console, 'error', () => {})
  try {
    const recordPath = path.join(directory, 'saved-thumbnails.json')
    const records = createSavedThumbnailRecords(() => recordPath)

    // A directory in its place fails the read on every platform.
    await mkdir(recordPath)
    await assert.rejects(records.load())
    await records.record('newvideo000', 'new.jpg')

    await rm(recordPath, { recursive: true })
    await writeFile(recordPath, JSON.stringify({ oldvideo000: { path: 'old.jpg', savedAt: 1 } }))
    assert.ok((await records.load()).has('oldvideo000'))

    await records.record('newvideo000', 'new.jpg')
    assert.deepEqual(Object.keys(JSON.parse(await readFile(recordPath, 'utf8'))), ['oldvideo000', 'newvideo000'])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
