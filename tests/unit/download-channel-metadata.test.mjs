import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import vm from 'node:vm'
import test from 'node:test'

import { isVideoId } from '../../src/sharedUtils.js'
import { parseYtDlpPrintedField } from '../../src/ytDlpArguments.js'

const source = await readFile(new URL('../../src/main/ytDlpDownloads.js', import.meta.url), 'utf8')
const start = source.indexOf('  function handleStdoutLine(part, line)')
const end = source.indexOf('    const subtitleMatch', start)
const helperStart = source.indexOf('function isPathInsideFolders(')
const helper = source.slice(helperStart, source.indexOf('\n}\n', helperStart) + 2)
const liveConstants = ['LIVE_PREFIX', 'FFMPEG_PROGRESS_REGEX', 'STOP_UNANSWERED_MS', 'FFMPEG_PROGRESS_LINE_REGEX', 'PROGRESS_REGEX']
  .map(name => new RegExp(`^const ${name} = .+$`, 'm').exec(source)[0]).join('\n')

function createHandler(status, { isExternalMedia = false, payload = {}, files = new Map() } = {}) {
  return vm.runInNewContext(`${liveConstants}\n${helper}\n${source.slice(start, end)} }\n(line => handleStdoutLine({}, line))`, {
    status,
    metadataByVideoId: new Map(),
    downloadFolders: ['/downloads', '/tmp/opentubex-download-a'],
    // Each download prints its lines with a token of its own
    FINAL_METADATA_PREFIX: '__OPENTUBEX_METADATA_token__:',
    FINAL_PATH_PREFIX: '__OPENTUBEX_FILE_token__:',
    FINAL_SUBTITLES_PREFIX: '__OPENTUBEX_SUBTITLES_token__:',
    FINAL_CHAT_PREFIX: '__OPENTUBEX_CHAT_token__:',
    LIVE_LINE_PREFIX: '__OPENTUBEX_LIVE_token__:',
    PROCESSING_PREFIX: '__OPENTUBEX_PROCESSING__:',
    isVideoId,
    parseYtDlpPrintedField,
    isExternalMedia,
    payload,
    truncatesLongTitles: false,
    sendStatus() {},
    Buffer,
    isAbsolute,
    relative,
    resolve,
    sep,
    basename,
    dirname,
    join,
    // Files by path, with the time they last changed
    statSync: (path) => {
      if (!files.has(path)) throw new Error('ENOENT')
      return { ctimeMs: files.get(path) }
    },
    downloadStartedAt: 1_000_000,
  })
}

test('download metadata preserves each playlist file channel regardless of output order', () => {
  for (const metadataFirst of [false, true]) {
    const status = { videoId: '', files: [], destinations: [] }
    const handle = createHandler(status)
    const metadata = '__OPENTUBEX_METADATA_token__:"abcdefghijk"\t"Title"\t"thumbnail"\t"Channel"\t"UC-channel"'
    const file = '__OPENTUBEX_FILE_token__:"abcdefghijk"\t120\t1920\t1080\t"/downloads/video.mp4"'
    for (const line of metadataFirst ? [metadata, file] : [file, metadata]) handle(line)
    assert.equal(status.files[0].author, 'Channel')
    assert.equal(status.files[0].authorId, 'UC-channel')
    assert.equal(status.files[0].title, 'Title')
  }
})

test('download files outside the download folders are not recorded', () => {
  const status = { videoId: '', files: [], destinations: [] }
  const handle = createHandler(status)
  // custom `--print` arguments can imitate the file line for any path
  for (const path of ['/home/user/.ssh/id_ed25519', '/downloads/../etc/passwd', '/downloads', '/downloads-other/video.mp4']) {
    handle(`__OPENTUBEX_FILE_token__:"abcdefghijk"\t120\t1920\t1080\t"${path}"`)
  }
  assert.deepEqual(status.files, [])
  assert.deepEqual(status.destinations, [])
  handle('__OPENTUBEX_FILE_token__:"abcdefghijk"\t120\t1920\t1080\t"/downloads/Channel/video.mp4"')
  assert.deepEqual(status.destinations, ['/downloads/Channel/video.mp4'])
})

test('subtitle lines record the subtitle files this download left next to its media file', () => {
  const status = { videoId: '', files: [], destinations: [], subtitleFiles: [] }
  const handle = createHandler(status, {
    files: new Map([
      ['/downloads/Channel/video.en.vtt', 1_000_500],
      // An earlier download's file of the same name as one this download embedded,
      // which changed just before this download started
      ['/downloads/Channel/video.de.vtt', 999_000],
    ]),
  })
  const temporary = '/tmp/opentubex-download-a/Channel'
  handle(`__OPENTUBEX_SUBTITLES_token__:"/downloads/Channel/video.mp4"\t${JSON.stringify([
    `${temporary}/video.en.vtt`, `${temporary}/video.de.vtt`, `${temporary}/video.fr.vtt`, '..', 7,
  ])}`)
  assert.deepEqual(status.subtitleFiles, ['/downloads/Channel/video.en.vtt'])
  // custom `--print` arguments can imitate the line, but not for media outside the download folders
  handle('__OPENTUBEX_SUBTITLES_token__:"/home/user/.ssh/video.mp4"\t["/tmp/id_ed25519"]')
  handle('__OPENTUBEX_SUBTITLES_token__:"/downloads/Channel/video.mp4"\tNA')
  assert.deepEqual(status.subtitleFiles, ['/downloads/Channel/video.en.vtt'])
  assert.deepEqual(status.destinations, [])
})

test('file lines record only JSON fields, so an address cannot forge another file', () => {
  const status = { videoId: '', files: [], destinations: [] }
  const handle = createHandler(status, { isExternalMedia: true })
  // yt-dlp prints the ID of a media file from its address, where a line break
  // and tabs could otherwise start a file line of their own
  const id = 'a\n__OPENTUBEX_FILE_token__:evil\tNA\tNA\tNA\t/downloads/other.mp4'
  handle(`__OPENTUBEX_FILE_token__:${JSON.stringify(id)}\tNA\tNA\tNA\t"/downloads/a.mp3"`)
  handle('__OPENTUBEX_FILE_token__:evil\tNA\tNA\tNA\t/downloads/other.mp4')
  // yt-dlp's own lines, such as `[info] <ID>: Downloading 1 format(s)`, show the
  // ID unescaped, but the address can't know the download's token
  handle('__OPENTUBEX_FILE__:"evil"\tNA\tNA\tNA\t"/downloads/other.mp4"')
  handle('__OPENTUBEX_METADATA__:"a"\t"Forged"\tnull\tnull\tnull')
  assert.deepEqual(status.files.map(({ videoId, path }) => ({ videoId, path })), [{ videoId: id, path: '/downloads/a.mp3' }])
  assert.deepEqual(status.destinations, ['/downloads/a.mp3'])
})

test('downloads of other sites record their file and keep the title and image of the feed that started them', () => {
  const status = { videoId: '', title: 'Episode 12: A title', thumbnail: 'https://images.example.test/cover.jpg', files: [], destinations: [] }
  const handle = createHandler(status, { isExternalMedia: true, payload: { title: 'Episode 12: A title', thumbnail: 'https://images.example.test/cover.jpg' } })
  // yt-dlp names media files after their file and finds no image
  handle('__OPENTUBEX_METADATA_token__:"episode-12"\t"episode-12"\tnull\tnull\tnull')
  handle('__OPENTUBEX_FILE_token__:"episode-12"\t1800\tNA\tNA\t"/downloads/episode-12.mp3"')
  assert.equal(status.title, 'Episode 12: A title')
  assert.equal(status.thumbnail, 'https://images.example.test/cover.jpg')
  assert.deepEqual(status.files.map(({ videoId, path, duration }) => ({ videoId, path, duration })),
    [{ videoId: 'episode-12', path: '/downloads/episode-12.mp3', duration: 1800 }])

  // An episode without artwork in its feed takes the image yt-dlp finds
  const withoutArtwork = { videoId: '', title: 'Episode 13: A title', thumbnail: '', files: [], destinations: [] }
  createHandler(withoutArtwork, { isExternalMedia: true, payload: { title: 'Episode 13: A title', thumbnail: '' } })(
    '__OPENTUBEX_METADATA_token__:"episode-13"\t"episode-13"\t"https://images.example.test/episode-13.jpg"\tnull\tnull')
  assert.equal(withoutArtwork.title, 'Episode 13: A title')
  assert.equal(withoutArtwork.thumbnail, 'https://images.example.test/episode-13.jpg')
})
