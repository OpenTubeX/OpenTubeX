import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { createLocalFileRegistry } from '../../src/main/localFileRegistry.js'

async function setUp(t) {
  const folder = await mkdtemp(join(tmpdir(), 'local-files-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const saved = join(folder, 'local-files.json')
  return {
    saved,
    open: () => createLocalFileRegistry(saved),
    async create(name) {
      const path = join(folder, 'media', name)
      await mkdir(join(path, '..'), { recursive: true })
      await writeFile(path, 'media')
      return path
    },
    media: join(folder, 'media'),
  }
}

test('only opened media files get an ID, which never tells the path', async t => {
  const { open, create } = await setUp(t)
  const files = open()
  const added = await files.add([await create('clip.mkv'), await create('passwords.txt'), await create('no-extension'), '/missing/clip.mkv'])
  assert.deepEqual(added.map(({ id, ...file }) => file), [{ name: 'clip.mkv', size: 5, folder: '' }])
  assert.doesNotMatch(added[0].id, /clip|media/)
  assert.equal(await files.getPath('unknown'), null)
  assert.equal(await files.getPath(await create('clip.mkv')), null)
})

test('a folder opens the media files in it', async t => {
  const { open, create, media } = await setUp(t)
  await create('Season 1/Episode 1.mp4')
  await create('Season 1/cover.jpg')
  await create('trailer.mp4')
  const added = await open().add([media])
  assert.deepEqual(added.map(({ name, folder }) => folder + name).sort(), ['/Season 1/Episode 1.mp4', '/trailer.mp4'])
})

test('only remembered files are saved, until they are forgotten', async t => {
  const { saved, open, create } = await setUp(t)
  const files = open()
  const [remembered, played] = await files.add([await create('remembered.mp4'), await create('incognito.mp4')])
  await files.remember([remembered.id, 'unknown'])
  assert.doesNotMatch(await readFile(saved, 'utf8'), /incognito/)

  const restarted = open()
  assert.equal((await restarted.get(remembered.id)).name, 'remembered.mp4')
  assert.equal(await restarted.get(played.id), null)

  await restarted.keepOnly([])
  assert.doesNotMatch(await readFile(saved, 'utf8'), /remembered/)
  assert.equal(await open().get(remembered.id), null)
})

test('a file that was deleted is gone', async t => {
  const { open, create } = await setUp(t)
  const files = open()
  const path = await create('clip.mp4')
  const [{ id }] = await files.add([path])
  await rm(path)
  assert.equal(await files.get(id), null)
})
