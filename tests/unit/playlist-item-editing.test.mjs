import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { ref, watch } from 'vue'

const source = readFileSync(new URL('../../src/renderer/composables/usePlaylistItemEditing.js', import.meta.url), 'utf8')
  .replace(/^import .+\n/gm, '').replace(/^export /gm, '')

// Lets queued saves start
const settle = async () => { for (let tick = 0; tick < 10; tick++) await Promise.resolve() }

const video = id => ({ videoId: `video-${id}`, playlistItemId: id })

function createHarness({ ids = ['a', 'b', 'c', 'd', 'e'], shown = null, reversed = false } = {}) {
  const saves = []
  const toasts = []
  let reloads = 0
  const items = ref(ids.map(video))
  const store = {
    getters: {},
    dispatch(action, payload) {
      assert.equal(action, 'reorderPlaylistVideos')
      return new Promise(resolve => saves.push({ playlistItemIds: payload.playlistItemIds, resolve }))
    },
  }
  const editing = vm.runInNewContext(`${source}\nusePlaylistItemEditing(options)`, {
    ref,
    watch,
    store,
    i18n: { global: { t: key => key } },
    showToast: toast => toasts.push(toast.message),
    getVideoThumbnailUrl: () => '',
    isHistoryEntryWatched: () => false,
    console: { error() {} },
    Promise,
    Map,
    Set,
    options: {
      playlistId: () => 'playlist',
      items,
      shownItems: () => shown == null ? items.value : items.value.filter(item => shown.includes(item.playlistItemId)),
      toSavedOrder: entries => reversed ? entries.toReversed() : entries,
      reload: () => { reloads++ },
    },
  })
  return {
    editing,
    saves,
    toasts,
    shownIds: () => items.value.map(item => item.playlistItemId),
    reloads: () => reloads,
    async finishSave(saved = true) {
      const save = saves.find(save => !save.finished)
      save.finished = true
      save.resolve(saved)
      await settle()
    },
  }
}

test('saves quick moves one after another and keeps showing the latest order until the last one is saved', async () => {
  const harness = createHarness()
  harness.editing.moveVideoToTheTop('video-c', 'c')
  harness.editing.moveVideoToTheTop('video-e', 'e')
  assert.deepEqual(harness.shownIds(), ['e', 'c', 'a', 'b', 'd'])
  await settle()
  // An earlier save finishing after a later one would save the older order.
  assert.equal(harness.saves.length, 1)
  assert.deepEqual(harness.saves[0].playlistItemIds, ['c', 'a', 'b', 'd', 'e'])
  assert.equal(harness.editing.isSavingOrder(), true)

  await harness.finishSave()
  // Showing the saved playlist now would show the first order, which a next move would build on.
  assert.equal(harness.reloads(), 0)
  assert.equal(harness.editing.isSavingOrder(), true)
  assert.equal(harness.saves.length, 2)
  assert.deepEqual(harness.saves[1].playlistItemIds, ['e', 'c', 'a', 'b', 'd'])

  harness.editing.moveVideoToIndex('d', 1)
  await harness.finishSave()
  assert.equal(harness.reloads(), 0)
  assert.deepEqual(harness.saves[2].playlistItemIds, ['e', 'd', 'c', 'a', 'b'])
  await harness.finishSave(false)
  // The saved playlist replaces an order that failed to save.
  assert.deepEqual(harness.toasts, ['User Playlists.SinglePlaylistView.Toast["There was an issue with updating this playlist."]'])
  assert.equal(harness.reloads(), 1)
  assert.equal(harness.editing.isSavingOrder(), false)
})

test('moves up and down past hidden videos and saves a reversed playlist in its saved order', async () => {
  const harness = createHarness({ shown: ['a', 'c', 'e'], reversed: true })
  harness.editing.moveVideoUp('video-a', 'a')
  assert.deepEqual(harness.toasts, ['User Playlists.SinglePlaylistView.Toast["This video cannot be moved up."]'])
  harness.editing.moveVideoDown('video-a', 'a')
  // The hidden b keeps its place.
  assert.deepEqual(harness.shownIds(), ['c', 'b', 'a', 'd', 'e'])
  await settle()
  assert.deepEqual(harness.saves[0].playlistItemIds, ['e', 'd', 'a', 'b', 'c'])
})
