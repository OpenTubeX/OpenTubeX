import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CHANNEL_SEARCH_FILTERS,
  getInvidiousChannelSearchResultType,
  getLocalChannelSearchResultType,
} from '../../src/renderer/views/Channel/channel-search.js'

test('classifies local channel search results by content type', () => {
  assert.equal(
    getLocalChannelSearchResultType({ type: 'Playlist' }),
    CHANNEL_SEARCH_FILTERS.PLAYLISTS
  )
  assert.equal(
    getLocalChannelSearchResultType({ type: 'Video', is_live: true }),
    CHANNEL_SEARCH_FILTERS.LIVE
  )
  assert.equal(
    getLocalChannelSearchResultType({
      type: 'Video',
      endpoint: { metadata: { url: '/shorts/example' } },
    }),
    CHANNEL_SEARCH_FILTERS.SHORTS
  )
  assert.equal(
    getLocalChannelSearchResultType({
      type: 'Video',
      duration: { seconds: 180 },
    }),
    CHANNEL_SEARCH_FILTERS.SHORTS
  )
  assert.equal(
    getLocalChannelSearchResultType({
      type: 'Video',
      duration: { seconds: 181 },
    }),
    CHANNEL_SEARCH_FILTERS.VIDEOS
  )
})

test('classifies the content types exposed by Invidious channel search', () => {
  assert.equal(
    getInvidiousChannelSearchResultType({ type: 'playlist' }),
    CHANNEL_SEARCH_FILTERS.PLAYLISTS
  )
  assert.equal(
    getInvidiousChannelSearchResultType({ type: 'video', isUpcoming: true }),
    CHANNEL_SEARCH_FILTERS.LIVE
  )
  assert.equal(
    getInvidiousChannelSearchResultType({ type: 'video', lengthSeconds: 30 }),
    CHANNEL_SEARCH_FILTERS.SHORTS
  )
  assert.equal(
    getInvidiousChannelSearchResultType({ type: 'video', lengthSeconds: 181 }),
    CHANNEL_SEARCH_FILTERS.VIDEOS
  )
})
