import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { expect } from '@playwright/test'
import { blockAppNetwork, connectAndroidApp } from '../helpers/android-webview.mjs'
import { demoAudio, leaveWatchFixture, openWatchFixture, replaceWatchVideo } from '../helpers/android-watch.mjs'

// Run against a current debug APK on a locked emulator with its WebView
// socket forwarded to ANDROID_CDP_URL.
test('offline audio fullscreen queue uses a draggable portrait bottom panel', {
  skip: !process.env.ANDROID_CDP_URL,
}, async () => {
  const { browser, page } = await connectAndroidApp()
  const context = browser.contexts()[0]
  const session = await context.newCDPSession(page)
  const originalRoute = await page.evaluate(() => location.hash)
  let watch
  let savedQueue = null
  try {
    await page.reload()
    await page.locator('.profileTrigger').waitFor()
    await blockAppNetwork(page)
    await openWatchFixture(page, {
      FullscreenLandscapeRotation: 'never',
      EnterFullscreenOnDisplayRotate: false,
      PlayingInterfaceHideDelay: 30,
    })
    watch = await replaceWatchVideo(page, {
      ...await demoAudio(),
      videoTitle: 'Portrait fullscreen audio',
      channelName: 'Offline test channel',
      videoLengthSeconds: 60,
    })
    const player = page.locator('.ftVideoPlayer')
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
    await page.evaluate(savedQueue => {
      if (savedQueue) document.querySelector('#app').__vue_app__.config.globalProperties.$store.commit('setWatchQueue', savedQueue)
    }, savedQueue)
    await leaveWatchFixture(page, originalRoute)
    await session.detach()
    await browser.close()
  }
})
