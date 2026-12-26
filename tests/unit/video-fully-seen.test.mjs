import assert from 'node:assert/strict'
import test from 'node:test'
import { ref } from 'vue'

import { setUpListVideo } from '../helpers/list-video.mjs'

async function mark({ fullySeen = false, entry, allowed = true, length = 120, ownLength = length, stored } = {}) {
  const updates = []
  const historyEntry = ref(entry)
  const { markAsWatched } = await setUpListVideo({
    canMarkAsWatched: { value: allowed },
    historyEntry,
    formatDurationAsTimestamp: String,
    store: {
      getters: {},
      dispatch: async (action, data) => {
        // The record that startup had not read yet
        if (action === 'ensureHistoryEntries') historyEntry.value ??= stored
        if (action === 'updateHistory') updates.push({ action, data: data.record ?? data })
      },
    },
    id: { value: 'video' },
    lengthSeconds: { value: length },
  }, { data: { lengthSeconds: ownLength } })
  await markAsWatched(fullySeen)
  return updates
}

test('fully seen creates completed history and completes partial or already-watched history', async () => {
  for (const entry of [undefined, { watchProgress: 30, isWatched: false, timeWatched: 123 }, { watchProgress: 60, isWatched: true, timeWatched: 456 }]) {
    const [{ action, data }] = await mark({ fullySeen: true, entry })
    assert.equal(action, 'updateHistory')
    assert.equal(data.watchProgress, 120)
    assert.equal(data.lengthSeconds, 120)
    assert.equal(data.isWatched, true)
    if (entry) assert.equal(data.timeWatched, entry.timeWatched)
  }
})

test('ordinary watched action preserves playback progress', async () => {
  assert.equal((await mark())[0].data.watchProgress, 0)
  assert.equal((await mark({ entry: { watchProgress: 30 } }))[0].data.watchProgress, 30)
  assert.equal((await mark({ fullySeen: true, allowed: false })).length, 0)
  const [{ data }] = await mark({ stored: { watchProgress: 30, timeWatched: 123, lastViewedPlaylistId: 'playlist' } })
  assert.deepEqual([data.watchProgress, data.timeWatched, data.lastViewedPlaylistId], [30, 123, 'playlist'], 'an unread record keeps its details')
  // An RSS card has no duration of its own and keeps the one its unread record saved.
  const [{ data: rss }] = await mark({ length: '0:00', stored: { watchProgress: 30, lengthSeconds: 300 } })
  assert.equal(rss.lengthSeconds, 300)
})

test('fully seen requires a watchable video with a finite positive duration', async () => {
  for (const allowed of [true, false]) {
    for (const length of [undefined, '', 0, -1, Infinity, NaN, 120]) {
      assert.equal(await canMarkAsFullySeen({ allowed, length, entry: undefined }), allowed && length === 120)
    }
  }
  // A position within the last 2 seconds already counts as fully watched.
  assert.equal(await canMarkAsFullySeen({ entry: { isWatched: true, watchProgress: 118 } }), false)
  assert.equal(await canMarkAsFullySeen({ entry: { isWatched: true, watchProgress: 60 } }), true)
  assert.equal(await canMarkAsFullySeen({ entry: { isWatched: false, watchProgress: 120 } }), true)
})

async function canMarkAsFullySeen({ allowed = true, entry, ...rest }) {
  // An undefined length is one of the cases.
  const length = 'length' in rest ? rest.length : 120
  const card = await setUpListVideo({
    canMarkAsWatched: { value: allowed },
    lengthSeconds: { value: length },
    isWatched: { value: entry?.isWatched === true },
    historyEntry: { value: entry },
  })
  return card.canMarkAsFullySeen.value
}
