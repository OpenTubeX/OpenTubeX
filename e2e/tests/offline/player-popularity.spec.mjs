import { test, expect, goToSettingsSection, setPlayerFullscreen } from '../../helpers/app.mjs'
import { findWatchComponent, openMockedVideo } from '../../helpers/player.mjs'
import { sendTouch } from '../../helpers/touch.mjs'
import { mockPlayableWatchPage } from '../../helpers/watch.mjs'

test.use({
  seed: {
    settings: {
      videoPlaybackEngine: 'built-in',
      ytDlpPlaybackEngineDefaultMigration: true,
    }
  }
})

const popularity = Array.from({ length: 100 }, (_, index) =>
  index === 75 ? 1 : 0.12 + 0.5 * Math.exp(-(((index - 75) / 5) ** 2)) + Math.sin(index * 0.6) ** 2 * 0.08)

test('popularity aligns with the seek bar and follows seeking', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page, { popularity })
  const video = await openMockedVideo(page)
  await video.evaluate(element => element.pause())
  const watch = await page.evaluateHandle(findWatchComponent)
  expect(await watch.evaluate(component => component.proxy.videoPopularity.length)).toBe(100)
  const player = page.locator('.ftVideoPlayer')
  const graph = player.locator('.ft-popularity-graph')
  const bar = player.locator('.shaka-seek-bar-container')
  await expect(graph).toHaveAttribute('aria-label', 'Most replayed: 0:22')
  await player.locator('.shaka-controls-container').evaluate(element => element.setAttribute('casting', 'true'))
  await player.locator('.shaka-play-button').hover()
  await expect(graph).toBeHidden()
  expect(await graph.evaluate(element => element.getBoundingClientRect().height)).toBe(0)

  for (const frosted of [true, false]) {
    await page.evaluate(value => window.$store.dispatch('updateUseFrostedGlassPlayerUi', value), frosted)
    await bar.hover()
    await expect(graph).toBeVisible()
    await expect(graph).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)')
    expect(await graph.evaluate(element => {
      const graph = element.getBoundingClientRect()
      const bar = element.parentElement.getBoundingClientRect()
      return Math.max(Math.abs(graph.left - bar.left), Math.abs(graph.right - bar.right))
    })).toBeLessThan(1)
    await expect(graph).toHaveCSS('pointer-events', 'none')
    await player.locator('.shaka-play-button').hover()
    await expect(graph).toBeHidden()
  }

  await page.evaluate(() => window.$store.dispatch('updateUseFrostedGlassPlayerUi', true))
  await setPlayerFullscreen(page, true)
  await expect(graph).toBeHidden()
  const box = await bar.boundingBox()
  expect(box).not.toBeNull()
  await page.mouse.move(box.x + box.width * 0.755, box.y + box.height / 2)
  const tooltip = bar.locator('.shaka-player-ui-thumbnail-time')
  await expect(tooltip).toContainText('Most replayed')
  await expect(tooltip).toBeVisible()
  await expect(graph).toBeVisible()
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height / 2)
  await expect(tooltip).not.toContainText('Most replayed')
  // Remap the playback shortcut so ArrowRight operates the focused range.
  await page.evaluate(() => window.$store.dispatch(
    'updateKeyboardShortcuts', JSON.stringify({ VIDEO_PLAYER: { PLAYBACK: { SMALL_FAST_FORWARD: 'x' } } })
  ))
  // Seek normally so Shaka commits the starting position before focusing the range.
  await video.evaluate(element => element.pause())
  const rangeBounds = await bar.locator('input').boundingBox()
  expect(rangeBounds).not.toBeNull()
  await page.mouse.click(rangeBounds.x + 6 + (rangeBounds.width - 12) * (22.3 / 30), rangeBounds.y + rangeBounds.height / 2)
  await expect.poll(async () => Number(await bar.locator('input').inputValue())).toBeCloseTo(22.3, 1)
  await bar.locator('input').press('ArrowRight')
  await expect(tooltip).toContainText('Most replayed')
  // Playback updates while the controls are shown must not undo the keyboard seek.
  await expect.poll(() => video.evaluate(element => element.currentTime)).toBeGreaterThan(22.5)

  await setPlayerFullscreen(page, false)
  const normalBox = await bar.boundingBox()
  expect(normalBox).not.toBeNull()
  await page.mouse.click(normalBox.x + normalBox.width * 0.5, normalBox.y + normalBox.height / 2)
  await expect.poll(() => video.evaluate(element => element.currentTime)).toBeGreaterThan(13)
  await expect.poll(() => video.evaluate(element => element.currentTime)).toBeLessThan(17)
  await video.evaluate(element => element.pause())
  await page.mouse.move(0, 0)
  const seekBounds = await bar.boundingBox()
  expect(seekBounds).not.toBeNull()
  await page.mouse.move(seekBounds.x + seekBounds.width * 0.755, seekBounds.y + seekBounds.height / 2)
  await expect(tooltip).toContainText('Most replayed')
  await expect(tooltip).toBeVisible()
  const preview = await bar.locator('.shaka-player-ui-thumbnail-container').boundingBox()
  const graphBounds = await graph.boundingBox()
  expect(preview).not.toBeNull()
  expect(graphBounds).not.toBeNull()
  expect(preview.y + preview.height).toBeLessThanOrEqual(graphBounds.y)

  // A touch drag seeks without hovering the bar.
  await player.locator('.shaka-play-button').hover()
  await expect(graph).toBeHidden()
  const session = await page.context().newCDPSession(page)
  const touchY = seekBounds.y + seekBounds.height / 2
  await sendTouch(session, 'touchStart', { x: seekBounds.x + seekBounds.width * 0.3, y: touchY })
  await sendTouch(session, 'touchMove', { x: seekBounds.x + seekBounds.width * 0.4, y: touchY })
  await expect(graph).toBeVisible()
  expect(await bar.evaluate(element => element.matches(':hover'))).toBe(false)
  await sendTouch(session, 'touchEnd')
  await expect(graph).toBeHidden()

  // A tap on the bar while the controls are hidden only shows them, but leaves the bar hovered.
  await player.locator('.shaka-controls-container').evaluate(element => element.removeAttribute('casting'))
  await page.mouse.move(0, 0)
  await video.evaluate(element => element.play())
  await expect(bar.locator('input')).toBeDisabled({ timeout: 15_000 })
  await sendTouch(session, 'touchStart', { x: seekBounds.x + seekBounds.width * 0.3, y: touchY })
  await sendTouch(session, 'touchEnd')
  await expect(bar.locator('input')).toBeEnabled()
  await expect(player).not.toHaveAttribute('data-seek-bar-hovered')
  await expect(graph).toBeHidden()
  await video.evaluate(element => element.pause())
  await session.detach()

  // Replacing metadata must remove the old graph, including after a UI rebuild.
  await watch.evaluate(component => { component.proxy.videoPopularity = [] })
  await expect(graph).toHaveCount(0)
  await expect(bar).not.toHaveClass(/ft-has-popularity/)
  await page.evaluate(() => window.$store.dispatch('updateUseFrostedGlassPlayerUi', false))
  await expect(graph).toHaveCount(0)
})

test('Distraction Free hides popularity and saves the preference', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page, { popularity })
  const video = await openMockedVideo(page)
  await video.evaluate(element => element.pause())
  const bar = page.locator('.shaka-seek-bar-container')
  const graph = page.locator('.ft-popularity-graph')
  const tooltip = bar.locator('.shaka-player-ui-thumbnail-time')
  const bounds = await bar.boundingBox()
  expect(bounds).not.toBeNull()
  await bar.hover({ position: { x: bounds.width * 0.755, y: bounds.height / 2 } })
  await expect(tooltip).toContainText('Most replayed')

  const focus = await goToSettingsSection(page, 'focus')
  const toggle = focus.getByRole('checkbox', { name: 'Hide popularity graph' })
  await expect(toggle).not.toBeChecked()
  await toggle.click()
  await expect(toggle).toBeChecked()
  await expect(graph).toHaveCount(0)
  await expect(tooltip).not.toContainText('Most replayed')
  await expect(bar).not.toHaveClass(/ft-has-popularity/)

  await toggle.click()
  await expect(toggle).not.toBeChecked()
  await expect(graph).toHaveCount(1)
  await page.getByRole('dialog', { name: 'Settings', exact: true }).getByRole('button', { name: 'Close', exact: true }).click()
  await page.locator('.shaka-play-button').hover()
  await expect(graph).toBeHidden()
  await bar.hover()
  await expect(graph).toBeVisible()

  const reopened = await goToSettingsSection(page, 'focus')
  await reopened.getByRole('checkbox', { name: 'Hide popularity graph' }).click()
  await expect(graph).toHaveCount(0)
  const { page: relaunched } = await app.relaunch()
  const restored = await goToSettingsSection(relaunched, 'focus')
  await expect(restored.getByRole('checkbox', { name: 'Hide popularity graph' })).toBeChecked()
})
