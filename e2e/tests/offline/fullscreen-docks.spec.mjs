import { writeFile } from 'node:fs/promises'

import {
  test, expect, expectScrollAtRenderedEnd, latestSettings, readDatastore, setPlayerFullscreen, setWindowSize
} from '../../helpers/app.mjs'
import { findWatchComponent, openMockedVideo } from '../../helpers/player.mjs'
import { measureFullscreenDockToggle } from '../../helpers/fullscreen-docks.mjs'
import { mockPlayableWatchPage } from '../../helpers/watch.mjs'

for (const { layout, width, height, uiScale, cpuThrottle = 1 } of [
  { layout: 'desktop', width: 1600, height: 900, uiScale: 100 },
  { layout: 'phone portrait', width: 420, height: 800, uiScale: 100 },
]) {
  test.describe(`${layout} at ${uiScale}% scale`, () => {
    test.use({
      seed: {
        settings: {
          videoPlaybackEngine: 'built-in', ytDlpPlaybackEngineDefaultMigration: true, uiScale,
        }
      }
    })

    test('fullscreen docks animate without laying out the player every frame', { tag: '@performance' }, async ({ app, page }, testInfo) => {
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      await mockPlayableWatchPage(app, page)
      await openMockedVideo(page)
      if (!layout.startsWith('desktop')) {
        await setWindowSize(app, page, { width, height })
        await page.locator('.app').evaluate(element => element.classList.add('capacitorTabs', 'capacitorPhoneLayout'))
      }
      await setPlayerFullscreen(page, true)
      const player = page.locator('.ftVideoPlayer')
      const video = player.locator('video')
      await expect(player).not.toHaveClass(/presentationModeChanging/)
      expect(await video.evaluate(element => getComputedStyle(element).transform)).toBe('none')
      const fade = await player.locator('.ft-control-glass').first().evaluate(element => {
        const style = getComputedStyle(element)
        return { property: style.transitionProperty, duration: style.transitionDuration }
      })
      expect(fade.property).toContain('opacity')
      expect(parseFloat(fade.duration)).toBeGreaterThan(0)
      if (cpuThrottle !== 1) {
        const session = await page.context().newCDPSession(page)
        await session.send('Emulation.setCPUThrottlingRate', { rate: cpuThrottle })
      }
      const watch = await page.evaluateHandle(findWatchComponent)
      try {
        const initialWidth = await video.evaluate(element => element.clientWidth)
        for (const open of [true, false]) {
          const samples = await measureFullscreenDockToggle(watch, open)
          await testInfo.attach(open ? 'opening' : 'closing', { body: JSON.stringify(samples), contentType: 'application/json' })
          expect(samples.widths.length, 'Video layout must not change on every animation frame').toBeLessThanOrEqual(2)
          expect(samples.controlWidths.length, 'Controls must not reflow on every animation frame').toBeLessThanOrEqual(2)
          expect(samples.animationKeyframes.length, 'The fitted video uses a compositor animation').toBe(2)
          expect(samples.actionDockEnds.length, 'The action dock must not reflow on every animation frame').toBeLessThanOrEqual(2)
          if (layout === 'phone portrait') {
            expect(samples.animationKeyframes[0].translate).not.toBe(samples.animationKeyframes[1].translate)
          } else {
            expect(samples.animationKeyframes[0].scale).not.toBe(samples.animationKeyframes[1].scale)
            expect(samples.actionDockKeyframes.length, 'The action dock follows the video with a compositor animation').toBe(2)
            expect(samples.actionDockEnds.length).toBe(2)
            // The animation starts at the previous position and ends at the new one.
            const [actionDockStart, actionDockEnd] = samples.actionDockEnds
            expect(parseFloat(samples.actionDockKeyframes[0].translate)).toBeCloseTo(actionDockStart - actionDockEnd, 0)
            expect(parseFloat(samples.actionDockKeyframes[1].translate)).toBe(0)
          }
          if (open) {
            await expect(player.locator('.fullscreenMetadataOverlay.open')).toBeVisible()
            if (layout === 'phone portrait') {
              expect(samples.widths.at(-1)).toBe(initialWidth)
              await expect(player.locator('.fullscreenDockSheet[open]')).toBeVisible()
            } else {
              expect(samples.widths.at(-1)).toBeLessThan(initialWidth)
            }
            const screenshot = await app.electronApp.evaluate(async ({ BrowserWindow }) =>
              (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'))
            await writeFile(testInfo.outputPath('open-dock.png'), Buffer.from(screenshot, 'base64'))
          } else {
            await expect(player).not.toHaveClass(/fullscreenDockLayoutOpen/)
            expect(samples.widths.at(-1)).toBe(initialWidth)
          }
          expect(await video.evaluate(element => element.getAnimations().length)).toBe(0)
        }
        expect(errors).toEqual([])
      } finally {
        await watch.dispose()
      }
    })
  })
}

test.use({
  seed: {
    settings: {
      videoPlaybackEngine: 'built-in', ytDlpPlaybackEngineDefaultMigration: true,
    }
  }
})

test('stacked docks move without laying out their content every frame', { tag: '@performance' }, async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await openMockedVideo(page)
  await setPlayerFullscreen(page, true)
  const player = page.locator('.ftVideoPlayer')
  await expect(player).not.toHaveClass(/presentationModeChanging/)
  const watch = await page.evaluateHandle(findWatchComponent)
  try {
    await watch.evaluate(component => {
      component.proxy.$refs.player.setDockedPanel('metadata', true)
      component.proxy.$refs.player.setDockedPanel('recommendations', true)
    })
    const metadata = player.locator('.fullscreenMetadataOverlay.open')
    await expect(player.locator('.fullscreenRecommendationsOverlay.open')).toBeVisible()
    await expect.poll(() => metadata.evaluate(element => element.getAnimations().length)).toBe(0)

    // The remaining dock grows into the closing one's slot with a compositor
    // animation, so its layout changes once and its header keeps its size.
    const closing = await watch.evaluate(async component => {
      const dock = document.querySelector('.fullscreenMetadataOverlay')
      const header = dock.querySelector('.fullscreenMetadataHeader')
      const heights = [dock.offsetHeight]
      const headerHeights = [header.getBoundingClientRect().height]
      let keyframes = []
      const animate = dock.animate
      dock.animate = (...args) => {
        const animation = animate.apply(dock, args)
        keyframes = animation.effect.getKeyframes()
        return animation
      }
      try {
        component.proxy.$refs.player.setDockedPanel('recommendations', false)
        const start = performance.now()
        await new Promise(resolve => {
          const sample = now => {
            heights.push(dock.offsetHeight)
            headerHeights.push(header.getBoundingClientRect().height)
            if (now - start < 300 || dock.getAnimations().length > 0) requestAnimationFrame(sample)
            else resolve()
          }
          requestAnimationFrame(sample)
        })
      } finally {
        dock.animate = animate
      }
      return { heights: [...new Set(heights)], headerHeights: [...new Set(headerHeights.map(Math.round))], keyframes }
    })
    expect(closing.heights).toHaveLength(2)
    expect(closing.heights[1]).toBeGreaterThan(closing.heights[0])
    // It starts at its previous height.
    const scaleY = frame => parseFloat(frame.scale.split(' ').at(-1))
    expect(scaleY(closing.keyframes[0])).toBeCloseTo(closing.heights[0] / closing.heights[1], 2)
    expect(scaleY(closing.keyframes.at(-1))).toBe(1)
    expect(closing.headerHeights).toHaveLength(1)

    // Narrowing the control bar by widening the dock keeps its compact modes
    // valid, so it must not measure a copy of the bar on every step. Playback
    // resizes the time display and the pointer reveals the controls, which
    // measure the bar for their own reasons, so settle both before counting.
    await player.locator('video').evaluate(element => element.pause())
    const width = await metadata.evaluate(element => element.getBoundingClientRect().width)
    const handle = await player.locator('.fullscreenDockWidthHandle').boundingBox()
    await page.mouse.move(handle.x + 3, handle.y + handle.height / 2)
    await player.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await player.evaluate(element => {
      window.controlBarMeasurements = 0
      window.controlBarObserver = new MutationObserver(mutations => {
        window.controlBarMeasurements += mutations.flatMap(mutation => [...mutation.addedNodes])
          .filter(node => node.classList?.contains('ft-controls-measuring')).length
      })
      window.controlBarObserver.observe(element.querySelector('.shaka-controls-container'), { childList: true, subtree: true })
    })
    await page.mouse.down()
    for (let step = 1; step <= 10; step++) {
      await page.mouse.move(handle.x + 3 - step * 20, handle.y + handle.height / 2)
    }
    await page.mouse.up()
    await expect.poll(() => metadata.evaluate(element => element.getBoundingClientRect().width)).toBeCloseTo(width + 200, 0)
    await expect.poll(() => page.evaluate(() => window.$store.getters.getFullscreenDockWidth)).toBeGreaterThan(0)
    expect(await page.evaluate(() => {
      window.controlBarObserver.disconnect()
      return window.controlBarMeasurements
    })).toBe(0)
  } finally {
    await watch.dispose()
  }
})

test('full-window docks preserve zoom, stacked panel controls and rapid toggles', { tag: '@scale' }, async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await openMockedVideo(page)
  const player = page.locator('.ftVideoPlayer')
  const video = player.locator('video')
  const clickPlayerControl = async selector => {
    await player.hover({ position: { x: 20, y: 20 } })
    await expect(player.locator('.shaka-controls-container')).toHaveAttribute('shown', 'true')
    await player.locator(selector).click()
  }
  await clickPlayerControl('.full-window-button')
  await expect(player).toHaveClass(/fullWindow/)
  await expect(player).not.toHaveClass(/presentationModeChanging/)
  const watch = await page.evaluateHandle(findWatchComponent)
  try {
    // Keep active-chapter auto-scroll from competing with bottom-position checks.
    await video.evaluate(element => element.pause())
    await watch.evaluate(component => {
      component.proxy.videoChapters = Array.from({ length: 50 }, (_, index) => ({
        title: `Chapter ${index}`, startSeconds: index, endSeconds: index + 1, timestamp: `0:${index}`,
      }))
    })
    await video.evaluate(element => {
      element.style.transform = 'scale(2) translate(10%, -5%)'
      return Promise.all(element.getAnimations().map(animation => animation.finished.catch(() => {})))
    })
    const zoomTransform = await video.evaluate(element => element.style.transform)
    const continuity = await watch.evaluate(async component => {
      const video = document.querySelector('.ftVideoPlayer video')
      const geometry = () => {
        const bounds = video.getBoundingClientRect()
        return {
          width: video.videoWidth * Math.min(bounds.width / video.videoWidth, bounds.height / video.videoHeight),
          x: bounds.left + bounds.width / 2,
          y: bounds.top + bounds.height / 2,
        }
      }
      const before = geometry()
      component.proxy.$refs.player.setDockedPanel('metadata', true)
      await component.proxy.$nextTick()
      await component.proxy.$nextTick()
      const animation = video.getAnimations().find(animation => animation.effect.getKeyframes().some(frame => frame.scale != null))
      if (!animation) throw new Error('Dock video animation is missing')
      animation.pause()
      animation.currentTime = 0
      const firstFrame = geometry()
      animation.play()
      await animation.finished
      return { before, firstFrame }
    })
    expect(continuity.firstFrame.width).toBeCloseTo(continuity.before.width, 2)
    expect(continuity.firstFrame.x).toBeCloseTo(continuity.before.x, 2)
    expect(continuity.firstFrame.y).toBeCloseTo(continuity.before.y, 2)
    await measureFullscreenDockToggle(watch, false)
    const samples = await measureFullscreenDockToggle(watch, true)
    expect(samples.widths.length).toBe(2)
    expect(samples.animationKeyframes.length).toBe(2)
    expect(await video.evaluate(element => element.style.transform)).toBe(zoomTransform)

    await clickPlayerControl('.shaka-controls-button-panel .ft-chapters-button')
    const metadata = player.locator('.fullscreenMetadataOverlay.open')
    const chapters = player.locator('.chapterOverlay')
    await expect(chapters).toBeVisible()
    const scroller = chapters.locator('.chaptersWrapper')
    await expect(scroller).toHaveAttribute('data-overlayscrollbars-viewport')
    const scrollToBottom = async () => {
      await scroller.hover()
      await page.mouse.wheel(0, 10000)
      await expectScrollAtRenderedEnd(scroller)
    }
    const expectValidScrollbar = async () => {
      await expectScrollAtRenderedEnd(scroller)
      await expect.poll(() => scroller.evaluate(element => {
        const hasOverflow = element.scrollHeight > element.clientHeight + 1
        const scrollbar = element.querySelector(':scope > .os-scrollbar-vertical')
        return scrollbar.classList.contains('os-scrollbar-visible') === hasOverflow
      })).toBe(true)
    }
    await scrollToBottom()
    const height = await metadata.evaluate(element => element.clientHeight)
    const header = metadata.locator('.fullscreenMetadataHeader')
    await header.dblclick()
    await expect.poll(() => metadata.evaluate(element => element.clientHeight)).toBeLessThan(height / 2)
    await expectValidScrollbar()
    await header.dblclick()
    await expect.poll(() => metadata.evaluate(element => element.clientHeight)).toBe(height)
    const handle = metadata.locator('.fullscreenDockResizeHandle')
    await scrollToBottom()
    await handle.press('ArrowUp')
    await expect.poll(() => metadata.evaluate(element => element.clientHeight)).toBeLessThan(height)
    await expectValidScrollbar()
    await handle.dblclick()
    await expect.poll(() => metadata.evaluate(element => element.clientHeight)).toBe(height)

    // The column edge trades video width for dock width and remembers it.
    const widthOf = locator => locator.evaluate(element => element.getBoundingClientRect().width)
    const dockWidth = await widthOf(metadata)
    // The zoom transform scales the video's bounding box, so compare layout widths.
    const videoWidth = await video.evaluate(element => element.clientWidth)
    const widthHandle = player.locator('.fullscreenDockWidthHandle')
    const handleBox = await widthHandle.boundingBox()
    await scrollToBottom()
    await page.mouse.move(handleBox.x + 3, handleBox.y + handleBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(handleBox.x - 97, handleBox.y + handleBox.height / 2, { steps: 4 })
    await page.mouse.up()
    expect(Math.abs(await widthOf(metadata) - dockWidth - 100)).toBeLessThan(1)
    expect(Math.abs(await widthOf(chapters) - dockWidth - 100)).toBeLessThan(1)
    expect(Math.abs(videoWidth - await video.evaluate(element => element.clientWidth) - 100)).toBeLessThanOrEqual(1)
    await expectValidScrollbar()
    const savedWidth = await page.evaluate(() => window.$store.getters.getFullscreenDockWidth)
    // The saved width spans from the column edge to the player's end.
    const columnStart = (await widthHandle.boundingBox()).x
    const playerEnd = await player.evaluate(element => element.getBoundingClientRect().right)
    expect(Math.abs(savedWidth - (playerEnd - columnStart))).toBeLessThanOrEqual(1)
    await expect.poll(() => latestSettings(readDatastore(app.userDataDir, 'settings')).fullscreenDockWidth).toBe(savedWidth)
    await widthHandle.press('ArrowRight')
    await expect.poll(() => widthOf(metadata)).toBeLessThan(dockWidth + 99)
    await widthHandle.dblclick()
    await expect.poll(() => page.evaluate(() => window.$store.getters.getFullscreenDockWidth)).toBe(0)
    await expect.poll(() => widthOf(metadata)).toBeCloseTo(dockWidth, 1)
    await scrollToBottom()
    await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
    await watch.evaluate(component => component.proxy.$refs.player.closeChaptersOverlay())

    // Reverse in-flight movement, including a pending delayed close.
    await watch.evaluate(async component => {
      const player = component.proxy.$refs.player
      player.setDockedPanel('metadata', false)
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      player.setDockedPanel('metadata', true)
      await new Promise(resolve => requestAnimationFrame(resolve))
      player.setDockedPanel('metadata', false)
    })
    await expect(player).not.toHaveClass(/fullscreenDockLayoutOpen/)
    await expect.poll(() => video.evaluate(element => element.getAnimations().length)).toBe(0)
    expect(await video.evaluate(element => element.style.transform)).toBe(zoomTransform)

    await page.evaluate(async () => {
      await window.$store.dispatch('updateReducedMotion', 'on')
    })
    const reduced = await measureFullscreenDockToggle(watch, true)
    expect(reduced.animationKeyframes).toEqual([])
    expect(reduced.widths.length).toBe(2)
    await clickPlayerControl('.full-window-button')
    await expect(player).not.toHaveClass(/fullWindow/)
    await expect.poll(() => video.evaluate(element => element.getAnimations().length)).toBe(0)
  } finally {
    await watch.dispose()
  }
})
