import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { computed, nextTick, reactive, ref, shallowRef, toRaw, triggerRef, watch as observe } from 'vue'
import { usesInvidiousApi } from '../../src/apiBackends.js'
import {
  fillMissingPlaylistVideoDurations,
  getSortedPlaylistItems,
  isDurationSortOrder,
  getSortedRemotePlaylistItems,
  isPlaylistSortOrder,
  SORT_BY_VALUES,
} from '../../src/renderer/helpers/playlists.js'
import { parseInRequestLanguage } from '../../src/renderer/helpers/youtube-text.js'
import { isExternalMediaHistoryId, savedVideoRoute } from '../../src/renderer/helpers/externalMediaHistory.js'
import { shuffleItems } from '../../src/renderer/helpers/playlistSession.js'

const playlistSource = readFileSync(new URL('../../src/renderer/components/WatchVideoPlaylist/WatchVideoPlaylist.vue', import.meta.url), 'utf8')
const watchSource = readFileSync(new URL('../../src/renderer/views/Watch/Watch.js', import.meta.url), 'utf8')
function extractSourceBetweenMarkers(source, start, end) {
  const from = source.indexOf(start)
  const to = source.indexOf(end, from)
  assert.ok(from >= 0 && to > from)
  return source.slice(from, to)
}

function harness({ laterPageError = null, backend = 'local' } = {}) {
  const items = [{ videoId: 'first', title: 'First video' }, { videoId: 'second', title: 'Second video' }]
  const playlistItems = shallowRef([])
  const randomizedPlaylistItems = shallowRef([])
  const shuffleEnabled = ref(false)
  const props = reactive({ playlistId: 'youtube-playlist', videoId: 'first' })
  const isFetchingPlaylistContinuation = ref(false)
  const hasUnloadedPlaylistVideos = ref(false)
  const loopEnabled = ref(false)
  const isLoading = ref(false)
  const errors = []
  const toasts = []
  const router = {
    push() {},
    resolve: ({ path }) => ({ path, query: {}, fullPath: path }),
    currentRoute: computed(() => ({ path: `/watch/${props.videoId}`, query: {}, fullPath: `/watch/${props.videoId}` })),
  }
  let finishContinuation
  let failContinuation
  const continuation = new Promise((resolve, reject) => { finishContinuation = resolve; failContinuation = reject })
  const context = {
    playlistLoadGeneration: 0,
    props,
    randomizedPlaylistItems,
    shuffleEnabled,
    loopEnabled,
    isUserPlaylist: ref(false),
    isFetchingPlaylistContinuation,
    hasUnloadedPlaylistVideos,
    computed,
    watch: observe,
    nextTick,
    triggerRef,
    playlistContinuationFailed: ref(false),
    playlistPanelNearEnd: ref(false),
    requestedPlaylistVideoCount: ref(0),
    reversePlaylist: ref(false),
    remotePlaylistSortOrder: ref(SORT_BY_VALUES.Custom),
    locale: ref('en-US'),
    SORT_BY_VALUES,
    isPlaylistSortOrder,
    isExternalMediaHistoryId,
    savedVideoRoute,
    isDurationSortOrder,
    getSortedRemotePlaylistItems,
    fillMissingPlaylistVideoDurations,
    getSortedPlaylistItems,
    toRaw,
    updatePlaylistPanelNearEnd() {},
    isLoading,
    playlistItems,
    getPlaylistInfoRun: false,
    playlistTitle: ref(''),
    playlistTotalVideoCount: ref(0),
    channelName: ref(''),
    channelId: ref(''),
    store: { commit() {}, getters: { getHistoryCacheById: {} } },
    playlistCacheTabId: 'android-tab',
    navigationDownloadId: () => undefined,
    process: { env: { SUPPORTS_LOCAL_API: true } },
    backendPreference: ref(backend),
    usesInvidiousApi,
    applyReversePlaylistState: videos => videos.slice(),
    findIndexOfCurrentVideoInPlaylist: videos => videos.findIndex(item => item.videoId === props.videoId),
    remotePlaylistItemIndex: () => null,
    getLocalCachedFeedContinuation: () => continuation,
    parseLocalPlaylistVideos: videos => videos,
    parseVisibleLocalPlaylistVideos: videos => videos,
    parseInRequestLanguage,
    getLocalPlaylistContinuation: async () => {
      if (laterPageError) throw laterPageError
      return null
    },
    expectedAutoSkipItem: null,
    shuffleItems,
    router,
    showToast: toast => toasts.push(toast),
    showApiErrorToast: (_message, error) => errors.push(error),
    t: key => key,
    console: { error: error => errors.push(error) },
  }
  const load = vm.runInNewContext(`${extractSourceBetweenMarkers(playlistSource, 'function appendPlaylistVideos(', '\nasync function getPlaylistInformationLocal(')}\nloadCachedPlaylistInformation`, context)
  const shuffle = vm.runInNewContext(`${extractSourceBetweenMarkers(playlistSource, 'function shufflePlaylistItems(', '\nconst playlistItemsWrapper =')}\nshufflePlaylistItems`, context)
  const state = vm.runInNewContext(`${extractSourceBetweenMarkers(playlistSource, 'const currentVideoIndexZeroBased =', '\nwatch(')}\n;({ nextVideo, upcomingVideos, playlistUnavailableVideoCount, isWaitingForNextVideo })`, context)

  const shouldStop = vm.runInNewContext(`${extractSourceBetweenMarkers(playlistSource, 'const videoIsLastInInPlaylistItems =', '\n/**\n * Index that')}\nshouldStopDueToPlaylistEnd`, context)
  const playNext = vm.runInNewContext(`${extractSourceBetweenMarkers(playlistSource, 'function playNextVideo(', '\n/**\n * @param {{ autoplay?: boolean }} [options] whether to start the previous entry')}\nplayNextVideo`, context)
  const watch = {
    isCurrentlyPresented: () => true,
    isPlaybackPresented: () => true,
    handleWatchProgressAutoSaveWhenProgressEnabled() {},
    customShortsPlayerActive: false,
    isStandaloneShort: false,
    playNextQueuedVideo: () => false,
    returnToPlaylistAfterQueue: () => false,
    autoplayEnabled: true,
    blockVideoAutoplay: false,
    watchingPlaylist: true,
    $refs: {
      watchVideoPlaylist: {
        get nextVideo() { return state.nextVideo.value },
        get isWaitingForNextVideo() { return state.isWaitingForNextVideo.value },
        get isFetchingPlaylistContinuation() { return isFetchingPlaylistContinuation.value },
        get shouldStopDueToPlaylistEnd() { return shouldStop.value },
        playNextVideo: () => playNext(),
        resetUnavailableSkipChain() {},
      }
    },
    defaultInterval: 5,
    addToYouTubeWatchHistory() {},
    dropQueuedCopyOfCurrentVideo() {},
    blockPlaybackForWellbeing: () => false,
    switchToAudioInBackground() {},
    $store: { getters: { getAvoidTranslation: 'never', getWellbeingPlaybackBlock: () => null }, commit() {} },
  }
  const tabMediaCoordinator = { releaseEndedPlayback() {} }
  // The countdown's running timers, so tests can tell whether cancelling stops them all
  const timers = new Set()
  let nextTimer = 1
  const startTimer = () => { timers.add(nextTimer); return nextTimer++ }
  const stopTimer = id => { timers.delete(id) }
  const ended = vm.runInNewContext(`({${extractSourceBetweenMarkers(watchSource, '    handleVideoEnded: function () {', '\n    playNextVideoNow:')} })`, {
    setTimeout: startTimer, setInterval: startTimer, clearTimeout: stopTimer, clearInterval: stopTimer, Date, tabMediaCoordinator,
  })
  watch.continueAfterVideoEnded = () => ended.continueAfterVideoEnded.call(watch)
  watch.showWellbeingPromptAtEnd = () => ended.showWellbeingPromptAtEnd.call(watch)
  watch.handleVideoEnded = () => ended.handleVideoEnded.call(watch)
  watch.stopAfterVideoEnded = () => ended.stopAfterVideoEnded.call(watch)
  Object.assign(watch, vm.runInNewContext(`({${extractSourceBetweenMarkers(watchSource, '    handleUpcomingPlaylistVideosChange(videos) {', '\n    preloadUpcomingYtDlpPlaybackSources(')} })`))
  const cancel = vm.runInNewContext(`({${extractSourceBetweenMarkers(watchSource, '    abortAutoplayCountdown: function (', '\n    handleRouteChange:')} })`, {
    clearTimeout: stopTimer, clearInterval: stopTimer, tabMediaCoordinator,
  }).abortAutoplayCountdown
  const replay = vm.runInNewContext(`({${extractSourceBetweenMarkers(watchSource, '    handleVideoPlay() {', '\n    handlePlayerSeeking()')} })`, {
    markVideoNotificationsRead() {}, removeDownloadNotifications() {},
  }).handleVideoPlay
  context.emit = (_name, videos) => watch.handleUpcomingPlaylistVideosChange(videos)
  return {
    observeUpcoming: t => t.after(vm.runInNewContext(extractSourceBetweenMarkers(playlistSource, '\nwatch(', '\nconst playlistPageLinkTo'), context)),
    toasts,
    notifyUpcoming: () => watch.handleUpcomingPlaylistVideosChange(state.upcomingVideos.value),
    cancelAutoplay: () => cancel.call(watch, true),
    replayVideo: () => replay.call(watch),
    items,
    playlistItems,
    isLoading,
    errors,
    watch,
    loopEnabled,
    nextVideo: state.nextVideo,
    unavailableCount: state.playlistUnavailableVideoCount,
    props,
    randomizedPlaylistItems,
    changePlaylist: playlistId => { props.playlistId = playlistId; context.playlistLoadGeneration += 1 },
    enableShuffle: () => { shuffleEnabled.value = true; shuffle() },
    load: () => load({
      id: 'youtube-playlist',
      title: 'YouTube playlist',
      totalVideoCount: 100,
      channelName: 'Test',
      channelId: 'channel',
      items,
      continuationData: 'continuation'
    }),
    finishContinuation,
    failContinuation,
    router,
    playNext,
    endVideo: () => watch.handleVideoEnded(),
    timers,
  }
}

test('cancelling stops the countdown of a video that ended again during it', async () => {
  const state = harness()
  state.load()
  state.endVideo()
  // Seeking back and playing to the end again restarts the countdown
  state.endVideo()
  assert.equal(state.watch.autoplayCountdown?.video.videoId, 'second')
  state.cancelAutoplay()
  assert.equal(state.timers.size, 0, 'a timer of the first countdown would still start the next video')
})

test('YouTube playlist autoplay uses cached next videos while a later page is loading', async () => {
  const state = harness()
  const loading = state.load()
  state.endVideo()
  assert.equal(state.watch.autoplayCountdown?.video.videoId, 'second')
  state.finishContinuation({ items: [{ videoId: 'third' }] })
  await loading
  assert.deepEqual(state.playlistItems.value.map(video => video.videoId), ['first', 'second', 'third'])
  assert.deepEqual(state.items.map(video => video.videoId), ['first', 'second'])
})

test('a playlist that the local API fallback loaded keeps loading later pages with another backend selected', async () => {
  const state = harness({ backend: 'yattee' })
  const loading = state.load()
  state.finishContinuation({ items: [{ videoId: 'third' }] })
  await loading
  assert.deepEqual(state.playlistItems.value.map(video => video.videoId), ['first', 'second', 'third'])
})

test('a later continuation failure preserves pages already loaded for autoplay', async () => {
  const failure = new Error('Later page failed')
  const state = harness({ laterPageError: failure })
  const loading = state.load()
  state.finishContinuation({ items: [{ videoId: 'third' }], has_continuation: true })
  await loading
  state.endVideo()
  assert.equal(state.watch.autoplayCountdown?.video.videoId, 'second')
  assert.deepEqual(state.playlistItems.value.map(video => video.videoId), ['first', 'second', 'third'])
  assert.equal(state.isLoading.value, false)
  assert.ok(state.errors.includes(failure))
})

test('a cached continuation cannot replace a different playlist after navigation', async () => {
  const state = harness()
  const loading = state.load()
  state.changePlaylist('different-playlist')
  state.playlistItems.value = [{ videoId: 'different' }]
  state.finishContinuation({ items: [{ videoId: 'third' }] })
  await loading
  assert.deepEqual(state.playlistItems.value.map(video => video.videoId), ['different'])
})

test('a cached continuation cannot extend a later visit of the same playlist', async t => {
  const state = harness()
  state.observeUpcoming(t)
  const loading = state.load()
  state.changePlaylist('different-playlist')
  state.changePlaylist('youtube-playlist')
  state.playlistItems.value = [{ videoId: 'newer' }]
  state.finishContinuation({ items: [{ videoId: 'third' }] })
  await loading
  assert.deepEqual(state.playlistItems.value.map(video => video.videoId), ['newer'])
})

test('pages arriving during shuffle extend the existing playback order', async () => {
  const state = harness()
  const loading = state.load()
  state.enableShuffle()
  state.props.videoId = 'second'
  state.finishContinuation({ items: [{ videoId: 'third' }, { videoId: 'fourth' }] })
  await loading
  const shuffledIds = state.randomizedPlaylistItems.value.map(video => video.videoId)
  assert.deepEqual(shuffledIds.slice(0, 2), ['first', 'second'])
  assert.deepEqual(shuffledIds.slice(2).sort(), ['fourth', 'third'])
  state.endVideo()
  assert.ok(['third', 'fourth'].includes(state.watch.autoplayCountdown?.video.videoId))
})

for (const loop of [false, true]) {
  test(`pending pages do not wrap at the last cached video with loop ${loop}`, async () => {
    const state = harness()
    const loading = state.load()
    state.loopEnabled.value = loop
    state.props.videoId = 'second'
    assert.equal(state.nextVideo.value, null)
    state.endVideo()
    assert.equal(state.watch.autoplayCountdown, undefined)
    assert.equal(state.watch.waitingForPlaylistContinuation, true)
    state.finishContinuation({ items: [{ videoId: 'third' }] })
    await loading
    assert.equal(state.nextVideo.value.videoId, 'third')
    state.notifyUpcoming()
    assert.equal(state.watch.autoplayCountdown.video.videoId, 'third')
    const countdown = state.watch.autoplayCountdown
    state.notifyUpcoming()
    assert.equal(state.watch.autoplayCountdown, countdown)
  })
}

test('unloaded entries are not reported as unavailable during or after failed pagination', async () => {
  const state = harness()
  const loading = state.load()
  assert.equal(state.unavailableCount.value, 0)
  state.failContinuation(new Error('Continuation failed'))
  await loading
  assert.equal(state.unavailableCount.value, 0)
})

test('unavailable entries are counted after pagination succeeds', async () => {
  const state = harness()
  const loading = state.load()
  assert.equal(state.unavailableCount.value, 0)
  state.finishContinuation({ items: [{ videoId: 'third' }] })
  await loading
  assert.equal(state.unavailableCount.value, 97)
})

for (const action of ['cancelAutoplay', 'replayVideo']) {
  test(`${action} prevents delayed pages from restarting autoplay`, async () => {
    const state = harness()
    const loading = state.load()
    state.props.videoId = 'second'
    state.endVideo()
    assert.equal(state.watch.waitingForPlaylistContinuation, true)
    state[action]()
    state.finishContinuation({ items: [{ videoId: 'third' }] })
    await loading
    state.notifyUpcoming()
    assert.equal(state.watch.waitingForPlaylistContinuation, false)
    assert.ok(state.watch.autoplayCountdown == null)
  })
}

for (const result of ['empty', 'failed']) {
  test(`${result === 'empty' ? 'An empty' : 'A failed'} boundary continuation clears waiting and reports the playlist end`, async t => {
    const state = harness()
    state.observeUpcoming(t)
    const loading = state.load()
    state.props.videoId = 'second'
    state.endVideo()
    await nextTick()
    assert.equal(state.watch.waitingForPlaylistContinuation, true)
    if (result === 'failed') state.failContinuation(new Error('Continuation failed'))
    else state.finishContinuation({ items: [] })
    await loading
    await nextTick()
    assert.equal(state.watch.waitingForPlaylistContinuation, false)
    assert.equal(state.toasts.at(-1)?.message, 'The playlist has ended. Enable loop to continue playing')
    assert.ok(state.watch.autoplayCountdown == null)
  })
}

test('manual next-video navigation does not restart the playlist when the current video is on a failed page', async () => {
  const state = harness()
  const pushes = []
  state.router.push = route => pushes.push(route)
  state.props.videoId = 'third'
  const loading = state.load()
  state.failContinuation(new Error('Continuation failed'))
  await loading
  state.playNext()
  assert.deepEqual(pushes, [])

  state.props.videoId = 'first'
  state.playNext()
  assert.equal(pushes[0]?.path, '/watch/second')
})
