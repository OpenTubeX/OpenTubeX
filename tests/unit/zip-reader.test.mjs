import assert from 'node:assert/strict'
import test from 'node:test'
import { strToU8, zipSync } from 'fflate'

import { readZipDirectory } from '../../src/renderer/helpers/zip-reader.js'

test('ignores end records inside the archive comment', async () => {
  const archive = zipSync({ 'manifest.json': strToU8('{}') })
  // Fake empty end records that each claim an empty directory ending at their
  // own position: one before the end of the file and one at its very end.
  const comment = new Uint8Array(44)
  const view = new DataView(comment.buffer)
  for (const offset of [0, 22]) {
    view.setUint32(offset, 0x06054B50, true)
    view.setUint32(offset + 16, archive.length + offset, true)
  }
  const file = new Uint8Array(archive.length + comment.length)
  file.set(archive)
  file.set(comment, archive.length)
  new DataView(file.buffer).setUint16(archive.length - 2, comment.length, true)
  assert.deepEqual((await readZipDirectory(new Blob([file]))).map(entry => entry.name), ['manifest.json'])
})
