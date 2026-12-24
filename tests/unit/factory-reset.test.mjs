import assert from 'node:assert/strict'
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { desktopDatastorePaths } from '../../src/datastores/sqliteNode.js'
import { finishFactoryReset, scheduleFactoryReset } from '../../src/main/factoryReset.js'

async function createFolders(t) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'opentubex-factory-reset-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  const profile = path.join(root, 'profile')
  const outside = path.join(root, 'outside')
  await Promise.all([profile, outside].map(folder => mkdir(folder)))
  return { root, profile, outside }
}

test('a factory reset empties the profile folder at the next start only', async t => {
  const { profile } = await createFolders(t)
  await writeFile(path.join(profile, 'settings.sqlite'), 'settings')
  await mkdir(path.join(profile, 'Local Storage', 'leveldb'), { recursive: true })
  await writeFile(path.join(profile, 'Local Storage', 'leveldb', 'CURRENT'), 'data')
  // This instance holds the profile while the reset runs.
  await writeFile(path.join(profile, 'lockfile'), '')

  finishFactoryReset(profile)
  assert.deepEqual((await readdir(profile)).sort(), ['Local Storage', 'lockfile', 'settings.sqlite'])

  await scheduleFactoryReset(profile, [])
  assert.equal(await readFile(path.join(profile, 'settings.sqlite'), 'utf8'), 'settings')
  assert.deepEqual(finishFactoryReset(profile), [])
  assert.deepEqual(await readdir(profile), ['lockfile'])

  // Data saved since stays at later starts.
  await writeFile(path.join(profile, 'settings.sqlite'), 'new settings')
  finishFactoryReset(profile)
  assert.deepEqual((await readdir(profile)).sort(), ['lockfile', 'settings.sqlite'])
})

test('a factory reset keeps the files that the user saved in the profile folder', async t => {
  const { root, profile, outside } = await createFolders(t)
  const linkedProfile = path.join(root, 'linked-profile')
  await symlink(profile, linkedProfile, 'junction')
  await mkdir(path.join(profile, 'Videos', 'Channel'), { recursive: true })
  const video = path.join(profile, 'Videos', 'Channel', 'video.mp4')
  await writeFile(video, 'video')
  await writeFile(path.join(profile, 'song.m4a'), 'song')
  await writeFile(path.join(profile, 'history.sqlite'), 'history')
  await writeFile(path.join(outside, 'other.mp4'), 'other')
  // Folders for screenshots and backups can be the profile folder itself.
  const saved = ['app-icon-example.png', 'opentubex-scheduled-backup.zip', 'screenshot.jxl', 'screenshot.png']
  const icons = ['app-icon.png', 'app-icon-0123456789abcdef.png', 'tray-icon.png', 'tray-iconTemplate.png']
  for (const name of [...saved, ...icons]) {
    await writeFile(path.join(profile, name), name)
  }

  // Pickers can return the path behind a link to the profile folder.
  await scheduleFactoryReset(linkedProfile, [
    video, path.join(linkedProfile, 'song.m4a'), path.join(outside, 'other.mp4'), profile, root, '', undefined, path.join(profile, 'gone.mp4')
  ])
  finishFactoryReset(linkedProfile)

  assert.deepEqual((await readdir(profile)).sort(), ['Videos', ...saved, 'song.m4a'].sort())
  assert.equal(await readFile(video, 'utf8'), 'video')
  assert.deepEqual(await readdir(outside), ['other.mp4'])
})

test('a factory reset empties a library that a link moved to another drive, and keeps using it', { skip: process.platform === 'win32' }, async t => {
  const { profile, outside } = await createFolders(t)
  for (const name of ['history.db', 'history.db~', 'history.db.retired', 'history.sqlite', 'history.sqlite-wal', 'photo.jpg']) {
    await writeFile(path.join(outside, name), name)
  }
  await symlink(path.join(outside, 'history.db'), path.join(profile, 'history.db'))
  // The app resolves the library's place before the reset runs.
  const { filename } = desktopDatastorePaths(profile, 'history')

  await scheduleFactoryReset(profile, [])
  finishFactoryReset(profile)

  assert.deepEqual(await readdir(outside), ['photo.jpg'])
  // Later starts find the data of the first one after the reset.
  assert.equal(desktopDatastorePaths(profile, 'history').filename, filename)
})

test('a factory reset reports what it could not delete, and does not run again', { skip: process.platform === 'win32' || process.getuid() === 0 }, async t => {
  const { profile } = await createFolders(t)
  const locked = path.join(profile, 'locked')
  await mkdir(locked)
  await writeFile(path.join(locked, 'file'), 'data')
  await writeFile(path.join(profile, 'settings.sqlite'), 'settings')
  await chmod(locked, 0o500)

  await scheduleFactoryReset(profile, [])
  const undeletedPaths = finishFactoryReset(profile)
  await chmod(locked, 0o700)
  assert.deepEqual(undeletedPaths, [locked])
  assert.deepEqual(await readdir(profile), ['locked'])

  await writeFile(path.join(profile, 'settings.sqlite'), 'new settings')
  assert.deepEqual(finishFactoryReset(profile), [])
  assert.deepEqual((await readdir(profile)).sort(), ['locked', 'settings.sqlite'])
})

test('a factory reset whose request cannot be deleted does not run again', { skip: process.platform === 'win32' || process.getuid() === 0 }, async t => {
  const { profile } = await createFolders(t)
  await scheduleFactoryReset(profile, [])
  // Files in a read-only folder can change, but not go.
  await chmod(profile, 0o500)
  const undeletedPaths = finishFactoryReset(profile)
  await chmod(profile, 0o700)
  assert.equal(undeletedPaths.length, 1)

  await writeFile(path.join(profile, 'settings.sqlite'), 'new settings')
  assert.deepEqual(finishFactoryReset(profile), [])
  assert.deepEqual(await readdir(profile), ['settings.sqlite'])
})
