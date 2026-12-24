import assert from 'node:assert/strict'
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { desktopDatastorePaths } from '../../src/datastores/sqliteNode.js'
import { cancelFactoryReset, finishFactoryReset, scheduleFactoryReset } from '../../src/main/factoryReset.js'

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
  const files = {
    kept: [
      // Listed by the app, as the type of these files doesn't tell
      'Audio/Channel/song.custom', 'notes.custom',
      // In a folder that was chosen earlier, and in the profile folder itself
      'Earlier/Channel/video.mp4', 'app-icon-example.png', 'Subtitles/video.ass', 'opentubex-scheduled-backup.zip', 'screenshot.jxl', 'video.lrc', 'video.webm'
    ],
    deleted: [
      'Cache/data_0', 'history.sqlite', 'unlisted.custom', 'tab-previews/1.jpg', 'yt-dlp/ffmpeg.zip',
      'app-icon.png', 'app-icon-0123456789abcdef.png', 'tray-icon.png', 'tray-iconTemplate.png'
    ]
  }
  for (const file of Object.values(files).flat()) {
    await mkdir(path.dirname(path.join(profile, file)), { recursive: true })
    await writeFile(path.join(profile, file), file)
  }
  await writeFile(path.join(outside, 'other.mp4'), 'other')

  // Pickers can return the path behind a link to the profile folder.
  await scheduleFactoryReset(linkedProfile, [
    path.join(profile, 'Audio'), path.join(linkedProfile, 'notes.custom'), path.join(outside, 'other.mp4'),
    profile, root, '', undefined, path.join(profile, 'gone.mp4')
  ])
  assert.deepEqual(finishFactoryReset(linkedProfile), [])

  const left = (await readdir(profile, { recursive: true, withFileTypes: true })).filter(entry => entry.isFile())
    .map(entry => path.relative(profile, path.join(entry.parentPath, entry.name)).replaceAll(path.sep, '/'))
  assert.deepEqual(left.sort(), files.kept.sort())
  assert.deepEqual(await readdir(outside), ['other.mp4'])
})

test('a canceled factory reset deletes nothing', async t => {
  const { profile } = await createFolders(t)
  await writeFile(path.join(profile, 'settings.sqlite'), 'settings')
  await scheduleFactoryReset(profile, [])
  await cancelFactoryReset(profile)
  assert.deepEqual(finishFactoryReset(profile), [])
  assert.deepEqual(await readdir(profile), ['settings.sqlite'])
})

test('a factory reset empties a library that a link moved to another drive, and keeps using it', { skip: process.platform === 'win32' }, async t => {
  const { profile, outside } = await createFolders(t)
  for (const name of ['history.db', 'history.db~', 'history.db.retired', 'history.sqlite', 'history.sqlite-wal', 'photo.jpg']) {
    await writeFile(path.join(outside, name), name)
  }
  await symlink(path.join(outside, 'history.db'), path.join(profile, 'history.db'))
  // Links that the app did not make point to the user's own files.
  await mkdir(path.join(outside, 'folder'))
  await writeFile(path.join(outside, 'folder', 'file'), 'file')
  await writeFile(path.join(outside, 'contacts.db'), 'contacts')
  await symlink(path.join(outside, 'folder'), path.join(profile, 'folder.db'))
  await symlink(path.join(outside, 'contacts.db'), path.join(profile, 'contacts.db'))
  // The app resolves the library's place before the reset runs.
  const { filename } = desktopDatastorePaths(profile, 'history')

  await scheduleFactoryReset(profile, [])
  finishFactoryReset(profile)

  assert.deepEqual((await readdir(outside)).sort(), ['contacts.db', 'folder', 'photo.jpg'])
  assert.deepEqual(await readdir(path.join(outside, 'folder')), ['file'])
  assert.deepEqual(await readdir(profile), ['history.db'])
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

  // The previous run can report folders outside the profile folder.
  const partialFolder = path.join(profile, '..', 'partial')
  await scheduleFactoryReset(profile, [], [partialFolder])
  const undeletedPaths = finishFactoryReset(profile)
  await chmod(locked, 0o700)
  assert.deepEqual(undeletedPaths, [partialFolder, locked])
  assert.deepEqual(await readdir(profile), ['locked'])

  await writeFile(path.join(profile, 'settings.sqlite'), 'new settings')
  assert.deepEqual(finishFactoryReset(profile), [])
  assert.deepEqual((await readdir(profile)).sort(), ['locked', 'settings.sqlite'])
})

test('a canceled factory reset whose request cannot be deleted deletes nothing', { skip: process.platform === 'win32' || process.getuid() === 0 }, async t => {
  const { profile } = await createFolders(t)
  await writeFile(path.join(profile, 'settings.sqlite'), 'settings')
  await scheduleFactoryReset(profile, [])
  // Files in a read-only folder can change, but not go.
  await chmod(profile, 0o500)
  await cancelFactoryReset(profile).finally(() => chmod(profile, 0o700))
  assert.deepEqual(finishFactoryReset(profile), [])
  assert.deepEqual(await readdir(profile), ['settings.sqlite'])
})

test('a factory reset whose request cannot be deleted does not run again', { skip: process.platform === 'win32' || process.getuid() === 0 }, async t => {
  const { profile } = await createFolders(t)
  await scheduleFactoryReset(profile, [])
  await chmod(profile, 0o500)
  const undeletedPaths = finishFactoryReset(profile)
  await chmod(profile, 0o700)
  assert.equal(undeletedPaths.length, 1)

  await writeFile(path.join(profile, 'settings.sqlite'), 'new settings')
  assert.deepEqual(finishFactoryReset(profile), [])
  assert.deepEqual(await readdir(profile), ['settings.sqlite'])
})
