import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { computed, effectScope, nextTick, reactive, ref, shallowRef, watch } from 'vue'
import { SORT_BY_VALUES } from '../../src/renderer/helpers/playlists.js'
import { isExternalMediaHistoryId, savedVideoRoute } from '../../src/renderer/helpers/externalMediaHistory.js'

const source = readFileSync(new URL('../../src/renderer/components/WatchVideoPlaylist/WatchVideoPlaylist.vue', import.meta.url), 'utf8')
const playlistsSource = readFileSync(new URL('../../src/renderer/helpers/playlists.js', import.meta.url), 'utf8')
const playlistSessionSource = readFileSync(new URL('../../src/renderer/helpers/playlistSession.js', import.meta.url), 'utf8')
const slice = (text, start, end) => text.slice(text.indexOf(start), text.indexOf(end, text.indexOf(start)))
const component = [
  'const skippedUnavailableItems = new Set(); let expectedAutoSkipItem = null; let keptUnavailableItem = null',
  slice(playlistsSource, 'export function getPlaylistSkipAvailability(', 'export function videoDurationPresent(').replace('export function', 'function'),
  slice(source, 'function findIndexOfCurrentVideoInPlaylist(', 'function getPlaylistInfoWithDelay('),
  slice(source, 'const currentVideoIndexZeroBased =', 'const upcomingVideos ='),
  // Shuffled with the context's random numbers
  slice(playlistSessionSource, 'export function shuffleItems(', '/**\n * Brings a saved').replace('export function', 'function'),
  slice(source, 'function shufflePlaylistItems(', 'const playlistItemsWrapper ='),
  slice(source, 'function playNextVideo(', '/**\n * @param {{ autoplay?: boolean }} [options] whether to start the previous entry'),
  slice(source, 'const currentItemKey = computed(', 'watch(() => props.playlistItemId,'),
  slice(source, 'watch(\n  [() => props.autoSkipUnavailable,', '// The watch view owns the skip actions'),
  'globalThis.actions = { playNextVideo, resetUnavailableSkipChain }',
].join('\n')

function resolveRoute({ path, query }) {
  const params = new URLSearchParams(Object.entries(query).filter(([, value]) => value != null))
  return { path, query, fullPath: `${path}?${params}` }
}

function setup(t, items = ['A', 'B', 'C'].map(id => ({ videoId: id, playlistItemId: id })), { downloadId, currentQuery = {} } = {}) {
  const last = items.at(-1)
  const props = reactive({
    videoId: last.videoId,
    playlistItemId: last.playlistItemId,
    playlistId: 'playlist',
    playlistType: 'user',
    autoSkipUnavailable: false,
    autoplaySkippedUnavailable: false,
    watchViewLoading: false,
  })
  const playlistItems = shallowRef(items)
  const randomizedPlaylistItems = shallowRef(items.slice())
  const navigations = []
  const skippedTo = []
  const restarts = []
  const isLoading = ref(false)
  const hasUnloadedPlaylistVideos = ref(false)
  const remotePlaylistSortOrder = ref(SORT_BY_VALUES.Custom)
  let keptVideos = 0
  const queuedPlayback = []
  const context = vm.createContext({
    props,
    playlistItems,
    randomizedPlaylistItems,
    computed,
    ref,
    watch,
    playlistTotalVideoCount: ref(items.length),
    prevVideoBeforeDeletion: ref(null),
    shuffleEnabled: ref(true),
    loopEnabled: ref(true),
    isLoading,
    isFetchingPlaylistContinuation: ref(false),
    hasUnloadedPlaylistVideos,
    playlistContinuationFailed: ref(false),
    isUserPlaylist: computed(() => props.playlistType === 'user'),
    remotePlaylistSortOrder,
    SORT_BY_VALUES,
    isExternalMediaHistoryId,
    savedVideoRoute,
    canPlayNextVideo: ref(true),
    router: {
      push(payload) { navigations.push(payload) },
      resolve: resolveRoute,
      currentRoute: computed(() => resolveRoute({
        path: `/watch/${props.videoId}`,
        query: { playlistId: props.playlistId, playlistType: props.playlistType, playlistItemId: props.playlistItemId, ...currentQuery },
      })),
    },
    emit: (name, videoId) => {
      if (name === 'unavailable-video-skipped') skippedTo.push(videoId)
      if (name === 'unavailable-video-kept') keptVideos++
      if (name === 'restart-current-video') restarts.push({ autoplay: videoId })
    },
    store: { getters: {} },
    tabId: 'tab',
    requestQueuedPlayback: (_tabId, fullPath) => queuedPlayback.push(fullPath),
    navigationDownloadId: () => downloadId,
    Math: Object.assign(Object.create(Math), { random: () => 0 }),
    showToast() {},
    t: key => key,
  })
  const scope = effectScope()
  scope.run(() => vm.runInContext(component, context))
  t.after(() => scope.stop())

  async function failCurrentVideo() {
    props.autoSkipUnavailable = true
    await nextTick()
  }

  async function finishNavigation() {
    const navigation = navigations.shift()
    assert.ok(navigation, 'an unavailable video should advance to another playlist item')
    props.watchViewLoading = true
    props.autoSkipUnavailable = false
    props.videoId = navigation.path.slice('/watch/'.length)
    props.playlistItemId = navigation.query.playlistItemId
    await nextTick()
    props.watchViewLoading = false
    await nextTick()
  }

  return { props, isLoading, hasUnloadedPlaylistVideos, remotePlaylistSortOrder, keptVideos: () => keptVideos, navigations, skippedTo, restarts, queuedPlayback, randomizedPlaylistItems, failCurrentVideo, finishNavigation, actions: context.actions }
}

test('looping shuffled playback skips consecutive unavailable videos and reaches a playable item', async t => {
  const playlist = setup(t)
  // B played successfully before C failed at the end of the current shuffle.
  await playlist.failCurrentVideo()
  await playlist.finishNavigation()
  assert.equal(playlist.props.playlistItemId, 'A')
  await playlist.failCurrentVideo()
  await playlist.finishNavigation()
  assert.equal(playlist.props.playlistItemId, 'B')
  playlist.actions.resetUnavailableSkipChain()
  assert.equal(playlist.navigations.length, 0)
})

test('a shuffled loop tries every unavailable entry once before stopping', async t => {
  const playlist = setup(t)
  const attempted = [playlist.props.playlistItemId]
  for (let index = 0; index < 3; index++) {
    // The playlist can still load when the last video fails.
    playlist.isLoading.value = index === 2
    await playlist.failCurrentVideo()
    assert.equal(playlist.keptVideos(), 0, 'the Watch page waits while a skip can follow')
    if (playlist.navigations.length === 0) break
    await playlist.finishNavigation()
    attempted.push(playlist.props.playlistItemId)
  }
  assert.deepEqual(attempted, ['C', 'A', 'B'])
  playlist.isLoading.value = false
  await nextTick()
  assert.equal(playlist.navigations.length, 0)
  assert.equal(playlist.keptVideos(), 1, 'the Watch page reports the failure once nothing is left to try')
  // Editing the playlist runs the check again for the same failure.
  playlist.isLoading.value = true
  await nextTick()
  playlist.isLoading.value = false
  await nextTick()
  assert.equal(playlist.keptVideos(), 1)
  assert.equal(playlist.navigations.length, 0)
})

test('a sorted playlist skips an unavailable video once its other pages have loaded', async t => {
  const playlist = setup(t)
  playlist.hasUnloadedPlaylistVideos.value = true
  playlist.remotePlaylistSortOrder.value = SORT_BY_VALUES.VideoTitleAscending
  playlist.props.videoId = 'A'
  playlist.props.playlistItemId = 'A'
  await nextTick()
  await playlist.failCurrentVideo()
  assert.equal(playlist.navigations.length, 0)
  playlist.hasUnloadedPlaylistVideos.value = false
  await nextTick()
  assert.equal(playlist.navigations.length, 1)
  assert.equal(playlist.keptVideos(), 0)
})

test('unavailable skipping distinguishes duplicate videos by playlist item ID', async t => {
  const playlist = setup(t, [
    { videoId: 'shared', playlistItemId: 'first' },
    { videoId: 'shared', playlistItemId: 'second' },
    { videoId: 'last', playlistItemId: 'last' },
  ])
  await playlist.failCurrentVideo()
  await playlist.finishNavigation()
  assert.equal(playlist.props.playlistItemId, 'first')
  await playlist.failCurrentVideo()
  await playlist.finishNavigation()
  assert.equal(playlist.props.videoId, 'shared')
  assert.equal(playlist.props.playlistItemId, 'second')
})

test('ordinary playlist loop navigation still reshuffles after successful playback', async t => {
  const playlist = setup(t)
  playlist.actions.playNextVideo()
  assert.deepEqual(playlist.randomizedPlaylistItems.value.map(item => item.playlistItemId), ['C', 'B', 'A'])
  await playlist.finishNavigation()
  assert.deepEqual(playlist.randomizedPlaylistItems.value.map(item => item.playlistItemId), ['A', 'C', 'B'])
})

test('reports automatic skips so the watch view can keep a pending autoplay', async t => {
  const playlist = setup(t)
  assert.equal(playlist.actions.playNextVideo(), 'A')
  assert.deepEqual(playlist.skippedTo, [], 'an ordinary advance is not an unavailable skip')
  await playlist.finishNavigation()
  await playlist.failCurrentVideo()
  assert.deepEqual(playlist.skippedTo, [playlist.navigations[0].path.slice('/watch/'.length)])
})

test('an unavailable video that was to play starts the episode it skips to', async t => {
  const episode = { videoId: 'https://podcast.example.test/episode.mp3', playlistItemId: 'episode' }
  const idle = setup(t, [episode, { videoId: 'B', playlistItemId: 'B' }])
  await idle.failCurrentVideo()
  assert.equal(idle.navigations[0].path, '/external-media')
  assert.deepEqual(idle.queuedPlayback, [], 'a video opened without playing leaves the episode paused')

  const playing = setup(t, [episode, { videoId: 'B', playlistItemId: 'B' }])
  playing.props.autoplaySkippedUnavailable = true
  await playing.failCurrentVideo()
  assert.deepEqual(playing.skippedTo, [episode.videoId])
  assert.deepEqual(playing.queuedPlayback, [resolveRoute(playing.navigations[0]).fullPath])
})

test('reports a single-item playlist loop as a navigation only when the route changes', async t => {
  const item = { videoId: 'only', playlistItemId: 'only' }
  const sameRoute = setup(t, [item])
  assert.equal(sameRoute.actions.playNextVideo(), null, 'the same route loads nothing new')
  assert.deepEqual(sameRoute.navigations, [], 'nothing navigates')
  assert.deepEqual(sameRoute.restarts, [{ autoplay: false }], 'the current video restarts instead')
  sameRoute.actions.playNextVideo({ autoplay: true })
  assert.deepEqual(sameRoute.restarts.at(-1), { autoplay: true }, 'only automatic advances ask the restart to play')
  assert.equal(setup(t, [item], { downloadId: '42' }).actions.playNextVideo(), 'only', 'a finished download changes the source')
  assert.equal(setup(t, [item], { downloadId: '42', currentQuery: { downloadId: '42' } }).actions.playNextVideo(), null, 'the download already plays')
  const timestamped = setup(t, [item], { currentQuery: { timestamp: '30' } })
  assert.equal(timestamped.actions.playNextVideo(), null, 'dropping the timestamp does not reload the video')
  assert.deepEqual(timestamped.restarts, [{ autoplay: false }])
})

test('stepping back through a shuffled playlist keeps its order', async t => {
  const playlist = setup(t)
  const order = playlist.randomizedPlaylistItems.value
  // Previous plays the entry before the current one in the shuffled order
  playlist.props.videoId = 'B'
  playlist.props.playlistItemId = 'B'
  await nextTick()
  assert.equal(playlist.randomizedPlaylistItems.value, order)
  // Choosing another video starts a new order
  playlist.props.videoId = 'C'
  playlist.props.playlistItemId = 'C'
  await nextTick()
  playlist.props.videoId = 'A'
  playlist.props.playlistItemId = 'A'
  await nextTick()
  const chosenOrder = playlist.randomizedPlaylistItems.value
  assert.notEqual(chosenOrder, order)
  // So does leaving the playlist from its first entry, which is no step back
  const first = chosenOrder[0]
  playlist.props.videoId = first.videoId
  playlist.props.playlistItemId = first.playlistItemId
  await nextTick()
  const firstOrder = playlist.randomizedPlaylistItems.value
  playlist.props.videoId = 'outside'
  playlist.props.playlistItemId = ''
  await nextTick()
  assert.notEqual(playlist.randomizedPlaylistItems.value, firstOrder)
})
