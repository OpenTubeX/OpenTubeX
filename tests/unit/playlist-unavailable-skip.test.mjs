import assert from 'node:assert/strict'
import test from 'node:test'
import { nextTick } from 'vue'
import { SORT_BY_VALUES } from '../../src/renderer/helpers/playlists.js'
import { mountWatchPlaylist } from '../helpers/watch-playlist.mjs'

function resolveRoute({ path, query }) {
  const params = new URLSearchParams(Object.entries(query).filter(([, value]) => value != null))
  return { path, query, fullPath: `${path}?${params}` }
}

async function setup(t, items = ['A', 'B', 'C'].map(id => ({ videoId: id, playlistItemId: id })), { downloadId, currentQuery = {} } = {}) {
  t.mock.method(Math, 'random', () => 0)
  const last = items.at(-1)
  const navigations = []
  const skippedTo = []
  const restarts = []
  let keptVideos = 0
  const queuedPlayback = []
  const { props, bindings, unmount } = await mountWatchPlaylist({
    videoId: last.videoId,
    playlistItemId: last.playlistItemId,
    playlistId: 'playlist',
    playlistType: 'user',
    onUnavailableVideoSkipped: videoId => skippedTo.push(videoId),
    onUnavailableVideoKept: () => keptVideos++,
    onRestartCurrentVideo: autoplay => restarts.push({ autoplay }),
  }, {
    useRouter: () => ({
      push(payload) { navigations.push(payload) },
      resolve: resolveRoute,
      currentRoute: {
        get value() {
          return resolveRoute({
            path: `/watch/${props.videoId}`,
            query: { playlistId: props.playlistId, playlistType: props.playlistType, playlistItemId: props.playlistItemId, ...currentQuery },
          })
        },
      },
    }),
    useTabContext: () => ({ tabId: 'tab' }),
    requestQueuedPlayback: (_tabId, fullPath) => queuedPlayback.push(fullPath),
    navigationDownloadId: () => downloadId,
  })
  t.after(unmount)
  bindings.playlistItems.value = items
  bindings.randomizedPlaylistItems.value = items.slice()
  bindings.playlistTotalVideoCount.value = items.length
  bindings.shuffleEnabled.value = true
  bindings.loopEnabled.value = true
  await nextTick()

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

  return { ...bindings, props, keptVideos: () => keptVideos, navigations, skippedTo, restarts, queuedPlayback, failCurrentVideo, finishNavigation, actions: bindings }
}

test('looping shuffled playback skips consecutive unavailable videos and reaches a playable item', async t => {
  const playlist = await setup(t)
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
  const playlist = await setup(t)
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
  const playlist = await setup(t)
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
  const playlist = await setup(t, [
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
  const playlist = await setup(t)
  playlist.actions.playNextVideo()
  assert.deepEqual(playlist.randomizedPlaylistItems.value.map(item => item.playlistItemId), ['C', 'B', 'A'])
  await playlist.finishNavigation()
  assert.deepEqual(playlist.randomizedPlaylistItems.value.map(item => item.playlistItemId), ['A', 'C', 'B'])
})

test('reports automatic skips so the watch view can keep a pending autoplay', async t => {
  const playlist = await setup(t)
  assert.equal(playlist.actions.playNextVideo(), 'A')
  assert.deepEqual(playlist.skippedTo, [], 'an ordinary advance is not an unavailable skip')
  await playlist.finishNavigation()
  await playlist.failCurrentVideo()
  assert.deepEqual(playlist.skippedTo, [playlist.navigations[0].path.slice('/watch/'.length)])
})

test('an unavailable video that was to play starts the episode it skips to', async t => {
  const episode = { videoId: 'https://podcast.example.test/episode.mp3', playlistItemId: 'episode' }
  const idle = await setup(t, [episode, { videoId: 'B', playlistItemId: 'B' }])
  await idle.failCurrentVideo()
  assert.equal(idle.navigations[0].path, '/external-media')
  assert.deepEqual(idle.queuedPlayback, [], 'a video opened without playing leaves the episode paused')

  const playing = await setup(t, [episode, { videoId: 'B', playlistItemId: 'B' }])
  playing.props.autoplaySkippedUnavailable = true
  await playing.failCurrentVideo()
  assert.deepEqual(playing.skippedTo, [episode.videoId])
  assert.deepEqual(playing.queuedPlayback, [resolveRoute(playing.navigations[0]).fullPath])
})

test('reports a single-item playlist loop as a navigation only when the route changes', async t => {
  const item = { videoId: 'only', playlistItemId: 'only' }
  const sameRoute = await setup(t, [item])
  assert.equal(sameRoute.actions.playNextVideo(), null, 'the same route loads nothing new')
  assert.deepEqual(sameRoute.navigations, [], 'nothing navigates')
  assert.deepEqual(sameRoute.restarts, [{ autoplay: false }], 'the current video restarts instead')
  sameRoute.actions.playNextVideo({ autoplay: true })
  assert.deepEqual(sameRoute.restarts.at(-1), { autoplay: true }, 'only automatic advances ask the restart to play')
  assert.equal((await setup(t, [item], { downloadId: '42' })).actions.playNextVideo(), 'only', 'a finished download changes the source')
  assert.equal((await setup(t, [item], { downloadId: '42', currentQuery: { downloadId: '42' } })).actions.playNextVideo(), null, 'the download already plays')
  const timestamped = await setup(t, [item], { currentQuery: { timestamp: '30' } })
  assert.equal(timestamped.actions.playNextVideo(), null, 'dropping the timestamp does not reload the video')
  assert.deepEqual(timestamped.restarts, [{ autoplay: false }])
})

test('stepping back through a shuffled playlist keeps its order', async t => {
  const playlist = await setup(t)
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
