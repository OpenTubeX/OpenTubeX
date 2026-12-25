import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { expect } from '@playwright/test'
import { connectAndroidApp } from '../helpers/android-webview.mjs'

// Install a current debug APK and hold the emulator's lab lock. Forward its
// WebView socket to ANDROID_CDP_URL and set ANDROID_SERIAL to its ADB serial.
// Needs ffmpeg to decode the device's screenshots.
test('Always show scrollbars keeps the native page scrollbar when enabled while it is about to fade', {
  skip: !process.env.ANDROID_CDP_URL || !process.env.ANDROID_SERIAL,
}, async () => {
  assert.match(process.env.ANDROID_SERIAL, /^emulator-\d+$/)
  const { browser, page } = await connectAndroidApp()
  const setAlwaysShowScrollbars = enabled => page.evaluate(enabled => document.querySelector('#app').__vue_app__
    .config.globalProperties.$store.commit('setAlwaysShowScrollbars', enabled), enabled)
  let original
  try {
    await page.locator('.profileTrigger').waitFor()
    original = await page.evaluate(() => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      const spacer = document.createElement('div')
      spacer.id = 'always-show-scrollbars-test-spacer'
      spacer.style.height = '3000px'
      document.querySelector('.tabContent[aria-hidden="false"]').append(spacer)
      // A white cover keeps page content out of the sampled column; the
      // native scrollbar draws above the WebView's content.
      const cover = document.createElement('div')
      cover.id = 'always-show-scrollbars-test-cover'
      cover.style.cssText = 'position: fixed; inset: 0; z-index: 2147483647; background: #fff'
      document.body.append(cover)
      return store.getters.getAlwaysShowScrollbars
    })

    const nativeScrollbarPixels = () => {
      // CDP screenshots omit Android's native scrollbar, so capture the device.
      // Decoding it here keeps that work out of the WebView being measured.
      const png = execFileSync('adb', ['-s', process.env.ANDROID_SERIAL, 'exec-out', 'screencap', '-p'], { maxBuffer: 64 * 1024 * 1024 })
      // The PNG header's IHDR chunk starts with the width and height.
      const width = png.readUInt32BE(16)
      const height = png.readUInt32BE(20)
      const pixels = execFileSync('ffmpeg', ['-v', 'error', '-f', 'png_pipe', '-i', '-',
        '-vf', `crop=1:${Math.round(height * 0.84)}:${width - 3}:${Math.round(height * 0.08)}`,
        '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { input: png })
      let gray = 0
      for (let i = 0; i < pixels.length; i += 3) {
        if (pixels[i] > 40 && pixels[i] < 230 && Math.abs(pixels[i] - pixels[i + 1]) < 3 &&
          Math.abs(pixels[i] - pixels[i + 2]) < 3) gray++
      }
      return gray
    }

    await setAlwaysShowScrollbars(false)
    await page.evaluate(() => scrollTo(0, 0))
    // The fade takes about half a second, but on the first test after a CI
    // emulator boots, the app has taken 5 s to draw a single frame, and the
    // screen shows the last frame drawn.
    await expect.poll(nativeScrollbarPixels, { message: 'The scrollbar fades while fading is enabled', timeout: 20000 }).toBe(0)

    // Scrolling schedules a fade. Enabling the setting before it starts used
    // to let that fade hide the scrollbar until the setting changed again.
    await page.evaluate(() => scrollTo(0, 400))
    await setAlwaysShowScrollbars(true)
    await page.waitForTimeout(3000)
    assert.ok(await nativeScrollbarPixels() > 0, 'The native scrollbar is hidden although Always show scrollbars is on')
    await page.evaluate(() => scrollTo(0, 800))
    await page.waitForTimeout(3000)
    assert.ok(await nativeScrollbarPixels() > 0, 'The native scrollbar faded after scrolling again')

    await setAlwaysShowScrollbars(false)
    await expect.poll(nativeScrollbarPixels, { message: 'The scrollbar fades again once the setting is off', timeout: 20000 }).toBe(0)
  } finally {
    await page.evaluate(() => {
      document.querySelector('#always-show-scrollbars-test-spacer')?.remove()
      document.querySelector('#always-show-scrollbars-test-cover')?.remove()
      scrollTo(0, 0)
    }).catch(() => {})
    if (original !== undefined) await setAlwaysShowScrollbars(original).catch(() => {})
    await browser.close()
  }
})
