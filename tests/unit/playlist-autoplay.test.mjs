import assert from 'node:assert/strict'
import test from 'node:test'
import { nextTick } from 'vue'

import { mountWatchPlaylist } from '../helpers/watch-playlist.mjs'
import { loadWatch } from '../helpers/watch.mjs'

/** The playlist of a Watch view, and the methods of that view which advance it. */
async function harness({ laterPageError = null, backend = 'local' } = {}) {
  const items = [{ videoId: 'first', title: 'First video' }, { videoId: 'second', title: 'Second video' }]
  const errors = []
  const toasts = []
  const { promise: continuation, resolve: finishContinuation, reject: failContinuation } = Promise.withResolvers()
  const router = {
    push() {},
    resolve: ({ path }) => ({ path, query: {}, fullPath: path }),
    currentRoute: { get value() { return router.resolve({ path: `/watch/${props.videoId}` }) } },
  }
  // The playlist reports its upcoming videos while it mounts
  const watch = { handleUpcomingPlaylistVideosChange() {} }
  const { props, bindings: playlist, unmount } = await mountWatchPlaylist({
    playlistId: 'youtube-playlist',
    videoId: 'first',
    onUpcomingVideosChange: videos => watch.handleUpcomingPlaylistVideosChange(videos),
  }, {
    useRouter: () => router,
    getLocalCachedFeedContinuation: () => continuation,
    // Playlists that a test navigates to keep loading
    requestLocalWithFallback: () => new Promise(() => {}),
    invidiousGetPlaylistInfo: () => new Promise(() => {}),
    parseLocalPlaylistPage: videos => videos,
    getLocalPlaylistContinuation: async () => {
      if (laterPageError) throw laterPageError
      return null
    },
    showToast: toast => toasts.push(toast),
    showApiErrorToast: (_message, error) => errors.push(error),
    console: { error: error => errors.push(error) },
  }, { getBackendPreference: backend })
  // The countdown's running timers, so tests can tell whether cancelling stops them all
  const timers = new Set()
  let nextTimer = 1
  const startTimer = () => { timers.add(nextTimer); return nextTimer++ }
  const stopTimer = id => { timers.delete(id) }
  const { methods } = await loadWatch({
    setTimeout: startTimer, clearTimeout: stopTimer,
  })
  Object.assign(watch, methods, {
    customShortsPlayerActive: false,
    isStandaloneShort: false,
    autoplayEnabled: true,
    autoplayCountdown: null,
    blockVideoAutoplay: false,
    watchingPlaylist: true,
    $refs: {
      watchVideoPlaylist: Object.defineProperties({ playNextVideo: playlist.playNextVideo, resetUnavailableSkipChain: playlist.resetUnavailableSkipChain }, Object.fromEntries(
        ['nextVideo', 'isWaitingForNextVideo', 'isFetchingPlaylistContinuation', 'shouldStopDueToPlaylistEnd']
          .map(name => [name, { get: () => playlist[name].value }])
      )),
    },
    defaultInterval: 5,
    $store: { getters: { getAvoidTranslation: 'never', getWellbeingPlaybackBlock: () => null }, commit() {} },
    isCurrentlyPresented: () => true,
    isPlaybackPresented: () => true,
    handleWatchProgressAutoSaveWhenProgressEnabled() {},
    playNextQueuedVideo: () => false,
    returnToPlaylistAfterQueue: () => false,
    addToYouTubeWatchHistory() {},
    dropQueuedCopyOfCurrentVideo() {},
    blockPlaybackForWellbeing: () => false,
    switchToAudioInBackground() {},
  })
  return {
    ...playlist,
    unmount,
    toasts,
    notifyUpcoming: () => watch.handleUpcomingPlaylistVideosChange(playlist.upcomingVideos.value),
    cancelAutoplay: () => watch.abortAutoplayCountdown(true),
    replayVideo: () => watch.handleVideoPlay(),
    items,
    errors,
    watch,
    play: videoId => { props.videoId = videoId; return nextTick() },
    changePlaylist: playlistId => { props.playlistId = playlistId; return nextTick() },
    enableShuffle: () => { playlist.shuffleEnabled.value = true; playlist.shufflePlaylistItems() },
    load: () => playlist.loadCachedPlaylistInformation({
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
    endVideo: () => watch.handleVideoEnded(),
    timers,
  }
}

test('cancelling stops the countdown of a video that ended again during it', async () => {
  const state = await harness()
  state.load()
  state.endVideo()
  // Seeking back and playing to the end again restarts the countdown
  state.endVideo()
  assert.equal(state.watch.autoplayCountdown?.video.videoId, 'second')
  state.cancelAutoplay()
  assert.equal(state.timers.size, 0, 'a timer of the first countdown would still start the next video')
})

test('YouTube playlist autoplay uses cached next videos while a later page is loading', async () => {
  const state = await harness()
  const loading = state.load()
  state.endVideo()
  assert.equal(state.watch.autoplayCountdown?.video.videoId, 'second')
  state.finishContinuation({ items: [{ videoId: 'third' }] })
  await loading
  assert.deepEqual(state.playlistItems.value.map(video => video.videoId), ['first', 'second', 'third'])
  assert.deepEqual(state.items.map(video => video.videoId), ['first', 'second'])
})

test('a playlist that the local API fallback loaded keeps loading later pages with another backend selected', async () => {
  const state = await harness({ backend: 'yattee' })
  const loading = state.load()
  state.finishContinuation({ items: [{ videoId: 'third' }] })
  await loading
  assert.deepEqual(state.playlistItems.value.map(video => video.videoId), ['first', 'second', 'third'])
})

test('a later continuation failure preserves pages already loaded for autoplay', async () => {
  const failure = new Error('Later page failed')
  const state = await harness({ laterPageError: failure })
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
  const state = await harness()
  const loading = state.load()
  await state.changePlaylist('different-playlist')
  state.playlistItems.value = [{ videoId: 'different' }]
  state.finishContinuation({ items: [{ videoId: 'third' }] })
  await loading
  assert.deepEqual(state.playlistItems.value.map(video => video.videoId), ['different'])
})

test('a cached continuation cannot extend a later visit of the same playlist', async () => {
  const state = await harness()
  const loading = state.load()
  await state.changePlaylist('different-playlist')
  await state.changePlaylist('youtube-playlist')
  state.playlistItems.value = [{ videoId: 'newer' }]
  state.finishContinuation({ items: [{ videoId: 'third' }] })
  await loading
  assert.deepEqual(state.playlistItems.value.map(video => video.videoId), ['newer'])
})

test('pages arriving during shuffle extend the existing playback order', async () => {
  const state = await harness()
  const loading = state.load()
  state.enableShuffle()
  await state.play('second')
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
    const state = await harness()
    const loading = state.load()
    state.loopEnabled.value = loop
    await state.play('second')
    assert.equal(state.nextVideo.value, null)
    state.endVideo()
    assert.equal(state.watch.autoplayCountdown, null)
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
  const state = await harness()
  const loading = state.load()
  assert.equal(state.playlistUnavailableVideoCount.value, 0)
  state.failContinuation(new Error('Continuation failed'))
  await loading
  assert.equal(state.playlistUnavailableVideoCount.value, 0)
})

test('unavailable entries are counted after pagination succeeds', async () => {
  const state = await harness()
  const loading = state.load()
  assert.equal(state.playlistUnavailableVideoCount.value, 0)
  state.finishContinuation({ items: [{ videoId: 'third' }] })
  await loading
  assert.equal(state.playlistUnavailableVideoCount.value, 97)
})

for (const action of ['cancelAutoplay', 'replayVideo']) {
  test(`${action} prevents delayed pages from restarting autoplay`, async () => {
    const state = await harness()
    const loading = state.load()
    await state.play('second')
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
  test(`${result === 'empty' ? 'An empty' : 'A failed'} boundary continuation clears waiting and reports the playlist end`, async () => {
    const state = await harness()
    const loading = state.load()
    await state.play('second')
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
  const state = await harness()
  const pushes = []
  state.router.push = route => pushes.push(route)
  await state.play('third')
  const loading = state.load()
  state.failContinuation(new Error('Continuation failed'))
  await loading
  state.playNextVideo()
  assert.deepEqual(pushes, [])

  await state.play('first')
  state.playNextVideo()
  assert.equal(pushes[0]?.path, '/watch/second')
})
