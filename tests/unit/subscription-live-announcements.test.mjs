import assert from 'node:assert/strict'
import test from 'node:test'

import { waitUnlessAborted } from '../../src/renderer/helpers/abortable.js'
import {
  lacksExactPublicationDates,
  mergeExactPublicationDates,
  mergeUpcomingSubscriptionFeedPublished
} from '../../src/renderer/helpers/subscription-entries.js'
import { loadModule } from '../helpers/load-module.mjs'

const CHANNEL_ID = 'UCaaaaaaaaaaaaaaaaaaaaaa'
const scheduledTime = Date.parse('2027-01-01T12:00:00Z')
const announcementTime = Date.parse('2026-10-20T12:00:00Z')
const estimatedTime = Date.parse('2026-10-19T12:00:00Z')
const exactTime = Date.parse('2026-10-18T20:00:00Z')

async function fetchLiveTab(showScheduledLiveStreamsFirst, { activeRefresh = null, showExactPublishDates = false, cachedVideos = [], beforeParse = async () => {} } = {}) {
  const requests = []
  const { getChannelLiveLocal } = await loadModule('src/renderer/helpers/subscriptions.js', {
    activeRefresh,
    store: {
      getters: {
        getShowScheduledLiveStreamsFirst: showScheduledLiveStreamsFirst,
        getShowExactPublishDates: showExactPublishDates,
        getLiveCache: { [CHANNEL_ID]: { videos: cachedVideos } }
      }
    },
    lacksExactPublicationDates,
    mergeExactPublicationDates,
    mergeUpcomingSubscriptionFeedPublished,
    requestChannelPage: (_channel, _failedAttempts, request) => request(),
    getLocalChannelLiveStreams: async () => ({
      videos: [
        { videoId: 'scheduled', isUpcoming: true, premiereDate: new Date(scheduledTime), published: scheduledTime },
        { videoId: 'past', isUpcoming: false, published: estimatedTime }
      ]
    }),
    localApiFetch: async (url, { signal }) => {
      requests.push(url)
      signal.throwIfAborted()
      return { ok: true, text: async () => '' }
    },
    parseRssFeedOffThread: async () => {
      await beforeParse()
      return { videos: [{ videoId: 'scheduled', published: announcementTime }, { videoId: 'past', published: exactTime }] }
    },
    waitUnlessAborted
  }, { shallow: true })

  return { requests, result: getChannelLiveLocal({ id: CHANNEL_ID }, key => key, []) }
}

test('adds RSS announcement dates to scheduled Local API live streams when they stay in place', async () => {
  const { requests, result } = await fetchLiveTab(false)
  const { videos } = await result

  assert.equal(videos[0].subscriptionFeedPublished, announcementTime)
  assert.equal(videos[1].subscriptionFeedPublished, undefined)
  assert.equal(videos[1].published, estimatedTime)
  assert.deepEqual(requests, [`https://www.youtube.com/feeds/videos.xml?channel_id=${CHANNEL_ID}`])
})

test('stops the RSS lookup when the refresh is cancelled', async () => {
  const controller = new AbortController()
  controller.abort()
  const { requests, result } = await fetchLiveTab(false, { activeRefresh: { controller, pageOnlyChannels: new Map() } })
  const { videos } = await result

  assert.equal(videos[0].subscriptionFeedPublished, undefined)
  assert.equal(requests.length, 1)
})

test('stops waiting for a stalled RSS parser when the refresh is cancelled', async () => {
  const controller = new AbortController()
  const { result } = await fetchLiveTab(false, {
    activeRefresh: { controller, pageOnlyChannels: new Map() },
    beforeParse: () => { controller.abort(); return new Promise(() => {}) }
  })
  const { videos } = await result

  assert.equal(videos[0].subscriptionFeedPublished, undefined)
})

test('looks up exact dates only when the cards show them and the newest video lacks one', async () => {
  const { requests, result } = await fetchLiveTab(true, { showExactPublishDates: true })
  const { videos } = await result
  assert.equal(requests.length, 1)
  assert.equal(videos[0].published, scheduledTime)
  assert.deepEqual([videos[1].published, videos[1].isPublishedExact], [exactTime, true])

  const cached = await fetchLiveTab(true, { showExactPublishDates: true, cachedVideos: [videos[1]] })
  await cached.result
  assert.equal(cached.requests.length, 0)

  const off = await fetchLiveTab(true)
  assert.equal((await off.result).videos[1].published, estimatedTime)
  assert.equal(off.requests.length, 0)
})
