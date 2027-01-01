import assert from 'node:assert/strict'
import fs from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { replacePortableApp } from '../../src/main/portableUpdate.js'

/** @param {Record<string, string>} files by path */
async function writeFiles(directory, files) {
  for (const [name, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(directory, name)), { recursive: true })
    await writeFile(path.join(directory, name), content)
  }
}

/** The files of the app folder without those of the update. */
async function readFiles(directory) {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true })
  const files = {}
  for (const entry of entries) {
    const name = path.relative(directory, path.join(entry.parentPath, entry.name))
    if (entry.isFile() && !name.startsWith('OpenTubeX-update')) files[name.replaceAll(path.sep, '/')] = await readFile(path.join(directory, name), 'utf8')
  }
  return files
}

const INSTALLED = {
  'OpenTubeX.exe': 'old',
  'resources/app.asar': 'old',
  'resources/removed.txt': 'old',
  'version.dll': 'x64 only',
  '.interposer/Config.yml': 'x64 only',
  'OpenTubeX-data/settings.db': 'user data',
  'my notes.txt': 'user file'
}

test('a portable update replaces the app and keeps the files of the user', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'opentubex-portable-update-'))
  t.after(() => rm(directory, { recursive: true }))
  await writeFiles(directory, INSTALLED)
  await writeFiles(path.join(directory, 'OpenTubeX-update/app'), {
    'OpenTubeX.exe': 'new',
    'resources/app.asar': 'new',
    'OpenTubeX-data/settings.db': 'must not be used'
  })

  await replacePortableApp(directory)
  assert.deepEqual(await readFiles(directory), {
    'OpenTubeX.exe': 'new',
    'resources/app.asar': 'new',
    'OpenTubeX-data/settings.db': 'user data',
    'my notes.txt': 'user file'
  })
})

test('a portable update that cannot put back one file still puts back the others', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'opentubex-portable-update-'))
  t.after(() => rm(directory, { recursive: true }))
  await writeFiles(directory, INSTALLED)
  await writeFiles(path.join(directory, 'OpenTubeX-update'), {
    'app/OpenTubeX.exe': 'new',
    'app/locales/de.pak': 'new',
    'app/resources/app.asar': 'new',
    'previous/resources/app.asar': 'left over'
  })
  const { rename } = fs.promises
  t.mock.method(fs.promises, 'rename', (from, to) => {
    if (to === path.join(directory, 'OpenTubeX.exe')) throw Object.assign(new Error('locked'), { code: 'EBUSY' })
    return rename(from, to)
  })
  syncBuiltinESMExports()
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports() })
  await writeFiles(directory, { 'locales/de.pak': 'old' })

  await assert.rejects(replacePortableApp(directory, 0), AggregateError)
  const { 'OpenTubeX.exe': _, ...others } = INSTALLED
  assert.deepEqual(await readFiles(directory), { ...others, 'locales/de.pak': 'old' })
  assert.equal(await readFile(path.join(directory, 'OpenTubeX-update/previous/OpenTubeX.exe'), 'utf8'), 'old')
})

test('a portable update that cannot replace a file restores the app', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'opentubex-portable-update-'))
  t.after(() => rm(directory, { recursive: true }))
  await writeFiles(directory, INSTALLED)
  await writeFiles(path.join(directory, 'OpenTubeX-update'), {
    'app/OpenTubeX.exe': 'new',
    'app/resources/app.asar': 'new',
    // Renaming the old folder over this one fails.
    'previous/resources/app.asar': 'left over'
  })

  await assert.rejects(replacePortableApp(directory, 0), { syscall: 'rename' })
  assert.deepEqual(await readFiles(directory), INSTALLED)
})
