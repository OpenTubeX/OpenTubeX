import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import test from 'node:test'
import { expect as baseExpect } from '@playwright/test'
import { findWatchComponent } from '../../e2e/helpers/player.mjs'
import { recordFullscreenRequests } from '../helpers/android-failure.mjs'
import { blockAppNetwork, connectAndroidApp } from '../helpers/android-webview.mjs'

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
  const context = browser.contexts()[0]
  const session = await context.newCDPSession(page)
  let saved
  let watch
  try {
    await adb('shell', 'wm', 'density', '240')
    await adb('shell', 'wm', 'size', '1600x2560')
    await page.locator('.profileTrigger').waitFor()
    await blockAppNetwork(page)
    saved = await page.evaluate(() => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      const values = {
        VideoPlaybackEngine: 'built-in',
        AutoplayVideos: false,
        UseSponsorBlock: false,
        UseReturnYouTubeDislikes: false,
        FullscreenLandscapeRotation: 'always',
        EnterFullscreenOnDisplayRotate: false,
        UiScale: 100,
        CapacitorLayoutMode: 'auto'
      }
      const settings = Object.fromEntries(Object.keys(values).map(key => [key, structuredClone(store.getters['get' + key])]))
      for (const [key, value] of Object.entries(values)) store.commit('set' + key, value)
      const style = document.createElement('style')
      style.id = 'large-screen-test-style'
      style.textContent = '.tutorialOverlay { display: none !important; }'
      document.head.append(style)
      const route = location.hash
      location.hash = '#/watch/jNQXAC9IVRw'
      return { settings, route }
    })
    await expect.poll(async () => {
      const component = await page.evaluateHandle(findWatchComponent)
      try { return await component.evaluate(component => !!component && component.proxy.preparingVideoLoadGeneration === null) } finally { await component.dispose() }
    }).toBe(true)
    watch = await page.evaluateHandle(findWatchComponent)
    const media = (await readFile(new URL('../../e2e/fixtures/media/demo.webm', import.meta.url))).toString('base64')
    await watch.evaluate((component, media) => {
      const watch = component.proxy
      watch.videoLoadGeneration++
      Object.assign(watch, {
        isLoading: false,
        ytDlpStreamsPending: false,
        errorMessage: null,
        isUpcoming: false,
        isLive: false,
        localFilePlayback: true,
        activeFormat: 'legacy',
        videoTitle: 'Android 17 tablet playback',
        videoLengthSeconds: 60,
        legacyFormats: [{
          itag: 0,
          qualityLabel: 'Test',
          mimeType: 'video/webm',
          width: 320,
          height: 180,
          bitrate: 0,
          localFile: true,
          url: `data:video/webm;base64,${media}`
        }]
      })
    }, media)
    const video = page.locator('.ftVideoPlayer video')
    await expect.poll(() => video.evaluate(video => video.readyState)).toBe(4)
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
    if (process.env.ANDROID_LARGE_SCREEN_SCREENSHOT) await page.screenshot({ path: process.env.ANDROID_LARGE_SCREEN_SCREENSHOT })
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
      await page.evaluate(async saved => {
        if (document.fullscreenElement) await document.exitFullscreen()
        document.querySelector('video')?.pause()
        if (saved) {
          const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
          for (const [key, value] of Object.entries(saved.settings)) store.commit('set' + key, value)
          location.hash = saved.route
        }
        window.__androidTestNetwork?.restore()
        document.querySelector('#large-screen-test-style')?.remove()
      }, saved)
    } finally {
      try {
        await adb('shell', 'wm', 'size', originalSize ?? 'reset')
          .finally(() => adb('shell', 'wm', 'density', originalDensity ?? 'reset'))
      } finally {
        await watch?.dispose().catch(() => {})
        await session.detach().catch(() => {})
        await browser.close()
      }
    }
  }
})
