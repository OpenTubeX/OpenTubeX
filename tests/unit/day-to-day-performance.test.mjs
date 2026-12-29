import assert from 'node:assert/strict'
import test from 'node:test'
import { isProxy, nextTick, reactive, ref, toRaw } from 'vue'
import { createStore } from 'vuex'
import * as videoCounts from '../../src/renderer/helpers/playlist-video-counts.js'
import { playlistKey, sortUserPlaylists, USER_PLAYLISTS_SORT_BY_OPTIONS } from '../../src/renderer/helpers/playlists.js'
import { filterPlaylistsByGroup, playlistGroupKey, UNGROUPED_PLAYLIST_GROUP_ID } from '../../src/renderer/helpers/playlist-groups.js'
import { moveItemByVisibleOffset } from '../../src/orderedItems.js'
import { filterPlaylistsBySearchAsync, readPlaylistSearchFields } from '../../src/renderer/helpers/localSearch.js'
import { loadModule } from '../helpers/load-module.mjs'
import { mountComponent, setUpComponent } from '../helpers/mount-component.mjs'

async function playlistStore(playlists) {
  const { default: module } = await loadModule('src/renderer/store/modules/playlists.js', {}, { shallow: true, modules: { 'src/renderer/helpers/playlist-video-counts.js': videoCounts } })
  module.state.targetId = 'favorites'
  module.getters.getActiveQuickBookmarkTargetPlaylistId = state => state.targetId
  module.getters.getPlaylistBookmarks = () => []
  module.getters.getUserPlaylistsSortBy = () => 'name_ascending'
  module.getters.getPlaylistGroupList = () => []
  module.getters.getActivePlaylistGroupId = () => null
  const store = createStore(module)
  store.commit('setAllPlaylists', playlists)
  return store
}

// The search runs in batches that can wait for other tasks, so wait until the
// shown playlists match, giving up after a bounded number of tasks
async function settle(isDone) {
  for (let tasks = 0; tasks < 1000 && !isDone(); tasks++) {
    await new Promise(resolve => setTimeout(resolve, 0))
  }
}

async function overview(store, query = {}) {
  const route = reactive({ path: '/userplaylists', query })
  const pending = new Set()
  const router = { useRouter: () => ({ replace: async () => {} }), useRoute: () => route }
  const { useLibrarySearchRoute } = await loadModule('src/renderer/composables/useLibrarySearchRoute.js', router)
  const { bindings: api, unmount } = await mountComponent('src/renderer/views/UserPlaylists/UserPlaylists.vue', {
    stand: {
      store,
      useTabContext: () => ({ tabId: 'test' }),
      useLibrarySearchRoute,
      sessionStorage: { getItem: () => null, setItem() {} },
      useGridReorder: () => ({ draggedId: ref(null), onPointerDown() {} }),
      playlistKey,
      sortUserPlaylists,
      filterPlaylistsBySearchAsync,
      readPlaylistSearchFields,
      filterPlaylistsByGroup,
      playlistGroupKey,
      moveItemByVisibleOffset,
      UNGROUPED_PLAYLIST_GROUP_ID,
      SORT_BY_OPTIONS: USER_PLAYLISTS_SORT_BY_OPTIONS,
      isValidPlaylistBookmark: () => true,
      playlistBookmarkToListData: value => value,
      debounce(callback) {
        const wrapped = () => pending.add(callback)
        wrapped.cancel = () => pending.delete(callback)
        return wrapped
      },
    },
    load: { shallow: true },
  })
  return {
    api,
    route,
    flushSearch() { for (const callback of pending) callback(); pending.clear() },
    stop: unmount,
  }
}

test('100 quick-bookmark controls share one scan of a 10,000-video playlist', async () => {
  let reads = 0
  const videos = Array.from({ length: 10_000 }, (_, index) => ({
    get videoId() { reads++; return `video-${index}` },
  }))
  const store = await playlistStore([{ _id: 'favorites', videos }])
  reads = 0
  for (let index = 0; index < 100; index++) {
    const { isInQuickBookmarkPlaylist } = await setUpComponent('src/renderer/components/FtListVideo/FtListVideo.vue', {
      props: { data: { videoId: `missing-${index}` } },
      stand: { store },
    })
    assert.equal(isInQuickBookmarkPlaylist.value, false)
  }
  assert.ok(reads <= 10_000, `100 controls should scan the target once, read ${reads} IDs`)
})

test('idle playlist overview never traverses the saved video metadata', async () => {
  let reads = 0
  const videos = Array.from({ length: 10_000 }, () => ({
    videoId: 'video',
    get title() { reads++; return 'Video title' },
    description: 'Unused metadata',
  }))
  const store = await playlistStore([{ _id: 'favorites', playlistName: 'Favorites', videos }])
  const harness = await overview(store)
  try {
    const mountReads = reads
    reads = 0
    store.state.playlists[0].videos[0].description = 'Changed elsewhere'
    await nextTick()
    assert.equal(mountReads, 0)
    assert.equal(reads, 0)
    assert.equal(harness.api.activeData.value[0]._id, 'favorites')
  } finally {
    harness.stop()
  }
})

test('bookmark membership follows duplicate removal, replacement and target changes', async () => {
  const store = await playlistStore([
    {
      _id: 'favorites',
      videos: [
        { videoId: 'saved', playlistItemId: 'first' },
        { videoId: 'saved', playlistItemId: 'second' },
      ]
    },
    { _id: 'other', videos: [{ videoId: 'other-video' }] },
  ])
  const initial = store.getters.getQuickBookmarkVideoIds
  assert.ok(initial.has('saved'))
  store.commit('addVideo', { _id: 'other', videoData: { videoId: 'unrelated' } })
  assert.equal(store.getters.getQuickBookmarkVideoIds, initial, 'unrelated playlist edits preserve the index')
  store.commit('removeVideo', { _id: 'favorites', playlistItemId: 'first' })
  assert.ok(store.getters.getQuickBookmarkVideoIds.has('saved'))
  store.commit('removeVideo', { _id: 'favorites', playlistItemId: 'second' })
  assert.ok(!store.getters.getQuickBookmarkVideoIds.has('saved'))
  store.commit('upsertPlaylistToList', { _id: 'favorites', videos: [{ videoId: 'replacement' }] })
  assert.ok(store.getters.getQuickBookmarkVideoIds.has('replacement'))
  store.state.targetId = 'other'
  assert.ok(store.getters.getQuickBookmarkVideoIds.has('other-video'))
  assert.ok(!store.getters.getQuickBookmarkVideoIds.has('replacement'))
  store.commit('removePlaylist', 'other')
  assert.equal(store.getters.getQuickBookmarkVideoIds.size, 0)
})

test('bulk playlist removal indexes selected entries once', async () => {
  const store = await playlistStore([{
    _id: 'favorites',
    videos: Array.from({ length: 1000 }, (_, index) => ({
      videoId: `video-${index}`, playlistItemId: `item-${index}`,
    }))
  }])
  let reads = 0
  const playlistItemIds = new Proxy(Array.from({ length: 500 }, (_, index) => `item-${index}`), {
    get(target, key, receiver) {
      if (typeof key === 'string' && /^\d+$/.test(key)) reads++
      return Reflect.get(target, key, receiver)
    },
  })
  store.commit('removeVideos', { _id: 'favorites', playlistItemIds, lastUpdatedAt: 2 })
  assert.equal(store.getters.getPlaylist('favorites').videos.length, 500)
  assert.equal(store.getters.getPlaylist('favorites').videos[0].videoId, 'video-500')
  assert.ok(!store.getters.getPlaylistVideoCounts.has('video-0'))
  assert.ok(store.getters.getPlaylistVideoCounts.has('video-500'))
  assert.ok(reads <= 500, `expected one pass over the selection, got ${reads} reads`)
})

test('playlist search stays debounced and reacts to matching video edits outside the first page', async () => {
  const playlists = Array.from({ length: 105 }, (_, index) => ({
    _id: `playlist-${index}`,
    playlistName: `Playlist ${String(index).padStart(3, '0')}`,
    videos: [{ videoId: `video-${index}`, title: 'Original title', author: 'Creator' }],
  }))
  const store = await playlistStore(playlists)
  const harness = await overview(store, { query: 'Playlist', searchDataLimit: '200', doSearchPlaylistsWithMatchingVideos: 'true' })
  try {
    await nextTick()
    harness.flushSearch()
    await settle(() => harness.api.activeData.value.length === 105)
    assert.equal(harness.api.activeData.value.length, 105, 'restoring the search keeps the loaded pages')
    harness.route.query = {}
    await settle(() => harness.api.activeData.value.length === 100)
    assert.equal(harness.api.query.value, '')
    assert.equal(harness.api.doSearchPlaylistsWithMatchingVideos.value, false)
    assert.equal(harness.api.activeData.value.length, 100)

    harness.api.handleQueryChange('needle', true)
    await nextTick()
    assert.equal(harness.api.activeData.value.length, 100, 'typing retains results until debounce fires')
    harness.flushSearch()
    await settle(() => harness.api.activeData.value.length === 0)
    assert.equal(harness.api.activeData.value.length, 0)
    store.state.playlists[104].videos[0].title = 'Contains needle'
    await nextTick()
    harness.flushSearch()
    await settle(() => harness.api.activeData.value.length === 1)
    assert.deepEqual(Array.from(harness.api.activeData.value, playlist => playlist._id), ['playlist-104'])
    store.state.playlists[104].videos[0].title = 'No match'
    await nextTick()
    harness.flushSearch()
    await settle(() => harness.api.activeData.value.length === 0)
    assert.equal(harness.api.activeData.value.length, 0)
  } finally {
    harness.stop()
  }
})

test('bulk playlist deletion updates membership and preserves protected and unselected playlists', async () => {
  const store = await playlistStore([
    { _id: 'remove', videos: [{ videoId: 'shared' }, { videoId: 'gone' }] },
    { _id: 'keep', videos: [{ videoId: 'shared' }] },
    { _id: 'protected', protected: true, videos: [{ videoId: 'shared' }] },
  ])
  store.commit('removePlaylists', ['remove', 'protected', 'missing'])
  assert.deepEqual(Array.from(store.state.playlists, playlist => playlist._id), ['keep', 'protected'])
  assert.equal(store.getters.getPlaylistVideoCounts.get('shared'), 2)
  assert.equal(store.getters.getPlaylistVideoCounts.has('gone'), false)
})

test('playlist edits publish plain video lists without rewriting the previous ones', async () => {
  const videos = Array.from({ length: 1000 }, (_, index) => ({ videoId: `video-${index}`, playlistItemId: `item-${index}` }))
  const store = await playlistStore([{ _id: 'favorites', videos }, { _id: 'other', videos: [] }])
  const rawPlaylists = () => toRaw(store.state.playlists)
  const rawVideos = () => toRaw(rawPlaylists()[0].videos)
  const assertPlain = () => {
    assert.equal(rawPlaylists().filter(isProxy).length, 0)
    assert.equal(rawVideos().filter(isProxy).length, 0)
  }

  store.commit('addVideo', { _id: 'favorites', addVideosToTop: true, videoData: { videoId: 'top', playlistItemId: 'top' }, lastUpdatedAt: 1 })
  // Unshifting through the proxy would have rewritten every index of this list.
  assert.equal(videos.length, 1000)
  assert.equal(videos[0].videoId, 'video-0')
  assert.equal(rawVideos()[0].videoId, 'top')
  assertPlain()
  store.commit('addVideos', { _id: 'favorites', videos: [{ videoId: 'bottom', playlistItemId: 'bottom' }], lastUpdatedAt: 2 })
  assert.equal(rawVideos().at(-1).videoId, 'bottom')
  assertPlain()
  store.commit('removeVideo', { _id: 'favorites', playlistItemId: 'item-0', lastUpdatedAt: 3 })
  assert.equal(rawVideos().length, 1001)
  assertPlain()
  store.commit('removePlaylists', ['other'])
  assert.deepEqual(rawPlaylists().map(playlist => playlist._id), ['favorites'])
  assertPlain()
})
