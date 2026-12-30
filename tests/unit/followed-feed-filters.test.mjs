import assert from 'node:assert/strict'
import test from 'node:test'

import { loadModule } from '../helpers/load-module.mjs'

const { filterFollowedFeedItems } = await loadModule('src/renderer/helpers/subscriptionFilters.js')

const at = (day, hour) => new Date(2026, 0, day, hour).getTime()
const item = (id, channelId, published, more = {}) => ({ id, platform: 'soundcloud', channelId, published, title: id, url: `https://soundcloud.com/${channelId}/${id}`, ...more })
const ITEMS = [
  item('live', 'a', at(2, 21), { isLive: true }), item('a4', 'a', at(2, 20)), item('b2', 'b', at(2, 19)),
  item('a3', 'a', at(2, 18)), item('a2', 'a', at(2, 0)), item('a1', 'a', at(1, 23)), item('b1', 'b', at(1, 22)),
  item('undated', 'a', null)
]
/** @param {number | null | undefined} dailyVideoLimit of channel `a` */
function show(dailyVideoLimit, getters = {}) {
  return filterFollowedFeedItems(ITEMS, {
    getForbiddenTitlesToRemove: [],
    getVideosHiddenIdsToRemove: new Set(),
    getFollowedChannels: [{ platform: 'soundcloud', id: 'a', dailyVideoLimit }, { platform: 'soundcloud', id: 'b' }],
    ...getters
  }, ({ platform, channelId }) => `${platform}:${channelId}`)
    .map(({ id, subscriptionHiddenVideoCount: hidden }) => hidden ? `${id} +${hidden}` : id)
}

test('a followed channel with a daily limit shows its newest videos of each day, and counts the others', () => {
  assert.deepEqual(show(1), ['live', 'a4 +2', 'b2', 'a1', 'b1', 'undated'])
  // The cached items stay as they are
  assert.equal(ITEMS.some(({ subscriptionHiddenVideoCount }) => subscriptionHiddenVideoCount), false)
})

test('videos that other filters leave out take no place in the daily limit', () => {
  assert.deepEqual(show(1, { getVideosHiddenIdsToRemove: new Set([ITEMS[1].url]) }), ['live', 'b2', 'a3 +1', 'a1', 'b1', 'undated'])
})

test('a followed channel replaces the global limit with its own, or with none', () => {
  const global = { getOnlyShowLatestFromChannel: true, getOnlyShowLatestFromChannelNumber: 1 }
  assert.deepEqual(show(undefined, global), ['live +5', 'b2 +1'])
  assert.deepEqual(show(2, global), ['live', 'a4 +1', 'b2 +1', 'a3', 'a1', 'undated'])
  assert.deepEqual(show(null, global), ['live', 'a4', 'b2 +1', 'a3', 'a2', 'a1', 'undated'])
})
