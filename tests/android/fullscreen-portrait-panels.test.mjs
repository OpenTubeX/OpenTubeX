import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { expect } from '@playwright/test'
import { blockAppNetwork, connectAndroidApp } from '../helpers/android-webview.mjs'
import { replaceWatchVideo } from '../helpers/android-watch.mjs'

// Run against a current debug APK on a locked emulator with its WebView
// socket forwarded to ANDROID_CDP_URL.
test('offline audio fullscreen queue uses a draggable portrait bottom panel', {
  skip: !process.env.ANDROID_CDP_URL,
}, async () => {
  const { browser, page } = await connectAndroidApp()
  const context = browser.contexts()[0]
  const session = await context.newCDPSession(page)
  const originalRoute = await page.evaluate(() => location.hash)
  let settings
  let watch
  let savedQueue = null
  try {
    await page.reload()
    await page.locator('.profileTrigger').waitFor()
    const tutorial = page.locator('.tutorialOverlay')
    if (await tutorial.isVisible()) {
      await tutorial.getByRole('button', { name: 'Skip', exact: true }).click()
      await expect(tutorial).toBeHidden()
    }
    await blockAppNetwork(page)
    settings = await page.evaluate(() => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      const values = {
        VideoPlaybackEngine: 'built-in',
        AutoplayVideos: false,
        UseSponsorBlock: false,
        UseReturnYouTubeDislikes: false,
        FullscreenLandscapeRotation: 'never',
        EnterFullscreenOnDisplayRotate: false,
        PlayingInterfaceHideDelay: 30,
      }
      const saved = Object.fromEntries(Object.keys(values).map(key => [key, structuredClone(store.getters['get' + key])]))
      for (const [key, value] of Object.entries(values)) store.commit('set' + key, value)
      const style = document.createElement('style')
      style.id = 'audio-tap-test-style'
      style.textContent = '.tutorialOverlay { display: none !important; }'
      document.head.append(style)
      location.hash = '#/watch/jNQXAC9IVRw'
      return saved
    })
    const media = (await readFile(new URL('../../e2e/fixtures/media/demo-audio.mp3', import.meta.url))).toString('base64')
    const thumbnail = (await readFile(new URL('../../e2e/fixtures/media/video-thumbnail.svg', import.meta.url))).toString('base64')
    watch = await replaceWatchVideo(page, {
      activeFormat: 'audio',
      legacyFormats: [],
      manifestSrc: `data:audio/mpeg;base64,${media}`,
      manifestMimeType: 'audio/mpeg',
      videoTitle: 'Portrait fullscreen audio',
      channelName: 'Offline test channel',
      videoLengthSeconds: 60,
      thumbnail: `data:image/svg+xml;base64,${thumbnail}`,
    })
    const player = page.locator('.ftVideoPlayer')
    const video = player.locator('video')
    await expect.poll(() => video.evaluate(element => element.readyState), { timeout: 15000 }).toBe(4)
    await player.evaluate(element => element.requestFullscreen())
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true)
    assert.equal(await page.evaluate(() => matchMedia('(orientation: portrait)').matches), true)
    // Set the queue without saving it. WebView commits localStorage about a
    // second after a write, so the next script's restart of the app can drop
    // the cleanup's removal and bring these items back for later scripts.
    savedQueue = await watch.evaluate(component => {
      const store = component.proxy.$store
      const saved = store.getters.getWatchQueue
      store.commit('setWatchQueue', [...saved, ...Array.from({ length: 30 }, (_, index) => ({
        videoId: `portrait${String(index).padStart(3, '0')}`,
        title: `Offline queue item ${index + 1}`,
        author: 'Audio library',
        queueItemId: `portrait-queue-item-${index}`,
      }))])
      return saved
    })
    await watch.evaluate(component => component.proxy.$refs.player.setDockedPanel('queue', true))
    const sheet = player.locator('.fullscreenDockSheet[open]')
    await expect(sheet).toBeVisible()
    await expect.poll(() => sheet.evaluate(element => {
      const bounds = element.getBoundingClientRect()
      return Math.abs(bounds.width - innerWidth) < 1 && Math.abs(bounds.top - innerHeight * 0.3) < 2
    })).toBe(true)
    const queue = sheet.locator('.queueItems')
    await expect(queue).toHaveAttribute('data-overlayscrollbars-viewport')
    await queue.evaluate(element => { element.scrollTop = element.scrollHeight })
    await expect.poll(() => queue.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
    await queue.evaluate(element => { element.scrollTop = 0 })
    if (process.env.ANDROID_ARTIFACT_DIR) {
      await page.screenshot({ path: `${process.env.ANDROID_ARTIFACT_DIR}/portrait-fullscreen-audio-queue.png` })
    }
    const header = await sheet.locator('.fullscreenDockHeader').boundingBox()
    const x = header.x + header.width / 2
    const y = header.y + 20
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    for (const offset of [30, 60, 90, 120]) {
      await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + offset }] })
    }
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await expect(sheet).toHaveCount(0)
    assert.equal(await page.evaluate(() => !!document.fullscreenElement), true)
    if (process.env.ANDROID_SERIAL) {
      await watch.evaluate(component => component.proxy.$refs.player.setDockedPanel('queue', true))
      await expect(sheet).toBeVisible()
      execFileSync('adb', ['-s', process.env.ANDROID_SERIAL, 'shell', 'input', 'keyevent', '4'])
      await expect(sheet).toHaveCount(0)
      assert.equal(await page.evaluate(() => !!document.fullscreenElement), true)
    }
  } finally {
    await page.evaluate(async ({ settings, originalRoute, savedQueue }) => {
      if (document.fullscreenElement) await document.exitFullscreen()
      document.querySelectorAll('.ftVideoPlayer video').forEach(video => video.pause())
      window.__androidTestNetwork?.restore()
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      if (savedQueue) store.commit('setWatchQueue', savedQueue)
      for (const [key, value] of Object.entries(settings ?? {})) store.commit('set' + key, value)
      document.querySelector('#audio-tap-test-style')?.remove()
      location.hash = originalRoute
    }, { settings, originalRoute, savedQueue })
    await watch?.dispose()
    await session.detach()
    await browser.close()
  }
})
