import assert from 'node:assert/strict'
import test from 'node:test'

import { findAnnouncedPlatformItems } from '../../src/renderer/helpers/platformFeedNewItems.js'

const NOW = Date.UTC(2026, 0, 10)
const HOUR = 3_600_000
const DAY = 24 * HOUR
const item = (id, published = NOW - HOUR) => ({ id, published })
const ids = items => items.map(({ id }) => id)

test('a channel announces the videos published since its previous load, also those of streams that just ended', () => {
  const previous = [item('older', NOW - 3 * DAY)]
  // The video of a stream that started before the refresh, which the history
  // knows as the stream's recording
  const ended = item('archive', NOW - 5 * HOUR)
  assert.deepEqual(ids(findAnnouncedPlatformItems([item('new'), ended, ...previous], previous, new Set(), { newerOnly: true, now: NOW })), ['new', 'archive'])
  // A video that returns once a newer one is deleted is not news
  assert.deepEqual(findAnnouncedPlatformItems([item('returned', NOW - 4 * DAY)], previous, new Set(), { newerOnly: true, now: NOW }), [])
  // Nor are the videos of a channel that never loaded, old ones, or ones marked on another device
  assert.deepEqual(findAnnouncedPlatformItems([item('new')], [], null, { newerOnly: true, now: NOW }), [])
  assert.deepEqual(findAnnouncedPlatformItems([item('old', NOW - 8 * DAY)], [], new Set(), { newerOnly: true, now: NOW }), [])
  assert.deepEqual(findAnnouncedPlatformItems([item('new')], previous, new Set(), { newerOnly: true, isMarked: () => true, now: NOW }), [])
})

test('a channel announces the clips it never listed, but at most a few', () => {
  const previous = [item('top', NOW - 2 * DAY)]
  // Older clips that became top clips are news, but those that left the top clips and returned aren't
  const loaded = [item('top', NOW - 2 * DAY), item('rising', NOW - 3 * DAY), item('returned', NOW - 4 * DAY)]
  assert.deepEqual(ids(findAnnouncedPlatformItems(loaded, previous, new Set(['returned']), { now: NOW })), ['rising'])
  const many = ['a', 'b', 'c', 'd', 'e'].map((id, index) => item(id, NOW - (index + 1) * HOUR))
  assert.deepEqual(ids(findAnnouncedPlatformItems(many, [], new Set(), { now: NOW })), ['a', 'b', 'c'])
})

test('a scheduled video is announced once it is out, and holds back no others until then', () => {
  const options = { newerOnly: true, now: NOW }
  const older = item('older', NOW - 3 * DAY)
  const scheduled = { ...item('scheduled', NOW + DAY), isUpcoming: true }
  assert.deepEqual(ids(findAnnouncedPlatformItems([scheduled, item('new'), older], [older], new Set(), options)), ['new'])
  assert.deepEqual(ids(findAnnouncedPlatformItems([scheduled, item('new'), older], [scheduled, older], new Set(), options)), ['new'])
  assert.deepEqual(ids(findAnnouncedPlatformItems([item('scheduled'), older], [scheduled, older], new Set(), options)), ['scheduled'])
})
