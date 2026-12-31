import assert from 'node:assert/strict'
import test from 'node:test'

import { readMatroskaChapters } from '../../src/renderer/helpers/matroskaChapters.js'

/** @param {string} id in hex @param {...(Buffer | string | number)} content */
function element(id, ...content) {
  const body = Buffer.concat(content.map(part => {
    if (typeof part === 'string') return Buffer.from(part)
    if (typeof part !== 'number') return part
    const number = Buffer.alloc(8)
    number.writeBigUInt64BE(BigInt(part))
    return number
  }))
  const size = Buffer.alloc(8)
  size.writeBigUInt64BE(BigInt(body.length))
  size[0] = 1
  return Buffer.concat([Buffer.from(id, 'hex'), size, body])
}

const SECOND = 1e9
const chapter = (start, title, ...more) => element('b6', element('91', start * SECOND), element('80', element('85', title)), ...more)
const chapters = element('1043a770',
  element('45b9', chapter(0, 'Of another edition')),
  element('45b9', element('45db', 1),
    chapter(90, 'Ending – 終', element('92', 120 * SECOND)),
    chapter(0, 'Opening', element('b6', element('91', 5 * SECOND))),
    chapter(30, 'Hidden', element('98', 1))))
const header = element('1a45dfa3', element('4282', 'matroska'))

function createReader(file) {
  let bytesRead = 0
  return {
    size: file.length,
    get bytesRead() { return bytesRead },
    async read(at, length) {
      const bytes = new Uint8Array(file.subarray(at, at + length))
      bytesRead += bytes.length
      return bytes
    }
  }
}

test('chapters after the media are found through the index, without reading the media', async () => {
  const media = element('1f43b675', Buffer.alloc(1_000_000))
  const index = position => element('114d9b74', element('4dbb', element('53ab', Buffer.from('1043a770', 'hex')), element('53ac', position)))
  const file = Buffer.concat([header, element('18538067', index(index(0).length + media.length), media, chapters)])
  const reader = createReader(file)
  assert.deepEqual(await readMatroskaChapters(reader), [
    { title: 'Opening', start_time: 0 },
    { title: 'Ending – 終', start_time: 90, end_time: 120 },
  ])
  assert.ok(reader.bytesRead < 10_000)
})

test('files without chapters or with broken ones have none', async () => {
  for (const file of [
    Buffer.alloc(0),
    Buffer.from('not a matroska file'),
    header,
    Buffer.concat([header, element('18538067', element('1f43b675', Buffer.alloc(100)))]),
    Buffer.concat([header, element('18538067', element('1043a770', Buffer.alloc(100)))]),
  ]) assert.deepEqual(await readMatroskaChapters(createReader(file)), [])
})

test('an index that claims to fill the file is not read', async () => {
  const reader = createReader(Buffer.concat([header, element('18538067', element('114d9b74', Buffer.alloc(9 * 1024 * 1024)))]))
  assert.deepEqual(await readMatroskaChapters(reader), [])
  assert.ok(reader.bytesRead < 10_000)
})
