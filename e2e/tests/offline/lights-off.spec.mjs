import { test, expect, setWindowSize } from '../../helpers/app.mjs'
import { activeTab, openMockedVideo, openPlayerOptions } from '../../helpers/player.mjs'
import { mockPlayableWatchPage } from '../../helpers/watch.mjs'

test.use({
  seed: {
    settings: {
      videoPlaybackEngine: 'built-in',
      ytDlpPlaybackEngineDefaultMigration: true,
    }
  }
})

test('is optional, follows the player, and restores only in its own tab', { tag: '@scale' }, async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  const video = await openMockedVideo(page)
  await video.evaluate(element => element.pause())
  const player = page.locator(`${activeTab} .ftVideoPlayer`)
  const overlay = page.locator('.lightsOffOverlay')
  await expect(player.locator('.lights-off-button')).toHaveCount(0)
  await expect(overlay).toHaveCount(0)

  const setAvailable = value => page.evaluate(value => {
    return window.$store
      .dispatch('updateShowLightsOffToggle', value)
  }, value)
  await setAvailable(true)
  await player.hover()
  await openPlayerOptions(player)
  const toggle = player.locator('.lights-off-button')
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  await expect(overlay).toBeVisible()

  async function expectHoleMatchesPlayer() {
    await expect.poll(async () => {
      const hole = await overlay.locator('div').boundingBox()
      const box = await player.boundingBox()
      if (!hole || !box) return Infinity
      return Math.max(...['x', 'y', 'width', 'height'].map(key => Math.abs(hole[key] - box[key])))
    }).toBeLessThan(1)
  }
  await expectHoleMatchesPlayer()
  await setWindowSize(app, page, { width: 1400, height: 850 })
  await expectHoleMatchesPlayer()

  // The transparent cutout must follow the scroll mini player as well.
  await player.evaluate(element => window.scrollTo(0, window.scrollY + element.getBoundingClientRect().bottom))
  await expect(player).toHaveClass(/scrollMiniPlayer/)
  await expectHoleMatchesPlayer()

  // And the pinned player, where the window has room for it. Only the
  // inline player can measure whether it fits.
  await page.evaluate(() => window.scrollTo(0, 0))
  await expect(player).not.toHaveClass(/scrollMiniPlayer/)
  await setWindowSize(app, page, { width: 480, height: 860 })
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await expect(player).not.toHaveClass(/scrollMiniPlayer/)
  await expect.poll(async () => {
    const header = await page.locator('.topNav').boundingBox()
    const box = await player.boundingBox()
    return Math.abs(box.y - (header.y + header.height))
  }).toBeLessThan(1)
  await expectHoleMatchesPlayer()

  await setWindowSize(app, page, { width: 1400, height: 850 })
  await page.evaluate(() => window.scrollTo(0, 0))
  await expectHoleMatchesPlayer()

  const firstTab = page.locator('.tabBar .tab').first()
  await page.locator('.tabBar .newTabButton').click()
  await expect(overlay).toHaveCount(0)
  await openMockedVideo(page)
  await expect(overlay).toHaveCount(0)
  const otherTabId = await page.locator(activeTab).getAttribute('data-tab-id')
  await firstTab.click()
  await expect(overlay).toBeVisible()
  await expectHoleMatchesPlayer()

  await setAvailable(false)
  await expect(overlay).toHaveCount(0)
  await expect(player.locator('.lights-off-button')).toHaveCount(0)
  await setAvailable(true)
  await expect(overlay).toBeVisible()
  await player.hover()
  await openPlayerOptions(player)
  await expect(player.locator('.lights-off-button')).toHaveAttribute('aria-checked', 'true')
  await player.locator('.lights-off-button').click()
  await expect(overlay).toHaveCount(0)
  expect(await page.evaluate(tabId => {
    return window.$store.getters.getTabLightsOff(tabId)
  }, otherTabId)).toBe(false)

  await player.locator('.lights-off-button').click()
  await expect(overlay).toBeVisible()
  const closedTabId = await page.locator(activeTab).getAttribute('data-tab-id')
  await firstTab.click({ button: 'middle' })
  await expect(overlay).toHaveCount(0)
  await expect.poll(() => page.evaluate(tabId => {
    const store = window.$store
    return Object.hasOwn(store.state.tabs.lightsOffByTabId, tabId)
  }, closedTabId)).toBe(false)
})

// The overlay follows the player from its layout, so a player that stays put
// must not keep reading it every frame.
test('does not poll the layout of a stationary paused player', { tag: '@performance' }, async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await page.evaluate(() => window.$store.dispatch('updateShowLightsOffToggle', true))
  const video = await openMockedVideo(page)
  await video.evaluate(element => element.pause())
  const player = page.locator(`${activeTab} .ftVideoPlayer`)
  await player.hover()
  await openPlayerOptions(player)
  await player.locator('.lights-off-button').click()
  await expect(page.locator('.lightsOffOverlay')).toBeVisible()
  const measurements = await player.evaluate(async element => {
    await new Promise(resolve => setTimeout(resolve, 500))
    const animation = element.animate([{ opacity: 1 }, { opacity: 0.99 }], { duration: 10000 })
    element.style.outlineWidth = '0px'
    await new Promise(resolve => setTimeout(resolve, 100))
    animation.pause()
    await new Promise(resolve => setTimeout(resolve, 100))
    const original = element.getBoundingClientRect
    let measurements = 0
    element.getBoundingClientRect = function () {
      measurements++
      return original.call(this)
    }
    await new Promise(resolve => setTimeout(resolve, 250))
    return measurements
  })
  expect(measurements).toBeLessThan(5)
})
