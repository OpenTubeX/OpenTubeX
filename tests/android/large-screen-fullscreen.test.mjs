import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import test from 'node:test'
import { expect as baseExpect } from '@playwright/test'
import { recordFullscreenRequests } from '../helpers/android-failure.mjs'
import { blockAppNetwork, connectAndroidApp } from '../helpers/android-webview.mjs'
import { demoVideo, leaveWatchFixture, openWatchFixture, replaceWatchVideo } from '../helpers/android-watch.mjs'

const run = promisify(execFile)
// The software-rendered large-screen emulator on CI can take more than
// Playwright's 5 s default to enter fullscreen or to lay the page out at a
// new display size. Both failures it had reached the expected state just
// after the poll gave up.
const expect = baseExpect.configure({ timeout: 30000 })
const serial = process.env.ANDROID_SERIAL
const sdk = serial?.startsWith('emulator-') ? Number(execFileSync('adb', ['-s', serial, 'shell', 'getprop', 'ro.build.version.sdk'], { encoding: 'utf8' })) : 0

// Run against a current debug APK on an Android 17 emulator with
// `_scripts/android/scriptTests.mjs api37`, or forward its WebView socket and
// set ANDROID_CDP_URL=http://127.0.0.1:<forwarded-port> and ANDROID_SERIAL.
test('Android 17 fullscreen and playback survive large-screen resizing at fractional UI scales', {
  skip: !process.env.ANDROID_CDP_URL || sdk < 37,
  timeout: 180000,
}, async () => {
  const adb = async (...args) => (await run('adb', ['-s', serial, ...args], { timeout: 20000 })).stdout
  const originalSize = (await adb('shell', 'wm', 'size')).match(/Override size: (\d+x\d+)/)?.[1]
  const originalDensity = (await adb('shell', 'wm', 'density')).match(/Override density: (\d+)/)?.[1]
  const { browser, page } = await connectAndroidApp()
  const originalRoute = await page.evaluate(() => location.hash)
  const context = browser.contexts()[0]
  const session = await context.newCDPSession(page)
  try {
    await adb('shell', 'wm', 'density', '240')
    await adb('shell', 'wm', 'size', '1600x2560')
    await page.locator('.profileTrigger').waitFor()
    await blockAppNetwork(page)
    await openWatchFixture(page, {
      FullscreenLandscapeRotation: 'always',
      EnterFullscreenOnDisplayRotate: false,
      UiScale: 100,
      CapacitorLayoutMode: 'auto',
    })
    await replaceWatchVideo(page, {
      ...await demoVideo(),
      videoTitle: 'Android 17 tablet playback',
      videoLengthSeconds: 60,
    })
    const video = page.locator('.ftVideoPlayer video')
    await expect(page.locator('.shaka-fullscreen-button')).toBeEnabled()
    await video.evaluate(video => { video.loop = true; video.currentTime = 0; return video.play() })
    for (const scale of [100, 125]) {
      await page.evaluate(scale => document.querySelector('#app').__vue_app__.config.globalProperties.$store.commit('setUiScale', scale), scale)
      await expect.poll(() => page.evaluate(() => Math.min(innerWidth, innerHeight))).toBeGreaterThanOrEqual(600)
      await recordFullscreenRequests(page)
      const fullscreen = await session.send('Runtime.evaluate', {
        expression: "window.__fullscreenRequests.push({ type: 'click', at: Math.round(performance.now()), orientation: screen.orientation.type }); document.querySelector('.shaka-controls-container').setAttribute('shown', 'true'); document.querySelector('.shaka-fullscreen-button').click()",
        userGesture: true,
      })
      assert.equal(fullscreen.exceptionDetails, undefined)
      await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true)
      for (const [size, landscape] of [['2560x1600', true], ['1600x2560', false]]) {
        await adb('shell', 'wm', 'size', size)
        await expect.poll(() => page.evaluate(() => innerWidth > innerHeight)).toBe(landscape)
        await expect.poll(() => page.locator('.ftVideoPlayer').evaluate(player => {
          const rect = player.getBoundingClientRect()
          return Math.abs(rect.x) < 2 && Math.abs(rect.y) < 2 &&
            Math.abs(rect.width - innerWidth) < 2 && Math.abs(rect.height - innerHeight) < 2
        })).toBe(true)
        assert.equal(await video.evaluate(video => video.paused), false)
        const frames = await video.evaluate(video => video.getVideoPlaybackQuality().totalVideoFrames)
        await expect.poll(() => video.evaluate(video => video.getVideoPlaybackQuality().totalVideoFrames)).toBeGreaterThan(frames)
      }
      await page.evaluate(() => document.exitFullscreen())
      await expect(page.locator('.ftVideoPlayer')).not.toHaveClass(/fullWindow/)
      assert.equal(await video.evaluate(video => video.paused), false)
    }
  } catch (error) {
    console.error(JSON.stringify(await page.evaluate(() => ({
      viewport: [innerWidth, innerHeight],
      fullscreenEnabled: document.fullscreenEnabled,
      fullscreen: !!document.fullscreenElement,
      controls: [...document.querySelectorAll('.shaka-fullscreen-button')].map(button => ({ disabled: button.disabled, text: button.textContent })),
      players: [...document.querySelectorAll('.ftVideoPlayer')].map(player => ({ classes: player.className, bounds: player.getBoundingClientRect().toJSON() })),
      settings: !!document.querySelector('.settingsWindow'),
      now: Math.round(performance.now()),
      orientation: screen.orientation.type,
      fullscreenRequests: window.__fullscreenRequests ?? null,
    })).catch(diagnosticError => ({ diagnosticError: diagnosticError.message })), null, 2))
    throw error
  } finally {
    try {
      await leaveWatchFixture(page, originalRoute)
    } finally {
      try {
        await adb('shell', 'wm', 'size', originalSize ?? 'reset')
          .finally(() => adb('shell', 'wm', 'density', originalDensity ?? 'reset'))
      } finally {
        await session.detach().catch(() => {})
        await browser.close()
      }
    }
  }
})
