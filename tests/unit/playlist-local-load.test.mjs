import assert from 'node:assert/strict'
import test from 'node:test'
import { nextTick } from 'vue'

import { SORT_BY_VALUES } from '../../src/renderer/helpers/playlists.js'
import { mountWatchPlaylist } from '../helpers/watch-playlist.mjs'

async function harness({ videoId = 'second', playlistId = 'youtube-playlist', stand } = {}) {
  let firstPage = Promise.withResolvers()
  const { resolve } = firstPage
  let continuation = Promise.withResolvers()
  const errors = []
  let continuationRequests = 0
  const { props, bindings, unmount } = await mountWatchPlaylist({ playlistId, videoId }, {
    parseLocalPlaylistPage: (videos, offset) => videos.map((video, index) => ({ ...video, index: offset + index })),
    extractNumberFromString: Number,
    requestLocalWithFallback: (_options, signal, request) => request(signal),
    // Only the first load gets an answer
    getLocalPlaylist: () => {
      const page = firstPage?.promise ?? new Promise(() => {})
      firstPage = null
      return page
    },
    getLocalPlaylistChannelName: info => info.author?.name ?? '',
    getLocalPlaylistContinuation: () => {
      continuationRequests++
      return continuation.promise
    },
    showApiErrorToast: (_message, error) => errors.push(error),
    console: { error: error => errors.push(error) },
    ...stand,
  }, { getBackendPreference: 'local', getBackendFallback: true })
  return {
    ...bindings,
    props,
    unmount,
    errors,
    load: bindings.getPlaylistInformationLocal,
    get continuationRequests() { return continuationRequests },
    play: videoId => { props.videoId = videoId; return nextTick() },
    changePlaylist: playlistId => { props.playlistId = playlistId; return nextTick() },
    resolveFirstPage: (items = [{ videoId: 'first' }, { videoId: 'second' }]) => resolve({
      info: { title: 'YouTube playlist', total_items: '100', author: { name: 'Test', id: 'channel' } },
      items,
      has_continuation: true,
    }),
    // Each later page answers the next request
    finishContinuation: (items, hasMore = false) => {
      const page = continuation
      continuation = Promise.withResolvers()
      page.resolve({ items, has_continuation: hasMore })
    },
    failContinuation: error => continuation.reject(error),
  }
}

test('an uncached YouTube playlist shows its first page before later pages load and autoplay waits for them', async () => {
  const state = await harness()
  const loading = state.load()
  state.resolveFirstPage()
  await new Promise(resolve => setImmediate(resolve))

  assert.deepEqual(state.playlistItems.value.map(video => video.videoId), ['first', 'second'])
  assert.equal(state.isLoading.value, false)
  assert.equal(state.isFetchingPlaylistContinuation.value, true)
  assert.equal(state.isWaitingForNextVideo.value, true)
  assert.equal(state.nextVideo.value, null)

  state.finishContinuation([{ videoId: 'third' }])
  await loading

  assert.deepEqual(state.playlistItems.value.map(video => video.videoId), ['first', 'second', 'third'])
  assert.equal(state.isFetchingPlaylistContinuation.value, false)
  assert.equal(state.hasUnloadedPlaylistVideos.value, false)
  assert.equal(state.nextVideo.value.videoId, 'third')
})

test('a failed later page keeps the first page and clears the loading state', async () => {
  const state = await harness()
  const loading = state.load()
  state.resolveFirstPage()
  const failure = new Error('Continuation failed')
  state.failContinuation(failure)
  await loading

  assert.deepEqual(state.playlistItems.value.map(video => video.videoId), ['first', 'second'])
  assert.equal(state.isLoading.value, false)
  assert.equal(state.isFetchingPlaylistContinuation.value, false)
  assert.ok(state.errors.includes(failure))
})

test('a slow playlist fetch cannot replace a different playlist opened afterwards', async () => {
  const state = await harness()
  const loading = state.load()
  await state.changePlaylist('different-playlist')
  state.playlistItems.value = [{ videoId: 'different' }]
  state.playlistTitle.value = 'Different playlist'
  state.isLoading.value = false
  state.resolveFirstPage()
  state.finishContinuation([{ videoId: 'third' }])
  await loading

  assert.deepEqual(state.playlistItems.value.map(video => video.videoId), ['different'])
  assert.equal(state.playlistTitle.value, 'Different playlist')
  assert.equal(state.isFetchingPlaylistContinuation.value, false)
  assert.equal(state.errors.length, 0)
})

test('a slow playlist fetch cannot replace a later visit of the same playlist', async () => {
  const state = await harness()
  const loading = state.load()
  await state.changePlaylist('different-playlist')
  await state.changePlaylist('youtube-playlist')
  state.playlistItems.value = [{ videoId: 'newer' }]
  state.playlistTitle.value = 'Newer load'
  state.isLoading.value = false
  state.resolveFirstPage()
  state.finishContinuation([{ videoId: 'third' }])
  await loading

  assert.deepEqual(state.playlistItems.value.map(video => video.videoId), ['newer'])
  assert.equal(state.playlistTitle.value, 'Newer load')
  assert.equal(state.isFetchingPlaylistContinuation.value, false)
})

test('a new playlist rebuilds the shuffled order instead of extending the previous one', async () => {
  const state = await harness()
  state.shuffleEnabled.value = true
  state.randomizedPlaylistItems.value = [{ videoId: 'previous-playlist' }]
  const loading = state.load()
  state.resolveFirstPage()
  await new Promise(resolve => setImmediate(resolve))

  assert.deepEqual(state.randomizedPlaylistItems.value.map(video => video.videoId), ['second', 'first'])

  state.finishContinuation([{ videoId: 'third' }])
  await loading

  const order = state.randomizedPlaylistItems.value.map(video => video.videoId)
  assert.equal(order[0], 'second')
  assert.deepEqual(order.slice(1).sort(), ['first', 'third'])
})

test('later pages are mixed into the unplayed part of the shuffled order', async () => {
  const state = await harness({ stand: { Math: Object.create(Math, { random: { value: () => 0 } }) } })
  const loading = state.load()
  state.resolveFirstPage()
  await new Promise(resolve => setImmediate(resolve))
  state.shuffleEnabled.value = true
  state.randomizedPlaylistItems.value = [{ videoId: 'second' }, { videoId: 'first' }]
  state.finishContinuation([{ videoId: 'third' }, { videoId: 'fourth' }])
  await loading

  assert.deepEqual(state.randomizedPlaylistItems.value.map(video => video.videoId), ['second', 'fourth', 'first', 'third'])
})

test('a page containing the not yet loaded current video restarts the shuffled order from it', async () => {
  const state = await harness({ videoId: 'fourth' })
  const loading = state.load()
  state.resolveFirstPage()
  await new Promise(resolve => setImmediate(resolve))
  state.shuffleEnabled.value = true
  state.randomizedPlaylistItems.value = [{ videoId: 'second' }, { videoId: 'first' }]
  state.finishContinuation([{ videoId: 'third' }, { videoId: 'fourth' }])
  await loading

  assert.equal(state.randomizedPlaylistItems.value[0].videoId, 'fourth')
  assert.equal(state.randomizedPlaylistItems.value.length, 4)
})

test('autoplay waits for the page containing the current video instead of restarting the playlist', async () => {
  const state = await harness({ videoId: 'third' })
  const loading = state.load()
  state.resolveFirstPage()
  await new Promise(resolve => setImmediate(resolve))

  assert.equal(state.isWaitingForNextVideo.value, true)
  assert.equal(state.nextVideo.value, null)

  state.finishContinuation([{ videoId: 'third' }, { videoId: 'fourth' }])
  await loading

  assert.equal(state.isWaitingForNextVideo.value, false)
  assert.equal(state.nextVideo.value.videoId, 'fourth')
})

test('a failed later page does not restart the playlist when the current video is not loaded', async () => {
  const state = await harness({ videoId: 'third' })
  const loading = state.load()
  state.resolveFirstPage()
  state.failContinuation(new Error('Continuation failed'))
  await loading

  assert.equal(state.isFetchingPlaylistContinuation.value, false)
  assert.equal(state.hasUnloadedPlaylistVideos.value, true)
  assert.equal(state.isWaitingForNextVideo.value, false)
  assert.equal(state.nextVideo.value, null)
})

test('previous and next navigation stay unavailable while the current video may be on an unloaded page', async () => {
  const state = await harness({ videoId: 'third' })
  const loading = state.load()
  state.resolveFirstPage()
  await new Promise(resolve => setImmediate(resolve))

  assert.equal(state.canPlayPreviousVideo.value, false)
  assert.equal(state.canPlayNextVideo.value, false)

  state.failContinuation(new Error('Continuation failed'))
  await loading

  assert.equal(state.canPlayPreviousVideo.value, false)
  assert.equal(state.canPlayNextVideo.value, false)

  await state.play('second')
  assert.equal(state.canPlayPreviousVideo.value, true)
})

test('switching playlists stops requesting the remaining pages of the previous one', async () => {
  const state = await harness()
  const loading = state.load()
  state.resolveFirstPage()
  await new Promise(resolve => setImmediate(resolve))
  await state.changePlaylist('different-playlist')
  state.finishContinuation([{ videoId: 'third' }], true)
  await loading

  assert.equal(state.continuationRequests, 1)
})

test('leaving the watch view stops requesting pages and reporting their errors', async () => {
  const state = await harness()
  const loading = state.load()
  state.resolveFirstPage()
  await new Promise(resolve => setImmediate(resolve))
  state.unmount()
  state.failContinuation(new Error('Continuation failed'))
  await loading

  assert.equal(state.errors.length, 0)
})

const longFirstPage = Array.from({ length: 60 }, (_, index) => ({ videoId: `video${index}` }))
const settle = () => new Promise(resolve => setImmediate(resolve))

test('later pages load only once playback comes within 50 videos of the loaded end', async () => {
  const state = await harness({ videoId: 'video0' })
  await (state.load(), state.resolveFirstPage(longFirstPage), settle())

  assert.equal(state.continuationRequests, 0)
  assert.equal(state.isFetchingPlaylistContinuation.value, false)
  assert.equal(state.hasUnloadedPlaylistVideos.value, true)
  assert.equal(state.nextVideo.value.videoId, 'video1')
  assert.equal(state.canPlayNextVideo.value, true)
  // Loop cannot wrap past videos that have not loaded
  assert.deepEqual(state.upcomingVideos.value.length, 59)

  await state.play('video9')
  await settle()
  assert.equal(state.continuationRequests, 0)

  await state.play('video10')
  await settle()
  assert.equal(state.continuationRequests, 1)
  assert.equal(state.isFetchingPlaylistContinuation.value, true)
  state.finishContinuation([{ videoId: 'video60' }], true)
  await settle()
  // With 61 videos loaded, video10 is 51 from the end
  assert.equal(state.continuationRequests, 1)
  assert.equal(state.isFetchingPlaylistContinuation.value, false)
  assert.equal(state.canPlayNextVideo.value, true)
})

for (const [mode, enable] of [
  ['reversed', state => { state.reversePlaylist.value = true }],
  ['shuffled', state => { state.shuffleEnabled.value = true }],
  ['looped from its first video', state => { state.loopEnabled.value = true }],
  ['sorted', state => { state.remotePlaylistSortOrder.value = SORT_BY_VALUES.VideoDurationAscending }],
]) {
  test(`a ${mode} playlist loads its remaining pages`, async () => {
    const state = await harness()
    await state.play('video0')
    await (state.load(), state.resolveFirstPage(longFirstPage), settle())
    assert.equal(state.continuationRequests, 0)

    enable(state)
    await settle()
    assert.equal(state.continuationRequests, 1)
    state.finishContinuation([{ videoId: 'video60' }])
    await settle()
    assert.equal(state.hasUnloadedPlaylistVideos.value, false)
    assert.equal(state.isFetchingPlaylistContinuation.value, false)
    assert.equal(state.playlistItems.value.length, 61)
  })
}

test('a sorted remote playlist waits for remaining pages before choosing the next video', async () => {
  const state = await harness({ videoId: 'short' })
  state.remotePlaylistSortOrder.value = SORT_BY_VALUES.VideoDurationAscending
  const loading = state.load()
  state.resolveFirstPage([
    { videoId: 'short', lengthSeconds: 10 },
    { videoId: 'long', lengthSeconds: 30 },
  ])
  await settle()

  assert.equal(state.isWaitingForNextVideo.value, true)
  assert.equal(state.nextVideo.value, null)

  // Later pages wait for the last one instead of reordering the list each time
  state.finishContinuation([{ videoId: 'shortest', lengthSeconds: 5 }], true)
  await settle()
  assert.equal(state.continuationRequests, 2)
  assert.deepEqual(state.playlistItems.value.map(video => video.videoId), ['short', 'long'])

  state.finishContinuation([{ videoId: 'medium', lengthSeconds: 20 }])
  await loading

  assert.equal(state.isWaitingForNextVideo.value, false)
  assert.equal(state.nextVideo.value.videoId, 'medium')
  assert.deepEqual(
    state.playlistItems.value.map(video => [video.videoId, video.index]),
    [['shortest', 2], ['short', 0], ['medium', 3], ['long', 1]]
  )
})

test('a sorted remote playlist shows the pages it loaded when a later page fails', async () => {
  const state = await harness()
  state.remotePlaylistSortOrder.value = SORT_BY_VALUES.VideoDurationAscending
  const loading = state.load()
  state.resolveFirstPage([
    { videoId: 'short', lengthSeconds: 10 },
    { videoId: 'long', lengthSeconds: 30 },
  ])
  await settle()
  state.finishContinuation([{ videoId: 'shortest', lengthSeconds: 5 }], true)
  await settle()
  state.failContinuation(new Error('Continuation failed'))
  await loading

  assert.deepEqual(state.playlistItems.value.map(video => video.videoId), ['shortest', 'short', 'long'])
})

test('a channel uploads list sorted oldest first reverses every page it loaded', async () => {
  const state = await harness({ playlistId: `UU${'a'.repeat(22)}` })
  state.remotePlaylistSortOrder.value = SORT_BY_VALUES.PublishedOldest
  const loading = state.load()
  state.resolveFirstPage([{ videoId: 'newest' }, { videoId: 'newer' }])
  await settle()
  assert.deepEqual(state.playlistItems.value.map(video => video.videoId), ['newer', 'newest'])

  state.finishContinuation([{ videoId: 'older' }], true)
  await settle()
  state.finishContinuation([{ videoId: 'oldest' }])
  await loading

  assert.deepEqual(state.playlistItems.value.map(video => video.videoId), ['oldest', 'older', 'newer', 'newest'])
})

test('a failed page stops loading on demand and lets loop wrap around the loaded videos', async () => {
  const state = await harness()
  state.loopEnabled.value = true
  const loading = state.load()
  state.resolveFirstPage()
  state.failContinuation(new Error('Continuation failed'))
  await loading

  await state.play('first')
  await settle()
  assert.equal(state.continuationRequests, 1)
  assert.equal(state.canPlayPreviousVideo.value, true)
  assert.deepEqual(state.upcomingVideos.value.map(video => video.videoId), ['second', 'first'])
})
