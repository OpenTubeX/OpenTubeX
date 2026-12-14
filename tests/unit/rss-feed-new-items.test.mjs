import assert from 'node:assert/strict'
import test from 'node:test'

import { findAnnouncedRssFeedItems } from '../../src/renderer/helpers/rssFeedNewItems.js'

const NOW = Date.UTC(2026, 0, 10)
const DAY = 86_400_000
const item = (id, isNew = true, published = NOW - DAY) => ({ id, isNew, published })
const unmarked = () => false

test('a feed announces the items that appeared since its previous load', () => {
  const items = [item('c'), item('b', false), item('a', false)]
  assert.deepEqual(findAnnouncedRssFeedItems(items, [item('b', false), item('a', false)], ['b', 'a'], unmarked, NOW).map(({ id }) => id), ['c'])
  // Items that were new before were announced then, and seen ones came back
  assert.deepEqual(findAnnouncedRssFeedItems([item('c'), item('b'), item('a')], [item('b')], ['a'], unmarked, NOW), [item('c')])
})

test('the first load of a feed, and a load that replaced its items, announce nothing', () => {
  assert.deepEqual(findAnnouncedRssFeedItems([item('b'), item('a')], [], undefined, unmarked, NOW), [])
  assert.deepEqual(findAnnouncedRssFeedItems([item('y'), item('x')], [item('b', false), item('a', false)], ['b', 'a'], unmarked, NOW), [])
  // A feed that loaded empty before announces its first item
  assert.deepEqual(findAnnouncedRssFeedItems([item('a')], [], [], unmarked, NOW), [item('a')])
})

test('items marked on another device and old items that resurface are not announced', () => {
  const previous = [item('a', false)]
  assert.deepEqual(findAnnouncedRssFeedItems([item('c'), item('b'), item('a', false)], previous, ['a'], ({ id }) => id === 'c', NOW), [item('b')])
  assert.deepEqual(findAnnouncedRssFeedItems([item('b', true, NOW - 30 * DAY), item('a', false)], previous, ['a'], unmarked, NOW), [])
  // Items without a date are announced
  assert.deepEqual(findAnnouncedRssFeedItems([item('b', true, null), item('a', false)], previous, ['a'], unmarked, NOW), [item('b', true, null)])
})
