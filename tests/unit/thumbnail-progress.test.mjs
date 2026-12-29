import assert from 'node:assert/strict'
import test from 'node:test'

import { hasReachedWatchedThreshold, isHistoryEntryWatched } from '../../src/history.js'
import { setUpListVideo } from '../helpers/list-video.mjs'

async function thumbnailProgress({ progress = 150, duration = 600, threshold = 0, watched } = {}) {
  const entry = {
    watchProgress: progress,
    lengthSeconds: duration,
    isWatched: watched ?? hasReachedWatchedThreshold(progress, duration, threshold),
  }
  const { progressPercentage } = await setUpListVideo({
    lengthSeconds: { value: entry.lengthSeconds },
    watchProgress: { value: entry.watchProgress },
    isWatched: { value: isHistoryEntryWatched(entry) },
    store: { getters: { getWatchedPercentageThreshold: threshold } },
  })
  return progressPercentage.value
}

test('zero watched threshold preserves actual thumbnail progress', async () => {
  assert.equal(await thumbnailProgress(), 25)
  assert.equal(await thumbnailProgress({ progress: 0 }), 0)
  assert.equal(await thumbnailProgress({ progress: 450 }), 75)
  assert.equal(await thumbnailProgress({ progress: 600 }), 100)
  assert.equal(await thumbnailProgress({ progress: 700 }), 100)
})

test('watched status does not override saved progress at threshold 90', async () => {
  const threshold = 90
  assert.equal(await thumbnailProgress({ threshold, progress: 540 }), 90)
  assert.equal(await thumbnailProgress({ threshold, watched: true }), 25)
  assert.equal(await thumbnailProgress({ threshold, watched: false }), 25)
  assert.equal(await thumbnailProgress({ threshold, progress: 0, watched: true }), 0)
  assert.equal(await thumbnailProgress({ threshold, progress: 600, watched: true }), 100)
})
