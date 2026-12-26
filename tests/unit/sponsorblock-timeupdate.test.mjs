import assert from 'node:assert/strict'
import test from 'node:test'

import { runPlayerComposables } from '../helpers/player-composables.mjs'

async function setupScheduler() {
  const tasks = []
  const video = { currentTime: 10, paused: false, ended: false, playbackRate: 1 }
  const segments = [{ uuid: 'a', category: 'sponsor', actionType: 'skip', startTime: 30, endTime: 40 }]
  const context = await runPlayerComposables(['useSponsorBlockPlayback'], {
    window: {
      addEventListener() {},
      removeEventListener() {},
      scheduler: {
        postTask(callback, { delay, signal }) {
          const task = { callback, delay, signal }
          tasks.push(task)
          return new Promise((resolve, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason))
          })
        },
      },
    },
    sponsorSkips: { value: { autoSkip: new Set(['sponsor']), seekBar: [], promptSkip: new Set(), categoryData: {} } },
    getSegments: () => segments,
    useSponsorBlock: { value: true },
    skippedSponsorBlockSegments: { value: [] },
    video: { value: video },
    canSeek: () => true,
  })
  const active = () => tasks.filter(task => !task.signal.aborted)
  return { context, segments, tasks, video, active }
}

test('timeupdates keep the pending skip task while the next boundary is unchanged', async () => {
  const { context, tasks, video, active } = await setupScheduler()
  context.scheduleSponsorBlockSkip()
  for (const time of [10.25, 10.5, 10.75, 11]) {
    video.currentTime = time
    context.scheduleSponsorBlockSkip()
  }
  assert.equal(tasks.length, 1)
  assert.equal(tasks[0].delay, 19500)
  assert.equal(active().length, 1)
})

test('a rate change, seek or new next segment reschedules the skip', async () => {
  const { context, segments, tasks, video, active } = await setupScheduler()
  context.scheduleSponsorBlockSkip()

  video.playbackRate = 2
  context.scheduleSponsorBlockSkip()
  assert.equal(tasks.length, 2)
  assert.equal(tasks[1].delay, 9500)

  // handleSeeking cancels the schedule before the position changes.
  context.cancelSponsorBlockSkipSchedule()
  video.currentTime = 20
  context.scheduleSponsorBlockSkip()
  assert.equal(tasks.length, 3)
  assert.equal(tasks[2].delay, 4500)

  segments.unshift({ uuid: 'b', category: 'sponsor', actionType: 'skip', startTime: 25, endTime: 26 })
  context.scheduleSponsorBlockSkip()
  assert.equal(tasks.length, 4)
  assert.equal(tasks[3].delay, 2000)
  assert.equal(active().length, 1)

  video.paused = true
  context.scheduleSponsorBlockSkip()
  assert.equal(active().length, 0)
})

test('a task that wakes before the boundary schedules it again', async () => {
  const { context, tasks, video, active } = await setupScheduler()
  context.scheduleSponsorBlockSkip()
  // Playback stalled, so the timer fires while the boundary is still far away.
  tasks[0].callback()
  assert.equal(tasks.length, 2, 'polling starts with a short check')
  tasks[1].callback()
  assert.equal(tasks.length, 3)
  assert.equal(tasks[2].delay, 19500)
  assert.equal(active().length, 1)

  video.currentTime = 10.25
  context.scheduleSponsorBlockSkip()
  assert.equal(tasks.length, 3)
})
