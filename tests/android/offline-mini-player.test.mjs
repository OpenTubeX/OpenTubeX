import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { expect } from '@playwright/test'
import { findWatchComponent } from '../../e2e/helpers/player.mjs'
import { blockAppNetwork, connectAndroidApp } from '../helpers/android-webview.mjs'
import { leaveWatchFixture, openWatchFixture } from '../helpers/android-watch.mjs'

// Run against a current debug APK on a locked emulator, with its WebView
// socket forwarded to ANDROID_CDP_URL. ANDROID_OFFLINE_MEDIA_PATH must select
// an MP3 accessible to the app so the real downloaded-file loader is exercised.
test('downloaded audio stays pinned on scroll and docks on navigation and swipe without an online countdown', {
  skip: !process.env.ANDROID_CDP_URL,
}, async t => {
  assert.ok(process.env.ANDROID_OFFLINE_MEDIA_PATH, 'Set ANDROID_OFFLINE_MEDIA_PATH to an app-local MP3')
  const { browser, page } = await connectAndroidApp()
  const context = browser.contexts()[0]
  const session = await context.newCDPSession(page)
  let reducedMotion
  let watch
  let downloadId
  const originalRoute = await page.evaluate(() => location.hash)
  try {
    await page.locator('.profileTrigger').waitFor()
    await blockAppNetwork(page)
    reducedMotion = await page.evaluate(async () => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      const saved = store.getters.getReducedMotion
      await store.dispatch('updateReducedMotion', 'off')
      return saved
    })
    await openWatchFixture(page, {
      KeepPlayingOnNavigation: true,
      CapacitorLayoutMode: 'phone',
      UiScale: 100,
      AnimationSpeed: 100,
      EnableMobileFullscreenSwipe: false,
      FullscreenLandscapeRotation: 'never',
      EnterFullscreenOnDisplayRotate: false,
      MobileLeftSwipeAction: 'disabled',
      MobileRightSwipeAction: 'disabled',
      CompactMobileMiniPlayer: false,
      // A slow load would otherwise fall back to yt-dlp, which replaces the download.
      PlaybackEngineFallback: false,
    })
    await expect.poll(async () => {
      const handle = await page.evaluateHandle(findWatchComponent)
      try {
        return await handle.evaluate(component => !!component && component.proxy.onMountedRun && !component.proxy.isLoading &&
          component.proxy.preparingVideoLoadGeneration === null && component.proxy.isCurrentlyPresented())
      } finally { await handle.dispose() }
    }, { timeout: 60_000 }).toBe(true)
    watch = await page.evaluateHandle(findWatchComponent)
    const thumbnail = (await readFile(new URL('../../e2e/fixtures/media/video-thumbnail.svg', import.meta.url))).toString('base64')
    downloadId = await page.evaluate(() => {
      const downloads = document.querySelector('#app').__vue_app__.config.globalProperties.$store.getters.getYtDlpDownloads
      let id = Date.now()
      while (Object.hasOwn(downloads, id)) id++
      return id
    })
    const player = page.locator('.ftVideoPlayer')
    const video = player.locator('video')
    // The test blocks the Watch page's own requests, and under load the page
    // can report that failure after the download replaced its video. Apply
    // the download again until it plays.
    await expect(async () => {
      await watch.evaluate((component, { thumbnail, mediaPath, downloadId }) => {
        const watch = component.proxy
        watch.videoLoadGeneration++
        Object.assign(watch, {
          isLoading: false,
          ytDlpStreamsPending: false,
          errorMessage: null,
          isUpcoming: false,
          isLive: false,
          videoTitle: 'Downloaded audio mini-player regression',
          channelName: 'Offline test channel',
          videoLengthSeconds: 60,
          thumbnail: `data:image/svg+xml;base64,${thumbnail}`,
          // Online metadata can still carry a future preroll deadline for a download.
          adEndTimeUnixMs: Date.now() + 60000,
        })
        watch.$store.commit('upsertYtDlpDownload', {
          id: downloadId,
          videoId: watch.videoId,
          title: watch.videoTitle,
          mode: 'audio',
          status: 'completed',
          files: [{ videoId: watch.videoId, path: mediaPath, extension: 'mp3' }],
        })
        watch.applyDownloadedPlaybackSource(downloadId)
      }, { thumbnail, mediaPath: process.env.ANDROID_OFFLINE_MEDIA_PATH, downloadId })
      await expect(player).toBeVisible()
      await expect.poll(() => video.evaluate(element => element.readyState), { timeout: 15000 }).toBe(4)
    }).toPass({ timeout: 120_000 })
    await expect(player.locator('.countdownOverlay')).toHaveCount(0)
    await video.evaluate(element => { element.loop = true; return element.play() })
    const originalVideo = await video.elementHandle()
    const settle = async () => {
      await expect(player).not.toHaveAttribute('data-mobile-mini-morph')
      await expect.poll(() => player.evaluate(element => element.getAnimations().every(animation => animation.playState !== 'running'))).toBe(true)
    }
    const assertPlaying = async () => {
      assert.equal(await originalVideo.evaluate(element => element === document.querySelector('.ftVideoPlayer video') && !element.paused), true)
    }
    const touch = (type, point) => session.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [point] : [] })
    for (const scale of [100, 125]) {
      await page.evaluate(scale => {
        document.querySelector('#app').__vue_app__.config.globalProperties.$store.commit('setUiScale', scale)
        const spacer = document.createElement('div')
        spacer.id = 'offline-mini-test-spacer'
        spacer.style.height = '2000px'
        // The player stays pinned while its Watch page is in view, so lengthen
        // the page itself rather than whatever follows it.
        document.querySelector('.videoLayout').append(spacer)
        window.scrollTo(0, 0)
      }, scale)
      // Portrait phones have room to pin the player, so scrolling keeps it inline.
      await t.test(`scroll keeps downloaded audio pinned at ${scale}%`, async () => {
        await page.evaluate(() => window.scrollTo(0, 1200))
        await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0)
        await settle()
        await expect(player).not.toHaveClass(/scrollMiniPlayer/)
        const bounds = await player.boundingBox()
        assert.ok(bounds.y >= 0 && bounds.height > 0, 'the pinned player stays in view')
        await assertPlaying()
        await page.evaluate(() => window.scrollTo(0, 0))
        await settle()
      })
      await t.test(`navigation retains downloaded audio with a visible bar at ${scale}%`, async () => {
        await page.evaluate(() => { location.hash = '#/subscriptions' })
        await expect(player).toHaveClass(/mobileMiniBar/)
        await settle()
        await expect(player.locator('.mobileMiniBarTitle')).toHaveText('Downloaded audio mini-player regression')
        await expect(player.locator('.countdownPoster img')).toBeVisible()
        await assertPlaying()
        await player.locator('.mobileMiniBarReturn').click()
        await expect(page).toHaveURL(/#\/watch\//)
        await expect(player).not.toHaveClass(/scrollMiniPlayer/)
        await settle()
      })
      await t.test(`swiping downloaded audio minimizes and restores at ${scale}%`, async () => {
        const bounds = await player.boundingBox()
        const start = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }
        await touch('touchStart', start)
        for (const distance of [30, 60, 100, 160]) await touch('touchMove', { ...start, y: start.y + distance })
        await touch('touchEnd')
        await expect(player).toHaveClass(/mobileMiniBar/)
        await expect(page).toHaveURL(/#\/subscriptions/)
        await settle()
        await assertPlaying()
        await player.locator('.mobileMiniBarReturn').click()
        await expect(player).not.toHaveClass(/scrollMiniPlayer/)
        await settle()
      })
      await page.evaluate(() => document.querySelector('#offline-mini-test-spacer')?.remove())
    }
  } finally {
    await session.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] }).catch(() => {})
    await leaveWatchFixture(page, originalRoute)
    await page.evaluate(async reducedMotion => {
      if (reducedMotion !== undefined) await document.querySelector('#app').__vue_app__.config.globalProperties.$store.dispatch('updateReducedMotion', reducedMotion)
    }, reducedMotion)
    await session.detach()
    await browser.close()
  }
})
