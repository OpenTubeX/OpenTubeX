import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from '@playwright/test'
import { blockAppNetwork, connectAndroidApp, tapOnInputClock } from '../helpers/android-webview.mjs'
import { demoVideo, leaveWatchFixture, openWatchFixture, replaceWatchVideo } from '../helpers/android-watch.mjs'

// Run against a current debug APK on a locked emulator, forwarding its WebView
// socket and setting ANDROID_CDP_URL=http://127.0.0.1:<forwarded-port>.
test('fullscreen swipe controls respect the idle delay and subsequent surface taps', {
  skip: !process.env.ANDROID_CDP_URL,
}, async () => {
  const { browser, page } = await connectAndroidApp()
  const context = browser.contexts()[0]
  const session = await context.newCDPSession(page)
  const originalRoute = await page.evaluate(() => location.hash)
  try {
    await page.locator('.profileTrigger').waitFor()
    await blockAppNetwork(page)
    await openWatchFixture(page, {
      EnableMobileFullscreenSwipe: true,
      FullscreenLandscapeRotation: 'never',
      EnterFullscreenOnDisplayRotate: false,
      PlayingInterfaceHideDelay: 5,
      MobileLeftSwipeAction: 'disabled',
      MobileRightSwipeAction: 'disabled',
    })
    await replaceWatchVideo(page, {
      ...await demoVideo(),
      videoTitle: 'Fullscreen controls test',
      videoLengthSeconds: 60,
    })
    const player = page.locator('.ftVideoPlayer')
    const video = player.locator('video')
    const controls = player.locator('.shaka-controls-container')
    // A saved position from seek tests can loop this short fixture mid-assertion.
    await video.evaluate(video => { video.currentTime = 0; video.loop = true; return video.play() })
    await expect.poll(() => video.evaluate(video => video.paused)).toBe(false)
    await expect(controls).not.toHaveAttribute('shown', { timeout: 10000 })

    const touch = (type, x, y) => session.send('Input.dispatchTouchEvent', {
      type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
    })
    const tap = (x, y) => tapOnInputClock(session, { x, y })
    const swipe = async direction => {
      const bounds = await player.boundingBox()
      const x = bounds.x + bounds.width / 2
      const start = bounds.y + bounds.height * (direction < 0 ? 0.4 : 0.25)
      const distance = Math.min(100, bounds.height * 0.5) * direction
      await touch('touchStart', x, start)
      for (let step = 1; step <= 6; step++) {
        await touch('touchMove', x, start + distance * step / 6)
      }
      await touch('touchEnd')
    }
    // Shaka's idle timer starts once the swipe has entered fullscreen, with the
    // hide delay of the player's data-playing-interface-hide-delay. Record the
    // timers with either delay from the touchend on, since on a slow device the
    // fullscreen change settles seconds later and the time until the hide says
    // little.
    await page.evaluate(() => {
      const timing = { delays: [], setTimeout: window.setTimeout, abort: new AbortController() }
      window.__fullscreenControlsTiming = timing
      window.addEventListener('touchend', () => { timing.delays = [] }, { capture: true, signal: timing.abort.signal })
      window.setTimeout = function (handler, delay, ...args) {
        if (delay === 3000 || delay === 5000) timing.delays.push(delay)
        return timing.setTimeout.call(this, handler, delay, ...args)
      }
    })
    await swipe(-1)
    await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null), { timeout: 15000 }).toBe(true)
    assert.equal(await player.getAttribute('data-playing-interface-hide-delay'), '5')
    await expect(controls).toHaveAttribute('shown', 'true')
    const delays = await page.evaluate(() => {
      const timing = window.__fullscreenControlsTiming
      window.setTimeout = timing.setTimeout
      timing.abort.abort()
      delete window.__fullscreenControlsTiming
      return timing.delays
    })
    // The inline default is three seconds, so the swipe must end with the five
    // second fullscreen delay rather than merely restart a timer.
    assert.equal(delays.at(-1), 5000, `The swipe must schedule the 5 s hide last, not the 3 s default: ${JSON.stringify(delays)}`)
    await expect(controls).not.toHaveAttribute('shown', { timeout: 15000 })
    await expect(controls.locator('.shaka-controls-button-panel')).toBeHidden()
    await expect(controls.locator('.shaka-seek-bar-container')).toHaveCSS('opacity', '0')

    // A fresh tap must reveal controls once and still allow them to hide.
    const bounds = await player.boundingBox()
    // Each tap waits out the previous one's double-tap window, in which a
    // second center tap would play or pause instead.
    await tap(bounds.x + bounds.width / 2, bounds.y + bounds.height * 0.35)
    await expect(controls).toHaveAttribute('shown', 'true')
    await expect(player).not.toHaveAttribute('data-center-tap-pending')
    await tap(bounds.x + bounds.width / 2, bounds.y + bounds.height * 0.35)
    await expect(controls).not.toHaveAttribute('shown', { timeout: 1000 })
    await expect(player).not.toHaveAttribute('data-center-tap-pending')
    await tap(bounds.x + bounds.width / 2, bounds.y + bounds.height * 0.35)
    await expect(controls).toHaveAttribute('shown', 'true')
    await expect(controls).not.toHaveAttribute('shown', { timeout: 15000 })
    await swipe(1)
    await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true)
    assert.equal(await video.evaluate(video => video.paused), false, 'Swipes must not toggle playback')
  } finally {
    await leaveWatchFixture(page, originalRoute)
    await session.detach()
    await browser.close()
  }
})
