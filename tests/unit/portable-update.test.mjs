import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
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
    if (entry.isFile() && !name.startsWith('OpenTubeX-update')) files[name] = await readFile(path.join(directory, name), 'utf8')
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

  await assert.rejects(replacePortableApp(directory, 0))
  assert.deepEqual(await readFiles(directory), INSTALLED)
})
