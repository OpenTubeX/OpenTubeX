import { test, expect } from '../../helpers/app.mjs'
import { findWatchComponent, openMockedVideo, openCaptionLanguages, openPlayerOptions } from '../../helpers/player.mjs'
import { mockPlayableWatchPage } from '../../helpers/watch.mjs'

test.use({
  seed: {
    settings: {
      videoPlaybackEngine: 'built-in',
      ytDlpPlaybackEngineDefaultMigration: true,
      showPlaybackRateAdjustedTimestamp: true
    }
  }
})

test('portrait mobile controls keep captions and PiP in settings when the row is crowded', async ({ app, page }) => {
  await page.locator('.app').evaluate(element => {
    const applyMobileClasses = () => {
      if (!element.classList.contains('capacitorTabs')) element.classList.add('capacitorTabs')
      if (!element.classList.contains('capacitorPhoneLayout')) element.classList.add('capacitorPhoneLayout')
    }
    new MutationObserver(applyMobileClasses).observe(element, { attributeFilter: ['class'] })
    applyMobileClasses()
  })
  await page.evaluate(() => window.$store.dispatch('updateUseQuickPlaybackSpeedBar', true))
  await mockPlayableWatchPage(app, page, { captionTranslations: true })
  const video = await openMockedVideo(page)
  await video.evaluate(element => element.pause())
  const player = page.locator('.ftVideoPlayer')
  const panel = player.locator('.shaka-controls-button-panel')

  for (const scale of [1, 1.25]) {
    await app.electronApp.evaluate(({ BrowserWindow }, scale) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(scale), scale)
    await player.evaluate(element => { element.style.width = '360px' })
    await player.locator('.shaka-controls-container').evaluate(element => element.setAttribute('shown', 'true'))
    await expect(panel.locator('.caption-toggle-button')).toHaveCount(1)
    await expect(panel).toHaveClass(/ft-controls-overflow-captions/)
    await expect(panel.locator('.caption-toggle-button')).toBeHidden()
    await expect(panel.locator('.shaka-pip-button')).toBeHidden()
    await expect(panel.locator('.shaka-fullscreen-button')).toBeVisible()
    await expect.poll(() => panel.locator('.shaka-spacer').evaluate(element => element.getBoundingClientRect().width)).toBeLessThan(1)
    await openPlayerOptions(player)
    const menu = player.locator('.shaka-overflow-menu')
    await expect(menu.getByRole('menuitem', { name: 'Captions' })).toBeVisible()
    await expect(menu.locator('.shaka-pip-button')).toBeVisible()
    await openCaptionLanguages(player)
    await expect(player.locator('.shaka-text-languages')).toBeVisible()
    await expect(menu.locator('.shaka-pip-button')).toBeHidden()
    await player.locator('.shaka-text-languages .shaka-back-to-overflow-button').click()
    await panel.locator('.shaka-overflow-menu-button').click()

    const rateBar = panel.locator('.ft-quick-playback-rate-bar')
    const endOffset = await rateBar.evaluate(element => {
      element.scrollLeft = element.scrollWidth
      return element.scrollLeft
    })
    expect(endOffset).toBeGreaterThan(0)
    await player.evaluate(element => { element.style.width = '1600px' })
    await expect(panel).not.toHaveClass(/ft-controls-overflow-(pip|captions)/)
    await expect(panel.locator('.caption-toggle-button')).toBeVisible()
    await expect(panel.locator('.shaka-pip-button')).toBeVisible()
    // Wide layouts leave surplus space after the content-sized speed presets.
    await expect.poll(() => panel.locator('.shaka-spacer').evaluate(element => element.getBoundingClientRect().width)).toBeGreaterThan(0)
    await expect.poll(() => panel.evaluate(element => Math.abs(element.getBoundingClientRect().right - element.querySelector('.shaka-fullscreen-button').getBoundingClientRect().right))).toBeLessThan(1)
    await expect.poll(() => rateBar.evaluate(element => element.scrollLeft)).toBe(0)
    await expect.poll(() => rateBar.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0)
  }
})

for (const shorterSeekRange of [false, true]) {
  test(`paused video shows replay after seeking to the end with End${shorterSeekRange ? ' before the media duration' : ''}`, async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    const video = await openMockedVideo(page)
    const watch = await page.evaluateHandle(findWatchComponent)
    const playButton = page.locator('.ftVideoPlayer .shaka-controls-button-panel > .shaka-play-button')
    const replayIcon = playButton.locator(':scope > .shaka-ui-icon:not(.ft-play-pause-morph-icon)')
    const morphIcon = playButton.locator('.ft-play-pause-morph-icon')

    if (shorterSeekRange) {
      // Adaptive streams can have a seek range ending before the media duration.
      // Use Shaka's real range configuration to reproduce that state offline.
      await video.evaluate(element => element.ui.getControls().getPlayer().configure({ playRangeEnd: Math.floor(element.duration) - 0.25 }))
    }

    for (const frosted of [true, false]) {
      await watch.evaluate((component, value) => component.proxy.$store.dispatch('updateUseFrostedGlassPlayerUi', value), frosted)
      await video.evaluate(element => element.pause())
      await expect(video).toHaveJSProperty('paused', true)

      await page.keyboard.press('End')
      await expect.poll(() => video.evaluate(element => element.ui.getControls().getPlayer().isEnded())).toBe(true)
      await expect(video).toHaveJSProperty('ended', !shorterSeekRange)
      await expect(playButton).toHaveAccessibleName('Replay')
      await expect(playButton).toHaveAttribute('data-ft-play-pause-state', 'replay')
      await expect(replayIcon).toHaveCSS('opacity', '1')
      await expect(morphIcon).toHaveCSS('opacity', '0')

      await page.keyboard.press('Home')
      await expect(playButton).toHaveAttribute('data-ft-play-pause-state', 'play')
      await expect(replayIcon).toHaveCSS('opacity', '0')
      await expect(morphIcon).toHaveCSS('opacity', '1')

      await page.keyboard.press('End')
      await expect(playButton).toHaveAttribute('data-ft-play-pause-state', 'replay')
      await expect(replayIcon).toHaveCSS('opacity', '1')
      await playButton.click({ force: true })
      await expect(video).toHaveJSProperty('paused', false)
      await expect.poll(() => video.evaluate(element => element.currentTime)).toBeLessThan(5)
      await expect(playButton).toHaveAttribute('data-ft-play-pause-state', 'pause')
      await expect(replayIcon).toHaveCSS('opacity', '0')
      await expect(morphIcon).toHaveCSS('opacity', '1')
    }
    await watch.dispose()
  })
}

test('clicking either timestamp or the space around them toggles both', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  const video = await openMockedVideo(page)
  await video.evaluate(element => {
    element.playbackRate = 2
    element.pause()
  })
  await page.locator('.shaka-controls-container').evaluate(element => element.setAttribute('shown', 'true'))

  const group = page.locator('.ft-time-display-group')
  const regular = group.locator('.shaka-current-time:not(.ft-playback-adjusted-time)')
  const adjusted = group.locator('.ft-playback-adjusted-time')
  await expect(adjusted).toBeVisible()
  const initial = await regular.textContent()
  const initialAdjusted = await adjusted.textContent()
  await adjusted.click()
  await expect(regular).not.toHaveText(initial)
  await expect(adjusted).not.toHaveText(initialAdjusted)

  await regular.click()
  await expect(regular).toHaveText(initial)
  await expect(adjusted).toHaveText(initialAdjusted)
  await group.click({ position: { x: 3, y: 24 } })
  await expect(regular).not.toHaveText(initial)
  await regular.click()
  await expect(regular).toHaveText(initial)
})

test('hiding a shorter stacked timestamp restores the full layout', { tag: '@scale' }, async ({ app, page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await mockPlayableWatchPage(app, page)
  const video = await openMockedVideo(page)
  await video.evaluate(element => {
    element.pause()
    element.playbackRate = 10
  })
  const panel = page.locator('.shaka-controls-button-panel')
  await panel.evaluate(element => {
    // Model a long video whose regular timestamp is wider than its
    // speed-adjusted timestamp, without depending on the fixture duration.
    const regular = element.querySelector('.shaka-current-time:not(.ft-playback-adjusted-time)')
    const adjusted = element.querySelector('.ft-playback-adjusted-time')
    regular.style.inlineSize = '240px'
    adjusted.style.inlineSize = '120px'
  })

  const setWidth = width => panel.evaluate(async (element, width) => {
    element.style.width = `${width}px`
    // Let resize observation and the scheduled layout finish even under load.
    for (let frame = 0; frame < 3; frame++) {
      await new Promise(resolve => requestAnimationFrame(resolve))
    }
    return element.classList.contains('ft-controls-stack-times')
  }, width)
  let compactWidth = 100
  let fullWidth = 2000
  for (let index = 0; index < 12; index++) {
    const width = (compactWidth + fullWidth) / 2
    if (await setWidth(width)) compactWidth = width
    else fullWidth = width
  }
  // Avoid landing on the fractional-pixel boundary found by the search.
  await setWidth(compactWidth - 4)
  await expect(panel).toHaveClass(/ft-controls-stack-times/)
  await page.evaluate(() => window.$store.dispatch('updateShowPlaybackRateAdjustedTimestamp', false))
  await expect(panel.locator('.ft-playback-adjusted-time')).toHaveClass(/shaka-hidden/)
  await expect(panel).not.toHaveClass(/ft-controls-stack-times/)
})

test('volume pill collapses after dragging its slider and leaving', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  const video = await openMockedVideo(page)
  await video.evaluate(element => element.pause())
  await page.locator('.shaka-controls-container').evaluate(element => element.setAttribute('shown', 'true'))

  const volumeGroup = page.locator('.ft-volume-control-group')
  await volumeGroup.locator('.shaka-mute-button').hover()
  const sliderBounds = await volumeGroup.locator('.shaka-volume-bar').boundingBox()
  await page.mouse.move(sliderBounds.x + sliderBounds.width * 0.25, sliderBounds.y + sliderBounds.height / 2)
  await page.mouse.down()
  await page.mouse.move(sliderBounds.x + sliderBounds.width * 0.75, sliderBounds.y + sliderBounds.height / 2, { steps: 5 })
  await page.mouse.up()
  await page.locator('.shaka-controls-button-panel > .autoplay-toggle').hover()
  await expect.poll(() => volumeGroup.locator('.shaka-volume-bar-container').evaluate(element => element.getBoundingClientRect().width), { timeout: 3000 }).toBeLessThan(1)

  await volumeGroup.locator('.shaka-mute-button').hover()
  await expect.poll(() => volumeGroup.locator('.shaka-volume-bar-container').evaluate(element => element.getBoundingClientRect().width)).toBeGreaterThan(90)
  const expandedGroup = await volumeGroup.boundingBox()
  await page.mouse.move(sliderBounds.x + sliderBounds.width * 0.5, sliderBounds.y + sliderBounds.height / 2)
  await page.mouse.down()
  await page.mouse.move(expandedGroup.x + expandedGroup.width + 20, sliderBounds.y + sliderBounds.height / 2, { steps: 5 })
  await page.mouse.up()
  await expect.poll(() => volumeGroup.locator('.shaka-volume-bar-container').evaluate(element => element.getBoundingClientRect().width), { timeout: 3000 }).toBeLessThan(1)

  await page.keyboard.press('Tab')
  await volumeGroup.locator('.shaka-volume-bar').focus()
  await expect.poll(() => volumeGroup.locator('.shaka-volume-bar').evaluate(element => element.matches(':focus-visible'))).toBe(true)
  await page.mouse.move(1, 1)
  await expect.poll(() => volumeGroup.locator('.shaka-volume-bar-container').evaluate(element => element.getBoundingClientRect().width)).toBeGreaterThan(90)
})
