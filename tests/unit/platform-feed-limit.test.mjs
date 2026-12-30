import assert from 'node:assert/strict'
import test from 'node:test'

import { applyPlatformDailyLimits } from '../../src/renderer/helpers/platformFeedLimit.js'

const item = (id, channelId, published) => ({ id, platform: 'soundcloud', channelId, published })
const at = (day, hour) => new Date(2026, 0, day, hour).getTime()
const summary = items => items.map(({ id, subscriptionHiddenVideoCount }) => subscriptionHiddenVideoCount ? `${id} +${subscriptionHiddenVideoCount}` : id)

test('a channel with a daily limit shows its newest videos and clips of each day, and counts the others', () => {
  const feed = {
    live: [item('live 1', 'a', at(2, 9)), item('live 2', 'a', at(2, 8))],
    videos: [
      item('a5', 'a', at(2, 20)), item('b2', 'b', at(2, 19)), item('a4', 'a', at(2, 18)), item('a3', 'a', at(2, 0)),
      item('a2', 'a', at(1, 23)), item('b1', 'b', at(1, 22)),
      item('undated 1', 'a', null), item('undated 2', 'a', null)
    ],
    clips: [item('clip 2', 'a', at(2, 12)), item('clip 1', 'a', at(2, 11))]
  }
  const channels = [{ platform: 'soundcloud', id: 'a', dailyVideoLimit: 1 }, { platform: 'soundcloud', id: 'b' }]
  const limited = applyPlatformDailyLimits(feed, channels)
  assert.deepEqual(summary(limited.videos), ['a5 +2', 'b2', 'a2', 'b1', 'undated 1', 'undated 2'])
  assert.deepEqual(summary(limited.clips), ['clip 2 +1'])
  assert.equal(limited.live, feed.live)
  // The cached items stay as they are
  assert.equal('subscriptionHiddenVideoCount' in feed.videos[0], false)
})
