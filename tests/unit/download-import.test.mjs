import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'

import { commonFolder, planDownloadImport } from '../../src/renderer/helpers/downloadImportPlan.js'
import { parseDownloaderExport } from '../../src/renderer/helpers/import/downloaders.js'
import { loadModule } from '../helpers/load-module.mjs'

const FOLDER = '/storage/emulated/0/Download/YTDLnis'

const ytdlnis = JSON.stringify({
  app: 'YTDLnis_backup',
  settings: [],
  cookies: [{ id: 1, content: 'secret' }],
  downloads: [
    { url: 'https://www.youtube.com/watch?v=aaaaaaaaaaa', title: 'First', author: 'Example', duration: '1:02:03', type: 'video', time: 1700000000, downloadPath: [`${FOLDER}/Video/First.mp4`, `${FOLDER}/Video/First.en.srt`], website: 'Youtube' },
    { url: 'https://media.example/clips/1', title: 'Clip', author: '', duration: '', type: 'audio', time: 1700000100, downloadPath: [`${FOLDER}/Audio/Clip.webm`], website: 'Example' },
    { url: 'https://media.example/gallery', title: 'Pictures', type: 'gallery', time: 1700000200, downloadPath: [`${FOLDER}/Gallery/1.jpg`] },
  ],
  errored: [{ url: 'https://youtu.be/aaaaaaaaaaa', title: 'First', type: 'video', downloadPath: FOLDER }],
  saved: [{ url: 'https://youtu.be/bbbbbbbbbbb', title: 'Later', type: 'audio', downloadPath: FOLDER }],
})

test('reads the backups of YTDLnis and the exports of Seal', () => {
  const { records, skipped } = parseDownloaderExport(ytdlnis)
  assert.equal(skipped, 1)
  assert.deepEqual(records.map(({ videoId, externalUrl, mode, duration, completedAt, paths }) => [videoId || externalUrl, mode, duration, completedAt, paths.length]), [
    ['bbbbbbbbbbb', 'audio', 0, null, 0],
    ['aaaaaaaaaaa', 'video', 0, null, 0],
    ['aaaaaaaaaaa', 'video', 3723, 1700000000000, 1],
    ['https://media.example/clips/1', 'audio', 0, 1700000100000, 1],
  ])
  assert.equal(commonFolder(records), 'Download/YTDLnis')

  const seal = parseDownloaderExport(JSON.stringify({
    templates: null,
    downloadHistory: [{ id: 1, videoTitle: 'Song', videoAuthor: 'Example', videoUrl: 'https://music.youtube.com/watch?v=ccccccccccc', thumbnailUrl: '', videoPath: '/storage/emulated/0/Download/Seal/Audio/Song.m4a', extractor: 'Youtube' }],
  }))
  assert.deepEqual(seal.records.map(({ videoId, title, author, mode }) => [videoId, title, author, mode]), [['ccccccccccc', 'Song', 'Example', 'audio']])
  assert.deepEqual(parseDownloaderExport('https://youtu.be/ddddddddddd\n\nhttps://media.example/2\n').records.map(record => record.videoId || record.externalUrl), ['ddddddddddd', 'https://media.example/2'])
  for (const other of ['', '{}', '[]', '{"templates":[]}', 'not an export']) assert.equal(parseDownloaderExport(other), null)
})

const entry = (videoId, path) => ({ videoId, externalUrl: '', title: videoId, author: '', mode: 'video', duration: 0, completedAt: null, paths: [path] })
const file = path => ({ path, size: 1, modified: 5 })

test('matches files in any copy of the folder, and never guesses between two of the same name', () => {
  const entries = [
    entry('aaaaaaaaaaa', '/storage/emulated/0/Download/Seal/Channel A/Intro.mp4'),
    entry('bbbbbbbbbbb', '/storage/emulated/0/Download/Seal/Channel B/Intro.mp4'),
    entry('ccccccccccc', '/storage/emulated/0/Download/Seal/Cafe\u0301.mp4'),
    entry('ddddddddddd', '/storage/emulated/0/Download/Seal/Same.mp4'),
    entry('eeeeeeeeeee', '/storage/emulated/0/Download/Seal/Outro.mp4'),
    entry('fffffffffff', '/storage/emulated/0/Download/Seal/Channel A/Outro.mp4'),
  ]
  const plan = planDownloadImport(entries, [
    file('Channel B\\Intro.mp4'), file('Channel A\\Intro.mp4'), file('Caf\u00E9.mp4'), file('x/Same.mp4'), file('y/Same.mp4'),
    file('Channel A\\Outro.mp4'), file('Outro.mp4'),
  ], {})
  assert.deepEqual(plan.downloads.map(({ videoId, files }) => [videoId, ...files]), [
    ['ddddddddddd'],
    ['aaaaaaaaaaa', 'Channel A\\Intro.mp4'],
    ['bbbbbbbbbbb', 'Channel B\\Intro.mp4'],
    ['ccccccccccc', 'Caf\u00E9.mp4'],
    ['eeeeeeeeeee', 'Outro.mp4'],
    ['fffffffffff', 'Channel A\\Outro.mp4'],
  ])
  assert.equal(plan.downloads[1].completedAt, 5)
})

test('gives a file to the entry it fits best, whatever the order of the entries', () => {
  const root = entry('aaaaaaaaaaa', '/storage/emulated/0/Download/Seal/Outro.mp4')
  const channelA = entry('bbbbbbbbbbb', '/storage/emulated/0/Download/Seal/Channel A/Outro.mp4')
  const channelB = entry('ccccccccccc', '/storage/emulated/0/Download/Seal/Channel B/Outro.mp4')
  const owners = (entries, files) => planDownloadImport(entries, files, {}).downloads
    .filter(({ files }) => files.length > 0).map(({ videoId, files }) => [videoId, ...files])
  for (const [entries, files, expected] of [
    [[channelA, root], ['Outro.mp4', 'Channel B\\Outro.mp4'], [['aaaaaaaaaaa', 'Outro.mp4']]],
    [[channelA, channelB], ['Channel B\\Outro.mp4'], [['ccccccccccc', 'Channel B\\Outro.mp4']]],
    [[channelA, channelB], ['Outro.mp4'], []],
    [[root, { ...root, videoId: 'ddddddddddd' }], ['Outro.mp4'], []],
  ]) {
    assert.deepEqual(owners(entries, files.map(path => file(path))), expected)
    assert.deepEqual(owners([...entries].reverse(), files.map(path => file(path))), expected)
  }
})

test('importing again adds nothing twice, and files found later replace the entries without one', () => {
  const { records } = parseDownloaderExport(ytdlnis)
  const list = (downloads, nextId) => Object.fromEntries(downloads.map(({ files, externalUrl, videoId, mode }, index) => [nextId + index, {
    id: nextId + index, imported: true, mode, videoId, status: files.length > 0 ? 'completed' : 'cancelled', files: files.map(path => ({ videoId, path: `content://documents/tree/x/document/${index}`, name: path.split('/').at(-1) })), retryPayload: externalUrl ? { externalUrl } : { videoId }
  }]))

  const withoutFolder = planDownloadImport(records, [], {})
  assert.deepEqual([withoutFolder.found, withoutFolder.missing], [0, 3])
  const listed = list(withoutFolder.downloads, 1)
  assert.deepEqual(planDownloadImport(records, [], listed).downloads, [])

  const files = [{ path: 'Video/First.mp4', size: 1, modified: 1 }, { path: 'Audio/Clip.webm', size: 1, modified: 1 }]
  const withFolder = planDownloadImport(records, files, listed)
  assert.deepEqual([withFolder.found, withFolder.missing, withFolder.listed], [2, 0, 2])
  assert.deepEqual(withFolder.replacedIds.map(id => listed[id].videoId || listed[id].retryPayload.externalUrl).sort(), ['aaaaaaaaaaa', 'https://media.example/clips/1'])

  // A download of the app itself stays, whatever its state
  const own = { 9: { id: 9, mode: 'video', videoId: 'aaaaaaaaaaa', status: 'cancelled', files: [], retryPayload: { videoId: 'aaaaaaaaaaa' } } }
  assert.deepEqual(planDownloadImport(records, files, own).replacedIds, [])

  const entry = (mode, ...paths) => ({ ...records[1], mode, paths })
  const file = path => ({ path, size: 1, modified: 1 })

  // Files that the folder didn't have at the first import
  const parts = [entry('video', '/a/Part 1.mp4', '/a/Part 2.mp4')]
  const firstPart = list(planDownloadImport(parts, [file('a/Part 1.mp4')], {}).downloads, 1)
  assert.deepEqual(planDownloadImport(parts, [file('a/Part 1.mp4')], firstPart).downloads, [])
  const bothParts = planDownloadImport(parts, [file('a/Part 1.mp4'), file('a/Part 2.mp4')], firstPart)
  assert.deepEqual([bothParts.downloads.map(download => download.files), bothParts.replacedIds], [[['a/Part 1.mp4', 'a/Part 2.mp4']], [1]])
  // An entry whose file isn't found again stays
  const others = [entry('video', '/a/Part 2.mp4', '/a/Part 3.mp4')]
  assert.deepEqual(planDownloadImport(others, [file('a/Part 2.mp4'), file('a/Part 3.mp4')], firstPart).replacedIds, [])
  const secondPart = planDownloadImport(parts, [file('a/Part 2.mp4')], firstPart)
  assert.deepEqual([secondPart.downloads.map(download => download.files), secondPart.replacedIds], [[['a/Part 2.mp4']], []])

  // A saved Twitch VOD keeps its chat, even while its file is missing
  const vod = { 5: { ...firstPart[1], id: 5, availability: 'missing', chatFile: 'chat.json' } }
  assert.deepEqual(planDownloadImport(parts, [file('a/Part 1.mp4')], vod).replacedIds, [])

  // The video and the audio of the same media are separate downloads
  const formats = [entry('video', '/a/Video.mp4'), entry('audio', '/a/Audio.m4a')]
  const bothFormats = planDownloadImport(formats, [], {})
  assert.equal(bothFormats.missing, 2)
  assert.deepEqual(planDownloadImport(formats, [file('a/Audio.m4a')], list(bothFormats.downloads, 1)).replacedIds, [2])
})

test('imports from the folder picked last, even when the search of an earlier one ends later', async () => {
  const picks = ['/slow', '/fast']
  const slowSearch = Promise.withResolvers()
  const { handleChooseImportedDownloadsFolder, handleImportDownloads } = await loadModule('src/main/importedDownloads.js', {
    app: { getPath: () => '/' },
    BrowserWindow: { fromWebContents: () => null },
    dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [picks.shift()] }) },
    opendir: async folder => {
      if (folder === '/slow') await slowSearch.promise
      return [{ name: 'Clip.mp4', isDirectory: () => false, isFile: () => true }]
    },
    stat: async () => ({ size: 1, mtimeMs: 1 }),
    addImportedDownloads: async downloads => downloads.map(download => download.paths),
  })
  const event = { sender: {} }
  const slow = handleChooseImportedDownloadsFolder(event, ['Clip.mp4'])
  await handleChooseImportedDownloadsFolder(event, ['Clip.mp4'])
  slowSearch.resolve()
  await slow
  assert.deepEqual(await handleImportDownloads(event, [{ files: ['Clip.mp4'] }], []), [[join('/fast', 'Clip.mp4')]])
})
