import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import * as fsPromises from 'node:fs/promises'
import { mkdir, mkdtemp, readFile, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { importWithStubs, sourceUrl } from '../helpers/module-stubs.mjs'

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
const [downloads] = await importWithStubs([sourceUrl('src/main/ytDlpDownloads.js')], {
  electron: {
    app: { getPath: () => userData },
    powerMonitor: {},
    shell: {
      trashItem: async (path) => {
        trashedPaths.push(path)
        if (path === lockedFile) throw new Error('EBUSY: resource busy or locked')
        await unlink(path)
      },
    },
  },
  'node:fs/promises': {
    ...fsPromises,
    stat: async (...args) => {
      if (statGate) {
        statGate.started()
        await statGate.released
      }
      return fsPromises.stat(...args)
    },
  },
  [sourceUrl('src/datastores/handlers/base.js')]: { settings: { _findOne: async () => null } },
  [sourceUrl('src/main/utils.js')]: { isOpenTubeXUrl: () => true },
  [sourceUrl('src/main/ipc.js')]: { isTrustedSender: () => true, sendToAppWindows: (...args) => broadcasts.push(args) },
  [sourceUrl('src/main/trashPlatform.js')]: { shouldUseGioTrash: () => false },
  [sourceUrl('src/main/ytDlpBinaries.js')]: {},
  [sourceUrl('src/main/ytDlpPlayback.js')]: {},
  [sourceUrl('src/main/ytDlpAutomaticDownloads.js')]: {},
}, {
  [sourceUrl('src/main/ytDlpBinaries.js')]: [
    'downloadManagedFfmpeg', 'downloadManagedYtDlp', 'prependPluginArguments', 'prependJsRuntimeArgument', 'pushProxyArgument',
    'resolveExecutable', 'resolveFfprobeExecutable', 'ytDlpEnvironment',
  ],
  [sourceUrl('src/main/ytDlpPlayback.js')]: ['pushYtDlpPlaybackAuthenticationArguments'],
  [sourceUrl('src/main/ytDlpAutomaticDownloads.js')]: ['authorizeAutomaticDownload', 'showAutomaticDownloadNotification'],
})

const event = { senderFrame: { url: 'app://bundle/index.html' }, sender: { isFocused: () => true } }

test('keeps a download whose files could not all be moved to the trash', async () => {
  assert.equal(await downloads.handleYtDlpRemoveDownload(event, 403), false)

  assert.equal(existsSync(trashableFile), false)
  assert.equal(existsSync(lockedFile), true)
  // Listing by ID checks only that download, and skips the ones that are gone
  const listed = await downloads.handleYtDlpListDownloads(event, [403, 999999])
  assert.deepEqual(listed.map(record => [record.id, record.availability]), [[403, 'partial']])
  assert.deepEqual(broadcasts, [])
})

test('deletes a download permanently without moving it to the trash', async () => {
  trashedPaths.length = 0
  assert.equal(await downloads.handleYtDlpRemoveDownload(event, 404, true), true)

  assert.deepEqual(trashedPaths, [])
  assert.equal(existsSync(permanentFile), false)
  assert.equal(existsSync(permanentSubtitles), false)
  assert.deepEqual(broadcasts.map(([, ids]) => ids), [[404]])
})

test('moves files and links to the trash, but not a folder at a recorded path', async () => {
  trashedPaths.length = 0
  assert.equal(await downloads.handleYtDlpRemoveDownload(event, 405), true)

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
  const record = (await downloads.handleYtDlpListDownloads(event)).find(record => record.id === id)
  assert.deepEqual([record.status, record.availability, record.imported, record.chatFile], ['completed', 'available', true, chatFile])
  assert.deepEqual([record.retryPayload.externalUrl, record.retryPayload.startTime, record.retryPayload.endTime], ['https://www.twitch.tv/videos/123', '0:10:00', ''])
  assert.deepEqual(record.files, [{ videoId: '123', path, title: 'A stream', author: 'Streamer', duration: 30, available: true }])
  assert.equal((await downloads.getYtDlpDownloadFile(id, '123', path))?.path, path)
  assert.equal(await downloads.getYtDlpDownloadChatFile(id), chatFile)
  assert.equal(await downloads.getYtDlpDownloadChatFile(403), null)

  assert.equal(await downloads.handleYtDlpRemoveDownload(event, id, true), false)
  await downloads.handleYtDlpClearDownloads(event, [id])
  assert.equal(existsSync(path) && existsSync(chatFile), true)
})

test('trims only the oldest failed, canceled, and skipped records from the saved history', async () => {
  await downloads.handleYtDlpClearDownloads(event, [402])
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
    const listed = downloads.handleYtDlpListDownloads(event)
    await checking
    assert.equal(await downloads.handleYtDlpClearDownloads(event, [1]), true)
    release()
    const records = await listed
    assert.ok(records.some(record => record.id === 2))
    assert.equal(records.some(record => record.id === 1), false)
  } finally {
    release()
    statGate = null
  }
})
