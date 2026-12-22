import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { compileFunction } from 'node:vm'
import { createSerialQueue } from '../../src/serialQueue.js'
import { writeFileAtomic } from '../../src/main/writeFileAtomic.js'
import { isVideoId } from '../../src/sharedUtils.js'

import {
  getEarliestYtDlpFormatExpiry,
  getExternalYtDlpPlaybackInfoExpiry,
  MEDIA_FILE_CACHE_LIFETIME_MS,
  YtDlpPlaybackSourceCache
} from '../../src/renderer/helpers/player/ytDlpPlaybackCache.js'
import {
  DEFAULT_YT_DLP_PLAYBACK_CACHE_MAX_ENTRY_SIZE_MB,
  normalizeYtDlpPlaybackCacheMaxEntrySize
} from '../../src/ytDlpPlaybackCacheSettings.js'

function source (expiryDate) {
  return { expiryDate }
}

test('uses the earliest expiry from the yt-dlp formats', () => {
  assert.deepEqual(getEarliestYtDlpFormatExpiry([
    { url: 'https://example.com/videoplayback?expire=2000' },
    { url: 'https://example.com/videoplayback?expire=1000' },
    { url: 'https://example.com/videoplayback' }
  ]), new Date(1000 * 1000))
})

test('reads the expiry from a yt-dlp HLS manifest path', () => {
  assert.deepEqual(getEarliestYtDlpFormatExpiry([{
    url: 'https://example.com/api/manifest/hls_playlist/expire/2000/master.m3u8'
  }]), new Date(2000 * 1000))
})

test('reads the expiry of external media from its stream URLs and Twitch access tokens', () => {
  const token = expires => encodeURIComponent(JSON.stringify({ channel: 'example', expires }))
  assert.deepEqual(getExternalYtDlpPlaybackInfoExpiry({
    hlsManifestUrl: `https://usher.example/api/channel/hls/example.m3u8?sig=abc&token=${token(3000)}`,
    formats: [
      { url: 'https://playlist.example/v1/playlist/opaque.m3u8', manifestUrl: `https://usher.example/vod/1.m3u8?nauth=${token(2000)}` },
      { url: 'https://cdn.example/video.mp4?token=not-json', manifestUrl: null }
    ]
  }), new Date(2000 * 1000))
  assert.deepEqual(getExternalYtDlpPlaybackInfoExpiry({
    hlsManifestUrl: `https://usher.example/api/channel/hls/example.m3u8?token=${token(3000)}`,
    formats: [],
    captions: [{ url: 'https://captions.example/en.vtt?expire=1500' }],
    captionTranslations: []
  }), new Date(1500 * 1000), 'captions expire with the metadata too')
  assert.deepEqual(getExternalYtDlpPlaybackInfoExpiry({
    hlsManifestUrl: null,
    formats: [{ url: 'https://cdn.example/video.mp4?expire=3000', manifestUrl: null }],
    streamRequests: [{ url: 'https://sprites.example/0.jpg?expire=1200', protocol: 'mhtml', fragments: [{ url: 'https://sprites.example/0.jpg?expire=1200' }] }]
  }), new Date(1200 * 1000), 'so do the storyboard\'s sprite sheets')
  assert.equal(getExternalYtDlpPlaybackInfoExpiry({
    hlsManifestUrl: null,
    formats: [{ url: 'https://cdn.example/video.mp4', manifestUrl: null }]
  }), null, 'media whose URLs do not expire is not cached, since it would never be refreshed')
})

test('reads the expiry of podcast episodes from signed links, or else reuses them for a while', () => {
  const episode = url => ({ hlsManifestUrl: null, formats: [{ url, manifestUrl: null }] })
  assert.deepEqual(getExternalYtDlpPlaybackInfoExpiry(episode('https://cdn.example/episode.mp3?key=abc&timetoken=2000_0123ABCD')), new Date(2000 * 1000))
  assert.deepEqual(getExternalYtDlpPlaybackInfoExpiry(episode('https://cdn.example/episode.mp3?Expires=3000&Signature=abc')), new Date(3000 * 1000))
  assert.deepEqual(
    getExternalYtDlpPlaybackInfoExpiry(episode('https://cdn.example/episode.mp3'), { mediaFile: true, now: 1000 }),
    new Date(1000 + MEDIA_FILE_CACHE_LIFETIME_MS)
  )
  assert.deepEqual(
    getExternalYtDlpPlaybackInfoExpiry(episode('https://cdn.example/episode.mp3?Expires=3000'), { mediaFile: true, now: 1000 }),
    new Date(3000 * 1000),
    'a signed link keeps its own expiry'
  )
})

test('reuses DASH sources until the early expiry margin', () => {
  let now = 1000000
  const cache = new YtDlpPlaybackSourceCache({
    expiryMarginMs: 120000,
    now: () => now
  })
  const cachedSource = source(new Date(now + 300000))

  cache.set('video', 'settings', cachedSource)
  assert.equal(cache.get('video', 'settings'), cachedSource)

  now += 180000
  assert.equal(cache.get('video', 'settings'), null)
})

test('does not cache sources without a safely usable expiry', () => {
  const now = 1000000
  const cache = new YtDlpPlaybackSourceCache({
    expiryMarginMs: 120000,
    now: () => now
  })

  cache.set('missing-expiry', 'settings', source(null))
  cache.set('near-expiry', 'settings', source(new Date(now + 60000)))

  assert.equal(cache.get('missing-expiry', 'settings'), null)
  assert.equal(cache.get('near-expiry', 'settings'), null)
})

test('does not cache a playable source from incomplete extraction', () => {
  const cache = new YtDlpPlaybackSourceCache({ now: () => 0 })
  assert.equal(cache.set('partial', 'settings', {
    ...source(new Date(1000000)),
    isLive: false,
    incomplete: true
  }), false)
  assert.equal(cache.get('partial', 'settings'), null)
})

test('evicts the least recently used source at the size limit', () => {
  const cache = new YtDlpPlaybackSourceCache({ maxEntries: 2, now: () => 0 })
  const first = source(new Date(1000000))
  const second = source(new Date(1000000))
  const third = source(new Date(1000000))

  cache.set('first', 'settings', first)
  cache.set('second', 'settings', second)
  cache.get('first', 'settings')
  cache.set('third', 'settings', third)

  assert.equal(cache.get('first', 'settings'), first)
  assert.equal(cache.get('second', 'settings'), null)
  assert.equal(cache.get('third', 'settings'), third)
})

test('can reserve enough in-memory entries for an explicit playlist preload', () => {
  const cache = new YtDlpPlaybackSourceCache({ maxEntries: 2, now: () => 0 })
  cache.ensureCapacity(3)

  cache.set('first', 'settings', source(new Date(1000000)))
  cache.set('second', 'settings', source(new Date(1000000)))
  cache.set('third', 'settings', source(new Date(1000000)))

  assert.equal(cache.get('first', 'settings').expiryDate.getTime(), 1000000)
  assert.equal(cache.get('second', 'settings').expiryDate.getTime(), 1000000)
  assert.equal(cache.get('third', 'settings').expiryDate.getTime(), 1000000)
})

test('reports when a cached source stops being safely reusable', () => {
  let now = 1000000
  const cache = new YtDlpPlaybackSourceCache({
    expiryMarginMs: 120000,
    now: () => now
  })
  cache.set('video', 'settings', {
    ...source(new Date(now + 300000)),
    subtitlesIncluded: true
  })

  assert.equal(cache.getUsableUntil('video', 'settings', true), now + 180000)
  now += 180000
  assert.equal(cache.getUsableUntil('video', 'settings', true), null)
})

test('reports when a preloaded source is evicted', () => {
  const cache = new YtDlpPlaybackSourceCache({ maxEntries: 1, now: () => 0 })
  cache.set('playlist-video', 'settings', source(new Date(1000000)))
  assert.equal(cache.getUsableUntil('playlist-video', 'settings'), 880000)

  cache.set('other-video', 'settings', source(new Date(1000000)))
  assert.equal(cache.getUsableUntil('playlist-video', 'settings'), null)
})

test('does not reuse sources extracted with different settings', () => {
  const cache = new YtDlpPlaybackSourceCache({ now: () => 0 })
  cache.set('video', 'old-settings', source(new Date(1000000)))

  assert.equal(cache.get('video', 'new-settings'), null)
})

test('invalidates a source after a playback error', () => {
  const cache = new YtDlpPlaybackSourceCache({ now: () => 0 })
  cache.set('video', 'settings', source(new Date(1000000)))

  cache.delete('video')

  assert.equal(cache.get('video', 'settings'), null)
})

test('clears every source after the managed binary is updated', () => {
  const cache = new YtDlpPlaybackSourceCache({ now: () => 0 })
  cache.set('first', 'settings', source(new Date(1000000)))
  cache.set('second', 'settings', source(new Date(1000000)))

  cache.clear()

  assert.equal(cache.get('first', 'settings'), null)
  assert.equal(cache.get('second', 'settings'), null)
})

test('drops expired sources that were never read again when caching another one', () => {
  let now = 1000000
  const cache = new YtDlpPlaybackSourceCache({ expiryMarginMs: 0, now: () => now })
  cache.ensureCapacity(100)
  for (let index = 0; index < 100; index++) {
    cache.set(`preloaded-${index}`, 'settings', source(new Date(now + 1000)))
  }

  now += 1000
  cache.set('video', 'settings', source(new Date(now + 1000)))

  assert.deepEqual([...cache.sources.keys()], ['video'])
})

test('caching a large playlist preload does not recheck every source on each write', () => {
  let now = 1000000
  let expiryReads = 0
  class CountedDate extends Date {
    getTime() {
      expiryReads++
      return super.getTime()
    }
  }
  const cache = new YtDlpPlaybackSourceCache({ expiryMarginMs: 0, now: () => now })
  cache.ensureCapacity(5000)
  for (let index = 0; index < 5000; index++) {
    cache.set(`preloaded-${index}`, 'settings', source(new CountedDate(now + 60_000 + index)))
  }
  assert.ok(expiryReads < 5 * 5000, `${expiryReads} expiry reads`)

  // Once a source expires, the next write removes it.
  now += 60_000
  cache.set('video', 'settings', source(new Date(now + 60_000)))
  assert.equal(cache.sources.has('preloaded-0'), false)
  assert.equal(cache.sources.has('preloaded-1'), true)
})

async function loadPersistentCache (directory, stringified, maxTotalBytes = null) {
  let source = (await readFile(new URL('../../src/main/ytDlpPlaybackCache.js', import.meta.url), 'utf8'))
    .replace(/^import[\s\S]*? from ['"][^'"]+['"]\n/gm, '')
    .replace(/^export (?=(async )?function)/gm, '')
  if (maxTotalBytes !== null) {
    source = source.replace(/^const MAX_TOTAL_BYTES = .*$/m, `const MAX_TOTAL_BYTES = ${maxTotalBytes}`)
  }
  const dependencies = {
    app: { getPath: () => directory },
    Buffer,
    createHash,
    createSerialQueue,
    isVideoId,
    mkdir,
    readdir,
    readFile,
    rm,
    writeFileAtomic,
    join,
    readSetting: async () => DEFAULT_YT_DLP_PLAYBACK_CACHE_MAX_ENTRY_SIZE_MB,
    DEFAULT_YT_DLP_PLAYBACK_CACHE_MAX_ENTRY_SIZE_MB,
    normalizeYtDlpPlaybackCacheMaxEntrySize,
    TabManager: { getOpenVideoIds: () => new Set() },
    isTrustedSender: () => true,
    // Counts serialized entries; the index write passes an array.
    JSON: { parse: JSON.parse, stringify: value => { if (!Array.isArray(value)) stringified.push(value.videoId); return JSON.stringify(value) } },
  }
  return compileFunction(`${source}\nreturn { handleYtDlpPlaybackCacheGet, handleYtDlpPlaybackCacheSet, handleYtDlpPlaybackCacheUsableUntil, handleYtDlpPlaybackCacheDelete, applyYtDlpPlaybackCacheSettings, clearYtDlpPlaybackCacheOfEarlierExtractions }`, Object.keys(dependencies))(...Object.values(dependencies))
}

test('persistent cache entries are serialized once and stored in their own files', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'opentubex-ytdlp-cache-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const cacheDirectory = join(directory, 'yt-dlp-playback-cache')
  // The single file of earlier versions is replaced, not read.
  await writeFile(join(directory, 'yt-dlp-playback-cache.json'), '[]')
  const event = { senderFrame: { url: 'app://bundle/index.html' } }
  const playbackSource = { manifestSrc: 'data:application/dash+xml;base64,PE1QRD4=', manifestMimeType: 'application/dash+xml', legacyFormats: [], title: null, isLive: false }
  const expiryTime = Date.now() + 60 * 60 * 1000
  const stringified = []
  const cache = await loadPersistentCache(directory, stringified)
  await cache.applyYtDlpPlaybackCacheSettings()
  assert.equal(await cache.handleYtDlpPlaybackCacheSet(event, 'aaaaaaaaaaa', 'key', expiryTime, playbackSource), true)
  const firstEntry = await readFile(join(cacheDirectory, 'aaaaaaaaaaa.json'), 'utf8')
  assert.equal(await cache.handleYtDlpPlaybackCacheSet(event, 'bbbbbbbbbbb', 'key', expiryTime, playbackSource), true)
  assert.deepEqual(stringified, ['aaaaaaaaaaa', 'bbbbbbbbbbb'], 'each new entry is serialized once')
  assert.equal(await readFile(join(cacheDirectory, 'aaaaaaaaaaa.json'), 'utf8'), firstEntry)
  assert.deepEqual(Object.keys(JSON.parse(firstEntry)), ['videoId', 'cacheKeyHash', 'expiryTime', 'source'])
  await cache.applyYtDlpPlaybackCacheSettings()
  assert.equal(stringified.length, 2, 'revalidating stored entries reuses their sizes')

  const reloaded = []
  const restarted = await loadPersistentCache(directory, reloaded)
  await restarted.applyYtDlpPlaybackCacheSettings()
  assert.equal((await restarted.handleYtDlpPlaybackCacheGet(event, 'aaaaaaaaaaa', 'key')).source.manifestSrc, playbackSource.manifestSrc)
  assert.equal(await restarted.handleYtDlpPlaybackCacheGet(event, 'bbbbbbbbbbb', 'other key'), null, 'other settings invalidate the entry')
  assert.equal(await restarted.handleYtDlpPlaybackCacheDelete(event, 'aaaaaaaaaaa'), true)
  assert.deepEqual(reloaded, [], 'loading and reading entries does not serialize them')
  assert.deepEqual(await readdir(cacheDirectory), ['index.json'])
  assert.deepEqual(JSON.parse(await readFile(join(cacheDirectory, 'index.json'), 'utf8')), [])
  await assert.rejects(readFile(join(directory, 'yt-dlp-playback-cache.json')), { code: 'ENOENT' })
})

test('persistent cache entries of external media are stored under the hash of their URL', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'opentubex-ytdlp-cache-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const event = { senderFrame: { url: 'app://bundle/index.html' } }
  const id = createHash('sha256').update('https://media.example/live').digest('hex')
  const info = {
    title: 'Live',
    isLive: true,
    hlsManifestUrl: 'https://media.example/live.m3u8',
    storyboardVtt: null,
    captions: [],
    captionTranslations: [],
    formats: [{ url: 'https://media.example/720p.m3u8', manifestUrl: 'https://media.example/live.m3u8', protocol: 'm3u8_native' }],
    streamRequests: [{ url: 'https://media.example/720p.m3u8', manifest_url: null, protocol: 'm3u8_native', http_headers: { Referer: 'https://media.example/' } }]
  }
  const expiryTime = Date.now() + 60 * 60 * 1000
  const cache = await loadPersistentCache(directory, [])
  await cache.applyYtDlpPlaybackCacheSettings()
  assert.equal(await cache.handleYtDlpPlaybackCacheSet(event, id, 'key', expiryTime, info), true)
  // Streams that need cookies, which stay in memory, have no stream requests
  assert.equal(await cache.handleYtDlpPlaybackCacheSet(event, id.replace(/^./, 'f'), 'key', expiryTime, { ...info, streamRequests: null }), false)
  assert.equal(await cache.handleYtDlpPlaybackCacheSet(event, 'not-a-hash', 'key', expiryTime, info), false)

  const restarted = await loadPersistentCache(directory, [])
  await restarted.applyYtDlpPlaybackCacheSettings()
  assert.deepEqual(await restarted.handleYtDlpPlaybackCacheGet(event, id, 'key'), { expiryTime, source: info })
})

test('an IP block recovery, or removing a source, refuses the sources of extractions that started before it', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'opentubex-ytdlp-cache-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const event = { senderFrame: { url: 'app://bundle/index.html' } }
  const playbackSource = { manifestSrc: 'data:application/dash+xml;base64,PE1QRD4=', manifestMimeType: 'application/dash+xml', legacyFormats: [], title: null, isLive: false }
  const expiryTime = Date.now() + 60 * 60 * 1000
  const cache = await loadPersistentCache(directory, [])
  await cache.applyYtDlpPlaybackCacheSettings()
  const earlierExtraction = Date.now() - 1
  assert.equal(await cache.handleYtDlpPlaybackCacheSet(event, 'aaaaaaaaaaa', 'key', expiryTime, playbackSource, earlierExtraction), true)

  // An extraction from the previous route can finish while the stored sources are removed
  const clearing = cache.clearYtDlpPlaybackCacheOfEarlierExtractions()
  assert.equal(await cache.handleYtDlpPlaybackCacheSet(event, 'bbbbbbbbbbb', 'key', expiryTime, playbackSource, earlierExtraction), false)
  await clearing
  assert.equal(await cache.handleYtDlpPlaybackCacheGet(event, 'aaaaaaaaaaa', 'key'), null)
  assert.equal(await cache.handleYtDlpPlaybackCacheGet(event, 'bbbbbbbbbbb', 'key'), null)
  assert.equal(await cache.handleYtDlpPlaybackCacheSet(event, 'bbbbbbbbbbb', 'key', expiryTime, playbackSource, Date.now()), true)

  // Nor may another window's extraction that started before a source was removed, such as after it failed to play, restore it
  const beforeRemoval = Date.now() - 1
  assert.equal(await cache.handleYtDlpPlaybackCacheDelete(event, 'bbbbbbbbbbb'), true)
  assert.equal(await cache.handleYtDlpPlaybackCacheSet(event, 'bbbbbbbbbbb', 'key', expiryTime, playbackSource, beforeRemoval), false)
  assert.equal(await cache.handleYtDlpPlaybackCacheSet(event, 'bbbbbbbbbbb', 'key', expiryTime, playbackSource, Date.now()), true)
})

test('persistent cache entries missing from the index or their file are dropped', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'opentubex-ytdlp-cache-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const cacheDirectory = join(directory, 'yt-dlp-playback-cache')
  const event = { senderFrame: { url: 'app://bundle/index.html' } }
  const playbackSource = { manifestSrc: 'data:application/dash+xml;base64,PE1QRD4=', manifestMimeType: 'application/dash+xml', legacyFormats: [], title: null, isLive: false }
  const expiryTime = Date.now() + 60 * 60 * 1000
  const cache = await loadPersistentCache(directory, [])
  await cache.applyYtDlpPlaybackCacheSettings()
  assert.equal(await cache.handleYtDlpPlaybackCacheSet(event, 'aaaaaaaaaaa', 'key', expiryTime, playbackSource), true)
  assert.equal(await cache.handleYtDlpPlaybackCacheSet(event, 'bbbbbbbbbbb', 'key', expiryTime, playbackSource), true)
  // A crash between writing an entry and the index leaves an unindexed file.
  await mkdir(cacheDirectory, { recursive: true })
  await writeFile(join(cacheDirectory, 'ccccccccccc.json'), '{}')
  await rm(join(cacheDirectory, 'bbbbbbbbbbb.json'))

  const restarted = await loadPersistentCache(directory, [])
  await restarted.applyYtDlpPlaybackCacheSettings()
  assert.equal(await restarted.handleYtDlpPlaybackCacheGet(event, 'bbbbbbbbbbb', 'key'), null)
  assert.equal((await restarted.handleYtDlpPlaybackCacheGet(event, 'aaaaaaaaaaa', 'key')).source.manifestSrc, playbackSource.manifestSrc)
  assert.deepEqual((await readdir(cacheDirectory)).sort(), ['aaaaaaaaaaa.json', 'index.json'])
  assert.deepEqual(JSON.parse(await readFile(join(cacheDirectory, 'index.json'), 'utf8')).map(record => record.videoId), ['aaaaaaaaaaa'])
})

test('a persistent cache entry stored again while it is evicted keeps its file', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'opentubex-ytdlp-cache-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const event = { senderFrame: { url: 'app://bundle/index.html' } }
  const playbackSource = { manifestSrc: 'data:application/dash+xml;base64,PE1QRD4=', manifestMimeType: 'application/dash+xml', legacyFormats: [], title: null, isLive: false }
  const expiryTime = Date.now() + 60 * 60 * 1000
  const videoId = index => `v${String(index).padStart(10, '0')}`
  // Every entry has the same size, so the limit holds exactly 50 of them.
  const measured = await loadPersistentCache(directory, [])
  await measured.applyYtDlpPlaybackCacheSettings()
  await measured.handleYtDlpPlaybackCacheSet(event, videoId(0), 'key', expiryTime, playbackSource)
  const entrySize = Buffer.byteLength(await readFile(join(directory, 'yt-dlp-playback-cache', `${videoId(0)}.json`), 'utf8'))
  const cache = await loadPersistentCache(directory, [], 50 * entrySize)
  await cache.applyYtDlpPlaybackCacheSettings()
  for (let index = 0; index < 50; index++) {
    assert.equal(await cache.handleYtDlpPlaybackCacheSet(event, videoId(index), 'key', expiryTime, playbackSource), true)
  }
  // The new entry evicts the oldest one, which a second write stores again.
  assert.deepEqual(await Promise.all([
    cache.handleYtDlpPlaybackCacheSet(event, videoId(50), 'key', expiryTime, playbackSource),
    cache.handleYtDlpPlaybackCacheSet(event, videoId(0), 'key', expiryTime, playbackSource),
  ]), [true, true])
  assert.equal((await cache.handleYtDlpPlaybackCacheGet(event, videoId(0), 'key'))?.source.manifestSrc, playbackSource.manifestSrc)
})

test('a playlist preload larger than the in-memory limit survives a restart', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'opentubex-ytdlp-cache-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const event = { senderFrame: { url: 'app://bundle/index.html' } }
  const playbackSource = { manifestSrc: 'data:application/dash+xml;base64,PE1QRD4=', manifestMimeType: 'application/dash+xml', legacyFormats: [], title: null, isLive: false, subtitlesIncluded: true }
  const expiryTime = Date.now() + 60 * 60 * 1000
  const videoIds = Array.from({ length: 120 }, (_, index) => `v${String(index).padStart(10, '0')}`)
  const cache = await loadPersistentCache(directory, [])
  await cache.applyYtDlpPlaybackCacheSettings()
  for (const [index, videoId] of videoIds.entries()) {
    assert.equal(await cache.handleYtDlpPlaybackCacheSet(event, videoId, 'key', expiryTime + index, playbackSource), true)
  }
  assert.equal(await cache.handleYtDlpPlaybackCacheSet(event, 'nosubtitles', 'key', expiryTime, { ...playbackSource, subtitlesIncluded: false }), true)

  const restarted = await loadPersistentCache(directory, [])
  await restarted.applyYtDlpPlaybackCacheSettings()
  assert.equal(await restarted.handleYtDlpPlaybackCacheUsableUntil(event, videoIds, 'key', true), expiryTime - 2 * 60 * 1000)
  assert.equal(await restarted.handleYtDlpPlaybackCacheUsableUntil(event, videoIds, 'other key', true), null, 'other settings need new sources')
  assert.equal(await restarted.handleYtDlpPlaybackCacheUsableUntil(event, [...videoIds, 'nosubtitles'], 'key', true), null, 'preloads need subtitles')
  assert.equal(await restarted.handleYtDlpPlaybackCacheUsableUntil(event, [...videoIds, 'nosubtitles'], 'key', false), expiryTime - 2 * 60 * 1000)
  assert.equal((await restarted.handleYtDlpPlaybackCacheGet(event, videoIds[0], 'key'))?.source.manifestSrc, playbackSource.manifestSrc)
  assert.equal(await restarted.handleYtDlpPlaybackCacheDelete(event, videoIds[1]), true)
  assert.equal(await restarted.handleYtDlpPlaybackCacheUsableUntil(event, videoIds, 'key', true), null)

  // An entry file lost while the app is closed, with its record still in the index.
  await rm(join(directory, 'yt-dlp-playback-cache', `${videoIds[2]}.json`))
  const restartedAgain = await loadPersistentCache(directory, [])
  await restartedAgain.applyYtDlpPlaybackCacheSettings()
  assert.equal(await restartedAgain.handleYtDlpPlaybackCacheUsableUntil(event, videoIds.slice(2), 'key', true), null)
  assert.equal(await restartedAgain.handleYtDlpPlaybackCacheUsableUntil(event, videoIds.slice(3), 'key', true), expiryTime + 3 - 2 * 60 * 1000)
})

test('reading a persistent cache entry while it is first written keeps it', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'opentubex-ytdlp-cache-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const event = { senderFrame: { url: 'app://bundle/index.html' } }
  const playbackSource = { manifestSrc: 'data:application/dash+xml;base64,PE1QRD4=', manifestMimeType: 'application/dash+xml', legacyFormats: [], title: null, isLive: false }
  const expiryTime = Date.now() + 60 * 60 * 1000
  const cache = await loadPersistentCache(directory, [])
  await cache.applyYtDlpPlaybackCacheSettings()
  const [stored, read] = await Promise.all([
    cache.handleYtDlpPlaybackCacheSet(event, 'aaaaaaaaaaa', 'key', expiryTime, playbackSource),
    // Waits for the settings like the write, so it runs while the file is written.
    new Promise(resolve => setImmediate(resolve)).then(() => cache.handleYtDlpPlaybackCacheGet(event, 'aaaaaaaaaaa', 'key')),
  ])
  assert.equal(stored, true)
  assert.equal(read?.source.manifestSrc, playbackSource.manifestSrc)
  assert.equal((await cache.handleYtDlpPlaybackCacheGet(event, 'aaaaaaaaaaa', 'key'))?.source.manifestSrc, playbackSource.manifestSrc)
})

test('playback does not wait for the persistent cache write and still reports failures', async () => {
  const code = await readFile(new URL('../../src/renderer/helpers/player/ytDlpPlayback.js', import.meta.url), 'utf8')
  const start = code.indexOf('async function cacheYtDlpPlaybackSource(')
  const functionSource = code.slice(start, code.indexOf('\n}\n', start) + 2)
  const writes = []
  const warnings = []
  let rejectWrite
  const dependencies = {
    playbackSourceCache: { set: () => false, generation: 0 },
    notifyPlaybackSourceCacheChanged: () => {},
    ytDlp: { ytDlpPlaybackCacheSet: (...args) => { writes.push(args); return new Promise((resolve, reject) => { rejectWrite = reject }) } },
    console: { warn: (...args) => warnings.push(args) },
  }
  const cacheSource = compileFunction(`${functionSource}\nreturn cacheYtDlpPlaybackSource`, Object.keys(dependencies))(...Object.values(dependencies))
  const expiryDate = new Date(Date.now() + 60 * 60 * 1000)
  const extraction = { generation: 0, startedAt: 1234 }
  const settled = await Promise.race([
    cacheSource('aaaaaaaaaaa', 'key', { isLive: false, expiryDate }, true, extraction).then(() => true),
    new Promise(resolve => setImmediate(() => resolve(false))),
  ])
  assert.equal(settled, true, 'the source is returned while the write is still pending')
  assert.equal(writes.length, 1)
  assert.deepEqual(writes[0].slice(0, 3), ['aaaaaaaaaaa', 'key', expiryDate.getTime()])
  assert.equal(writes[0][4], extraction.startedAt, 'the main process refuses extractions from before an IP block recovery')
  rejectWrite(new Error('Disk full'))
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(warnings.length, 1)
  assert.equal(warnings[0][1].message, 'Disk full')

  // Incognito tabs keep their extractions off the disk
  await cacheSource('bbbbbbbbbbb', 'key', { isLive: false, expiryDate }, false, extraction)
  assert.equal(writes.length, 1)
})
