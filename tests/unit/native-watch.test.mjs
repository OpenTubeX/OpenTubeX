import assert from 'node:assert/strict'
import test, { afterEach } from 'node:test'
import { until } from '../helpers/native-core.mjs'
import { closePages, comments, core, DURATION, openPage, PLAYLIST, PLAYLIST_ID, savedPosition, videos } from '../helpers/native-watch-page.mjs'

const { default: store } = await import('../../src/renderer/store/index.js')
const { setAndroidAppVisible } = await import('../../src/renderer/helpers/appVisibility.js')
const { findSession } = await import('../../src/nativeCore/watch/sessions.js')
const { commentItemsView } = await import('../../src/nativeCore/watch/views/comments.js')
const { getList, listSlices } = await import('../../src/nativeCore/lists.js')
const { pageState, playerInfo, videoView } = await import('../../src/nativeCore/watch/views/index.js')

afterEach(closePages)

test('plays adaptive streams, only the audio in the background, and a download from its file', async () => {
  const load = await (await openPage('/watch/sourcevid01')).load(1)
  assert.equal(load.format, 'dash')
  assert.equal(load.manifestMimeType, 'application/dash+xml')
  const manifest = decodeURIComponent(load.manifestSrc)
  assert.match(manifest, /Representation id="137"/)
  assert.match(manifest, /Representation id="140"/)
  assert.equal(load.legacyFormats[0].height, 360)
  assert.equal(load.autoplay, true)

  const background = await (await openPage('/watch/sourcevid02', { background: 'audio' })).load(1)
  assert.equal(background.audioOnly, true)

  store.commit('upsertYtDlpDownload', {
    id: 1,
    videoId: 'sourcevid03',
    title: 'Downloaded',
    mode: 'video',
    status: 'completed',
    files: [{ videoId: 'sourcevid03', path: '/storage/emulated/0/Movies/Video #1.mp4', extension: 'mp4', width: 1920, height: 1080 }],
  })
  const file = await (await openPage('/watch/sourcevid03', { tabId: 'other' })).load(1)
  assert.equal(file.localFile, true)
  assert.equal(file.manifestSrc, null)
  assert.deepEqual(file.legacyFormats.map(({ url }) => url), ['file:///storage/emulated/0/Movies/Video%20%231.mp4'])
})

test('a refused stream reloads once where it was, and the next failure shows an error', async () => {
  const page = await openPage('/watch/recoveryv01')
  const first = await page.load(1)
  await page.play(first, 42)
  await page.report(first, 'error', { position: 42 }, { code: 1001, httpStatus: 403, url: 'https://media.example/videoplayback' })
  const second = await page.load(2)
  assert.notEqual(second.playerId, first.playerId)
  assert.equal(second.startTime, 42)
  assert.equal(second.autoplay, true)

  // The replaced player still reports, which must not touch the new one
  await page.report(first, 'error', { position: 0 }, { code: 1001, httpStatus: 403 })
  assert.equal(page.vm.errorMessage, null)
  await page.report(first, 'state', { muted: true, outsideTab: true })
  assert.deepEqual(findSession({ sessionId: page.sessionId }).presentation, { outsideTab: false, pictureInPicture: false, muted: false })

  await page.play(second, 43)
  await page.report(second, 'error', {}, { code: 1001, httpStatus: 403, url: 'https://media.example/videoplayback' })
  await until(() => page.vm.errorMessage)
  assert.equal(page.commands('load').length, 2)
  await core.call('watch.flush')
  assert.equal(await savedPosition('recoveryv01'), 43)
})

test('an audio track that the streams lack replaces them in the player, which stays paused', async () => {
  const page = await openPage('/watch/webaudiov01')
  const first = await page.load(1)
  await page.play(first, 42)
  await page.report(first, 'pause', { position: 42, paused: true, intended: false })
  const audio = { has_audio: true, is_vb: true, itag: 251, mime_type: 'audio/webm; codecs="opus"' }
  const tracks = [{ label: 'Voice Boost', language: null }]
  const info = {
    cpn: 'cpn',
    basic_info: { duration: DURATION },
    player_config: { audio_config: {}, media_common_config: { media_ustreamer_request_config: { video_playback_ustreamer_config: 'config' } } },
    streaming_data: { server_abr_streaming_url: 'https://media.example/sabr', adaptive_formats: [audio] },
  }
  const { promise, resolve } = Promise.withResolvers()
  page.vm.webAudio = { tracks, load: () => promise }
  assert.deepEqual(playerInfo(page.vm).webAudioTracks, tracks)

  await page.report(first, 'audioTrack', { position: 42 }, { ...tracks[0], userSet: true })
  assert.equal(playerInfo(page.vm).pendingWebAudioLabel, 'Voice Boost')
  resolve({ info, poToken: 'token', mintPoToken: async () => 'newer', clientInfo: {} })
  const second = await page.load(2)
  assert.equal(second.playerId, first.playerId)
  assert.deepEqual([second.replacesSource, second.startTime, second.autoplay], [true, 42, false])
  assert.equal(second.manifestMimeType, 'application/sabr+json')
  assert.deepEqual([second.sabrData.poToken, second.sabrData.canMintPoToken], ['token', true])
  assert.equal(second.audio.picked.label, 'Voice Boost')
  assert.equal(playerInfo(page.vm).pendingWebAudioLabel, null)
})

test('Play in Background goes on with the sound of the paused video that its tab shows', async () => {
  const page = await openPage('/watch/samevideo01')
  const load = await page.load(1)
  await page.play(load, 42)
  await page.report(load, 'pause', { position: 42, paused: true, intended: false })
  await openPage('/watch/samevideo01', { background: 'audio' })
  assert.equal(page.commands('play').length, 1)
  const audio = await page.load(2)
  assert.deepEqual([audio.playerId, audio.audioOnly, audio.startTime], [load.playerId, true, 42])
})

test('a video that is not family friendly stops once only family friendly ones may show', async t => {
  videos.notfamily01 = { isFamilyFriendly: false }
  t.after(() => {
    delete videos.notfamily01
    store.commit('setShowFamilyFriendlyOnly', false)
  })
  const page = await openPage('/watch/notfamily01')
  await page.play(await page.load(1), 5)
  store.commit('setShowFamilyFriendlyOnly', true)
  await until(() => page.commands('release').length > 0)
  assert.equal(findSession({ sessionId: page.sessionId }).player.value, null)
  assert.equal(page.events('watch.expectsVideo').at(-1).expected, false)
})

test('a stream that lost its connection continues once the device is online', async t => {
  const page = await openPage('/watch/recoveryv02')
  const load = await page.load(1)
  await page.play(load, 10)
  t.mock.getter(window.navigator, 'onLine', () => false)
  await page.report(load, 'error', { position: 10 }, { code: 1002, url: 'https://media.example/videoplayback' })
  assert.equal(page.commands('retry').length, 0)
  window.dispatchEvent(new window.Event('online'))
  assert.equal(page.commands('retry').length, 1)
  assert.equal(page.commands('load').length, 1)
  assert.equal(page.vm.errorMessage, null)
  // Online again for the tests after this one
  t.mock.restoreAll()
  window.dispatchEvent(new window.Event('online'))
})

test('saves the position when the page closes, moves on or the app stops, and resumes there', async () => {
  const page = await openPage('/watch/historyv001')
  await page.play(await page.load(1), 31)
  await core.call('watch.navigate', { sessionId: page.sessionId, route: '/watch/historyv002' })
  const next = await until(() => page.commands('load').find(({ videoId }) => videoId === 'historyv002'))
  await page.play(next, 12)
  await core.call('watch.flush')
  assert.equal(await savedPosition('historyv002'), 12)
  await page.report(next, 'timeupdate', { position: 20 })
  await core.call('watch.close', { sessionId: page.sessionId })
  assert.equal(await savedPosition('historyv001'), 31)
  assert.equal(await savedPosition('historyv002'), 20)

  const reopened = await openPage('/watch/historyv001')
  assert.equal(Math.floor((await reopened.load(1)).startTime), 31)
})

test('a video that opens while the page before it still closes gets a page of its own', async () => {
  const page = await openPage('/watch/closingv001')
  await page.play(await page.load(1), 31)
  const closed = core.call('watch.close', { sessionId: page.sessionId })
  const next = await openPage('/watch/closingv002')
  await closed
  assert.notEqual(next.sessionId, page.sessionId)
  assert.equal((await next.load(1)).videoId, 'closingv002')
  // The store has the tab again, which the closed page took out of it.
  assert.equal(store.getters.getTabById('tab').route.path, '/watch/closingv002')
  assert.equal(await savedPosition('closingv001'), 31)
})

test('an incognito page leaves no history', async () => {
  const page = await openPage('/watch/historyv003', { incognito: true })
  await page.play(await page.load(1), 31)
  await core.call('watch.close', { sessionId: page.sessionId })
  assert.equal(await savedPosition('historyv003'), null)
})

test('a playlist plays in its order, reversed, and shuffled without repeats', async () => {
  const page = await openPage(`/watch/${PLAYLIST[0]}?playlistId=${PLAYLIST_ID}`)
  const { sessionId } = page
  const part = () => findSession({ sessionId }).parts.playlist
  const playing = () => page.vm.videoId
  await until(part)
  assert.equal(part().isLoading.value, true)
  assert.deepEqual(await core.call('watchPlaylist.loadUntil', { sessionId, position: PLAYLIST.length }), { index: PLAYLIST.length - 1 }, 'a place is found once the first page loaded')
  assert.equal(part().playlistItems.value.length, PLAYLIST.length)
  const cards = listSlices['list.items'].open({ list: `${sessionId}/playlist` })
  assert.deepEqual(cards.read().items.map(item => item.id), PLAYLIST)
  assert.ok(cards.read().items.every(item => item.route.includes(`playlistId=${PLAYLIST_ID}`)), 'the cards go on with the playlist')
  cards.close()
  const skip = async (method = 'watch.skipNext') => {
    const from = playing()
    await core.call(method, { sessionId })
    await until(() => playing() !== from && part()?.playingVideoIndex.value >= 0)
    return playing()
  }

  assert.equal(await skip(), PLAYLIST[1])
  assert.equal(await skip(), PLAYLIST[2])
  assert.equal(await skip('watch.skipPrevious'), PLAYLIST[1])
  await core.call('watchPlaylist.toggleReverse', { sessionId })
  assert.equal(await skip(), PLAYLIST[0])

  await core.call('watchPlaylist.toggleReverse', { sessionId })
  await core.call('watchPlaylist.toggleShuffle', { sessionId })
  const seen = [playing()]
  while (seen.length < PLAYLIST.length) seen.push(await skip())
  assert.deepEqual(seen.toSorted(), PLAYLIST)

  // Unavailable videos can leave it shorter than its total, so a place can lie beyond its end
  assert.deepEqual(await core.call('watchPlaylist.loadUntil', { sessionId, position: PLAYLIST.length + 1 }), { index: PLAYLIST.length - 1 })

  await core.call('watch.close', { sessionId })
  assert.equal(getList(`${sessionId}/playlist`), undefined)
})

/** The video plays to its end. */
async function playToEnd(page, load) {
  await page.play(load, 20)
  await page.report(load, 'ended', { position: DURATION, paused: true, ended: true })
}

const recommendation = videoId => ({ videoId, title: `Video ${videoId}`, author: 'Example channel', authorId: 'UCexamplechannel00000000', lengthSeconds: 60, viewCount: 5, viewCountText: '5', videoThumbnails: [] })

test('autoplay counts down to the next video, which can be canceled or started at once', async () => {
  videos.autoplayv01 = { recommendedVideos: [recommendation('autoplayv02')] }
  const page = await openPage('/watch/autoplayv01')
  const { sessionId } = page
  const load = await page.load(1)
  await until(() => page.vm.recommendedVideos.length > 0)
  await playToEnd(page, load)
  assert.equal(playerInfo(page.vm).countdown.video.videoId, 'autoplayv02')
  await core.call('watch.cancelCountdown', { sessionId })
  assert.equal(playerInfo(page.vm).countdown, null)
  assert.equal(page.commands('showEndScreen').length, 1)
  assert.deepEqual(page.navigations(), [])

  await playToEnd(page, load)
  await core.call('watch.playNextNow', { sessionId })
  assert.match(page.navigations().at(-1).route, /^\/watch\/autoplayv02/)
  const next = await page.load(2)
  assert.equal(next.videoId, 'autoplayv02')
  assert.equal(next.autoplay, true)
})

test('the chapter and the chat replay follow a seek while the video is paused', async () => {
  videos.chapterv001 = { description: '0:00 Start\n0:20 Middle\n0:40 End' }
  const page = await openPage('/watch/chapterv001?timestamp=25')
  const load = await page.load(1)
  await page.report(load, 'loaded', { duration: DURATION, position: 25, paused: true }, { duration: DURATION, width: 1920, height: 1080 })
  assert.equal(page.vm.videoCurrentChapterIndex, 1)
  // The app tells about the seek before the player is there
  await page.report(load, 'seeking', { position: 25, paused: true }, { position: 50 })
  await page.report(load, 'viewerSeek', { position: 25, paused: true }, { position: 50 })
  assert.equal(page.vm.liveChatSeekRequest.seconds, 50)
  await until(() => page.vm.videoCurrentChapterIndex === 2)
})

test('a queued video interrupts a playlist, which goes on after it', async () => {
  const page = await openPage(`/watch/${PLAYLIST[0]}?playlistId=${PLAYLIST_ID}`)
  const load = await page.load(1)
  await until(() => findSession({ sessionId: page.sessionId }).parts.playlist?.playlistItems.value.length === PLAYLIST.length)
  store.commit('addVideoToWatchQueue', { video: recommendation('queuedvid01') })
  assert.equal(playerInfo(page.vm).upNext.videoId, 'queuedvid01')
  await playToEnd(page, load)
  const queued = await page.load(2)
  assert.equal(queued.videoId, 'queuedvid01')
  assert.equal(queued.autoplay, true)
  assert.equal(store.getters.getWatchQueueLength, 0)
  assert.equal(playerInfo(page.vm).upNext.videoId, PLAYLIST[1])
  await playToEnd(page, queued)
  assert.equal((await page.load(3)).videoId, PLAYLIST[1])
  assert.match(page.vm.tabRoute.fullPath, new RegExp(`playlistId=${PLAYLIST_ID}`))
})

test('a hidden app plays only the audio, and the picture comes back with it', async t => {
  store.commit('setSwitchToAudioInBackground', true)
  t.after(() => store.commit('setSwitchToAudioInBackground', false))
  const page = await openPage('/watch/backgroundv')
  await page.play(await page.load(1), 12)
  setAndroidAppVisible(false)
  const audio = await page.load(2)
  assert.equal(audio.format, 'audio')
  assert.equal(audio.replacesSource, true)
  assert.equal(Math.floor(audio.startTime), 12)
  setAndroidAppVisible(true)
  assert.equal((await page.load(3)).format, 'dash')
})

test('a video that cannot load does not take the title of the one before it', async () => {
  // The app sends its tabs a moment after the page has moved on.
  const route = { path: '/watch/titlevid001', query: {}, hash: '', fullPath: '/watch/titlevid001' }
  const entry = { route, title: 'The one before', titlePending: false, scroll: { left: 0, top: 0 } }
  store.commit('setTabsState', {
    tabs: [{ id: 'app', title: entry.title, contentTitle: entry.title, route, history: [entry], historyIndex: 0 }],
    groups: [],
    closedTabs: [],
    activeTabId: 'app',
    presentedTabId: 'app',
  })
  videos.titlevid002 = { error: 'Not available' }
  const page = await openPage('/watch/titlevid001', { tabId: 'app' })
  await page.load(1)
  const shownTitle = () => videoView(findSession({ sessionId: page.sessionId })).title
  const loadedTitle = shownTitle()
  await core.call('watch.navigate', { sessionId: page.sessionId, route: '/watch/titlevid002' })
  await until(() => page.vm.errorMessage)
  assert.ok(shownTitle())
  assert.ok(![loadedTitle, entry.title, '/watch/titlevid002'].includes(shownTitle()), shownTitle())
  await core.call('watch.navigate', { sessionId: page.sessionId, route: '/watch/titlevid001' })
  assert.equal(store.getters.getTabById('app').historyIndex, 0)
})

test('the next video of a page never gets the title of what the tab showed in between', async () => {
  let revision = 0
  const reportTab = (path, title) => {
    revision += 1
    const route = { path, query: {}, hash: '', fullPath: path }
    store.commit('setTabsState', {
      tabs: [{ id: 'late', title, route, history: [{ route, title, titlePending: false }], historyIndex: 0, syncedNavigationRevision: revision }],
      groups: [],
      closedTabs: [],
      activeTabId: 'late',
      presentedTabId: 'late',
    })
  }
  reportTab('/watch/sourcevid04', 'Video sourcevid04')
  const page = await openPage('/watch/sourcevid04', { tabId: 'late' })
  await page.load(1)
  reportTab('/search/query', 'query')
  // The app reports the next video's page only after it has opened.
  await core.call('watch.navigate', { sessionId: page.sessionId, route: '/watch/sourcevid05', previousRoute: '/search/query' })
  await until(() => page.titles().includes('Video sourcevid05'))
  assert.ok(!page.titles().includes('query'))

  // Opened again while it plays in the mini player, for example from a link, the video has a new entry that needs its title.
  const reported = page.titles().length
  await core.call('watch.navigate', { sessionId: page.sessionId, route: '/watch/sourcevid05' })
  assert.deepEqual(page.titles().slice(reported), ['Video sourcevid05'])
})

test('a paused video stays paused when its tab or another format shows after the core restarted', async () => {
  const played = { position: 40, paused: true, intended: false, hasPosition: true }
  /** What the app does for a page of the core before, whose video had played. */
  const restore = async (page, load) => {
    await page.report(load, 'restored')
    await page.report(load, 'state', played)
    await page.report(load, 'loaded', played, { duration: DURATION })
  }

  const hidden = await openPage('/watch/restoredv01', { tabId: 'hidden', presented: false })
  await restore(hidden, await hidden.load(1))
  await core.call('watch.presented', { sessionId: hidden.sessionId, presented: true })
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.deepEqual(hidden.commands('play'), [])

  const shown = await openPage('/watch/restoredv02')
  await restore(shown, await shown.load(1))
  await core.call('watch.setFormat', { sessionId: shown.sessionId, format: 'legacy' })
  assert.equal((await shown.load(2)).autoplay, false)
})

test('the app hears whether the video that Play in Background starts will play, and why it cannot', async () => {
  const page = await openPage('/watch/expectedv01', { background: 'audio', detached: true })
  const expected = () => page.events('watch.expectsVideo').map(event => event.expected)
  assert.equal(expected()[0], true, 'the service runs from the start')
  assert.equal((await page.load(1)).autoplay, true)
  assert.deepEqual(page.events('watch.failed'), [])

  videos.expectedv02 = { error: 'Not available' }
  await core.call('watch.navigate', { sessionId: page.sessionId, route: '/watch/expectedv02', background: 'audio' })
  const [failure] = await until(() => page.events('watch.failed').length > 0 && page.events('watch.failed'))
  assert.match(failure.message, /Not available/)
  assert.equal(expected().at(-1), false)
})

test('the next video of the mini player leaves the page of its tab alone', async () => {
  const listed = store.state.tabs.tabs
  const route = path => ({ path, query: {}, hash: '', fullPath: path })
  const { groups, closedTabs, activeTabId } = store.state.tabs
  const setTabs = tabs => store.commit('setTabsState', { tabs, groups, closedTabs, activeTabId })
  const history = ['/watch/minivideo01', '/history'].map(path => ({ route: route(path), title: '', titlePending: false, scroll: { left: 0, top: 0 } }))
  setTabs([{ id: 'mini', route: route('/history'), history, historyIndex: 1 }])
  try {
    const page = await openPage('/watch/minivideo01', { tabId: 'mini', detached: true })
    await page.load(1)
    store.commit('addVideoToWatchQueue', { video: { videoId: 'minivideo02', title: 'Next' } })
    await core.call('watch.skipNext', { sessionId: page.sessionId })
    assert.equal((await page.load(2)).videoId, 'minivideo02')
    const tab = store.getters.getTabById('mini')
    assert.equal(tab.route.fullPath, '/history')
    assert.deepEqual(tab.history.map(entry => entry.route.fullPath), ['/watch/minivideo01', '/history'])
    assert.equal(page.vm.canSkipToPreviousVideo, false)
  } finally {
    await closePages()
    setTabs(listed)
  }
})

test('the service stays while a playlist skips an unavailable video, and ends when none is left', async () => {
  const unavailable = { error: 'This video is private' }
  Object.assign(videos, { [PLAYLIST[1]]: unavailable, [PLAYLIST[3]]: unavailable })
  try {
    const page = await openPage(`/watch/${PLAYLIST[0]}?playlistId=${PLAYLIST_ID}`, { background: 'audio', detached: true })
    await page.play(await page.load(1), 5)
    await until(() => findSession({ sessionId: page.sessionId }).parts.playlist?.playlistItems.value.length === PLAYLIST.length)
    await core.call('watch.skipNext', { sessionId: page.sessionId })
    const second = await page.load(2)
    assert.equal(second.videoId, PLAYLIST[2])
    assert.equal(second.autoplay, true)
    assert.ok(page.events('watch.expectsVideo').every(event => event.expected), 'nothing ends the service on the way')
    assert.deepEqual(page.events('watch.failed'), [])

    await page.play(second, 5)
    await core.call('watch.skipNext', { sessionId: page.sessionId })
    await until(() => page.events('watch.failed').length > 0)
    assert.equal(page.events('watch.failed').length, 1)
    assert.equal(page.events('watch.expectsVideo').at(-1).expected, false)
  } finally {
    for (const videoId of [PLAYLIST[1], PLAYLIST[3]]) delete videos[videoId]
  }
})

test('a channel plays with its own volume boost, and changing it leaves the one of the tab', async t => {
  const channelId = 'UCexamplechannel00000000'
  const player = page => findSession({ sessionId: page.sessionId }).player.value
  t.after(async () => {
    await closePages()
    for (const setting of ['EnableChannelSettings', 'ShowVolumeBoostToggle', 'AutoUpdateChannelVolumeBoosts']) store.commit(`set${setting}`, false)
    store.commit('setChannelVolumeBoosts', '{}')
  })
  store.commit('setShowVolumeBoostToggle', true)
  store.commit('setTabVolumeBoost', { tabId: 'boosted', value: 1.25 })
  store.commit('setChannelVolumeBoosts', JSON.stringify({ [channelId]: 1.5 }))

  store.commit('setEnableChannelSettings', false)
  const other = await openPage('/watch/boostedvid1', { tabId: 'boosted' })
  await other.load(1)
  assert.equal(player(other).boost.volumeBoost.value, 1.25)

  store.commit('setEnableChannelSettings', true)
  store.commit('setAutoUpdateChannelVolumeBoosts', true)
  const page = await openPage('/watch/boostedvid2', { tabId: 'boosted' })
  await page.load(1)
  await until(() => player(page).boost.volumeBoost.value === 1.5)
  await core.call('watch.setVolumeBoost', { sessionId: page.sessionId, value: 2 })
  assert.equal(player(page).boost.volumeBoost.value, 2)
  await until(() => JSON.parse(store.getters.getChannelVolumeBoosts)[channelId] === 2)
  assert.equal(store.getters.getTabVolumeBoost('boosted'), 1.25)
})

test('music and live streams start at normal speed, other videos at the usual one', async t => {
  t.after(() => {
    store.commit('setDefaultPlayback', 1)
    delete videos.speedvideo2
    delete videos.speedvideo3
  })
  store.commit('setDefaultPlayback', 1.5)
  assert.equal((await (await openPage('/watch/speedvideo1')).load(1)).playbackRate, 1.5)
  videos.speedvideo2 = { genre: 'Music' }
  videos.speedvideo3 = { liveNow: true, hlsUrl: 'https://media.example/live.m3u8', lengthSeconds: 0 }
  assert.equal((await (await openPage('/watch/speedvideo3')).load(1)).playbackRate, 1)
  const page = await openPage('/watch/speedvideo2')
  const load = await page.load(1)
  assert.equal(load.playbackRate, 1)

  // The viewer picked another speed, which outlives a refused stream.
  await page.play(load, 10)
  await page.report(load, 'rate', { position: 10, rate: 2 }, { value: 2, userSet: true })
  await page.report(load, 'error', { position: 10 }, { code: 1001, httpStatus: 403, url: 'https://media.example/videoplayback' })
  assert.equal((await page.load(2)).playbackRate, 2)
})

test('a typed time of a new SponsorBlock segment is kept until it is saved', async t => {
  t.after(() => { for (const setting of ['UseSponsorBlock', 'SponsorBlockEnableSubmission']) store.commit(`set${setting}`, false) })
  store.commit('setUseSponsorBlock', true)
  store.commit('setSponsorBlockEnableSubmission', true)
  const page = await openPage('/watch/draftvideo1')
  const load = await page.load(1)
  await page.play(load, 10)
  const call = (method, input) => core.call(`sponsorblock.${method}`, { sessionId: page.sessionId, ...input })
  const draft = () => findSession({ sessionId: page.sessionId }).player.value.sponsorBlock.submission.value.drafts[0]
  await call('startDraft')
  await page.report(load, 'timeupdate', { position: 20 })
  await call('endDraft')
  const { id, endTime } = draft()
  await call('editDraft', { id, endTime: '0:30.5' })
  assert.equal(draft().endTime, endTime)
  // Another change saves it too.
  await call('editDraft', { id, category: 'intro' })
  assert.equal(draft().endTime, 30.5)
  await call('editDraft', { id, endTime: '0:25' })
  await call('saveDraft', { id })
  assert.equal(draft().endTime, 25)
  await call('deleteDraft', { id })
})

test('a thread of comments shows its replies, and hides them again', async () => {
  const comment = (commentId, replies) => ({
    commentId,
    author: '@viewer',
    authorId: 'UCexampleviewer000000000',
    authorUrl: '',
    authorThumbnails: [],
    authorIsChannelOwner: false,
    content: `Text of ${commentId}`,
    contentHtml: `Text of ${commentId}`,
    published: 1700000000,
    publishedText: '1 year ago',
    likeCount: 0,
    isPinned: false,
    ...(replies ? { replies: { replyCount: replies, continuation: 'replies' } } : {}),
  })
  const replies = ['reply', ...Array.from({ length: 229 }, (_, index) => `reply${index}`)].map(id => comment(id))
  comments.commentvid1 = {
    '': { comments: [comment('thread', replies.length)] },
    replies: { comments: replies.slice(0, 120), continuation: 'second' },
    second: { comments: replies.slice(120, 200), continuation: 'third' },
    third: { comments: replies.slice(200) },
  }
  const { sessionId } = await openPage('/watch/commentvid1')
  const source = () => { const { comments: section } = findSession({ sessionId }).parts; return { section, tools: section.tools } }
  const shown = () => commentItemsView(source(), {}).items[0]
  await until(() => findSession({ sessionId }).parts.comments)
  await core.call('comments.load', { sessionId })
  await until(() => shown()?.id === 'thread')

  await core.call('comments.toggleReplies', { sessionId, commentId: 'thread' })
  const shownReplies = () => shown().replyRows.filter(row => row.comment)
  const canLoadMore = () => shown().replyRows.some(row => row.button?.action === 'moreReplies')
  const [reply] = await until(() => shownReplies().length > 0 && shownReplies())
  assert.equal(reply.id, 'reply')
  // A long thread shows in steps, and none of its replies may stay out of reach.
  assert.equal(shownReplies().length, 100)
  for (const count of [120, 200, replies.length]) {
    assert.equal(canLoadMore(), true)
    await core.call('comments.moreReplies', { sessionId, commentId: 'thread' })
    assert.equal(shownReplies().length, count)
  }
  assert.equal(canLoadMore(), false)
  await core.call('comments.toggleReplies', { sessionId, commentId: 'thread' })
  assert.equal(shown().line.expanded, false)
})

test('tablets get the saved places of the panels, and what a sheet showed becomes a panel beside the video', async t => {
  t.after(() => {
    store.commit('setUseSponsorBlock', false)
    store.commit('setWatchPageLayout', { start: [], below: [], end: [] })
  })
  store.commit('setUseSponsorBlock', true)
  store.commit('setWatchPageLayout', { start: ['recommendations'], below: ['description', 'comments'], end: ['sponsorBlock', 'summary'] })
  const { sessionId } = await openPage('/watch/layoutvid01')
  const session = findSession({ sessionId })
  const state = () => pageState(session)
  await until(() => session.vm.value.isLoading === false)
  await core.call('watch.layout', { sessionId, phone: true, narrow: true, portrait: true, wide: false, columns: 0 })
  await core.call('watch.openPanel', { sessionId, panel: 'sponsorBlock' })
  assert.equal(state().panels.open, 'sponsorBlock')
  assert.equal(state().actions.some(({ id }) => id === 'customizeLayout'), false)

  await core.call('watch.layout', { sessionId, phone: false, narrow: false, portrait: false, wide: true, columns: 2 })
  await until(() => state().panels.open === null)
  const { places, panels, theater } = state()
  assert.equal(panels.sponsorBlockOpen, true)
  assert.ok(places.shown.includes('sponsorBlock') && places.shown.includes('recommendations'))
  assert.deepEqual(places.twoColumns.start, ['recommendations'])
  assert.deepEqual(places.twoColumns.end.slice(0, 2), ['sponsorBlock', 'summary'])
  // The one column takes both sides, with the long Up Next last.
  assert.deepEqual([places.oneColumn.start, places.oneColumn.end.at(0), places.oneColumn.end.at(-1)], [[], 'sponsorBlock', 'recommendations'])
  assert.equal(theater.possible, true)
  assert.ok(state().actions.some(({ id }) => id === 'customizeLayout'))
})

test('a page of Up Next that failed to load leaves no error to the next video', async t => {
  t.mock.method(console, 'error', () => {})
  const page = await openPage('/watch/upnextvid01')
  await page.load(1)
  page.vm.setRecommendedVideos([{ videoId: 'recommend01' }], async () => { throw new Error('No connection') })
  const upNext = getList(`${page.sessionId}/upNext`)
  await upNext.more()
  assert.deepEqual([upNext.state.error, upNext.options.hasMore()], ['No connection', true])
  await core.call('watch.navigate', { sessionId: page.sessionId, route: '/watch/upnextvid02' })
  await until(() => page.commands('load').some(({ videoId }) => videoId === 'upnextvid02'))
  assert.deepEqual([upNext.state.error, upNext.options.hasMore()], [null, false])
})
