import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { getThumbnailExtension, parseThumbnailFileName } from '../../src/renderer/helpers/thumbnailFileName.js'
import { createSavedThumbnailRecords } from '../../src/main/savedThumbnailRecords.js'
import { writeNewFile } from '../../src/main/writeNewFile.js'

// The Android worker's ThumbnailFileName.java is tested against the same cases.
const fileNameCases = JSON.parse(await readFile(new URL('fixtures/thumbnail-file-names.json', import.meta.url), 'utf8'))

test('thumbnail file names keep video titles and channel names inside the folder', () => {
  const t = key => key.split('.').at(-1)
  for (const { pattern, date, videoId, title, channelName, expected, error } of fileNameCases) {
    const name = () => parseThumbnailFileName(pattern, { date: new Date(date), videoId, title, channelName }, t)
    if (error) {
      assert.throws(name, { message: error }, pattern)
    } else {
      assert.equal(name(), expected)
      // Names stay within the 255 bytes file systems allow, even for multibyte titles.
      assert.ok(new TextEncoder().encode(expected).length <= 200)
    }
  }
})

test('a feed cannot name a saved thumbnail like a program', () => {
  assert.equal(getThumbnailExtension('image/x-icon', 'https://feed.example.test/cover.exe'), 'jpg')
  assert.equal(getThumbnailExtension('image/x-icon', 'https://feed.example.test/cover.ICO'), 'ico')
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

    // A name at the length limit is shortened to fit its suffix
    const longName = `${'ä'.repeat(125)}a.jpg`
    await writeFile(path.join(directory, longName), 'existing')
    const shortened = path.basename(await writeNewFile(directory, longName, encoder.encode('long').buffer))
    assert.equal(shortened, `${'ä'.repeat(123)} (1).jpg`)
    assert.ok(Buffer.byteLength(shortened) <= 255)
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
