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

/** Writes like the worker, failing once for the given name */
function writer(failing) {
  return async (directory, name, contents) => {
    if (name === failing) {
      failing = undefined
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

test('an update whose description could not be written keeps the stored version', async () => {
  const directory = stored()
  await assert.rejects(writeFiles(directory, ...update, writer(INFO_FILE)))
  assert.equal((await readInfo(directory)).version, '3.0')
  assert.deepEqual([...directory.files.keys()].sort(), [INFO_FILE, 'model-3.0'])
})
