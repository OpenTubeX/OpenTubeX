import assert from 'node:assert/strict'
import test from 'node:test'
import { computed } from 'vue'

import {
  EMPTY_SEEK_HISTORY,
  clearSeekHistories,
  forgetClosedIncognitoSeekHistories,
  getIncognitoSeekHistoryKey,
  getListedSeekHistoryEntries,
  getSeekHistory,
  recordSeekHistoryJump,
  setSeekHistory,
  stepSeekHistoryBack,
  stepSeekHistoryForward,
} from '../../src/renderer/helpers/player/seekHistory.js'
import { runPlayerComposables } from '../helpers/player-composables.mjs'

/** @param {import('../../src/renderer/helpers/player/seekHistory.js').SeekHistory} history */
const positionsOf = history => history.entries.map(({ position }) => position)
/** @param {import('../../src/renderer/helpers/player/seekHistory.js').SeekHistory} history */
const summarize = history => ({ positions: positionsOf(history), index: history.index })

test('returns to the position before an accidental jump and forward again', () => {
  const history = recordSeekHistoryJump(EMPTY_SEEK_HISTORY, 120, true)

  const back = stepSeekHistoryBack(history, 600, true)
  assert.equal(back.target, 120)
  assert.deepEqual(summarize(back.history), { positions: [120, 600], index: 0 })
  assert.equal(stepSeekHistoryBack(back.history, 125, true), null)

  const forward = stepSeekHistoryForward(back.history, 130, true)
  assert.equal(forward.target, 600)
  assert.deepEqual(summarize(forward.history), { positions: [130, 600], index: 1 })
  assert.equal(stepSeekHistoryForward(forward.history, 610, true), null)
})

test('keeps newer entries when jumping elsewhere after stepping back', () => {
  let history = recordSeekHistoryJump(EMPTY_SEEK_HISTORY, 60, true)
  history = recordSeekHistoryJump(history, 300, true)
  history = stepSeekHistoryBack(history, 900, true).history
  history = stepSeekHistoryBack(history, 310, true).history
  assert.deepEqual(summarize(history), { positions: [60, 310, 900], index: 0 })

  // The revisited entry moves to the end with the position it was left at.
  history = recordSeekHistoryJump(history, 90, true)
  assert.deepEqual(summarize(history), { positions: [310, 900, 90], index: 3 })

  const back = stepSeekHistoryBack(history, 1200, true)
  assert.equal(back.target, 90)
  assert.deepEqual(positionsOf(back.history), [310, 900, 90, 1200])
})

test('treats nearby positions as the same place', () => {
  let history = recordSeekHistoryJump(EMPTY_SEEK_HISTORY, 100, true)
  history = recordSeekHistoryJump(history, 400, true)
  history = recordSeekHistoryJump(history, 103, true)
  assert.deepEqual(summarize(history), { positions: [400, 103], index: 2 })

  // Stepping back from a recorded place skips over it.
  const back = stepSeekHistoryBack(history, 105, true)
  assert.equal(back.target, 400)
  assert.deepEqual(summarize(back.history), { positions: [400, 105], index: 0 })
})

test('shares a video\'s history between the players showing it', () => {
  const first = computed(() => getSeekHistory('shared-video'))
  const second = computed(() => getSeekHistory('shared-video'))
  assert.equal(second.value, EMPTY_SEEK_HISTORY)

  setSeekHistory('shared-video', recordSeekHistoryJump(first.value, 30, true))
  setSeekHistory('shared-video', recordSeekHistoryJump(second.value, 300, true))
  assert.deepEqual(positionsOf(first.value), [30, 300])
  clearSeekHistories()
  assert.equal(second.value, EMPTY_SEEK_HISTORY)
})

let videos = 0
/** @param {Record<string, unknown> & { incognito?: boolean }} [scope] */
async function recorder({ incognito = false, ...scope } = {}) {
  const state = { now: 0, dragging: false }
  const video = { value: { currentTime: 100 } }
  const player = await runPlayerComposables(['useSeekHistory'], {
    props: { chapters: [] },
    mediaKey: { value: `video-${videos++}` },
    enableSeekHistory: { value: true },
    store: { getters: { getTabIncognito: () => incognito } },
    seekingIsPossible: { value: true },
    isLive: { value: false },
    mobileMiniBarSeeking: { value: false },
    performance: { now: () => state.now },
    ui: { getControls: () => ({ isSeeking: () => state.dragging }) },
    video,
    setCurrentTime: time => { video.value.currentTime = time },
    ...scope,
  })
  const seek = (target, after = 0) => {
    state.now += after
    player.noteSeekHistoryJump(target)
    player.video.value.currentTime = target
  }
  return { state, player, seek, positions: () => positionsOf(player.seekHistory.value) }
}

test('records where a jump started once it leaves that place', async () => {
  const { seek, positions } = await recorder()

  seek(110)
  assert.deepEqual(positions(), [])

  // Quick repeated presses add up to one jump from the first position.
  seek(120, 300)
  assert.deepEqual(positions(), [100])
  seek(130, 300)
  assert.deepEqual(positions(), [100])

  seek(200, 1500)
  assert.deepEqual(positions(), [100, 130])
})

test('lists only the places the viewer stayed at and the one they left last', async () => {
  const { player, seek, positions } = await recorder()
  const listed = () => getListedSeekHistoryEntries(player.seekHistory.value).map(({ position }) => position)

  // The video opened at the first place, however soon the viewer leaves it.
  seek(300, 1000)
  seek(500, 2000)
  assert.deepEqual(listed(), [300, 100])
  seek(700, 2000)
  assert.deepEqual(listed(), [500, 100])

  // Short seeks adjust the position without restarting the stay, even right after the jump.
  seek(702, 500)
  seek(705, 3500)
  seek(900, 1100)
  assert.deepEqual(listed(), [705, 100])
  seek(1200, 2000)
  assert.deepEqual(listed(), [900, 705, 100])
  assert.deepEqual(positions(), [100, 300, 500, 705, 900])

  // Undo also returns to the places in between, and passing a listed one keeps it.
  for (const target of [900, 705, 500]) {
    player.stepSeekHistory('back')
    assert.equal(player.video.value.currentTime, target)
  }
  assert.deepEqual(listed(), [1200, 705, 500, 100])
})

test('holding the seek bar still continues the same jump', async () => {
  const { state, seek, positions } = await recorder()

  state.dragging = true
  seek(105)
  seek(150, 3000)
  state.dragging = false
  assert.deepEqual(positions(), [100])
})

test('holding the mobile mini bar still continues the same jump', async () => {
  const { player, seek, positions } = await recorder()

  player.mobileMiniBarSeeking.value = true
  seek(105)
  seek(150, 3000)
  player.mobileMiniBarSeeking.value = false
  assert.deepEqual(positions(), [100])
})

test('SponsorBlock draft jumps are the viewer\'s own seeks', async () => {
  for (const [mode, point] of [['inspect', false], ['end', false], ['preview', false], ['preview', true]]) {
    const seeks = []
    const { previewSponsorBlockDraft } = await runPlayerComposables(['useSponsorBlockSubmission'], {
      sponsorBlockDraftSegments: { value: [{ id: 'draft', startTime: 100, endTime: 160, actionType: point ? 'poi' : 'skip' }] },
      sponsorBlockCurrentTime: { value: 0 },
      video: { value: { playbackRate: 1, play: async () => {} } },
      canSeek: () => true,
      saveSponsorBlockDraft: async () => true,
      setCurrentTime: (time, recordSeekHistory) => seeks.push(recordSeekHistory),
      startSponsorBlockPreviewSkipMonitor() {},
      persistSponsorBlockDrafts: async () => {},
    })
    await previewSponsorBlockDraft('draft', mode)
    assert.deepEqual(seeks, [true], `${mode}${point ? ' point' : ''}`)
  }
})

test('an incognito tab keeps its seek history to itself until it closes', async () => {
  const mediaKey = { value: 'incognito-video' }
  const incognito = await recorder({ tabId: 'tab-1', mediaKey, incognito: true })
  const regular = await recorder({ tabId: 'tab-2', mediaKey: { value: mediaKey.value } })

  incognito.seek(600)
  assert.deepEqual(incognito.positions(), [100])
  assert.deepEqual(regular.positions(), [])

  regular.seek(300)
  forgetClosedIncognitoSeekHistories(new Set(['tab-1', 'tab-2']))
  assert.deepEqual(incognito.positions(), [100])
  forgetClosedIncognitoSeekHistories(new Set(['tab-2']))
  assert.deepEqual(getSeekHistory(getIncognitoSeekHistoryKey('tab-1', mediaKey.value)), EMPTY_SEEK_HISTORY)
  assert.deepEqual(regular.positions(), [100])
})
