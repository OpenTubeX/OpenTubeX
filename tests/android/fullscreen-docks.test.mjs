import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from '@playwright/test'
import { measureFullscreenDockToggle } from '../../e2e/helpers/fullscreen-docks.mjs'
import { blockAppNetwork, connectAndroidApp } from '../helpers/android-webview.mjs'
import { demoVideo, leaveWatchFixture, openWatchFixture, replaceWatchVideo } from '../helpers/android-watch.mjs'

// Run on a locked emulator with a current debug APK and a forwarded WebView.
test('Android fullscreen docks animate without reflowing the player every frame', {
  skip: !process.env.ANDROID_CDP_URL,
}, async () => {
  const { browser, page } = await connectAndroidApp()
  const originalRoute = await page.evaluate(() => location.hash)
  let settings
  try {
    await page.locator('.profileTrigger').waitFor()
    await blockAppNetwork(page)
    settings = await page.evaluate(async () => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      const saved = [store.getters.getReducedMotion, store.getters.getAnimationSpeed]
      await store.dispatch('updateReducedMotion', 'off')
      await store.dispatch('updateAnimationSpeed', 100)
      return saved
    })
    await openWatchFixture(page, { FullscreenLandscapeRotation: 'never', EnterFullscreenOnDisplayRotate: false })
    const watch = await replaceWatchVideo(page, {
      localFilePlayback: false,
      ...await demoVideo(),
      videoTitle: 'Fullscreen dock performance test',
      videoLengthSeconds: 60,
    })
    const player = page.locator('.ftVideoPlayer')
    const video = player.locator('video')
    await video.evaluate(element => { element.loop = true; return element.play() })
    await player.evaluate(element => element.requestFullscreen())
    await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true)
    await expect(player).not.toHaveClass(/presentationModeChanging/)
    const portrait = await page.evaluate(() => matchMedia('(orientation: portrait)').matches)
    const initialWidth = await video.evaluate(element => element.clientWidth)
    for (const open of [true, false, true, false]) {
      const samples = await measureFullscreenDockToggle(watch, open)
      console.log(JSON.stringify({ open, ...samples }))
      assert.ok(samples.widths.length <= 2, 'Video must lay out once per toggle')
      assert.ok(samples.controlWidths.length <= 2, 'Controls must lay out once per toggle')
      assert.equal(samples.animationKeyframes.length, 2, 'The video uses a compositor animation even when the emulator drops frames')
      const movement = portrait ? 'translate' : 'scale'
      assert.notEqual(samples.animationKeyframes[0][movement], samples.animationKeyframes[1][movement])
      if (open) {
        await expect(player.locator('.fullscreenMetadataOverlay.open')).toBeVisible()
        if (portrait) {
          assert.equal(samples.widths.at(-1), initialWidth)
          const sheet = player.locator('.fullscreenDockSheet[open]')
          await expect(sheet).toBeVisible()
          assert.ok(await sheet.evaluate(element => Math.abs(element.getBoundingClientRect().width - innerWidth) < 1))
        } else {
          assert.ok(samples.widths.at(-1) < initialWidth)
        }
      } else {
        assert.equal(samples.widths.at(-1), initialWidth)
      }
      assert.equal(await video.evaluate(element => element.getAnimations().length), 0)
    }
    assert.equal(await video.evaluate(element => element.paused), false)
  } finally {
    await leaveWatchFixture(page, originalRoute)
    await page.evaluate(async settings => {
      if (!settings) return
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      await store.dispatch('updateReducedMotion', settings[0])
      await store.dispatch('updateAnimationSpeed', settings[1])
    }, settings)
    await browser.close()
  }
})
