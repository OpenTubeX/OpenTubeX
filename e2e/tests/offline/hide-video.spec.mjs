import { test, expect } from '../../helpers/app.mjs'
import { activeTab, openMockedVideo, openPlayerOptions } from '../../helpers/player.mjs'
import { mockPlayableWatchPage } from '../../helpers/watch.mjs'

test.use({
  seed: {
    settings: {
      videoPlaybackEngine: 'built-in',
      ytDlpPlaybackEngineDefaultMigration: true,
      keyboardShortcuts: JSON.stringify({ VIDEO_PLAYER: { GENERAL: { TOGGLE_HIDE_VIDEO: 'h' } } }),
    }
  }
})

test('hides the video without interrupting playback, and only in its own tab', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  const video = await openMockedVideo(page)
  const player = page.locator(`${activeTab} .ftVideoPlayer`)
  const source = await video.evaluate(element => element.currentSrc)

  // It is off by default, which also leaves its shortcut without effect.
  await player.hover()
  await openPlayerOptions(player)
  const menuToggle = player.locator('.shaka-overflow-menu .hide-video-button')
  await expect(player.locator('.shaka-overflow-menu .loop-button')).toBeVisible()
  await expect(menuToggle).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(player.locator('.shaka-overflow-menu')).toBeHidden()
  await page.locator('body').press('h')
  expect(await page.evaluate(() => window.$store.getters.getTabHideVideo(window.$store.getters.getActiveTabId))).toBe(false)
  await page.evaluate(() => window.$store.dispatch('updateShowHideVideoToggle', true))

  await player.hover()
  await openPlayerOptions(player)
  await expect(menuToggle).toHaveAttribute('aria-pressed', 'false')
  await menuToggle.click()
  await expect(menuToggle).toHaveAttribute('aria-pressed', 'true')
  await expect(video).toHaveCSS('visibility', 'hidden')

  // The same stream keeps playing, so the audio is not interrupted.
  const hiddenAt = await video.evaluate(element => element.currentTime)
  await expect.poll(() => video.evaluate(element => element.currentTime)).toBeGreaterThan(hiddenAt)
  expect(await video.evaluate(element => [element.currentSrc, element.paused])).toEqual([source, false])

  await page.keyboard.press('Escape')
  await expect(player.locator('.shaka-overflow-menu')).toBeHidden()
  await page.locator('body').press('h')
  await expect(video).toHaveCSS('visibility', 'visible')
  await page.locator('body').press('h')
  await expect(video).toHaveCSS('visibility', 'hidden')

  // Turning the setting off shows the video again.
  await page.evaluate(() => window.$store.dispatch('updateShowHideVideoToggle', false))
  await expect(video).toHaveCSS('visibility', 'visible')
  await page.evaluate(() => window.$store.dispatch('updateShowHideVideoToggle', true))
  await expect(video).toHaveCSS('visibility', 'hidden')

  // On the control bar, the button leaves the menu and still turns it off.
  await video.evaluate(element => element.pause())
  await page.evaluate(() => window.$store.dispatch('updateControlBarButtons', ['hideVideo', 'captions', 'menu', 'fullscreen']))
  const barToggle = player.locator('.shaka-controls-button-panel > .hide-video-button')
  await player.hover()
  await expect(barToggle).toHaveAttribute('aria-pressed', 'true')
  await barToggle.click()
  await expect(barToggle).toHaveAttribute('aria-pressed', 'false')
  await expect(video).toHaveCSS('visibility', 'visible')
  await openPlayerOptions(player)
  await expect(menuToggle).toHaveCount(0)
  await page.keyboard.press('Escape')

  await barToggle.click()
  await expect(video).toHaveCSS('visibility', 'hidden')
  await page.locator('.tabBar .newTabButton').click()
  const otherVideo = await openMockedVideo(page)
  await expect(otherVideo).toHaveCSS('visibility', 'visible')
})
