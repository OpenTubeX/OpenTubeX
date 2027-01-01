import assert from 'node:assert/strict'
import test from 'node:test'
import { createStore } from 'vuex'
import { nextTick, ref, shallowReactive } from 'vue'
import downloads from '../../src/renderer/store/modules/downloads.js'
import { watchRouteForVideo } from '../../src/renderer/helpers/downloadPlayback.js'
import { requestQueuedPlayback, takeQueuedPlayback } from '../../src/renderer/helpers/queuedPlayback.js'
import { queuedRoutePath as getQueuedRoutePath, routePlaylistSessionKey } from '../../src/renderer/helpers/playlistSession.js'
import { isExternalMediaHistoryId } from '../../src/renderer/helpers/externalMediaHistory.js'

import watchQueue, {
  createWatchQueueState,
  watchQueueGetters,
  watchQueueMutations,
  persistWatchQueue,
} from '../../src/renderer/store/modules/watch-queue.js'
import { runPlayerComposables } from '../helpers/player-composables.mjs'
import { loadWatch } from '../helpers/watch.mjs'

/** The Watch view's methods. */
async function watchMethods () {
  return (await loadWatch({ showToast () {}, watchRouteForVideo, requestQueuedPlayback, getQueuedRoutePath, routePlaylistSessionKey, isExternalMediaHistoryId })).methods
}

function video (videoId) {
  return { videoId, title: `Video ${videoId}` }
}

function queueStorage(initialItems = []) {
  let saved = JSON.stringify(initialItems)
  return {
    getItem: () => saved,
    setItem: (_key, value) => { saved = value },
  }
}

function persistentQueue(storage) {
  return createStore({ modules: { watchQueue }, plugins: [store => persistWatchQueue(store, storage)] })
}

test('restores pending videos in order with metadata, download routes, and distinct duplicate IDs', () => {
  const storage = queueStorage()
  let store = persistentQueue(storage)
  const downloadedVideo = { ...video('download'), author: 'Channel', route: { path: '/watch/download', query: { downloadId: '42' } } }
  store.commit('addVideoToWatchQueue', { video: video('one') })
  store.commit('addVideoToWatchQueue', { video: downloadedVideo })
  store.commit('addVideoToWatchQueue', { video: downloadedVideo, playNext: true })
  store.commit('moveVideoInWatchQueue', { queueItemId: store.getters.getWatchQueue[1].queueItemId, targetQueueItemId: store.getters.getWatchQueue[2].queueItemId, after: true })

  store = persistentQueue(storage)
  assert.deepEqual(store.getters.getWatchQueue.map(({ queueItemId, ...item }) => item), [downloadedVideo, downloadedVideo, video('one')])
  const ids = store.getters.getWatchQueue.map(item => item.queueItemId)
  store.commit('addVideoToWatchQueue', { video: video('new') })
  assert.equal(new Set([...ids, store.getters.getWatchQueue.at(-1).queueItemId]).size, 4)
})

test('played, removed, deleted-download, and cleared entries stay absent after restart', () => {
  const storage = queueStorage()
  let store = persistentQueue(storage)
  for (const id of ['played', 'removed', 'download', 'remaining']) {
    store.commit('addVideoToWatchQueue', { video: { ...video(id), route: id === 'download' ? { query: { downloadId: '42' } } : undefined } })
  }
  store.commit('removeVideoFromWatchQueue', store.getters.getNextQueuedVideo.queueItemId)
  store.commit('removeVideoFromWatchQueue', store.getters.getWatchQueue[0].queueItemId)
  store.commit('removeYtDlpDownload', 42)
  store = persistentQueue(storage)
  assert.deepEqual(store.getters.getWatchQueue.map(item => item.videoId), ['remaining'])
  store.commit('clearWatchQueue')
  assert.deepEqual(persistentQueue(storage).getters.getWatchQueue, [])
})

test('ignores malformed stored queues and invalid entries', () => {
  for (const saved of ['{', '{}', 'null']) {
    assert.deepEqual(persistentQueue({ getItem: () => saved }).getters.getWatchQueue, [])
  }
  const store = persistentQueue(queueStorage([null, {}, { videoId: 42 }, { videoId: '' }, video('valid')]))
  assert.deepEqual(store.getters.getWatchQueue.map(item => item.videoId), ['valid'])
})

test('storage failures leave the in-memory queue usable', () => {
  const store = persistentQueue({
    getItem() { throw new Error('Storage unavailable') },
    setItem() { throw new Error('Storage full') },
  })
  store.commit('addVideoToWatchQueue', { video: video('one') })
  assert.equal(store.getters.getNextQueuedVideo.videoId, 'one')
  store.commit('clearWatchQueue')
  assert.equal(store.getters.getWatchQueueLength, 0)
})

test('removing a download also removes its queued copies without affecting other sources', () => {
  const store = createStore({
    modules: {
      downloads: { ...downloads, state: () => ({ ytDlpDownloads: { 1: { id: 1 }, 2: { id: 2 } } }) },
      watchQueue,
    }
  })
  for (const downloadId of ['1', '2', '1', undefined]) {
    store.commit('addVideoToWatchQueue', {
      video: { videoId: 'same-video', route: downloadId ? { query: { downloadId } } : undefined },
    })
  }
  store.commit('removeYtDlpDownload', 1)
  assert.equal(store.getters.getYtDlpDownloads[1], undefined)
  assert.equal(store.getters.getYtDlpDownloads[2].id, 2)
  assert.deepEqual(store.getters.getWatchQueue.map(item => item.route?.query.downloadId), ['2', undefined])
})

test('a download deleted while another profile was shown leaves that profile\'s queue once both are loaded', async () => {
  const queued = downloadId => ({ ...video(`download-${downloadId}`), route: { query: { downloadId } } })
  const storage = queueStorage([queued('1'), queued('2'), video('other')])
  const store = createStore({
    modules: {
      downloads: { ...downloads, state: () => ({ ytDlpDownloads: { 2: { id: 2 } }, ytDlpDownloadsLoaded: false }) },
      watchQueue,
    },
    plugins: [store => persistWatchQueue(store, storage)],
  })
  await Promise.resolve()
  // Until the downloads load, a queued one may just not be listed yet
  assert.equal(store.getters.getWatchQueueLength, 3)
  store.commit('setYtDlpDownloadsLoaded')
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(store.getters.getWatchQueue.map(item => item.videoId), ['download-2', 'other'])
})

test('adds videos to the end or front of the watch queue', () => {
  const state = createWatchQueueState()

  watchQueueMutations.addVideoToWatchQueue(state, { video: video('one') })
  watchQueueMutations.addVideoToWatchQueue(state, { video: video('two') })
  watchQueueMutations.addVideoToWatchQueue(state, { video: video('next'), playNext: true })

  assert.deepEqual(state.items.map(item => item.videoId), ['next', 'one', 'two'])
  assert.equal(watchQueueGetters.getNextQueuedVideo(state).videoId, 'next')
  assert.equal(watchQueueGetters.getWatchQueueLength(state), 3)
})

test('appends a batch of videos in order and ignores a replayed batch', () => {
  const state = createWatchQueueState()
  watchQueueMutations.addVideoToWatchQueue(state, { video: video('queued') })
  const payload = { videos: [video('one'), video('two'), video('one')], queueItemIds: ['a', 'b', 'c'] }

  watchQueueMutations.addVideosToWatchQueue(state, payload)
  watchQueueMutations.addVideosToWatchQueue(state, payload)

  assert.deepEqual(state.items.map(item => item.videoId), ['queued', 'one', 'two', 'one'])
  assert.deepEqual(state.items.slice(1).map(item => item.queueItemId), ['a', 'b', 'c'])
  watchQueueMutations.addVideosToWatchQueue(state, { videos: [video('three')] })
  assert.equal(new Set(state.items.map(item => item.queueItemId)).size, 5)
})

test('a queued batch is restored in order after restart', () => {
  const storage = queueStorage()
  persistentQueue(storage).commit('addVideosToWatchQueue', { videos: [video('one'), video('two')] })
  assert.deepEqual(persistentQueue(storage).getters.getWatchQueue.map(item => item.videoId), ['one', 'two'])
})

test('reorders, removes, and clears queued videos', () => {
  const state = createWatchQueueState()
  for (const id of ['one', 'two', 'three']) {
    watchQueueMutations.addVideoToWatchQueue(state, { video: video(id) })
  }

  const secondId = state.items[1].queueItemId
  watchQueueMutations.moveVideoInWatchQueue(state, { queueItemId: secondId, targetQueueItemId: state.items[0].queueItemId })
  assert.deepEqual(state.items.map(item => item.videoId), ['two', 'one', 'three'])

  watchQueueMutations.removeVideoFromWatchQueue(state, secondId)
  assert.deepEqual(state.items.map(item => item.videoId), ['one', 'three'])

  watchQueueMutations.clearWatchQueue(state)
  assert.deepEqual(state.items, [])
})

for (const [name, route, expected] of [
  ['opens online videos normally', undefined, { path: '/watch/saved' }],
  ['preserves the downloaded file route', { path: '/watch/saved', query: { downloadId: '42' } }],
  ['opens a queued video from its download', undefined, { path: '/watch/local', query: { downloadId: '7' } }],
]) {
  test(`queue advancement ${name}`, async () => {
    const navigations = []
    const removed = []
    const videoId = expected?.path.split('/').at(-1) ?? 'saved'
    const queued = { videoId, queueItemId: 1, route }
    const watch = {
      ...await watchMethods(),
      nextQueuedVideo: queued,
      $store: {
        commit: (name, id) => removed.push([name, id]),
        getters: {
          getWellbeingPlaybackBlock: () => null,
          getEnableDownloads: true,
          getYtDlpDownloads: { 7: { id: 7, files: [{ videoId: 'local' }] } },
          getLocalPlaybackDownloadIds: new Map([['local', 7]]),
        },
      },
      tabRoute: { fullPath: '/watch/previous' },
      tabRouter: { resolve: route => ({ fullPath: route.path }), push: route => navigations.push(route) },
      t: key => key,
    }
    assert.equal(watch.playNextQueuedVideo(), true)
    assert.deepEqual(navigations, [route ?? expected])
    assert.deepEqual(removed, [['removeVideoFromWatchQueue', 1], ['setPlayedQueueVideo', queued]])
  })
}

test('a Short that the queue played makes way for the next queued video', async () => {
  const { computed } = await loadWatch({})
  const watch = {
    ...await watchMethods(),
    isPlaybackPresented: () => true,
    handleWatchProgressAutoSaveWhenProgressEnabled() {},
    playNextQueuedVideo: () => true,
    $store: { getters: { getWellbeingPlaybackBlock: () => null }, commit() {} },
    customShortsPlayerActive: true,
    isStandaloneShort: true,
    autoplaysNextShort: false,
    nextQueuedVideo: video('next'),
  }
  for (const [openedFromQueue, continues] of [[true, true], [false, false]]) {
    watch.openedFromQueue = openedFromQueue
    watch.queueContinuesAfterShort = computed.queueContinuesAfterShort.call(watch)
    // The player loops a Short unless this is on
    assert.equal(computed.autoplayEnabled.call(watch), continues)
    assert.equal(watch.continueAfterVideoEnded(), continues)
  }
})

test('bedtime and the daily limit stop autoplay only after the queued videos', async () => {
  const prompts = []
  const watch = {
    ...await watchMethods(),
    queued: true,
    isPlaybackPresented: () => true,
    handleWatchProgressAutoSaveWhenProgressEnabled() {},
    playNextQueuedVideo() { return this.queued },
    $store: {
      getters: { getWellbeingBedtimeWaiting: true, getWellbeingStopsAutoplay: true, getWellbeingPlaybackBlock: () => null },
      commit: (_name, prompt) => prompts.push(prompt),
    },
  }
  assert.equal(watch.continueAfterVideoEnded(), true, 'the queued video plays during bedtime')
  assert.deepEqual(prompts, [])
  watch.queued = false
  assert.equal(watch.continueAfterVideoEnded(), false)
  assert.deepEqual(prompts, ['bedtime'], 'the reminder waits for the end of the queue')
  watch.queued = true
  watch.$store.getters.getWellbeingPlaybackBlock = () => 'watch'
  watch.playNextQueuedVideo = () => assert.fail('a limit that blocks playback must keep the queue')
  assert.equal(watch.continueAfterVideoEnded(), false)
})

test('the playlist a queue interrupted continues once, and starts when autoplay advanced or a skip left a playing video', async () => {
  const route = { path: '/watch/next', query: { playlistId: 'playlist', playlistItemId: 'item' } }
  const pushes = []
  const watch = {
    ...await watchMethods(),
    $store: { commit() {} },
    playlistAfterQueue: { route, queuedPath: '/watch/queued' },
    queuedPlaybackVideoId: null,
    watchingPlaylist: false,
    autoplayCountdown: null,
    paused: true,
    $refs: {},
    isPlaybackPaused() { return this.paused },
    abortAutoplayCountdown() {},
    get returnsToPlaylist() { return this.playlistAfterQueue !== null },
    playNextQueuedVideo: () => false,
    tabRouter: { push: next => pushes.push(next) },
    t: key => key,
  }
  watch.handleSkipToNext()
  assert.deepEqual(pushes, [route])
  assert.equal(watch.queuedPlaybackVideoId, null, 'a skip while paused leaves starting it to Start Videos Automatically')

  watch.playlistAfterQueue = { route, queuedPath: '/watch/queued' }
  watch.paused = false
  watch.handleSkipToNext()
  assert.equal(watch.queuedPlaybackVideoId, 'next', 'a skip while playing keeps playing')
  watch.paused = true
  assert.equal(watch.skipKeepsPlaying(), true, 'another skip before the video starts keeps its start')
  watch.queuedPlaybackVideoId = null
  watch.$refs = { player: { isPlaybackIntended: () => true } }
  assert.equal(watch.skipKeepsPlaying(), true, 'a video waiting to start or switching formats keeps its start too')
  watch.$refs = {}
  pushes.length = 1

  watch.playlistAfterQueue = { route, queuedPath: '/watch/queued' }
  assert.equal(watch.returnToPlaylistAfterQueue(), true)
  assert.equal(watch.queuedPlaybackVideoId, 'next', 'autoplay starts the playlist video')
  assert.equal(watch.returnToPlaylistAfterQueue(), false, 'the playlist continues only once')
  assert.equal(pushes.length, 2)

  // An episode of the playlist plays on the media page, which the request starts.
  const episode = { path: '/external-media', query: { url: 'https://media.example.test/episode', playlistId: 'playlist', playlistItemId: 'episode' } }
  watch.tabId = 'tab'
  watch.tabRouter.resolve = next => ({ fullPath: `${next.path}?${new URLSearchParams(next.query)}` })
  watch.queuedPlaybackVideoId = null
  watch.playlistAfterQueue = { route: episode, queuedPath: '/watch/queued' }
  assert.equal(watch.returnToPlaylistAfterQueue(), true)
  assert.equal(watch.queuedPlaybackVideoId, null)
  assert.equal(takeQueuedPlayback('tab', watch.tabRouter.resolve(episode).fullPath), true)
})

test('a queued video from another playlist keeps the interrupted playlist to continue with', async () => {
  const original = { path: '/watch/a2', query: { playlistId: 'a' } }
  const queue = [
    { videoId: 'b1', queueItemId: 1, route: { path: '/watch/b1', query: { playlistId: 'b' } } },
    { videoId: 'c', queueItemId: 2, route: { path: '/watch/c', query: { downloadId: '7' } } },
  ]
  const watch = {
    ...await watchMethods(),
    get nextQueuedVideo() { return queue[0] },
    playlistAfterQueue: null,
    watchingPlaylist: true,
    $refs: { watchVideoPlaylist: { getNextVideoRoute: () => original } },
    $store: { commit: (name) => { if (name === 'removeVideoFromWatchQueue') queue.shift() }, getters: { getWellbeingPlaybackBlock: () => null } },
    tabRouter: { resolve: route => ({ fullPath: `${route.path}?${new URLSearchParams(route.query)}` }), push() {} },
    tabRoute: { fullPath: '/watch/a1?playlistId=a' },
    t: key => key,
  }
  watch.playNextQueuedVideo()
  assert.equal(watch.playlistAfterQueue.route, original)
  assert.equal(watch.playlistAfterQueue.queuedPath, '/watch/b1?playlistId=b')

  // The queued video opened with its own playlist
  watch.tabRoute = { fullPath: '/watch/b1?playlistId=b' }
  watch.$refs.watchVideoPlaylist.getNextVideoRoute = () => ({ path: '/watch/b2', query: { playlistId: 'b' } })
  watch.playNextQueuedVideo()
  assert.equal(watch.playlistAfterQueue.route, original, 'the playlist the queue interrupted continues')
  assert.equal(watch.playlistAfterQueue.queuedPath, '/watch/c?downloadId=7')
  // A reload after a stream error resumes the queued video at its position
  assert.equal(watch.queuedRoutePath('/watch/c?downloadId=7&oneTimeTimestamp=12'), watch.playlistAfterQueue.queuedPath)
})

test('queued downloads explicitly start after loading even when general autoplay is disabled', async () => {
  const watch = {
    ...await watchMethods(),
    nextQueuedVideo: { videoId: 'saved', queueItemId: 1, route: { path: '/watch/saved', query: { downloadId: '42' } } },
    $store: { commit() {}, getters: { getAutoplayVideos: false, getWellbeingPlaybackBlock: () => null } },
    tabRouter: { resolve: route => ({ fullPath: route.path }), push() {} },
    t: key => key,
    isLoading: false,
    preparingVideoLoadGeneration: null,
    localFilePlayback: true,
    videoPlayerLoaded: true,
    videoId: 'previous',
    tabRoute: { fullPath: '/watch/previous', query: { downloadId: '42' } },
    isCurrentlyPresented: () => true,
    isPlaybackPresented: () => true,
    showSecondaryContent() {},
  }
  watch.playNextQueuedVideo()
  watch.videoId = 'saved'
  const autoplay = async (active, presentedOutsideTab = false, openedInBackground = false) => (await runPlayerComposables(['useAutoplay'], {
    store: watch.$store,
    isActiveTab: { value: active },
    presentedOutsideTab: { value: presentedOutsideTab },
    props: { autoplayRequested: watch.queuedPlaybackVideoId === watch.videoId, openedInBackground, playsSilentlyInBackground: false },
  })).autoplayVideos.value
  assert.equal(await autoplay(true), true, 'the next queued file starts without enabling general autoplay')
  assert.equal(await autoplay(true, false, true), true, 'a queued file that loaded in a background tab starts when the tab opens, whatever its setting')
  assert.equal(await autoplay(false), false, 'a hidden tab must not start playing')
  assert.equal(await autoplay(false, true), true, 'the mini player of a hidden Watch page starts the next queued file')
  await watch.handleVideoLoaded({ duration: 4 })
  assert.equal(watch.queuedPlaybackVideoId, null, 'the start request is consumed for later visits')
})

test('playlist and recommendation autoplay start the next video even when general autoplay is disabled', async () => {
  const actions = []
  const watch = {
    ...await watchMethods(),
    watchingPlaylist: true,
    isOffline: false,
    videoId: 'current',
    queuedPlaybackVideoId: null,
    abortAutoplayCountdown() { this.autoplayCountdown = null },
    watchedElsewherePlaylists: new Set(),
    $store: { getters: {} },
    tabRouter: { push() {} },
    t: key => key,
    $refs: {
      player: { isPaused: () => true, setCurrentTime: time => actions.push(['seek', time]), play: () => actions.push(['play']) },
      watchVideoPlaylist: { playNextVideo: options => { actions.push(['next', options]); return 'next' } },
    },
  }
  watch.playNextVideoNow(false)
  assert.equal(watch.queuedPlaybackVideoId, 'next', 'the next playlist video starts')
  assert.equal(actions[0][1].autoplay, true, 'a restart of the same video plays it too')

  actions.length = 0
  watch.restartCurrentVideo(false)
  assert.deepEqual(actions, [['seek', 0]], 'a manual restart keeps the video paused')

  watch.videoId = 'next'
  watch.handleUnavailablePlaylistVideoSkipped('after')
  assert.equal(watch.queuedPlaybackVideoId, 'after', 'skipping an unavailable video keeps the start request')

  watch.queuedPlaybackVideoId = null
  watch.handleUnavailablePlaylistVideoSkipped('later')
  assert.equal(watch.queuedPlaybackVideoId, null, 'skipping from a manually opened video keeps it paused')

  watch.watchingPlaylist = false
  watch.autoplayCountdown = { video: { videoId: 'recommended' } }
  watch.playNextVideoNow()
  assert.equal(watch.queuedPlaybackVideoId, 'recommended', 'the next recommended video starts')
})

// A reload after a stream error adds oneTimeTimestamp to the current route
for (const timestamp of ['', '&timestamp=0.25', '&oneTimeTimestamp=12']) {
  test(`a queued duplicate of the current download replays${timestamp ? ` from a route with ${timestamp.slice(1)}` : ' without a route change'}`, async () => {
    const route = { path: '/watch/saved', query: { downloadId: '42' } }
    const actions = []
    const watch = {
      ...await watchMethods(),
      nextQueuedVideo: { videoId: 'saved', queueItemId: 1, route },
      tabRoute: { fullPath: '/watch/saved?downloadId=42' + timestamp },
      tabRouter: { resolve: () => ({ fullPath: '/watch/saved?downloadId=42' }), push() { assert.fail('duplicate must not navigate') } },
      blockPlaybackForWellbeing: () => false,
      getWellbeingPlaybackSeconds: () => null,
      $store: { commit: (name, id) => actions.push([name, id]) },
      t: key => key,
      $refs: { player: { setCurrentTime: time => actions.push(['seek', time]), play: () => actions.push(['play']) } },
      watchedElsewherePlaylists: new Set(),
    }
    assert.equal(watch.playNextQueuedVideo(), true)
    assert.deepEqual(actions, [['removeVideoFromWatchQueue', 1], ['seek', 0], ['play']])
  })
}

test('queued autoplay ends after playback starts so later source loads obey the preference', async () => {
  const player = await runPlayerComposables(['useAutoplay', 'useMediaEvents'], {
    props: { autoplayRequested: true },
    store: { getters: { getAutoplayVideos: false } },
    isActiveTab: { value: true },
    shortsNavigationSuspended: { value: false },
    hasPlaybackPosition: { value: false },
    showPoster: { value: true },
  })
  assert.equal(player.autoplayVideos.value, true)
  player.handlePlaying()
  assert.equal(player.autoplayVideos.value, false, 'a consumed queue request must not leave autoplay enabled for later source loads')
})

test('an explicit queue request starts a SABR replacement without re-enabling preference autoplay', async () => {
  const { autoplayRequested, isActiveTab, autoplayVideos: autoplay } = await runPlayerComposables(['useAutoplay'], {
    isActiveTab: ref(true),
    presentedOutsideTab: { value: false },
    props: { suppressAutoplayAfterSabrReload: true, playsSilentlyInBackground: false },
    store: { getters: { getAutoplayVideos: true } },
  })
  assert.equal(autoplay.value, false, 'a paused SABR replacement must stay paused')
  autoplayRequested.value = true
  assert.equal(autoplay.value, true, 'a later explicit queue request must start')
  isActiveTab.value = false
  assert.equal(autoplay.value, false, 'queue requests must still respect the active tab')
  isActiveTab.value = true
  autoplayRequested.value = false
  assert.equal(autoplay.value, false, 'consuming the queue request must retain the original suppression')
})

// What changes while the first source loads, and whether a queued request restarts the source
const initialLoadCases = {
  'source switches during initial loading': [['source'], true],
  'format fallbacks after a source switch': [['source', 'format'], true],
  'format fallbacks during initial loading': [['format'], false],
  'fresh loads': [[], false],
}

for (const format of ['dash', 'legacy']) {
  for (const queued of [true, false]) {
    for (const [loadCase, [changes, restartsSource]] of Object.entries(initialLoadCases)) {
      const restart = queued && restartsSource
      test(`${queued ? 'queued' : 'manual'} ${format} ${loadCase} ${restart ? 'start at zero' : 'preserve the requested start'}`, async () => {
        const starts = []
        const props = shallowReactive({ format, playbackSourceKey: 0, startTime: 2, autoplayRequested: queued, localFilePlayback: true, captions: [] })
        const { performFirstLoad } = await runPlayerComposables(['usePlaybackSource'], {
          props,
          hasLoaded: ref(false),
          hasMultipleAudioTracks: ref(false),
          player: { configure () {}, getConfiguration: () => ({ abr: { enabled: true } }), getVariantTracks: () => [] },
          ui: {},
          unloadForFormatSwitch: async () => {},
          loadPlaybackSource: async (_url, start) => starts.push(start),
          setLegacyQuality: async start => starts.push(start),
        })
        if (changes.length === 0) await performFirstLoad()
        for (const change of changes) {
          if (change === 'source') props.playbackSourceKey++
          else props.format = format === 'dash' ? 'legacy' : 'dash'
          await nextTick()
          await new Promise(resolve => setImmediate(resolve))
        }
        assert.deepEqual(starts, starts.map(() => restart ? 0 : 2))
        assert.equal(starts.length, Math.max(changes.length, 1))
      })
    }
  }
}
