import { test, expect, goTo, setWindowSize } from '../../helpers/app.mjs'
import { findWatchComponent, openPlayerOptions } from '../../helpers/player.mjs'
import { openVideoAtSize } from '../../helpers/watch.mjs'

test('keeps Android player notices and end cards clear of visible controls', async ({ app, page }) => {
  await openVideoAtSize(app, page, { width: 800, height: 480 })
  await page.evaluate(() => window.ftElectron.setZoomFactor(1.25))
  await page.evaluate(async () => {
    document.documentElement.style.setProperty('--safe-area-inset-bottom', '24px')
    const app = document.querySelector('.app')
    const store = window.$store
    await store.dispatch('updateShowFullscreenActionsWhenPaused', true)
    app.classList.add('capacitorTabs')
  })
  const watchComponent = await page.evaluateHandle(findWatchComponent)
  await page.locator('.full-window-button').first().dispatchEvent('click')
  await expect(page.locator('.ftVideoPlayer')).toHaveClass(/fullWindow/)
  await page.evaluate(() => {
    const player = document.querySelector('.ftVideoPlayer')
    const controls = player.querySelector('.shaka-controls-container')
    const seekBar = controls.querySelector('.shaka-seek-bar-container')
    const notice = document.createElement('div')
    const noticeAction = document.createElement('button')
    const annotations = document.createElement('div')
    const endCard = document.createElement('button')

    player.dir = 'rtl'
    controls.setAttribute('shown', 'true')
    window.__keepTestControlsShown = new MutationObserver(() => {
      if (controls.getAttribute('shown') !== 'true') controls.setAttribute('shown', 'true')
    })
    window.__keepTestControlsShown.observe(controls, {
      attributeFilter: ['shown'],
      attributes: true,
    })

    notice.className = 'skippedSegmentsWrapper'
    // The styles of the real notices only apply to elements of their component.
    const noticeScope = [...document.styleSheets].flatMap(sheet => [...sheet.cssRules])
      .map(rule => /\.skippedSegmentsWrapper\[(data-v-\w+)\]/.exec(rule.selectorText)?.[1]).find(Boolean)
    notice.setAttribute(noticeScope, '')
    noticeAction.setAttribute(noticeScope, '')
    noticeAction.className = 'skippedSegment'
    noticeAction.textContent = 'SponsorBlock action'
    noticeAction.addEventListener('click', (event) => {
      event.stopPropagation()
      window.__sponsorBlockActionClicked = true
    })
    notice.append(noticeAction)

    annotations.className = 'videoAnnotations'
    Object.assign(annotations.style, {
      position: 'absolute',
      inset: '0',
      zIndex: '2',
      pointerEvents: 'none',
    })
    endCard.className = 'annotation'
    endCard.textContent = 'End card'
    Object.assign(endCard.style, {
      position: 'absolute',
      inlineSize: '220px',
      blockSize: '180px',
      pointerEvents: 'auto',
    })
    annotations.append(endCard)
    player.append(notice, annotations)

    const playerBounds = player.getBoundingClientRect()
    const seekBounds = seekBar.getBoundingClientRect()
    endCard.style.left = 'calc(50% - 110px)'
    endCard.style.top = `${seekBounds.top - playerBounds.top - 90}px`
  })

  const player = page.locator('.ftVideoPlayer')
  const controls = player.locator('.shaka-controls-container')
  const seekBar = controls.locator('.shaka-seek-bar-container')
  const actionDock = player.locator('.fullscreenActions')
  const notice = player.locator('.skippedSegmentsWrapper')
  const endCard = player.locator('.annotation')

  const alignEndCardWithSeekBar = () => player.evaluate((element) => {
    const playerBounds = element.getBoundingClientRect()
    const seekBounds = element.querySelector('.shaka-seek-bar-container').getBoundingClientRect()
    element.querySelector('.annotation').style.top = `${seekBounds.top - playerBounds.top - 90}px`
  })
  await expect(controls).toHaveAttribute('shown', 'true')
  await expect(player).toHaveAttribute('data-action-dock-visible', 'true')
  await expect(player).toHaveAttribute('data-player-controls-shown', 'true')

  const verticalGap = () => player.evaluate((element) => {
    const dockBounds = element.querySelector('.fullscreenActions').getBoundingClientRect()
    const noticeBounds = element.querySelector('.skippedSegmentsWrapper').getBoundingClientRect()
    return dockBounds.top - noticeBounds.bottom
  })
  // Allow DOMRect floating-point rounding at fractional UI scales.
  const minimumGap = 8 - 0.01
  const noticeBottom = () => player.evaluate((element) => {
    const playerBounds = element.getBoundingClientRect()
    const noticeBounds = element.querySelector('.skippedSegmentsWrapper').getBoundingClientRect()
    return playerBounds.bottom - noticeBounds.bottom
  })
  const hitOwnership = () => player.evaluate((element) => {
    const seekBar = element.querySelector('.shaka-seek-bar-container')
    const endCard = element.querySelector('.annotation')
    const seekBounds = seekBar.getBoundingClientRect()
    const cardBounds = endCard.getBoundingClientRect()
    const seekHit = document.elementFromPoint(
      seekBounds.left + seekBounds.width / 2,
      seekBounds.top + seekBounds.height / 2
    )
    const cardHit = document.elementFromPoint(
      element.dir === 'rtl' ? cardBounds.right - 20 : cardBounds.left + 20,
      cardBounds.top + 20
    )

    return {
      cardOwnsClearArea: endCard.contains(cardHit),
      controlsOwnSeekBar: seekBar.contains(seekHit),
    }
  })

  await expect(actionDock).toHaveCSS('opacity', '1')
  await expect(actionDock).toHaveCSS('pointer-events', 'auto')
  await expect.poll(verticalGap).toBeGreaterThanOrEqual(minimumGap)
  const raisedNoticeBottom = await noticeBottom()

  const [seekBounds, cardBounds] = await Promise.all([
    seekBar.boundingBox(),
    endCard.boundingBox(),
  ])
  expect(seekBounds.y).toBeLessThan(cardBounds.y + cardBounds.height)
  expect(seekBounds.y + seekBounds.height).toBeGreaterThan(cardBounds.y)
  await expect.poll(hitOwnership).toEqual({ cardOwnsClearArea: true, controlsOwnSeekBar: true })
  await notice.getByRole('button', { name: 'SponsorBlock action' }).click()
  await expect.poll(() => page.evaluate(() => window.__sponsorBlockActionClicked)).toBe(true)

  for (const { width, height, direction, zoom } of [
    { width: 480, height: 800, direction: 'ltr', zoom: 1 },
    { width: 1024, height: 768, direction: 'rtl', zoom: 1.25 },
  ]) {
    await page.evaluate((factor) => window.ftElectron.setZoomFactor(factor), zoom)
    await setWindowSize(app, page, { width, height })
    await player.evaluate((element, dir) => { element.dir = dir }, direction)
    await alignEndCardWithSeekBar()
    await expect.poll(verticalGap).toBeGreaterThanOrEqual(minimumGap)
    await expect.poll(hitOwnership).toEqual({ cardOwnsClearArea: true, controlsOwnSeekBar: true })
  }

  const moreOptions = player.getByRole('button', { name: 'More settings' })
  const overflowMenu = player.locator('.shaka-overflow-menu')
  await openPlayerOptions(player)
  const zoomMenuButton = overflowMenu.getByRole('menuitem', { name: 'Zoom' })
  await endCard.evaluate((element) => {
    const playerBounds = element.closest('.ftVideoPlayer').getBoundingClientRect()
    const menuButtonBounds = document.querySelector('.shaka-overflow-menu .video-zoom-button')
      .getBoundingClientRect()
    element.style.left = `${menuButtonBounds.left - playerBounds.left}px`
    element.style.top = `${menuButtonBounds.top - playerBounds.top}px`
  })
  await expect.poll(async () => zoomMenuButton.evaluate((element) => {
    const bounds = element.getBoundingClientRect()
    return element.contains(document.elementFromPoint(
      bounds.left + bounds.width / 2,
      bounds.top + bounds.height / 2
    ))
  })).toBe(true)
  await zoomMenuButton.click()
  await expect(player).toHaveAttribute('data-submenu-opened', 'true')
  await expect(actionDock).toHaveCSS('opacity', '0')
  await expect(actionDock).toHaveCSS('pointer-events', 'none')
  await expect.poll(noticeBottom).toBeLessThan(raisedNoticeBottom - 40)

  await player.locator('.video-zoom-menu .shaka-back-to-overflow-button').click()
  await expect(player).toHaveAttribute('data-submenu-opened', 'false')
  await expect(actionDock).toHaveCSS('opacity', '1')
  await expect(actionDock).toHaveCSS('pointer-events', 'auto')
  await expect.poll(verticalGap).toBeGreaterThanOrEqual(minimumGap)
  await moreOptions.click()
  await expect(overflowMenu).toBeHidden()
  await alignEndCardWithSeekBar()

  await player.locator('video').evaluate(element => element.pause())
  await watchComponent.evaluate(async (component) => {
    await component.proxy.$store.dispatch('updateShowPlayerControlsWhenPaused', false)
    await component.proxy.$nextTick()
  })
  await expect(player).toHaveClass(/playerPaused/)
  await expect(player).toHaveAttribute('data-player-controls-shown', 'false')
  await expect.poll(hitOwnership).toEqual({ cardOwnsClearArea: true, controlsOwnSeekBar: false })
  await watchComponent.evaluate(async (component) => {
    await component.proxy.$store.dispatch('updateShowPlayerControlsWhenPaused', true)
    await component.proxy.$nextTick()
  })
  await expect(player).toHaveAttribute('data-player-controls-shown', 'true')
  await player.locator('video').evaluate(element => element.play())
  await expect(player).not.toHaveClass(/playerPaused/)

  await controls.evaluate(element => {
    window.__keepTestControlsShown.disconnect()
    element.removeAttribute('shown')
  })
  await expect(player).toHaveAttribute('data-action-dock-visible', 'false')
  await expect(player).toHaveAttribute('data-player-controls-shown', 'false')
  await expect(actionDock).toHaveCSS('opacity', '0')
  await endCard.evaluate(element => { element.style.top = '100px' })
  await endCard.click({ trial: true })

  const dockFocusAction = actionDock.locator('.fullscreenShareAction > .iconButton')
  await expect(dockFocusAction).toHaveCount(1)
  await dockFocusAction.focus()
  await expect(actionDock).toHaveCSS('opacity', '1')
  await expect(player).toHaveAttribute('data-action-dock-visible', 'true')
  await expect.poll(verticalGap).toBeGreaterThanOrEqual(minimumGap)
  await dockFocusAction.evaluate(element => element.blur())
  await expect(actionDock).toHaveCSS('opacity', '0')
  await expect.poll(noticeBottom).toBeLessThan(raisedNoticeBottom - 40)

  await player.locator('.full-window-button').first().evaluate(button => button.click())
  await expect(player).not.toHaveClass(/fullWindow/)
  await expect.poll(noticeBottom).toBeLessThan(raisedNoticeBottom - 40)

  await page.locator('.app').evaluate(element => element.classList.remove('capacitorTabs'))
  await player.locator('.full-window-button').first().evaluate(button => button.click())
  await expect(player).toHaveClass(/fullWindow/)
  await controls.evaluate(element => element.setAttribute('shown', 'true'))
  await openPlayerOptions(player)
  await overflowMenu.getByRole('menuitem', { name: 'Zoom' }).click()
  await expect(player).toHaveAttribute('data-submenu-opened', 'true')
  await expect(actionDock).toHaveCSS('opacity', '1')
  await expect(actionDock).toHaveCSS('pointer-events', 'auto')
  await player.locator('.video-zoom-menu .shaka-back-to-overflow-button').click()
  await moreOptions.click()
  await endCard.click({ trial: true })
  await watchComponent.dispose()
})

test('isolates the owning video surface while Android Picture-in-Picture is active', { tag: '@scale' }, async ({ page }) => {
  await goTo(page, 'home')
  const source = { x: 18.5, y: 24.25, width: 480.5, height: 270.25 }
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(page.locator('body')).toHaveAttribute('data-system-theme', 'light')
  await page.evaluate(bounds => {
    document.querySelector('.app').classList.add('capacitorTabs')
    // Native PiP crops the live viewport around the saved source geometry.
    // Supply the same bounds that Android entry normally records.
    for (const [name, value] of Object.entries({ left: bounds.x, top: bounds.y, width: bounds.width, height: bounds.height })) {
      document.documentElement.style.setProperty(`--android-pip-source-${name}`, `${value}px`)
    }
    for (const target of [false, true]) {
      const player = document.createElement('div')
      player.className = 'ftVideoPlayer shaka-video-container'
      if (target) player.setAttribute('data-android-picture-in-picture-target', '')
      const video = document.createElement('video')
      video.className = 'player'
      player.append(video)
      const canvas = document.createElement('canvas')
      canvas.className = 'vrCanvas'
      player.append(canvas)
      document.querySelector('.app > .routerView').append(player)
    }
    document.body.classList.add('androidPictureInPicture')
  }, source)

  await expect(page.locator('.topNav')).toHaveCSS('visibility', 'hidden')
  await expect(page.locator('.app > .routerView')).toHaveCSS('container-type', 'normal')
  await expect(page.locator('.ftVideoPlayer').first()).toHaveCSS('visibility', 'hidden')
  const target = page.locator('[data-android-picture-in-picture-target]')
  await expect(target).toHaveCSS('visibility', 'visible')
  await expect(target.locator('> .player')).toHaveCSS('visibility', 'visible')
  await expect(target.locator('> .player')).toHaveCSS('transition-property', 'none')
  await expect(target.locator('> .vrCanvas')).toHaveCSS('transition-property', 'none')
  const expectSourceBounds = async () => {
    await expect.poll(() => target.evaluate((element, bounds) => {
      return [element, element.querySelector(':scope > .player'), element.querySelector(':scope > .vrCanvas')]
        .every(surface => {
          const rect = surface.getBoundingClientRect()
          return ['x', 'y', 'width', 'height'].every(dimension => Math.abs(rect[dimension] - bounds[dimension]) <= 1)
        })
    }, source)).toBe(true)
  }
  await expectSourceBounds()

  // Vue replaces the class attribute when the player changes into its
  // cross-tab mini-player layout. PiP ownership must survive that update.
  await target.evaluate(element => {
    element.className = 'ftVideoPlayer shaka-video-container scrollMiniPlayer'
  })
  await expect(target).toHaveAttribute('data-android-picture-in-picture-target', '')
  await expect(target.locator('> .player')).toHaveCSS('visibility', 'visible')
  await expectSourceBounds()

  // Entering Android PiP can change the reported system color scheme. Theme
  // updates must not discard the transient class that isolates the video.
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(page.locator('body')).toHaveAttribute('data-system-theme', 'dark')
  await expect(page.locator('body')).toHaveClass(/androidPictureInPicture/)
  await expect(target).toHaveCSS('visibility', 'visible')
  await expectSourceBounds()
})
