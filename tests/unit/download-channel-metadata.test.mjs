import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { loadDownloads } from '../helpers/yt-dlp-downloads.mjs'

const folder = await mkdtemp(join(tmpdir(), 'opentubex-download-metadata-'))
// Files by path, with the time they last changed
const files = new Map()
const { downloads, start } = await loadDownloads(folder, {
  stand: {
    statSync: path => {
      if (!files.has(path)) throw new Error('ENOENT')
      return { ctimeMs: files.get(path) }
    },
  },
})
test.after(async () => {
  await downloads.flushYtDlpDownloadRecords()
  await rm(folder, { recursive: true, force: true })
})

const inFolder = (...names) => join(folder, ...names)
const fileLine = (id, path, details = '120\t1920\t1080') => `__OPENTUBEX_FILE__:${JSON.stringify(id)}\t${details}\t${JSON.stringify(path)}`

/** Starts a download, which ends with the test. */
async function startDownload(t, payload) {
  const { child, status } = await start(payload)
  t.after(() => child.close())
  return { child, status }
}

const episode = payload => ({ videoId: undefined, externalUrl: 'https://media.example.test/episode.mp3', mode: 'audio', ...payload })

test('download metadata preserves each playlist file channel regardless of output order', async t => {
  for (const metadataFirst of [false, true]) {
    const { child, status } = await startDownload(t)
    const metadata = '__OPENTUBEX_METADATA__:"abcdefghijk"\t"Title"\t"thumbnail"\t"Channel"\t"UC-channel"'
    const file = fileLine('abcdefghijk', inFolder('video.mp4'))
    for (const line of metadataFirst ? [metadata, file] : [file, metadata]) child.print(line)
    assert.equal(status.files[0].author, 'Channel')
    assert.equal(status.files[0].authorId, 'UC-channel')
    assert.equal(status.files[0].title, 'Title')
  }
})

test('the file of a chapter is named after the chapter, not the whole video', async t => {
  const { child, status } = await startDownload(t, { title: 'Title - Intro', startTime: '0:00:00', endTime: '0:01:00', chapter: { number: 1, title: 'Intro' } })
  child.print('__OPENTUBEX_METADATA__:"aaaaaaaaaaa"\t"Title"\t"thumbnail"\t"Channel"\t"UC-channel"')
  child.print(fileLine('aaaaaaaaaaa', inFolder('video.mp4')))
  assert.equal(status.title, 'Title - Intro')
  assert.equal(status.files[0].title, 'Title - Intro')
})

test('download files outside the download folders are not recorded', async t => {
  const { child, status } = await startDownload(t)
  // custom `--print` arguments can imitate the file line for any path
  for (const path of ['/home/user/.ssh/id_ed25519', `${folder}/../etc/passwd`, folder, `${folder}-other/video.mp4`]) {
    child.print(fileLine('abcdefghijk', path))
  }
  assert.deepEqual(status.files, [])
  assert.deepEqual(status.destinations, [])
  child.print(fileLine('abcdefghijk', inFolder('Channel', 'video.mp4')))
  assert.deepEqual(status.destinations, [inFolder('Channel', 'video.mp4')])
})

test('subtitle lines record the subtitle files this download left next to its media file', async t => {
  const { child, status } = await startDownload(t)
  files.set(inFolder('Channel', 'video.en.vtt'), Date.now())
  // An earlier download's file of the same name as one this download embedded,
  // which changed just before this download started
  files.set(inFolder('Channel', 'video.de.vtt'), Date.now() - 60_000)
  const temporary = join(status.temporaryFolder, 'Channel')
  const media = JSON.stringify(inFolder('Channel', 'video.mp4'))
  child.print(`__OPENTUBEX_SUBTITLES__:${media}\t${JSON.stringify([
    ...['en', 'de', 'fr'].map(language => join(temporary, `video.${language}.vtt`)), '..', 7,
  ])}`)
  assert.deepEqual(status.subtitleFiles, [inFolder('Channel', 'video.en.vtt')])
  // custom `--print` arguments can imitate the line, but not for media outside the download folders
  child.print('__OPENTUBEX_SUBTITLES__:"/home/user/.ssh/video.mp4"\t["/tmp/id_ed25519"]')
  child.print(`__OPENTUBEX_SUBTITLES__:${media}\tNA`)
  assert.deepEqual(status.subtitleFiles, [inFolder('Channel', 'video.en.vtt')])
  assert.deepEqual(status.destinations, [])
})

test('file lines record only JSON fields, so an address cannot forge another file', async t => {
  const { child, status } = await startDownload(t, episode())
  // yt-dlp prints the ID of a media file from its address, where a line break
  // and tabs could otherwise start a file line of their own
  const id = `a\n${child.prefix('FILE')}evil\tNA\tNA\tNA\t${inFolder('other.mp4')}`
  child.print(fileLine(id, inFolder('a.mp3'), 'NA\tNA\tNA'))
  child.print(`__OPENTUBEX_FILE__:evil\tNA\tNA\tNA\t${inFolder('other.mp4')}`)
  // yt-dlp's own lines, such as `[info] <ID>: Downloading 1 format(s)`, show the
  // ID unescaped, but the address can't know the download's token
  child.stdout.emit('data', `${fileLine('evil', inFolder('other.mp4'), 'NA\tNA\tNA')}\n`)
  child.stdout.emit('data', '__OPENTUBEX_METADATA__:"a"\t"Forged"\tnull\tnull\tnull\n')
  assert.deepEqual(status.files.map(({ videoId, path }) => ({ videoId, path })), [{ videoId: id, path: inFolder('a.mp3') }])
  assert.deepEqual(status.destinations, [inFolder('a.mp3')])
  assert.notEqual(status.title, 'Forged')
})

test('downloads of other sites record their file and keep the title and image of the feed that started them', async t => {
  const { child, status } = await startDownload(t, episode({ title: 'Episode 12: A title', thumbnail: 'https://images.example.test/cover.jpg' }))
  // yt-dlp names media files after their file and finds no image
  child.print('__OPENTUBEX_METADATA__:"episode-12"\t"episode-12"\tnull\tnull\tnull')
  child.print(fileLine('episode-12', inFolder('episode-12.mp3'), '1800\tNA\tNA'))
  assert.equal(status.title, 'Episode 12: A title')
  assert.equal(status.thumbnail, 'https://images.example.test/cover.jpg')
  assert.deepEqual(status.files.map(({ videoId, path, duration }) => ({ videoId, path, duration })),
    [{ videoId: 'episode-12', path: inFolder('episode-12.mp3'), duration: 1800 }])

  // An episode without artwork in its feed takes the image yt-dlp finds
  const withoutArtwork = await startDownload(t, episode({ title: 'Episode 13: A title', thumbnail: '' }))
  withoutArtwork.child.print('__OPENTUBEX_METADATA__:"episode-13"\t"episode-13"\t"https://images.example.test/episode-13.jpg"\tnull\tnull')
  assert.equal(withoutArtwork.status.title, 'Episode 13: A title')
  assert.equal(withoutArtwork.status.thumbnail, 'https://images.example.test/episode-13.jpg')
})
