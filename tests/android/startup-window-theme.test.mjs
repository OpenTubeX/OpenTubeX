import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { expect } from '@playwright/test'
import { androidAppId, connectAndroidApp } from '../helpers/android-webview.mjs'

const serial = process.env.ANDROID_SERIAL
const adb = (...args) => execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8' }).trim()

/** The share of the screen's middle that has the other theme's background color. */
function oppositeThemeRatio(dark) {
  const frame = execFileSync('adb', ['-s', serial, 'exec-out', 'screencap'], { maxBuffer: 32 * 1024 * 1024 })
  const width = frame.readUInt32LE(0)
  const height = frame.readUInt32LE(4)
  assert.equal(frame.readUInt32LE(8), 1, 'The screenshot must be RGBA8888')
  const offset = frame.length - width * height * 4
  let opposite = 0
  let sampled = 0
  for (let y = Math.floor(height * 0.2); y < height * 0.8; y += 10) {
    for (let x = Math.floor(width * 0.2); x < width * 0.8; x += 10) {
      const channels = [...frame.subarray(offset + (y * width + x) * 4).subarray(0, 3)]
      const neutral = Math.max(...channels) - Math.min(...channels) <= 1
      if (neutral && channels.every(channel => dark ? channel > 230 : channel < 30)) opposite++
      sampled++
    }
  }
  return opposite / sampled
}

// Android draws the window from the app's theme before MainActivity starts, so
// StartupBackgroundTest, which launches the activity itself, can't see it.
test('the window Android shows before the app starts follows a fixed theme and the system one', {
  skip: !process.env.ANDROID_CDP_URL || !serial,
}, async () => {
  const app = androidAppId()
  const night = adb('shell', 'cmd', 'uimode', 'night').split(': ').at(-1)
  const applySettings = async settings => {
    const { browser, page } = await connectAndroidApp()
    try {
      return await page.evaluate(async ({ hideSplash, theme }) => {
        const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
        const saved = { hideSplash: store.getters.getHideStartupSplash, theme: store.getters.getBaseTheme }
        await store.dispatch('updateHideStartupSplash', hideSplash)
        await store.dispatch('updateBaseTheme', theme)
        return saved
      }, settings)
    } finally {
      await browser.close()
    }
  }
  // The theme that StartupBackground saved for the next launch, or null while
  // Android is still writing the file, which a fresh install doesn't have yet.
  const savedTheme = () => {
    let preferences
    try {
      preferences = adb('shell', 'run-as', app, 'cat', 'shared_prefs/startup-background.xml')
    } catch {
      return null
    }
    if (preferences.includes('name="followSystem" value="true"')) return 'system'
    return (preferences.match(/name="fixed" value="(-?\d+)"/)[1] & 0xff) < 0x80 ? 'dark' : 'light'
  }
  let original
  try {
    for (const { theme, systemNight, dark } of [
      { theme: 'dark', systemNight: 'no', dark: true },
      { theme: 'light', systemNight: 'yes', dark: false },
      { theme: 'system', systemNight: 'yes', dark: true },
    ]) {
      adb('shell', 'cmd', 'uimode', 'night', systemNight)
      const previous = await applySettings({ hideSplash: true, theme })
      original ??= previous
      await expect.poll(savedTheme, { timeout: 30_000 }).toBe(theme)
      // The stopped app's last frame stays on screen until Android has closed
      // its window, so the page must have finished changing its theme.
      await expect.poll(() => oppositeThemeRatio(dark), { timeout: 30_000 }).toBeLessThan(0.1)
      adb('shell', 'am', 'force-stop', app)
      adb('shell', 'am', 'start', '-n', `${app}/org.opentubex.app.MainActivity`)
      const deadline = Date.now() + 3500
      let worst = 0
      for (let frames = 0; frames < 4 || Date.now() < deadline; frames++) worst = Math.max(worst, oppositeThemeRatio(dark))
      assert.ok(worst < 0.85, `${theme} with system night mode ${systemNight}: ${(worst * 100).toFixed(1)}% of a frame has the opposite theme`)
    }
  } finally {
    adb('shell', 'cmd', 'uimode', 'night', night)
    if (original) await applySettings(original)
  }
})
