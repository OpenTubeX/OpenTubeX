import { test, expect, goTo, abortUnmockedRequest } from '../../helpers/app.mjs'
import { largeSubscriptionsSeed } from '../../performance/subscriptions.mjs'

const cache = largeSubscriptionsSeed.subscriptionCache.map(channel => ({
  ...channel,
  shorts: channel.videos.map(video => ({ ...video, videoId: `short-${video.videoId}`, title: `Short ${video.title}` }))
}))
test.use({
  seed: {
    ...largeSubscriptionsSeed,
    settings: { ...largeSubscriptionsSeed.settings, hideSubscriptionsShorts: false, newSubscriptionFeedView: 'tabbed' },
    subscriptionCache: cache
  }
})

test('switches New categories without per-card layouts under CPU load', async ({ page }) => {
  test.setTimeout(120000)
  await page.route(/^https?:\/\//, abortUnmockedRequest)
  await goTo(page, 'subscriptions')
  await expect(page.locator('.ft-list-video').first()).toBeVisible()
  const session = await page.context().newCDPSession(page)
  await session.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  await session.send('Performance.enable')
  const layouts = []
  for (const selector of [
    '[data-subscription-feed-tab="shorts"]',
    '[data-subscription-feed-tab="videos"]',
    '[data-subscription-feed-tab="all"]',
    '[data-new-feed-tab="shorts"]',
    '[data-new-feed-tab="videos"]',
    '[data-new-feed-tab="shorts"]',
    '[data-subscription-feed-tab="videos"]',
    '[data-subscription-feed-tab="shorts"]'
  ]) {
    // A tab counts as selected before its panel, and with it the New tabs, renders.
    await page.locator(selector).waitFor()
    await expect(page.locator('.feed-enter-active, .feed-leave-active, .feed-move')).toHaveCount(0)
    const before = await session.send('Performance.getMetrics')
    const rendered = await page.evaluate(async selector => {
      const target = document.querySelector(selector)
      const expectedTitle = selector.includes('shorts') ? 'Short Video 0-0' : 'Video 0-0'
      target.click()
      const deadline = performance.now() + 10_000
      while (performance.now() < deadline) {
        await new Promise(resolve => requestAnimationFrame(resolve))
        if (target.getAttribute('aria-selected') === 'true' &&
          [...document.querySelectorAll('#subscriptionsPanel .ft-list-video .title')]
            .some(link => link.textContent.trim() === expectedTitle)) return true
      }
      return false
    }, selector)
    expect(rendered, selector).toBe(true)
    const after = await session.send('Performance.getMetrics')
    layouts.push(after.metrics.find(metric => metric.name === 'LayoutCount').value -
      before.metrics.find(metric => metric.name === 'LayoutCount').value)
  }
  // A per-card reflow needs at least 100 layouts. Allow unrelated windowing
  // observer deliveries while still requiring that replacing the cards is cheap.
  expect(layouts.slice(3, 6).every(count => count < 60), JSON.stringify(layouts)).toBe(true)
  await session.detach()
})
