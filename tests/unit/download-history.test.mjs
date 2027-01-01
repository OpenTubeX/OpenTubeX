import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readFile, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { appEvent, loadDownloads } from '../helpers/yt-dlp-downloads.mjs'

const userData = await mkdtemp(join(tmpdir(), 'opentubex-download-history-'))
test.after(() => rm(userData, { recursive: true, force: true }))

const lockedFile = join(userData, 'locked.mp4')
const trashableFile = join(userData, 'trashable.mp4')
const permanentFile = join(userData, 'permanent.mp4')
const permanentSubtitles = join(userData, 'permanent.en.vtt')
await writeFile(lockedFile, '')
await writeFile(trashableFile, '')
await writeFile(permanentFile, '')
await writeFile(permanentSubtitles, '')

const oldCompletedRecords = Array.from({ length: 200 }, (_, index) => ({
  id: index + 1, title: `Completed ${index + 1}`, status: 'completed', destination: join(userData, `${index + 1}.mp4`),
}))
const failedRecords = Array.from({ length: 202 }, (_, index) => ({
  id: index + 201, title: `Failed ${index + 201}`, status: 'failed',
}))
const multiFileRecord = {
  id: 403, title: 'Two files', status: 'completed', destinations: [trashableFile, lockedFile],
}
const permanentRecord = {
  id: 404, title: 'Delete permanently', status: 'completed', destinations: [permanentFile], subtitleFiles: [permanentSubtitles],
}
// A folder took the path of a subtitle file the download saved
const replacedVideo = join(userData, 'replaced.mp4')
const replacedSubtitles = join(userData, 'replaced.en.vtt')
await writeFile(replacedVideo, '')
await mkdir(replacedSubtitles)
await writeFile(join(replacedSubtitles, 'unrelated.txt'), '')
// and a link to a file outside the download took the media file's path
const linkedVideo = join(userData, 'linked.mp4')
const linkTarget = join(userData, 'link-target.mp4')
await writeFile(linkTarget, '')
await symlink(linkTarget, linkedVideo)
const replacedRecord = {
  id: 405, title: 'Replaced files', status: 'completed', destinations: [replacedVideo, linkedVideo], subtitleFiles: [replacedSubtitles],
}
await writeFile(join(userData, 'downloads.json'), JSON.stringify([...oldCompletedRecords, ...failedRecords, multiFileRecord, permanentRecord, replacedRecord]))

const broadcasts = []
const trashedPaths = []
/** Holds the list's file checks while set, and reports when the first one starts */
let statGate = null
// Each test checks only the broadcasts its own changes send.
test.beforeEach(() => { broadcasts.length = 0 })
const { downloads } = await loadDownloads(userData, {
  stand: {
    sendToAppWindows: (...args) => broadcasts.push(args),
    shell: {
      trashItem: async (path) => {
        trashedPaths.push(path)
        if (path === lockedFile) throw new Error('EBUSY: resource busy or locked')
        await unlink(path)
      },
    },
    stat: async (...args) => {
      if (statGate) {
        statGate.started()
        await statGate.released
      }
      return stat(...args)
    },
  },
})

test('keeps a download whose files could not all be moved to the trash', async () => {
  assert.deepEqual(await downloads.handleYtDlpRemoveDownloads(appEvent, [403]), [])

  assert.equal(existsSync(trashableFile), false)
  assert.equal(existsSync(lockedFile), true)
  // Listing by ID checks only that download, and skips the ones that are gone
  const listed = await downloads.handleYtDlpListDownloads(appEvent, [403, 999999])
  assert.deepEqual(listed.map(record => [record.id, record.availability]), [[403, 'partial']])
  assert.deepEqual(broadcasts, [])
})

test('deletes a download permanently without moving it to the trash', async () => {
  trashedPaths.length = 0
  assert.deepEqual(await downloads.handleYtDlpRemoveDownloads(appEvent, [404], true), [404])

  assert.deepEqual(trashedPaths, [])
  assert.equal(existsSync(permanentFile), false)
  assert.equal(existsSync(permanentSubtitles), false)
  assert.deepEqual(broadcasts.map(([, ids]) => ids), [[404]])
})

test('moves files and links to the trash, but not a folder at a recorded path', async () => {
  trashedPaths.length = 0
  assert.deepEqual(await downloads.handleYtDlpRemoveDownloads(appEvent, [405]), [405])

  assert.deepEqual(trashedPaths, [replacedVideo, linkedVideo])
  assert.equal(existsSync(linkTarget), true)
  assert.equal(existsSync(join(replacedSubtitles, 'unrelated.txt')), true)
})

test('a Twitch VOD the user added stays on the disk, and its chat is served by the download alone', async () => {
  const path = join(userData, 'stream.mp4')
  const chatFile = join(userData, 'stream.json')
  await writeFile(path, 'video')
  await writeFile(chatFile, '{}')
  assert.deepEqual(await downloads.addLocalTwitchVod({ path, chatFile }, { videoId: '../1' }), { error: 'invalid-media-url' })

  const vod = { videoId: '123', title: 'A stream', author: 'Streamer', duration: 30, width: 0, startTime: '0:10:00', endTime: 'never' }
  const { id } = await downloads.addLocalTwitchVod({ path, chatFile }, vod)
  // Adding the file again keeps one entry
  assert.equal((await downloads.addLocalTwitchVod({ path, chatFile }, vod)).id, id)
  const record = (await downloads.handleYtDlpListDownloads(appEvent)).find(record => record.id === id)
  assert.deepEqual([record.status, record.availability, record.imported, record.chatFile], ['completed', 'available', true, chatFile])
  assert.deepEqual([record.retryPayload.externalUrl, record.retryPayload.startTime, record.retryPayload.endTime], ['https://www.twitch.tv/videos/123', '0:10:00', ''])
  assert.deepEqual(record.files, [{ videoId: '123', path, title: 'A stream', author: 'Streamer', duration: 30, available: true }])
  assert.equal((await downloads.getYtDlpDownloadFile(id, '123', path))?.path, path)
  assert.equal(await downloads.getYtDlpDownloadChatFile(id), chatFile)
  assert.equal(await downloads.getYtDlpDownloadChatFile(403), null)

  assert.deepEqual(await downloads.handleYtDlpRemoveDownloads(appEvent, [id], true), [])
  await downloads.handleYtDlpClearDownloads(appEvent, [id])
  assert.equal(existsSync(path) && existsSync(chatFile), true)
})

test('lists the downloads of another app, keeps their files, and saves all entries without one', async () => {
  const path = join(userData, 'from-seal.m4a')
  await writeFile(path, 'audio')
  const unfinished = Array.from({ length: 250 }, (_, index) => ({ videoId: '', externalUrl: `https://media.example/${index}`, title: `Saved ${index}`, mode: 'video', paths: [] }))
  const { ids } = await downloads.addImportedDownloads([
    { videoId: 'aaaaaaaaaaa', title: 'A song', author: 'Example', mode: 'audio', duration: 61, completedAt: 1700000000000, paths: [path] },
    { videoId: '../1', externalUrl: 'file:///etc/passwd', title: 'Invalid', mode: 'video', paths: [] },
    ...unfinished,
  ], [])
  assert.equal(ids.length, 251)
  const [song, saved] = await downloads.handleYtDlpListDownloads(appEvent, ids.slice(0, 2))
  assert.deepEqual([song.status, song.availability, song.completedAt, song.sizeBytes], ['completed', 'available', 1700000000000, 5])
  assert.deepEqual(song.files, [{ videoId: 'aaaaaaaaaaa', path, title: 'A song', author: 'Example', duration: 61, available: true }])
  assert.equal((await downloads.getYtDlpDownloadFile(ids[0], 'aaaaaaaaaaa'))?.path, path)
  assert.deepEqual([saved.status, saved.retryPayload.externalUrl, saved.destinations], ['cancelled', 'https://media.example/0', []])

  await downloads.flushYtDlpDownloadRecords()
  const stored = JSON.parse(await readFile(join(userData, 'downloads.json'), 'utf8'))
  assert.equal(stored.filter(record => record.imported).length, 251)

  // An import whose list can't be saved changes nothing, and the next try replaces the entry
  const found = [{ videoId: '', externalUrl: 'https://media.example/0', title: 'Saved 0', mode: 'video', paths: [path] }]
  const listed = async () => (await downloads.handleYtDlpListDownloads(appEvent)).filter(record => record.imported).map(record => record.id).sort((a, b) => a - b)
  if (process.platform !== 'win32' && process.getuid() !== 0) {
    await chmod(userData, 0o500)
    try {
      await assert.rejects(downloads.addImportedDownloads(found, [ids[1]]))
    } finally {
      await chmod(userData, 0o700)
    }
    assert.deepEqual(await listed(), ids)
  }
  const replacement = await downloads.addImportedDownloads(found, [ids[1]])
  assert.deepEqual(await listed(), [...ids.toSpliced(1, 1), ...replacement.ids])

  assert.deepEqual(await downloads.handleYtDlpRemoveDownloads(appEvent, [ids[0]], true), [])
  await downloads.handleYtDlpClearDownloads(appEvent, [...ids, ...replacement.ids])
  assert.equal(existsSync(path), true)
})

test('trims only the oldest failed, canceled, and skipped records from the saved history', async () => {
  await downloads.handleYtDlpClearDownloads(appEvent, [402])
  await downloads.flushYtDlpDownloadRecords()

  const saved = JSON.parse(await readFile(join(userData, 'downloads.json'), 'utf8'))
  assert.deepEqual(
    saved.filter(record => record.status === 'completed').map(record => record.id),
    [...oldCompletedRecords.map(record => record.id), 403]
  )
  // Recent failures stay retryable however many downloads completed
  assert.deepEqual(
    saved.filter(record => record.status === 'failed').map(record => record.id),
    failedRecords.slice(1, -1).map(record => record.id)
  )
})

test('a download cleared while the list checks its files does not come back', async () => {
  let started
  let release
  const checking = new Promise(resolve => { started = resolve })
  statGate = { started, released: new Promise(resolve => { release = resolve }) }
  try {
    const listed = downloads.handleYtDlpListDownloads(appEvent)
    await checking
    assert.equal(await downloads.handleYtDlpClearDownloads(appEvent, [1]), true)
    release()
    const records = await listed
    assert.ok(records.some(record => record.id === 2))
    assert.equal(records.some(record => record.id === 1), false)
  } finally {
    release()
    statGate = null
  }
})

test('downloads only save to other folders that the user picked', async () => {
  const folder = await mkdtemp(join(userData, 'template-'))
  const { downloads, start } = await loadDownloads(userData, { settings: { ytDlpTemplateDownloadFolders: [folder] } })
  const refused = await downloads.handleYtDlpDownload(appEvent, { videoId: 'aaaaaaaaaaa', mode: 'video', folder: join(folder, '..') })
  assert.deepEqual(refused, { error: 'download-folder-unavailable' })

  const { child, status } = await start({ folder })
  assert.equal(child.args[child.args.indexOf('--paths') + 1], folder)
  const saved = join(folder, 'video.mp4')
  await writeFile(saved, '')
  child.print(`__OPENTUBEX_FILE__:"aaaaaaaaaaa"\t1\t1\t1\t${JSON.stringify(saved)}`)
  child.close()
  assert.deepEqual([status.status, status.destinations], ['completed', [saved]])
  await downloads.flushYtDlpDownloadRecords()
})

test('an import that waits or fails keeps what else changed the list meanwhile', async () => {
  let failNextWrite = false
  let onWrite = () => {}
  const { downloads } = await loadDownloads(userData, {
    stand: {
      readJsonState: async () => [],
      writeFileAtomic: async () => {
        const fails = failNextWrite
        failNextWrite = false
        onWrite()
        await new Promise(resolve => setTimeout(resolve, 20))
        if (fails) throw new Error('The disk is full')
      },
    }
  })
  /** Runs an operation while the list of a failing import is written */
  const duringFailingImport = async (items, replacedIds, operation) => {
    const writing = new Promise(resolve => { onWrite = resolve })
    failNextWrite = true
    const failing = assert.rejects(downloads.addImportedDownloads(items, replacedIds), /The disk is full/)
    await writing
    const [result] = await Promise.all([operation(), failing])
    return result
  }
  const listedIds = async () => (await downloads.handleYtDlpListDownloads(appEvent)).map(record => record.id)
  const imported = name => ({ videoId: '', externalUrl: `https://media.example/${name}`, title: name, mode: 'video', paths: [join(userData, `${name}.mp4`)] })
  const addVod = name => downloads.addLocalTwitchVod(
    { path: join(userData, `${name}.mp4`), chatFile: join(userData, `${name}.json`) }, { videoId: '123', title: name }
  )
  const clip = [imported('clip')]

  // Another import replaces the same entry
  const first = await downloads.addImportedDownloads(clip, [])
  const second = await duringFailingImport(clip, first.ids, () => downloads.addImportedDownloads(clip, first.ids))
  assert.deepEqual(await listedIds(), second.ids)

  // The user clears the entry that the import replaces
  assert.equal(await duringFailingImport(clip, second.ids, () => downloads.handleYtDlpClearDownloads(appEvent, second.ids)), true)
  assert.deepEqual(await listedIds(), [])

  // The user adds the same file with a chat
  const vod = await duringFailingImport(clip, [], () => addVod('clip'))
  assert.deepEqual(await listedIds(), [vod.id])

  // The entry to replace gets a chat while the import waits
  const other = [imported('other')]
  const plain = await downloads.addImportedDownloads(other, [])
  const [, withChat, waiting] = await Promise.all([
    downloads.addImportedDownloads([], []), addVod('other'), downloads.addImportedDownloads(other, plain.ids),
  ])
  assert.deepEqual(await listedIds(), [vod.id, withChat.id, ...waiting.ids])
})
