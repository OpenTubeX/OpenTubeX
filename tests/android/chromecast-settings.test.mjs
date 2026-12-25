import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from '@playwright/test'
import { goToSettingsSection } from '../../e2e/helpers/app.mjs'
import { blockAppNetwork, connectAndroidApp } from '../helpers/android-webview.mjs'
import { rethrowWithAndroidState } from '../helpers/android-failure.mjs'
import { demoVideo, leaveWatchFixture, openCastMenu, openWatchFixture, replaceWatchVideo } from '../helpers/android-watch.mjs'

// Run against a current debug APK on a locked emulator, with its WebView forwarded.
test('Android enables Google Cast from settings and opens the native device menu', {
  skip: !process.env.ANDROID_CDP_URL,
}, async () => {
  const { browser, page } = await connectAndroidApp()
  const originalRoute = await page.evaluate(() => location.hash)
  let castProtocols
  let watch
  try {
    await page.locator('.profileTrigger').waitFor()
    await blockAppNetwork(page)
    castProtocols = await page.evaluate(() => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      const saved = [...store.getters.getCastProtocols]
      store.commit('setCurrentLocale', 'en-US')
      store.commit('setCastProtocols', [])
      return saved
    })
    if (await page.locator('.settingsWindow').isVisible()) {
      while (!await page.locator('.settingsMenu').isVisible()) await page.locator('.settingsBackButton').click()
    }
    await goToSettingsSection(page, 'player')
    const toggle = page.locator('[data-setting-key="castProtocols"]')
    await expect(toggle).toBeVisible()
    await toggle.getByRole('combobox', { name: 'Cast to' }).click()
    const googleCast = page.getByRole('option', { name: 'Google Cast', exact: true })
    await expect(googleCast).toHaveAttribute('aria-selected', 'false')
    await googleCast.click()
    // The setting reaches the list after the app stores it, which a busy phone delays.
    await expect(googleCast).toHaveAttribute('aria-selected', 'true', { timeout: 15_000 })
    await page.keyboard.press('Escape')
    assert.deepEqual(await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$store.getters.getCastProtocols), ['googleCast'])
    await page.locator('.settingsCloseButton').click()
    await openWatchFixture(page)
    watch = await replaceWatchVideo(page, {
      manifestSrc: null,
      manifestMimeType: null,
      localFilePlayback: false,
      ...await demoVideo(),
      videoTitle: 'Android Cast test',
      videoLengthSeconds: 30,
      author: 'Test channel',
    })
    // Phones list Cast in the toolbar's More menu, which opens it through this hidden button.
    const button = page.locator('.chromecastControl > button')
    await expect(button).toBeAttached()
    await expect(page.locator('.ftVideoPlayer video')).toBeVisible()
    await watch.evaluate(component => {
      component.proxy.legacyFormats = [...component.proxy.legacyFormats,
        { mimeType: 'video/mp4; codecs="avc1, mp4a.40.2"', url: 'https://cast-media.test/video.mp4', height: 720 }]
    })
    await openCastMenu(page)
    // This uses the actual Android NSD backend; no Electron bridge is injected.
    await expect(page.getByRole('menuitem', { name: 'Loading…', exact: true })).toHaveCount(0, { timeout: 15_000 })
    await expect(page.getByRole('menuitem', { name: 'No compatible stream for Google Cast', exact: true })).toHaveCount(0)
    const refresh = page.getByRole('menuitem', { name: 'Refresh', exact: true })
    await expect(refresh).toBeVisible({ timeout: 15_000 })
    await expect(refresh).toBeEnabled({ timeout: 15_000 })
    await page.keyboard.press('Escape')
    await expect(page.locator('[data-bottom-sheet]')).toHaveCount(0)
    await watch.evaluate(component => component.proxy.$store.commit('setCastProtocols', []))
    await expect(button).toHaveCount(0)
  } catch (error) {
    await rethrowWithAndroidState(error, page, 'chromecast-settings', () => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      return {
        now: Math.round(performance.now()),
        hash: location.hash,
        castProtocols: store.getters.getCastProtocols,
        castControls: [...document.querySelectorAll('.castControl')].map(element => element.className),
        player: document.querySelector('.ftVideoPlayer')?.className ?? null,
      }
    })
  } finally {
    await leaveWatchFixture(page, originalRoute).catch(() => {})
    await page.evaluate(async protocols => {
      if (protocols) await document.querySelector('#app').__vue_app__.config.globalProperties.$store.dispatch('updateCastProtocols', protocols)
    }, castProtocols).catch(() => {})
    await browser.close()
  }
})
