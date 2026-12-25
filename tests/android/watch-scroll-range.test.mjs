import { test } from 'node:test'
import { expect } from '@playwright/test'
import { blockAppNetwork, connectAndroidApp } from '../helpers/android-webview.mjs'
import { demoVideo, leaveWatchFixture, openWatchFixture, replaceWatchVideo } from '../helpers/android-watch.mjs'

// Run with a current debug APK on a locked emulator and its WebView socket
// forwarded to ANDROID_CDP_URL. The Pixel also exposed this on WebView 155.
test('Android excludes the hidden browsing page from the watch scroll range', {
  skip: !process.env.ANDROID_CDP_URL,
}, async () => {
  const { browser, page } = await connectAndroidApp()
  const originalRoute = await page.evaluate(() => location.hash)
  try {
    await page.locator('.profileTrigger').waitFor()
    await blockAppNetwork(page)
    await page.evaluate(() => { location.hash = '#/history' })
    await expect(page.getByRole('heading', { name: 'History', exact: true })).toBeVisible()
    // Model a long feed without changing the device's saved history.
    await page.evaluate(() => {
      const content = document.createElement('div')
      content.id = 'watch-scroll-history-fixture'
      content.style.height = '4000px'
      // The page that Back returns to stays mounted before the current one.
      document.querySelector('.tabContent[aria-hidden="false"] > .routerView:not(.retainedPage)').append(content)
      scrollTo(0, document.scrollingElement.scrollHeight)
    })
    await openWatchFixture(page, {
      HideRecommendedVideos: true,
      KeepPlayingOnNavigation: true,
      CapacitorLayoutMode: 'phone',
      UiScale: 100,
      AiVideoSummaryMode: 'expanded',
    })
    const watch = await replaceWatchVideo(page, {
      ...await demoVideo(),
      videoTitle: 'Watch page scroll regression',
      channelName: 'Test channel',
      videoLengthSeconds: 60,
      videoDescription: 'The page ends after this video’s details.',
      videoSummary: ['A detailed summary of the video. '.repeat(18)],
    })
    const video = page.locator('.ftVideoPlayer video')
    await video.evaluate(element => { element.loop = true; return element.play() })
    await expect(page.locator('.browsingBehindWatch #watch-scroll-history-fixture')).toHaveCount(1)
    for (const offline of [false, true]) {
      await watch.evaluate((component, offline) => { component.proxy.isOffline = offline }, offline)
      await page.evaluate(() => scrollTo(0, document.scrollingElement.scrollHeight))
      await expect.poll(() => page.evaluate(() => document.scrollingElement.scrollHeight - Math.max(
        innerHeight, document.querySelector('.app').getBoundingClientRect().bottom + scrollY
      ))).toBeLessThanOrEqual(1)
      await expect(page.locator('.ftVideoPlayer')).not.toHaveClass(/scrollMiniPlayerAnimating/)
    }
  } finally {
    await leaveWatchFixture(page, originalRoute)
    await browser.close()
  }
})
