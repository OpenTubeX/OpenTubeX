import { test, expect } from '../../helpers/app.mjs'
import { mockCapacitorPhoneLayout } from '../../helpers/mobile.mjs'
import { openMockedVideo } from '../../helpers/player.mjs'
import { mockPlayableWatchPage } from '../../helpers/watch.mjs'
import { sendTouch } from '../../helpers/touch.mjs'

test.use({
  seed: {
    settings: {
      videoPlaybackEngine: 'built-in',
      ytDlpPlaybackEngineDefaultMigration: true
    }
  }
})

test('hides the idle mouse cursor during fullscreen playback', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await openMockedVideo(page)
  const player = page.locator('.ftVideoPlayer')
  const controls = player.locator('.shaka-controls-container')
  await player.hover()
  await player.locator('.shaka-fullscreen-button').click()
  await expect.poll(() => player.evaluate(element => document.fullscreenElement === element)).toBe(true)
  const bounds = await player.boundingBox()
  const point = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }
  const cursorAtPointer = () => page.evaluate(({ x, y }) => {
    return getComputedStyle(document.elementFromPoint(x, y)).cursor
  }, point)

  // Check two idle cycles so restoring the cursor cannot disable auto-hide.
  for (let cycle = 0; cycle < 2; cycle++) {
    point.x += 10
    await page.mouse.move(point.x, point.y)
    await expect.poll(cursorAtPointer).not.toBe('none')
    await expect(controls).toHaveAttribute('shown', 'true')
    await expect(controls).not.toHaveAttribute('shown')
    await expect.poll(cursorAtPointer).toBe('none')
  }

  // A pointer resting on Shaka's seek bar or on our fullscreen actions keeps
  // the controls and the cursor up past the idle timeout.
  // The clock goes on, and the controls must not hide between two steps on a busy machine.
  await page.evaluate(() => window.$store.dispatch('updatePlayingInterfaceHideDelay', 5))
  await page.clock.install()
  await expect(player).toHaveAttribute('data-playing-interface-hide-delay', '5')
  for (const target of [player.locator('.shaka-seek-bar-container'), player.locator('.fullscreenCommentsToggle')]) {
    point.x += 10
    await page.mouse.move(point.x, point.y)
    await expect(controls).toHaveAttribute('shown', 'true')
    const box = await target.boundingBox()
    const rest = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    await page.mouse.move(rest.x, rest.y)
    await page.clock.fastForward(6000)
    await expect(controls).toHaveAttribute('shown', 'true')
    expect(await page.evaluate(({ x, y }) => getComputedStyle(document.elementFromPoint(x, y)).cursor, rest))
      .not.toBe('none')
  }
  await page.mouse.move(point.x, point.y)
  await expect(controls).not.toHaveAttribute('shown')

  await page.keyboard.press('Tab')
  const fullscreenButton = player.locator('.shaka-fullscreen-button')
  await fullscreenButton.focus()
  // Keyboard navigation must keep the focused controls visible past the idle timeout.
  await page.clock.fastForward(6000)
  await expect(fullscreenButton).toBeFocused()
  await expect(controls).toHaveAttribute('shown', 'true')
  await expect(controls).toHaveCSS('opacity', '1')
  await fullscreenButton.press('Enter')
  await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true)
})

test('a finger on the seek bar lets the controls hide again before anything else was tapped', async ({ app, page }) => {
  const touch = await page.context().newCDPSession(page)
  await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
  const tap = async point => {
    await sendTouch(touch, 'touchStart', point)
    await sendTouch(touch, 'touchEnd')
  }
  await mockPlayableWatchPage(app, page)
  await mockCapacitorPhoneLayout(page)
  // Opened with Enter, so the focus of scripts would count as visible
  const video = await openMockedVideo(page)
  await video.evaluate(element => { element.loop = true })
  const player = page.locator('.ftVideoPlayer')
  const controls = player.locator('.shaka-controls-container')
  const seekBar = player.locator('.shaka-seek-bar')
  await expect(controls).not.toHaveAttribute('shown')

  const bounds = await player.boundingBox()
  await tap({ x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height * 0.25 })
  await expect(controls).toHaveAttribute('shown', 'true')
  await expect(seekBar).toBeEnabled()
  const bar = await seekBar.boundingBox()
  await tap({ x: bar.x + bar.width / 2, y: bar.y + bar.height / 2 })
  await expect(seekBar).toBeFocused()
  await expect(controls).not.toHaveAttribute('shown')
})

test('Tab reaches the hidden controls from the video and from the page below it', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  const video = await openMockedVideo(page)
  await video.evaluate(element => { element.loop = true })
  const player = page.locator('.ftVideoPlayer')
  const controls = player.locator('.shaka-controls-container')

  await expect(controls).not.toHaveAttribute('shown')
  await player.focus()
  await page.keyboard.press('Tab')
  await expect(player.locator('.shaka-controls-button-panel .shaka-play-button')).toBeFocused()
  await expect(controls).toHaveAttribute('shown', 'true')

  const channel = page.locator('.watchVideo .channelThumbnailLink').first()
  await channel.focus()
  await expect(controls).not.toHaveAttribute('shown')
  // Tab outside the player doesn't show them
  await page.keyboard.press('Tab')
  await expect(controls).not.toHaveAttribute('shown')
  await channel.focus()
  await page.keyboard.press('Shift+Tab')
  await expect(player.locator('.shaka-fullscreen-button')).toBeFocused()
  await expect(controls).toHaveAttribute('shown', 'true')
})
