import { abortUnmockedRequest, test, expect, goTo } from '../../helpers/app.mjs'
import { largeSubscriptionsSeed } from '../../performance/subscriptions.mjs'

test.use({
  seed: {
    ...largeSubscriptionsSeed,
    settings: {
      ...largeSubscriptionsSeed.settings,
      // Exercise synced seen-state filtering while channel responses arrive.
      subscriptionSeenVideos: JSON.stringify(Array.from({ length: 1880 }, (_, index) => ({
        videoId: index === 0 ? 'video-0-1' : `video-${Math.floor((index + 1) / 2)}-${(index + 1) % 2}`,
        seenAt: Date.now()
      }))),
      hideSubscriptionsShorts: false
    }
  }
})

for (const feed of ['videos', 'shorts']) {
  test(`refreshes cached channels efficiently with the ${feed} feed visible`, async ({ page }) => {
    await page.route(/^https?:\/\//, abortUnmockedRequest)
    await goTo(page, 'subscriptions')
    await page.locator(`[data-subscription-feed-tab="${feed}"]`).click()
    await expect(page.locator('#subscriptionsPanel:not(.newFeed)')).toBeVisible()
    if (feed !== 'shorts') await expect(page.getByText('Video 0-0', { exact: true })).toBeVisible()

    const metrics = await page.evaluate(async (feed) => {
      const store = window.$store
      // Replay fetched channel responses through the real cache IPC, persistence,
      // Vuex mutation and incremental-feed event, without network variability.
      const responses = Object.entries(store.getters.getVideoCache).slice(0, feed === 'shorts' ? 933 : 80)
        .map(([channelId, cache]) => ({
          channelId,
          videos: JSON.parse(JSON.stringify(cache.videos))
        }))
      responses[0].videos[0].title = 'Refreshed video 0-0'
      // Remote responses do not know about this device's synced seen marks.
      responses[0].videos[1].isNewInSubscriptionFeed = true
      store.commit('setSubscriptionFeedRefreshTab', 'videos')
      store.commit('setSubscriptionFeedRefreshInProgress', true)
      let publishingFinalUpdate = false
      // Count whole-feed sorts: large refreshes rebuild the feed in batches,
      // not for every channel response.
      const feedSorts = { steady: 0, final: 0 }
      const originalSort = Array.prototype.sort
      const originalToSorted = Array.prototype.toSorted
      const countSort = length => { if (length >= 1000) feedSorts[publishingFinalUpdate ? 'final' : 'steady']++ }
      // eslint-disable-next-line no-extend-native
      Array.prototype.sort = function (...args) { countSort(this.length); return originalSort.apply(this, args) }
      // eslint-disable-next-line no-extend-native
      Array.prototype.toSorted = function (...args) { countSort(this.length); return originalToSorted.apply(this, args) }
      let next = 0
      let updates = 0
      const started = performance.now()
      await Promise.all(Array.from({ length: 8 }, async () => {
        while (next < responses.length) {
          const response = responses[next++]
          await store.dispatch('updateSubscriptionVideosCacheByChannel', response)
          updates++
          window.dispatchEvent(new CustomEvent('opentubex-subscription-refresh-channel', {
            detail: { tab: 'videos' }
          }))
          await new Promise(resolve => setTimeout(resolve, 20))
        }
      }))
      const steadyMs = performance.now() - started
      publishingFinalUpdate = true
      store.commit('setSubscriptionFeedRefreshInProgress', false)
      window.dispatchEvent(new CustomEvent('opentubex-subscription-refresh-channel', {
        detail: { tab: 'videos' }
      }))
      await new Promise(resolve => setTimeout(resolve, 120))
      await new Promise(resolve => requestAnimationFrame(resolve))
      const elapsedMs = performance.now() - started
      // eslint-disable-next-line no-extend-native
      Array.prototype.sort = originalSort
      // eslint-disable-next-line no-extend-native
      Array.prototype.toSorted = originalToSorted
      return {
        elapsedMs,
        steadyMs,
        seenVideoIsNew: store.getters.getVideoCache[responses[0].channelId].videos[1].isNewInSubscriptionFeed,
        updates,
        feedSorts
      }
    }, feed)
    expect(metrics.updates).toBe(feed === 'shorts' ? 933 : 80)
    expect(metrics.seenVideoIsNew).toBe(false)
    // The first channel publishes immediately, later ones at most once per
    // 2 second batch. Publishing at completion may sort the feed once more.
    expect(metrics.feedSorts.steady, JSON.stringify(metrics))
      .toBeLessThanOrEqual(1 + Math.floor(metrics.steadyMs / 2000))
    expect(metrics.feedSorts.final, JSON.stringify(metrics)).toBeLessThanOrEqual(1)
    if (feed !== 'shorts') await expect(page.getByText('Refreshed video 0-0', { exact: true })).toBeVisible()
    // Gross hang bound: the full-feed dependency scan took ~40 seconds for this replay.
    expect(metrics.elapsedMs).toBeLessThan(15_000)
  })
}

test.describe('large cached feed with most entries hidden', () => {
  test.use({
    seed: {
      ...largeSubscriptionsSeed,
      settings: {
        ...largeSubscriptionsSeed.settings,
        hideLiveStreams: true
      },
      subscriptionCache: largeSubscriptionsSeed.subscriptionCache.map((channel, channelIndex) => ({
        ...channel,
        videos: channel.videos.map((video, videoIndex) => ({
          ...video,
          liveNow: channelIndex !== 0 || videoIndex !== 0
        }))
      }))
    }
  })

  test('shows the first refreshed channel immediately while channel responses arrive', async ({ page }) => {
    await page.route(/^https?:\/\//, abortUnmockedRequest)
    await goTo(page, 'subscriptions')
    await page.locator('[data-subscription-feed-tab="videos"]').click()
    await expect(page.getByText('Video 0-0', { exact: true })).toBeVisible()

    const metrics = await page.evaluate(async () => {
      const store = window.$store
      const responses = Object.entries(store.getters.getVideoCache).slice(0, 80)
        .map(([channelId, cache]) => ({
          channelId,
          videos: JSON.parse(JSON.stringify(cache.videos))
        }))
      responses[0].videos[0].title = 'Refreshed video 0-0'
      store.commit('setSubscriptionFeedRefreshTab', 'videos')
      store.commit('setSubscriptionFeedRefreshInProgress', true)
      const started = performance.now()
      await store.dispatch('updateSubscriptionVideosCacheByChannel', responses[0])
      window.dispatchEvent(new CustomEvent('opentubex-subscription-refresh-channel', {
        detail: { tab: 'videos' }
      }))
      // The first refreshed channel publishes without waiting for a batch.
      await new Promise(resolve => setTimeout(resolve, 200))
      const updatedDuringRefresh = document.body.textContent.includes('Refreshed video 0-0')
      for (const response of responses.slice(1)) {
        await store.dispatch('updateSubscriptionVideosCacheByChannel', response)
        window.dispatchEvent(new CustomEvent('opentubex-subscription-refresh-channel', {
          detail: { tab: 'videos' }
        }))
        await new Promise(resolve => setTimeout(resolve, 20))
      }
      const elapsed = performance.now() - started
      store.commit('setSubscriptionFeedRefreshInProgress', false)
      window.dispatchEvent(new CustomEvent('opentubex-subscription-refresh-channel', {
        detail: { tab: 'videos' }
      }))
      return { elapsed, updatedDuringRefresh }
    })

    expect(metrics.updatedDuringRefresh).toBe(true)
    // Gross hang bound only.
    expect(metrics.elapsed).toBeLessThan(15_000)
    await expect(page.getByText('Refreshed video 0-0', { exact: true })).toBeVisible()
  })
})
