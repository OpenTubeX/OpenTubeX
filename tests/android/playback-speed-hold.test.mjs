import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { test } from 'node:test'
import { expect } from '@playwright/test'
import { blockAppNetwork, connectAndroidApp, measureNativeTouchOrigin } from '../helpers/android-webview.mjs'
import { demoVideo, leaveWatchFixture, openWatchFixture, replaceWatchVideo } from '../helpers/android-watch.mjs'

// Run against a current debug APK on a locked emulator, forwarding its WebView
// socket and setting ANDROID_CDP_URL=http://127.0.0.1:<forwarded-port>.
// Set ANDROID_SERIAL too to cover Android native long presses and context menus.
test('touch holds double playback speed and restore it on release', {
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
      HoldToDoublePlaybackSpeed: true,
      MobileLeftSwipeAction: 'disabled',
      MobileRightSwipeAction: 'disabled',
    })
    await replaceWatchVideo(page, {
      ...await demoVideo(),
      videoTitle: 'Playback speed hold test',
      videoLengthSeconds: 60,
    })
    const player = page.locator('.ftVideoPlayer')
    const video = player.locator('video')
    const controls = player.locator('.shaka-controls-container')
    await video.evaluate(video => { video.loop = true; return video.play() })
    await expect.poll(() => video.evaluate(video => video.paused)).toBe(false)
    await expect(controls).not.toHaveAttribute('shown', { timeout: 10000 })
    // On a slow emulator, the controls would hide again while the test clicks them.
    await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$store
      .commit('setPlayingInterfaceHideDelay', 60))

    const touch = (type, x, y) => session.send('Input.dispatchTouchEvent', {
      type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
    })
    const playButton = player.locator('.shaka-big-buttons-container .shaka-play-button')
    for (const fullscreen of [false, true]) {
      if (fullscreen) {
        await controls.evaluate(element => element.setAttribute('shown', 'true'))
        await player.locator('.shaka-fullscreen-button').click()
        await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true)
      }
      for (const native of process.env.ANDROID_SERIAL ? [false, true] : [false]) {
        const adb = (...args) => promisify(execFile)('adb', ['-s', process.env.ANDROID_SERIAL, ...args])
        // Before the controls are hidden, as the probe touches the player.
        const origin = native && await measureNativeTouchOrigin(page, async command => (await adb('shell', command)).stdout)
        await video.evaluate(video => { video.playbackRate = 1.25 })
        await controls.evaluate(element => element.removeAttribute('shown'))
        await expect(playButton).toHaveCSS('opacity', '0')
        const bounds = await playButton.boundingBox()
        const x = bounds.x + bounds.width / 2
        const y = bounds.y + bounds.height / 2
        let finished
        if (native) {
          const screenX = String(Math.round(origin.x + x * origin.scale))
          const screenY = String(Math.round(origin.y + y * origin.scale))
          finished = adb('shell', 'input', 'swipe', screenX, screenY, screenX, screenY, '5000')
        } else {
          await touch('touchStart', x, y)
        }
        try {
          await expect.poll(() => video.evaluate(video => video.playbackRate), { timeout: 10_000 }).toBe(2.5)
        } finally {
          if (native) await finished
          else await touch('touchEnd')
        }
        await expect.poll(() => video.evaluate(video => video.playbackRate)).toBe(1.25)
        assert.equal(await video.evaluate(video => video.paused), false, 'Releasing a hold must keep playback running')
        await expect(controls).not.toHaveAttribute('shown')
        await page.waitForTimeout(400)
      }
      const bounds = await playButton.boundingBox()
      await touch('touchStart', bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
      await touch('touchEnd')
      await expect(controls).toHaveAttribute('shown', 'true')
      // The center button lets taps through to the surface during the double-tap window.
      await expect(player).not.toHaveAttribute('data-center-tap-pending')
      await playButton.click()
      await expect.poll(() => video.evaluate(video => video.paused)).toBe(true)
      await playButton.click()
      await expect.poll(() => video.evaluate(video => video.paused)).toBe(false)
    }
  } finally {
    await leaveWatchFixture(page, originalRoute)
    await session.detach()
    await browser.close()
  }
})
