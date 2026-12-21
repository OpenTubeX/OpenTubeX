import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { expect as baseExpect } from '@playwright/test'
import { connectAndroidApp } from '../helpers/android-webview.mjs'
import { replaceWatchVideo } from '../helpers/android-watch.mjs'

// Run against a current debug APK on a locked emulator, forwarding its WebView
// socket and setting ANDROID_CDP_URL=http://127.0.0.1:<forwarded-port>.

// A software-rendered emulator on a busy host can block the renderer for seconds.
const expect = baseExpect.configure({ timeout: 30000 })

test('Android swipe-entered fullscreen stays portrait until the fullscreen button rotates it', {
  skip: !process.env.ANDROID_CDP_URL, timeout: 300000,
}, async () => {
  const { browser, page } = await connectAndroidApp()
  const context = browser.contexts()[0]
  const session = await context.newCDPSession(page)
  let settings
  let watch
  const originalRoute = await page.evaluate(() => location.hash)
  // Shaka ignores the button while its controls are hidden.
  const clickFullscreenButton = async () => {
    const result = await session.send('Runtime.evaluate', {
      expression: `document.querySelector('.shaka-controls-container').setAttribute('shown', 'true');
        document.querySelector('.shaka-fullscreen-button').click()`,
      userGesture: true,
      awaitPromise: true,
    })
    assert.equal(result.exceptionDetails, undefined)
  }
  // The native orientation requests since the last call. Entry can repeat
  // its request once fullscreen starts.
  const takeOrientationRequests = () => page.evaluate(() => window.__orientationRequests.splice(0))
  const assertOrientationRequests = async (expected, message) => {
    const requests = await takeOrientationRequests()
    assert.ok(requests.length > 0 && requests.every(request => request === expected), `${message}: ${requests}`)
  }
  const presentation = () => page.evaluate(() => ({
    fullscreen: !!document.fullscreenElement,
    portrait: innerHeight > innerWidth,
  }))
  try {
    await page.locator('.profileTrigger').waitFor()
    const skipTour = page.getByRole('button', { name: 'Skip', exact: true })
    if (await skipTour.isVisible()) await skipTour.click()
    settings = await page.evaluate(() => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      const values = {
        VideoPlaybackEngine: 'built-in',
        AutoplayVideos: false,
        UseSponsorBlock: false,
        UseReturnYouTubeDislikes: false,
        EnableMobileFullscreenSwipe: true,
        FullscreenLandscapeRotation: 'button',
        EnterFullscreenOnDisplayRotate: false,
        PlayingInterfaceHideDelay: 5,
        UiScale: 100,
        CapacitorLayoutMode: 'phone',
        MobileLeftSwipeAction: 'disabled',
        MobileRightSwipeAction: 'disabled',
      }
      const saved = Object.fromEntries(Object.keys(values).map(key => [key, structuredClone(store.getters['get' + key])]))
      for (const [key, value] of Object.entries(values)) store.commit('set' + key, value)
      window.__swipePortraitFetch = window.fetch
      window.fetch = (url, options) => String(url).startsWith('https://localhost/')
        ? window.__swipePortraitFetch(url, options)
        : Promise.reject(new Error('Offline fullscreen test'))
      window.__orientationRequests = []
      window.__swipePortraitNativePromise = window.Capacitor.nativePromise
      window.Capacitor.nativePromise = function (plugin, method, options) {
        if (plugin === 'ScreenOrientation' && method !== 'getCurrentOrientation') {
          window.__orientationRequests.push(method === 'lock' ? options.type : method)
        }
        return window.__swipePortraitNativePromise.call(this, plugin, method, options)
      }
      location.hash = '#/watch/jNQXAC9IVRw'
      return saved
    })
    const media = (await readFile(new URL('../../e2e/fixtures/media/demo.webm', import.meta.url))).toString('base64')
    watch = await replaceWatchVideo(page, {
      activeFormat: 'legacy',
      videoTitle: 'Swipe portrait fullscreen test',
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
      }],
    })
    const player = page.locator('.ftVideoPlayer')
    const video = player.locator('video')
    await expect.poll(() => video.evaluate(video => video.readyState)).toBe(4)
    await video.evaluate(video => { video.currentTime = 0; video.loop = true; return video.play() })
    await expect.poll(presentation).toEqual({ fullscreen: false, portrait: true })

    const swipe = async direction => {
      await player.evaluate(element => element.ui.getControls().hideUI())
      const bounds = await player.boundingBox()
      const x = bounds.x + bounds.width / 2
      const y = bounds.y + bounds.height * 0.3
      const distance = 90 * direction
      await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
      for (let step = 1; step <= 5; step++) {
        await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + distance * step / 5 }] })
      }
      await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    }

    await takeOrientationRequests()
    await swipe(-1)
    await expect.poll(presentation).toEqual({ fullscreen: true, portrait: true })
    // Entry requests its orientation before fullscreen starts.
    await assertOrientationRequests('unlock', 'Swiping up must not lock landscape')

    // The next video's player continues the portrait fullscreen.
    await watch.evaluate(async component => {
      await component.proxy.destroyPlayer()
      component.proxy.playerLoadGeneration++
    })
    await expect.poll(() => video.evaluate(video => video.readyState)).toBe(4)
    await video.evaluate(video => { video.loop = true; return video.play() })
    await expect.poll(presentation).toEqual({ fullscreen: true, portrait: true })
    assert.ok((await takeOrientationRequests()).every(request => request !== 'landscape'),
      'The next video keeps the portrait fullscreen that a swipe entered')

    await clickFullscreenButton()
    await expect.poll(presentation, { message: 'The button rotates instead of leaving fullscreen' })
      .toEqual({ fullscreen: true, portrait: false })
    await assertOrientationRequests('landscape', 'The button in portrait fullscreen locks landscape')

    await clickFullscreenButton()
    await expect.poll(presentation).toEqual({ fullscreen: false, portrait: true })

    // The fullscreen button still enters landscape directly.
    await takeOrientationRequests()
    await clickFullscreenButton()
    await expect.poll(presentation).toEqual({ fullscreen: true, portrait: false })
    await assertOrientationRequests('landscape', 'The button enters landscape')
    await clickFullscreenButton()
    await expect.poll(presentation).toEqual({ fullscreen: false, portrait: true })

    // Swiping down leaves the portrait fullscreen that a swipe entered.
    await swipe(-1)
    await expect.poll(presentation).toEqual({ fullscreen: true, portrait: true })
    await swipe(1)
    await expect.poll(presentation).toEqual({ fullscreen: false, portrait: true })

    // A next video that can't continue the native fullscreen continues it in
    // the full-window rotation fullscreen, where the button rotates as well.
    await swipe(-1)
    await expect.poll(presentation).toEqual({ fullscreen: true, portrait: true })
    await watch.evaluate(async component => {
      await component.proxy.destroyPlayer()
      await document.exitFullscreen()
      component.proxy.playerLoadGeneration++
    })
    await expect.poll(() => video.evaluate(video => video.readyState)).toBe(4)
    await video.evaluate(video => { video.loop = true; return video.play() })
    const fullWindow = () => page.evaluate(() => ({
      fullWindow: document.body.classList.contains('playerFullWindow'),
      portrait: innerHeight > innerWidth,
    }))
    await expect.poll(fullWindow).toEqual({ fullWindow: true, portrait: true })
    await takeOrientationRequests()
    await clickFullscreenButton()
    await expect.poll(fullWindow, { message: 'The button rotates the full-window fullscreen instead of leaving it' })
      .toEqual({ fullWindow: true, portrait: false })
    await assertOrientationRequests('landscape', 'The button in full-window portrait fullscreen locks landscape')
    await clickFullscreenButton()
    await expect.poll(fullWindow).toEqual({ fullWindow: false, portrait: true })
  } finally {
    await page.evaluate(async ({ settings, originalRoute }) => {
      if (window.__swipePortraitNativePromise) {
        window.Capacitor.nativePromise = window.__swipePortraitNativePromise
        delete window.__swipePortraitNativePromise
      }
      delete window.__orientationRequests
      if (document.fullscreenElement) await document.exitFullscreen()
      // A failed run can leave the landscape lock behind.
      await window.Capacitor.nativePromise('ScreenOrientation', 'unlock', {})
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      for (const [key, value] of Object.entries(settings ?? {})) store.commit('set' + key, value)
      if (window.__swipePortraitFetch) window.fetch = window.__swipePortraitFetch
      delete window.__swipePortraitFetch
      location.hash = originalRoute
    }, { settings, originalRoute })
    await watch?.dispose()
    await session.detach()
    await browser.close()
  }
})
