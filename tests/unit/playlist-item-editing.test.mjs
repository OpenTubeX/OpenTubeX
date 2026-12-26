import assert from 'node:assert/strict'
import test from 'node:test'
import { ref } from 'vue'

import { loadModules } from '../helpers/load-module.mjs'

// Lets queued saves start
const settle = async () => { for (let tick = 0; tick < 10; tick++) await Promise.resolve() }

const video = id => ({ videoId: `video-${id}`, playlistItemId: id })

async function createHarness({ ids = ['a', 'b', 'c', 'd', 'e'], shown = null, reversed = false, loading = false, removed = true, holdRemovals = false } = {}) {
  const saves = []
  const removals = []
  const heldRemovals = []
  const toasts = []
  const timers = []
  let reloads = 0
  const items = ref(ids.map(video))
  const isLoading = ref(loading)
  const store = {
    getters: { getPlaylist: () => undefined },
    dispatch(action, payload) {
      if (action === 'reorderPlaylistVideos') {
        return new Promise(resolve => saves.push({ playlistItemIds: payload.playlistItemIds, resolve }))
      }
      return removalActions[action]({ commit() {} }, payload)
    },
  }
  const [{ usePlaylistItemEditing }, { scopedActions, settleScopedActions }] = await loadModules([
    'src/renderer/composables/usePlaylistItemEditing.js',
    'src/renderer/helpers/dataScopeActions.js',
    'src/orderedItems.js',
  ], {
    AbortController,
    clearTimeout() {},
    console: { error() {} },
    i18n: { global: { t: key => key } },
    onScopeDispose() {},
    saveMoveStep: save => save(),
    setTimeout: callback => timers.push(callback),
    showToast: toast => toasts.push(toast.message),
    store,
  }, { shallow: true })
  // Profile switches wait for these, as for the store's actions
  const removalActions = scopedActions({
    removeVideo: (_, payload) => {
      removals.push(JSON.parse(JSON.stringify({ action: 'removeVideo', ...payload })))
      return removed
    },
    removeVideos: (_, payload) => {
      removals.push(JSON.parse(JSON.stringify({ action: 'removeVideos', ...payload })))
      return holdRemovals ? new Promise(resolve => heldRemovals.push(resolve)) : undefined
    },
  })
  const editing = usePlaylistItemEditing({
    playlistId: () => 'playlist',
    items,
    shownItems: () => shown == null ? items.value : items.value.filter(item => shown.includes(item.playlistItemId)),
    toSavedOrder: entries => reversed ? entries.toReversed() : entries,
    reload: () => { reloads++ },
    isLoading: () => isLoading.value,
  })
  return {
    editing,
    settleScopedActions,
    saves,
    removals,
    toasts,
    isLoading,
    shownIds: () => items.value.map(item => item.playlistItemId),
    reloads: () => reloads,
    async expireUndo() {
      timers.shift()()
      await settle()
    },
    async finishRemoval() {
      heldRemovals.shift()()
      await settle()
    },
    async finishSave(saved = true) {
      const save = saves.find(save => !save.finished)
      save.finished = true
      save.resolve(saved)
      await settle()
    },
  }
}

test('saves quick moves one after another and keeps showing the latest order until the last one is saved', async () => {
  const harness = await createHarness()
  harness.editing.moveVideoToTheTop('video-c', 'c')
  harness.editing.moveVideoToTheTop('video-e', 'e')
  assert.deepEqual(harness.shownIds(), ['e', 'c', 'a', 'b', 'd'])
  await settle()
  // An earlier save finishing after a later one would save the older order.
  assert.equal(harness.saves.length, 1)
  assert.deepEqual(harness.saves[0].playlistItemIds, ['c', 'a', 'b', 'd', 'e'])

  await harness.finishSave()
  // The saved playlist shows again once the last queued order is saved.
  assert.equal(harness.reloads(), 0)
  assert.equal(harness.saves.length, 2)
  assert.deepEqual(harness.saves[1].playlistItemIds, ['e', 'c', 'a', 'b', 'd'])

  harness.editing.moveDroppedVideo('d', ['e', 'd', 'c', 'a', 'b'])
  await harness.finishSave()
  assert.equal(harness.reloads(), 0)
  assert.deepEqual(harness.saves[2].playlistItemIds, ['e', 'd', 'c', 'a', 'b'])
  await harness.finishSave(false)
  // The saved playlist replaces an order that failed to save.
  assert.deepEqual(harness.toasts, ['User Playlists.SinglePlaylistView.Toast["There was an issue with updating this playlist."]'])
  assert.equal(harness.reloads(), 1)
})

test('moves up and down past hidden videos and saves a reversed playlist in its saved order', async () => {
  const harness = await createHarness({ shown: ['a', 'c', 'e'], reversed: true })
  harness.editing.moveVideoUp('video-a', 'a')
  assert.deepEqual(harness.toasts, ['User Playlists.SinglePlaylistView.Toast["This video cannot be moved up."]'])
  harness.editing.moveVideoDown('video-a', 'a')
  // The hidden b keeps its place.
  assert.deepEqual(harness.shownIds(), ['c', 'b', 'a', 'd', 'e'])
  await settle()
  assert.deepEqual(harness.saves[0].playlistItemIds, ['e', 'd', 'a', 'b', 'c'])
  // Profile switches wait for every queued save
  await harness.finishSave()
})

test('drops a video among the shown ones, keeping the places of the others', async () => {
  // b can still be restored with undo
  const harness = await createHarness({ ids: ['a', 'b', 'c', 'd'], shown: ['a', 'c', 'd'] })
  harness.editing.moveDroppedVideo('d', ['d', 'a', 'c'])
  assert.deepEqual(harness.shownIds(), ['d', 'b', 'a', 'c'])
  await settle()
  assert.deepEqual(harness.saves[0].playlistItemIds, ['d', 'b', 'a', 'c'])
  await harness.finishSave()
})

test('removes videos whose undo expired while the playlist loaded once it has loaded', async () => {
  const harness = await createHarness({ loading: true })
  harness.editing.removeVideoWithUndo('video-b', 'b')
  await harness.expireUndo()
  assert.deepEqual(harness.removals, [])
  harness.isLoading.value = false
  await settle()
  assert.deepEqual(harness.removals, [{ action: 'removeVideos', _id: 'playlist', playlistItemIds: ['b'] }])
  assert.equal(harness.editing.toBeDeletedPlaylistItemIds.value.length, 0)
})

test('reports a removal that failed to save', async () => {
  const harness = await createHarness({ removed: false })
  await harness.editing.removeVideo('video-b', 'b')
  assert.deepEqual(harness.toasts, ['User Playlists.SinglePlaylistView.Toast.There was a problem with removing this video'])
})

test('saves queued moves and removals in the profile they were made in before switching profiles', async () => {
  const harness = await createHarness({ holdRemovals: true })
  harness.editing.moveVideoToTheTop('video-c', 'c')
  harness.editing.moveVideoToTheTop('video-e', 'e')
  harness.editing.removeVideoWithUndo('video-b', 'b')
  let switched = false
  const switching = harness.settleScopedActions(() => { switched = true })
  // The removal would otherwise wait for its undo toast, after the switch.
  assert.deepEqual(harness.removals.map(removal => removal.playlistItemIds), [['b']])
  await settle()
  await harness.finishSave()
  // The next save starts before the switch, so it reaches the playlist it was made in.
  assert.equal(harness.saves.length, 2)
  assert.equal(switched, false)
  await harness.finishSave()
  assert.equal(switched, false)
  await harness.finishRemoval()
  await switching
  assert.equal(switched, true)
})

test('saves removals made while a profile switch waits for earlier saves before it', async () => {
  const harness = await createHarness({ holdRemovals: true })
  harness.editing.moveVideoToTheTop('video-c', 'c')
  let switched = false
  const switching = harness.settleScopedActions(() => { switched = true })
  await settle()
  harness.editing.removeVideoWithUndo('video-b', 'b')
  await harness.finishSave()
  assert.deepEqual(harness.removals.map(removal => removal.playlistItemIds), [['b']])
  assert.equal(switched, false)
  await harness.finishRemoval()
  await switching
  assert.equal(switched, true)
})

test('shows the saved playlist in the order of a move that is still saving', async () => {
  const harness = await createHarness()
  harness.editing.moveVideoToTheTop('video-c', 'c')
  await settle()
  // Another window removed b and added f meanwhile
  const saved = ['a', 'c', 'd', 'e', 'f'].map(video)
  assert.deepEqual(harness.editing.withPendingOrder('playlist', saved).map(item => item.playlistItemId), ['c', 'a', 'd', 'e', 'f'])
  await harness.finishSave()
  assert.equal(harness.editing.withPendingOrder('playlist', saved), saved)
})
