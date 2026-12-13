import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'

const source = await readFile(new URL('../../src/renderer/components/FtListVideo/FtListVideo.vue', import.meta.url), 'utf8')
const handler = source.slice(source.indexOf('/** Whether the card lacks its own duration'), source.indexOf('\nasync function unmarkAsWatched'))
const eligibility = source.slice(source.indexOf('const canMarkAsFullySeen ='), source.indexOf('\nconst watchProgress ='))

async function mark({ fullySeen = false, entry, allowed = true, length = 120, ownLength = length, stored } = {}) {
  const updates = []
  const context = {
    canMarkAsWatched: { value: allowed },
    historyEntry: { value: entry },
    get historyEntryExists() { return { value: context.historyEntry.value !== undefined } },
    props: { data: { lengthSeconds: ownLength } },
    duration: { value: '' },
    formatDurationAsTimestamp: String,
    watch() {},
    ERROR_TOAST_ICON: [],
    store: {
      dispatch: async (action, data) => {
        // The record that startup had not read yet
        if (action === 'ensureHistoryEntries') context.historyEntry.value ??= stored
        if (action === 'updateHistory') updates.push({ action, data: data.record ?? data })
      },
    },
    showToast() {},
    t: key => key
  }
  for (const [key, value] of Object.entries({
    id: 'video',
    title: 'Title',
    channelName: 'Channel',
    channelId: 'channel',
    published: 123,
    description: '',
    viewCount: 42,
    lengthSeconds: length,
    isMembersOnly: false,
    isMusic: false,
    toastThumbnail: ''
  })) context[key] = { value }
  await vm.runInNewContext(handler + '\nmarkAsWatched(' + fullySeen + ')', context)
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

test('fully seen requires a watchable video with a finite positive duration', () => {
  for (const allowed of [true, false]) {
    for (const length of [undefined, '', 0, -1, Infinity, NaN, 120]) {
      assert.equal(canMarkAsFullySeen({ allowed, length, entry: undefined }), allowed && length === 120)
    }
  }
  // A position within the last 2 seconds already counts as fully watched.
  assert.equal(canMarkAsFullySeen({ entry: { isWatched: true, watchProgress: 118 } }), false)
  assert.equal(canMarkAsFullySeen({ entry: { isWatched: true, watchProgress: 60 } }), true)
  assert.equal(canMarkAsFullySeen({ entry: { isWatched: false, watchProgress: 120 } }), true)
})

function canMarkAsFullySeen({ allowed = true, entry, ...rest }) {
  // An undefined length is one of the cases.
  const length = 'length' in rest ? rest.length : 120
  return vm.runInNewContext(eligibility + '\ncanMarkAsFullySeen.value', {
    computed: fn => ({ value: fn() }),
    canMarkAsWatched: { value: allowed },
    lengthSeconds: { value: length },
    isWatched: { value: entry?.isWatched === true },
    historyEntry: { value: entry }
  })
}
