import assert from 'node:assert/strict'
import test, { afterEach } from 'node:test'
import { connectNativeCore, until } from '../helpers/native-core.mjs'

const MEDIA = 'https://media.example/watch/first'
const NEXT = 'https://media.example/watch/second'
const DURATION = 200

/** What yt-dlp prints about each address. */
const extractions = new Map()
const extract = (url, extra = {}) => ({
  id: url.split('/').at(-1),
  title: `Title of ${url.split('/').at(-1)}`,
  uploader: 'Example creator',
  uploader_url: 'https://media.example/creator',
  webpage_url: url,
  duration: DURATION,
  timestamp: 1700000000,
  view_count: 1234,
  like_count: 10,
  description: 'Starts at 1:05\nhttps://example.com',
  chapters: [{ start_time: 0, end_time: 100, title: 'First half' }, { start_time: 100, end_time: DURATION, title: 'Second half' }],
  formats: [{ format_id: '720', url: `${url}.mp4`, ext: 'mp4', protocol: 'https', vcodec: 'avc1.64001f', acodec: 'mp4a.40.2', width: 1280, height: 720 }],
  ...extra,
})
extractions.set(MEDIA, extract(MEDIA))
extractions.set(NEXT, extract(NEXT))

// The plugin that runs yt-dlp on the device
const { Capacitor } = globalThis
const { nativePromise } = Capacitor
const METHODS = ['extract', 'cache', 'registerStreamRequests', 'info', 'configure', 'list', 'getHlsManifest', 'subtitle']
Capacitor.PluginHeaders.push({ name: 'YtDlp', methods: METHODS.map(name => ({ name, rtype: 'promise' })) })
Capacitor.PluginHeaders.push({ name: 'AndroidHttp', methods: ['request', 'abort'].map(name => ({ name, rtype: 'promise' })) })
/** What Twitch says about a channel. */
let twitchChannel = null
Capacitor.nativePromise = async (plugin, method, options) => {
  if (plugin === 'AndroidHttp') {
    return method === 'request' && twitchChannel && options.data?.includes('videos')
      ? { status: 200, headers: { 'content-type': 'application/json' }, url: options.url, data: JSON.stringify({ data: { user: twitchChannel, guestStarChannelCollaboration: [] } }) }
      : { status: 404, headers: {}, url: options.url, data: '{}' }
  }
  if (plugin !== 'YtDlp') return nativePromise(plugin, method, options)
  if (method === 'info') return { ytDlp: { version: '2026.12.12' } }
  if (method !== 'extract') return {}
  const url = options.args.find(argument => extractions.has(argument))
  if (!url) throw new Error('Unsupported URL')
  return { stdout: JSON.stringify(extractions.get(url)), stderr: '', incomplete: false }
}
globalThis.fetch = async () => new Response(null, { status: 206, headers: { 'content-type': 'video/mp4' } })

const { default: store } = await import('../../src/renderer/store/index.js')
const { watchApi } = await import('../../src/nativeCore/api/watch.js')
const { mediaApi, mediaSlices } = await import('../../src/nativeCore/api/media.js')
const { historySlices } = await import('../../src/nativeCore/api/history.js')
const { defineSlices } = await import('../../src/nativeCore/slices.js')
const { findSession, openSessions } = await import('../../src/nativeCore/watch/sessions.js')
defineSlices(mediaSlices)
defineSlices(historySlices)
// Otherwise media waits for the download records, which only the app's startup reads
store.commit('setEnableDownloads', false)
const core = await connectNativeCore(watchApi, mediaApi)

const routeOf = (url, query = {}) => `/external-media?${new URLSearchParams({ url, ...query })}`

/** Plays the part of the app and its player. */
async function open(route, input = {}) {
  const { sessionId } = await core.call('watch.open', { tabId: 'tab', route, ...input })
  const commands = () => core.events.filter(({ event, data }) => event === 'watch.player' && data.sessionId === sessionId).map(({ data }) => data)
  const loaded = count => until(() => commands().filter(command => command.command === 'load')[count - 1])
  const report = (playerId, name, data, state) => core.call('watch.playerEvent', { sessionId, playerId, name, data, state })
  return { sessionId, commands, loaded, report }
}

/** Reads what a slice shows now. */
const read = (name, sessionId) => {
  const session = findSession({ sessionId })
  return session && (name === 'media.page' ? mediaSlices['media.page']({ sessionId }) : session.views[name]())
}

afterEach(async () => {
  for (const { id } of openSessions()) await core.call('watch.close', { sessionId: id })
  core.events.length = 0
})

test('plays media of another site and keeps its place in the history', async () => {
  const page = await open(routeOf(MEDIA))
  assert.equal(read('media.page', page.sessionId).loading.origin, 'media.example')

  const load = await page.loaded(1)
  assert.equal(load.legacyFormats[0].url, `${MEDIA}.mp4`)
  assert.equal(load.format, 'legacy')
  const shown = read('media.page', page.sessionId)
  assert.equal(shown.title, 'Title of first')
  assert.equal(shown.creator.name, 'Example creator')
  assert.ok(shown.metrics.some(({ text }) => text.includes('2023')), 'when it was published')
  const video = read('video', page.sessionId)
  assert.deepEqual(video.chapters.items.map(chapter => chapter.timestamp), ['0:00', '1:40'])
  assert.deepEqual(video.description.spans.flatMap(span => span.timeSeconds ?? span.link ?? []), [65, 'https://example.com/'])

  const { playerId } = load
  const playing = position => ({ position, duration: DURATION, paused: false, buffering: false })
  await page.report(playerId, 'loaded', { duration: DURATION, width: 1280, height: 720 }, playing(0))
  await page.report(playerId, 'playing', undefined, playing(0))
  await page.report(playerId, 'timeupdate', undefined, playing(1))
  assert.equal(store.getters.getHistoryCacheById[MEDIA], undefined, 'a second of playback is not watching yet')
  await page.report(playerId, 'viewerSeek', { position: 120 }, playing(120))
  // The seek settles once the player plays on from there
  const entry = await until(() => store.getters.getHistoryCacheById[MEDIA])
  // The position runs on between two reports.
  const isAfterSeek = position => position >= 120 && position < 160
  assert.ok(isAfterSeek(entry.watchProgress), String(entry.watchProgress))
  assert.equal(entry.title, 'Title of first')
  assert.equal(entry.lengthSeconds, DURATION)

  // Opened again, it goes on there.
  await core.call('watch.close', { sessionId: page.sessionId })
  const again = await open(routeOf(MEDIA))
  const { startTime } = await again.loaded(1)
  assert.ok(isAfterSeek(startTime), String(startTime))
})

test('plays the queue after the media, and keeps the page for it', async () => {
  store.commit('addVideoToWatchQueue', { video: { videoId: NEXT, title: 'Title of second', route: { path: '/external-media', query: { url: NEXT } } } })
  const page = await open(routeOf(MEDIA))
  const { playerId } = await page.loaded(1)
  assert.equal(read('player', page.sessionId).canSkipNext, true)
  await page.report(playerId, 'loaded', { duration: DURATION }, { position: 0, duration: DURATION, paused: false })
  await page.report(playerId, 'playing', undefined, { position: 0, duration: DURATION, paused: false })
  await page.report(playerId, 'ended', {}, { position: DURATION, duration: DURATION, paused: true, ended: true })
  const next = await page.loaded(2)
  assert.equal(next.legacyFormats[0].url, `${NEXT}.mp4`)
  assert.equal(next.autoplay, true)
  const navigation = core.events.find(event => event.event === 'watch.navigate').data
  assert.equal(navigation.kind, 'push')
  assert.equal(new URL(navigation.route, 'https://localhost').searchParams.get('url'), NEXT)
  assert.equal(navigation.samePage, true)
})

test('extracts once more when stored streams fail, and then shows why', async () => {
  const page = await open(routeOf(MEDIA))
  const { playerId } = await page.loaded(1)
  await page.report(playerId, 'loaded', { duration: DURATION }, { position: 0, duration: DURATION, paused: false })
  await page.report(playerId, 'timeupdate', undefined, { position: 30 })
  await page.report(playerId, 'error', { code: 1001, httpStatus: 403, url: `${MEDIA}.mp4`, message: 'HTTP 403' })
  const error = await until(() => read('media.page', page.sessionId).error)
  assert.equal(error.message, 'HTTP 403')
  assert.ok(error.retry, 'the error offers a retry')

  await core.call('media.retry', { sessionId: page.sessionId })
  const retried = await page.loaded(2)
  assert.equal(Math.round(retried.startTime), 30, 'a retry goes on where playback failed')
})

test('plays without cookies while the setting that asks for them outlives their file', async () => {
  store.commit('setYtDlpCookieUses', ['playback'])
  try {
    const page = await open(routeOf(MEDIA))
    assert.equal((await page.loaded(1)).legacyFormats[0].url, `${MEDIA}.mp4`)
  } finally {
    store.commit('setYtDlpCookieUses', ['downloads'])
  }
})

test('moves a tab between media and videos of YouTube', async () => {
  const media = await open(routeOf(MEDIA))
  await media.loaded(1)
  const { sessionId } = await core.call('watch.open', { tabId: 'tab', route: '/watch/examplevid1' })
  assert.notEqual(sessionId, media.sessionId)
  assert.deepEqual(openSessions().map(session => session.id), [sessionId])
  assert.ok(store.getters.getTabById('tab'), 'the page that ends must not take the tab with it')
})

test('a live stream goes on in the history where the viewer left the broadcast', async () => {
  const url = 'https://media.example/watch/live'
  const startedAt = Date.now() - 3_600_000
  extractions.set(url, extract(url, { is_live: true, live_status: 'is_live', duration: null, timestamp: Math.floor(startedAt / 1000) }))
  const page = await open(routeOf(url))
  const { playerId } = await page.loaded(1)
  // The stream can be rewound by a minute, of which the viewer went back 40 seconds
  const playing = position => ({ position, duration: 60, seekEnd: 60, paused: false, buffering: false })
  await page.report(playerId, 'loaded', { duration: 60 }, playing(20))
  await page.report(playerId, 'playing', undefined, playing(20))
  for (let second = 0; second < 8; second++) await page.report(playerId, 'timeupdate', undefined, playing(20 + second / 1000))
  await page.report(playerId, 'viewerSeek', { position: 20 }, playing(20))
  const entry = await until(() => store.getters.getHistoryCacheById[url])
  assert.equal(entry.isLive, true)
  assert.ok(Math.abs(entry.watchProgress - (3600 - 40)) < 10, String(entry.watchProgress))
})

test('the history shows the recording of a stream that ended', async () => {
  const startedAt = Date.now() - 6 * 3_600_000
  const channel = 'https://www.twitch.tv/examplestreamer'
  await store.dispatch('updateHistory', {
    videoId: channel,
    title: 'Live now',
    author: 'ExampleStreamer',
    authorId: 'twitch:1',
    published: startedAt,
    timeWatched: startedAt + 3_600_000,
    lengthSeconds: 0,
    watchProgress: 3500,
    isWatched: false,
    isLive: true,
    type: 'video',
    thumbnail: '',
    description: '',
  })
  twitchChannel = {
    id: '1',
    login: 'examplestreamer',
    displayName: 'ExampleStreamer',
    stream: null,
    videos: {
      pageInfo: { hasNextPage: false },
      edges: [{
        cursor: '',
        node: { id: '99', broadcastType: 'ARCHIVE', title: 'The recording', publishedAt: new Date(startedAt).toISOString(), createdAt: new Date(startedAt).toISOString(), lengthSeconds: 7200, previewThumbnailURL: '' },
      }],
    },
  }
  await core.call('slice.open', { id: 1, name: 'history.page', input: { page: 'history' } })
  const recording = await until(() => Object.values(store.getters.getHistoryCacheById).find(entry => entry.title === 'The recording'))
  assert.equal(recording.isLive, false)
  assert.equal(recording.watchProgress, 3485)
  assert.equal(store.getters.getHistoryCacheById[channel], undefined)
})

for (const autoplay of [true, false]) {
  test(`media of a tab that opened in the background ${autoplay ? 'starts' : 'waits'} once the tab shows`, async () => {
    store.commit('setAutoplayVideosOpenedInBackground', autoplay)
    try {
      const page = await open(routeOf(MEDIA), { presented: false })
      const load = await page.loaded(1)
      assert.equal(load.autoplay, false)
      await page.report(load.playerId, 'loaded', { duration: DURATION }, { position: 0, duration: DURATION, paused: true })
      await core.call('watch.presented', { sessionId: page.sessionId, presented: true })
      assert.equal(page.commands().some(({ command }) => command === 'play'), autoplay)

      // The app opens the page itself only once the tab shows, which another tab that plays must not miss
      const late = await open(routeOf(NEXT), { tabId: 'late', openedInBackground: true })
      assert.equal((await late.loaded(1)).autoplay, autoplay)
    } finally {
      store.commit('setAutoplayVideosOpenedInBackground', true)
    }
  })
}

test('reloaded media continues where it was, and chapters left open beside it open no sheet', async () => {
  const page = await open(routeOf(MEDIA, { oneTimeTimestamp: '50' }))
  assert.equal((await page.loaded(1)).startTime, 50)
  const layout = input => core.call('watch.layout', { sessionId: page.sessionId, ...input })
  const panels = () => read('media.page', page.sessionId).panels
  await layout({ phone: false, columns: 1 })
  if (!panels().chaptersOpen) await core.call('watch.togglePanel', { sessionId: page.sessionId, panel: 'chapters' })
  assert.equal(panels().chaptersOpen, true)
  await layout({ phone: true, columns: 0 })
  assert.equal(panels().open, null)
  await core.call('watch.openPanel', { sessionId: page.sessionId, panel: 'chapters' })
  assert.equal(panels().open, 'chapters')
  await core.call('watch.openPanel', { sessionId: page.sessionId, panel: null })
  assert.equal(panels().open, null)
})
