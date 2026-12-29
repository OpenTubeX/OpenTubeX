import assert from 'node:assert/strict'
import test from 'node:test'

import { INFO_FILE, readInfo, writeFiles } from '../../src/renderer/helpers/translation/modelFiles.js'

/** A directory of the origin private file system, in memory */
function memoryDirectory(entries = {}) {
  const files = new Map(Object.entries(entries).map(([name, text]) => [name, new TextEncoder().encode(text)]))
  return {
    files,
    async getFileHandle(name) {
      if (!files.has(name)) throw new DOMException('Not found', 'NotFoundError')
      return { getFile: async () => ({ arrayBuffer: async () => files.get(name).slice().buffer }) }
    },
    async removeEntry(name) { files.delete(name) },
    async * keys() { yield * [...files.keys()] },
  }
}

/** Writes like the worker, failing for the given names, also on later attempts */
function writer(failing = new Set()) {
  return async (directory, name, contents) => {
    if (failing.has(name)) {
      // A write that fails after truncating the file
      directory.files.set(name, new Uint8Array())
      throw new Error('The file could not be written completely')
    }
    directory.files.set(name, typeof contents === 'string' ? new TextEncoder().encode(contents) : contents)
  }
}

const stored = () => memoryDirectory({
  [INFO_FILE]: JSON.stringify({ version: '3.0', files: { model: { name: 'model.bin', size: 2, file: 'model-3.0' } } }),
  'model-3.0': 'old'
})
const update = [{ model: { name: 'model.bin', size: 1, decompressedSize: 3 } }, { model: new TextEncoder().encode('new') }, { version: '3.1' }]

test('an update replaces the stored version and its files', async () => {
  const directory = stored()
  await writeFiles(directory, ...update, writer())
  assert.equal((await readInfo(directory)).version, '3.1')
  assert.deepEqual([...directory.files.keys()].sort(), [INFO_FILE, 'model-3.1'])
})

test('an update whose description and its restore both fail keeps the stored version readable', async () => {
  const directory = stored()
  await assert.rejects(writeFiles(directory, ...update, writer(new Set([INFO_FILE]))))
  const info = await readInfo(directory)
  assert.equal(info.version, '3.0')
  assert.equal(new TextDecoder().decode(directory.files.get(info.files.model.file)), 'old')
  assert.equal(directory.files.has('model-3.1'), false)
})

test('an update whose copy of the stored description fails keeps the stored version readable', async () => {
  const directory = stored()
  await assert.rejects(writeFiles(directory, ...update, writer(new Set(['info.previous.json', INFO_FILE]))))
  assert.equal((await readInfo(directory)).version, '3.0')
  assert.equal(directory.files.has('model-3.0'), true)
})

test('a retry after an update that failed keeps the readable copy of the stored description', async () => {
  const directory = stored()
  const failing = writer(new Set([INFO_FILE]))
  await assert.rejects(writeFiles(directory, ...update, failing))
  await assert.rejects(writeFiles(directory, ...update, failing))
  assert.equal((await readInfo(directory)).version, '3.0')
  assert.equal(directory.files.has('model-3.0'), true)
  // Once writing works again, the update completes.
  await writeFiles(directory, ...update, writer())
  assert.equal((await readInfo(directory)).version, '3.1')
  assert.deepEqual([...directory.files.keys()].sort(), [INFO_FILE, 'model-3.1'])
})
