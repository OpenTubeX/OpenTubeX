import { test, expect } from '../../helpers/app.mjs'
import { activeTab, findWatchComponent, openMockedVideo, waitForPlayback } from '../../helpers/player.mjs'
import { mockPlayableWatchPage } from '../../helpers/watch.mjs'
import { DASH_DEMO_FIRST_CLUSTER, dashDemoManifest, fulfillDashDemoRange, requestedDashDemoRange } from '../../helpers/media.mjs'

const MANIFEST_URL = 'https://media.test/segment-timeout.mpd'
const SEGMENT_URL = 'https://media.test/segment-timeout.webm'
const MANIFEST = dashDemoManifest(SEGMENT_URL)

/**
 * Reloads the open video from the demo DASH manifest.
 * @param {import('@playwright/test').Page} page
 */
async function switchToDash(page) {
  const watch = await page.evaluateHandle(findWatchComponent)
  await watch.evaluate((component, url) => {
    component.proxy.manifestMimeType = 'application/dash+xml'
    component.proxy.manifestSrc = url
    component.proxy.activeFormat = 'dash'
    component.proxy.playerLoadGeneration++
  }, MANIFEST_URL)
  return watch
}

// High-latency networks answered segment requests after Shaka's connection timeout,
// which dropped the video to the legacy formats and reloaded it in a loop (#2604)
test('keeps streaming after a segment request times out', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  const video = await openMockedVideo(page)
  await video.evaluate(element => element.pause())

  /** The media segment left unanswered, and how often the player asked for it */
  let timedOutRange = null
  let timedOutRangeRequests = 0
  await page.route(SEGMENT_URL, async route => {
    const [start, end] = requestedDashDemoRange(route)
    // Leave the first media segment unanswered once, like a server that's too slow to respond.
    // Playback resumes where the previous player stopped, so it doesn't have to be the first one.
    if (start >= DASH_DEMO_FIRST_CLUSTER) {
      timedOutRange ??= start
      if (start === timedOutRange && ++timedOutRangeRequests === 1) return
    }
    await fulfillDashDemoRange(route, [start, end])
  })

  let releaseManifest
  const manifestReady = new Promise(resolve => { releaseManifest = resolve })
  let manifestRequested
  const requested = new Promise(resolve => { manifestRequested = resolve })
  await page.route(MANIFEST_URL, async route => {
    manifestRequested()
    await manifestReady
    await route.fulfill({ contentType: 'application/dash+xml', body: MANIFEST })
  })

  try {
    const watch = await switchToDash(page)
    await requested

    // Time out within the test instead of after Shaka's 10 seconds, and without its own retry
    await page.locator(`${activeTab} .ftVideoPlayer`).evaluate(element => {
      element.ui.getControls().getPlayer().configure('streaming.retryParameters', {
        maxAttempts: 1,
        baseDelay: 100,
        backoffFactor: 1,
        fuzzFactor: 0,
        timeout: 0,
        stallTimeout: 0,
        connectionTimeout: 1000,
      })
    })
    releaseManifest()

    await waitForPlayback(page)
    expect(timedOutRangeRequests).toBeGreaterThan(1)
    expect(await watch.evaluate(component => component.proxy.activeFormat)).toBe('dash')
  } finally {
    releaseManifest()
  }
})

// A stream that fails before it loads any media has no media position yet,
// so the legacy fallback started the video over, and played a paused one,
// instead of resuming the state the failed stream was loading. The player
// reload before that fallback must keep the state too, without reloading the page.
test('the legacy fallback keeps the position of a stream that failed before playing', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  const video = await openMockedVideo(page)
  await video.evaluate(element => {
    element.pause()
    element.currentTime = 4
  })
  await expect.poll(() => video.evaluate(element => element.seeking)).toBe(false)

  // Like a connection that drops while the DASH stream reloads
  await page.route(SEGMENT_URL, route => route.abort('internetdisconnected'))
  let manifestRequests = 0
  await page.route(MANIFEST_URL, route => {
    manifestRequests++
    return route.fulfill({ contentType: 'application/dash+xml', body: MANIFEST })
  })
  await page.locator(`${activeTab} .ftVideoPlayer`).evaluate(element => {
    element.ui.getControls().getPlayer().configure('streaming.retryParameters', {
      maxAttempts: 1,
      baseDelay: 100,
      backoffFactor: 1,
      fuzzFactor: 0,
      timeout: 0,
      stallTimeout: 0,
      connectionTimeout: 1000,
    })
  })

  // Switch the format of the current player, like the fallback after a failed stream.
  // The stream keeps failing, so the player reloads it once before the legacy fallback.
  const watch = await page.evaluateHandle(findWatchComponent)
  await watch.evaluate((component, url) => {
    // Like a video the queue started, which keeps that request until it loads
    component.proxy.queuedPlaybackVideoId = component.proxy.videoId
    component.proxy.refreshVisionOsStreams = null
    component.proxy.manifestMimeType = 'application/dash+xml'
    component.proxy.manifestSrc = url
    component.proxy.activeFormat = 'dash'
  }, MANIFEST_URL)
  await expect.poll(() => watch.evaluate(component => component.proxy.activeFormat)).toBe('legacy')
  expect(manifestRequests).toBe(2)
  expect(await watch.evaluate(component => component.proxy.playbackRecovery.streamErrorReload.available)).toBe(true)
  await expect.poll(() => page.locator(`${activeTab} video`).evaluate(element =>
    element.readyState > 0 && !element.seeking && { paused: element.paused, currentTime: element.currentTime }
  )).toEqual({ paused: true, currentTime: 4 })
})

// Android's WebView reports an unreadable caption response as a failed fetch. That
// reloaded the video and dropped it to the legacy formats in a loop (#3510)
test.describe('caption request failures', () => {
  test.use({ seed: { settings: { enableSubtitlesByDefault: true } } })

  test('keeps streaming when a caption request fails', async ({ app, page }) => {
    await mockPlayableWatchPage(app, page, { captionVideoIds: ['jNQXAC9IVRw'] })
    await openMockedVideo(page)

    await page.route(SEGMENT_URL, route => fulfillDashDemoRange(route))
    await page.route(MANIFEST_URL, route => route.fulfill({ contentType: 'application/dash+xml', body: MANIFEST }))
    await page.route('https://www.youtube.com/api/timedtext**', route => route.abort('failed'))
    const captionError = page.waitForEvent('console', message => message.type() === 'error' &&
      message.text().includes('"shaka error handler"') && message.text().includes('api/timedtext'))

    const watch = await switchToDash(page)
    await captionError
    const video = await waitForPlayback(page)
    const element = await video.elementHandle()
    try {
      const playedTo = await element.evaluate(node => node.currentTime)
      await expect.poll(() => element.evaluate(node => node.isConnected && node.currentTime)).toBeGreaterThan(playedTo + 1)
      expect(await watch.evaluate(component => [component.proxy.activeFormat, component.proxy.errorMessage]))
        .toEqual(['dash', null])
    } finally {
      await element.dispose()
    }
  })
})

// googlevideo can answer a segment request with the URL to load it from instead.
// Leaving the video waited for that redirected download, which froze the watch
// page on a slow connection (#3530)
test.describe('redirected segments', () => {
  test.use({ seed: { settings: { keepPlayingOnNavigation: false } } })

  test('leaves the video while a redirected segment is still downloading', async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    const video = await openMockedVideo(page)
    await video.evaluate(element => element.pause())

    const redirectUrl = 'https://media.test/redirected-segment.webm'
    let redirectRequested
    const redirected = new Promise(resolve => { redirectRequested = resolve })
    await page.route(redirectUrl, () => redirectRequested())
    await page.route(SEGMENT_URL, (route) => {
      const [start, end] = requestedDashDemoRange(route)
      if (start < DASH_DEMO_FIRST_CLUSTER) return fulfillDashDemoRange(route, [start, end])
      return route.fulfill({ contentType: 'text/plain', body: redirectUrl })
    })
    let releaseManifest
    const manifestReady = new Promise(resolve => { releaseManifest = resolve })
    let manifestRequested
    const requested = new Promise(resolve => { manifestRequested = resolve })
    await page.route(MANIFEST_URL, async route => {
      manifestRequested()
      await manifestReady
      await route.fulfill({ contentType: 'application/dash+xml', body: MANIFEST })
    })

    try {
      await switchToDash(page)
      await requested
      // The redirected download must not end with a timeout before the video is left
      await page.locator(`${activeTab} .ftVideoPlayer`).evaluate(element => {
        element.ui.getControls().getPlayer().configure('streaming.retryParameters', {
          timeout: 0,
          stallTimeout: 0,
          connectionTimeout: 0,
        })
      })
      releaseManifest()
      await redirected
    } finally {
      releaseManifest()
    }

    await page.locator('.topNav .logo').click()
    await expect(page.locator('.ftVideoPlayer')).toHaveCount(0)
  })
})
