import { setPlayerFullscreen, setWindowSize, settleAnimations, submitSearch, test, expect } from '../../helpers/app.mjs'
import { waitForPlayback } from '../../helpers/player.mjs'
import { mockPlayableWatchPage } from '../../helpers/watch.mjs'
import { WATCH_PAGE_SEED } from '../../helpers/watch-page.mjs'

test.use({ seed: { settings: { ...WATCH_PAGE_SEED, useCustomShortsPlayer: true } } })

async function openShort(page) {
  await submitSearch(page, 'https://www.youtube.com/shorts/controls-short')
  await waitForPlayback(page)
  return page.locator('.ftVideoPlayer.shortsPlayer')
}

test('hides Shorts controls on leave and keeps edge controls usable', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  // Finish the chapter lookup without depending on SponsorBlock in this controls test.
  await page.route('https://sponsor.ajay.app/api/skipSegments/**', route => route.fulfill({
    status: 404,
    json: [],
  }))
  const player = await openShort(page)

  const video = player.locator('video')
  const controls = player.locator('.shaka-controls-container')
  const topControls = player.locator('.shortsTopControls')
  const seekBar = player.locator('.shaka-seek-bar-container')
  const playerBounds = await player.boundingBox()

  await page.mouse.move(
    playerBounds.x + playerBounds.width / 2,
    playerBounds.y + playerBounds.height / 2
  )
  await expect(controls).toHaveAttribute('shown', 'true')
  await expect(topControls).toHaveCSS('opacity', '1')
  await page.mouse.move(0, 0)
  await expect(controls).not.toHaveAttribute('shown', 'true')
  await expect(topControls).toBeHidden()

  const hiddenSeekBarState = await player.evaluate(element => {
    const videoElement = element.querySelector('video')
    const seekInput = element.querySelector('.shaka-seek-bar')
    const seekRange = element.ui.getControls().getPlayer().seekRange()
    const currentTime = seekRange.start + (seekRange.end - seekRange.start) / 2
    seekInput.value = seekRange.start
    videoElement.currentTime = currentTime
    window.dispatchEvent(new Event('blur'))
    videoElement.dispatchEvent(new Event('timeupdate'))
    return { currentTime, seekValue: Number(seekInput.value) }
  })
  expect(hiddenSeekBarState.seekValue).toBeCloseTo(hiddenSeekBarState.currentTime, 3)

  const volumeSlider = player.locator('.shortsVolumeSlider input[type="range"]')
  await video.evaluate(element => {
    element.muted = false
    element.volume = 0.37
  })
  await expect(volumeSlider).toHaveValue('37')

  await expect(seekBar).toHaveCSS('opacity', '1')
  const seekBounds = await seekBar.boundingBox()
  expect(seekBounds.x).toBeGreaterThan(playerBounds.x)
  expect(seekBounds.x + seekBounds.width).toBeLessThan(playerBounds.x + playerBounds.width)
  expect(seekBounds.y + seekBounds.height)
    .toBeGreaterThan(playerBounds.y + playerBounds.height)

  const contextMenu = player.locator('.shaka-context-menu')
  await player.click({
    button: 'right',
    position: { x: playerBounds.width - 1, y: playerBounds.height - 1 }
  })
  await expect(contextMenu).toBeVisible()
  await expect.poll(async () => {
    const menu = await contextMenu.boundingBox()
    return {
      left: menu.x >= playerBounds.x + 7,
      right: menu.x + menu.width <= playerBounds.x + playerBounds.width - 7,
      top: menu.y >= playerBounds.y + 7,
      bottom: menu.y + menu.height <= playerBounds.y + playerBounds.height - 7,
    }
  }).toEqual({ left: true, right: true, top: true, bottom: true })

  await video.evaluate(element => {
    element.loop = false
    element.dispatchEvent(new Event('ended'))
  })
  const replayIcon = player.locator('.shortsReplayIcon')
  await expect(replayIcon).toBeVisible()
})

test('fullscreen Shorts controls follow the video hover area', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  const player = await openShort(page)
  await setPlayerFullscreen(page, true)

  const controls = player.locator('.shaka-controls-container')
  const topControls = player.locator('.shortsTopControls')
  const actionDock = player.locator('.fullscreenActions')
  const videoSpace = player.locator('.shortsFullscreenVideoSpace')
  const seekBar = player.locator('.shaka-seek-bar-container')
  const [playerBounds, videoBounds] = await Promise.all([
    player.boundingBox(),
    videoSpace.boundingBox(),
  ])
  expect(videoBounds.width).toBeGreaterThan(0)
  expect(videoBounds.x).toBeGreaterThan(playerBounds.x)

  await page.mouse.move(
    videoBounds.x + videoBounds.width / 2,
    videoBounds.y + videoBounds.height / 2
  )
  await expect(controls).toHaveAttribute('shown', 'true')
  await expect(topControls).toHaveCSS('opacity', '1')

  await player.evaluate(element => element.classList.add('no-cursor'))
  await page.mouse.move(playerBounds.x + 8, playerBounds.y + playerBounds.height / 2)
  await expect(player).not.toHaveClass(/no-cursor/)
  await expect(controls).not.toHaveAttribute('shown', 'true')
  await expect(topControls).toBeHidden()
  await expect(actionDock).toHaveCSS('opacity', '1')
  await expect(actionDock).toHaveCSS('pointer-events', 'auto')
  const seekBarBounds = await seekBar.boundingBox()
  expect(Math.abs(seekBarBounds.x - videoBounds.x)).toBeLessThan(2)
  expect(Math.abs(seekBarBounds.width - videoBounds.width)).toBeLessThan(2)

  await page.mouse.move(
    videoBounds.x + videoBounds.width / 2,
    videoBounds.y + videoBounds.height / 2
  )
  await expect(controls).toHaveAttribute('shown', 'true')
  await expect(topControls).toHaveCSS('opacity', '1')

  await setPlayerFullscreen(page, false)
  await setWindowSize(app, page, { width: 600 })
  await page.keyboard.press('s')
  await expect(player).toHaveClass(/fullWindow/)
  await expect(player).toHaveCSS('width', '600px')
  await settleAnimations(player)
  const [narrowVideoBounds, narrowSeekBarBounds] = await Promise.all([
    videoSpace.boundingBox(),
    seekBar.boundingBox(),
  ])
  expect(Math.abs(narrowSeekBarBounds.x - narrowVideoBounds.x)).toBeLessThan(2)
  expect(Math.abs(narrowSeekBarBounds.width - narrowVideoBounds.width)).toBeLessThan(2)
})
