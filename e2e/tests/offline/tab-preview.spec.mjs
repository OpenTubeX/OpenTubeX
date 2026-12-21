import { test, expect, sel } from '../../helpers/app.mjs'

const CAPTURE_CLASS = 'opentubex-tab-preview-capturing'
const CAPTURE_STYLE_ID = 'opentubex-tab-preview-capture-style'

/**
 * Hovers the given tab and resolves once its tooltip shows a captured preview.
 * @param {import('@playwright/test').Page} page
 * @param {number} index
 * @returns {Promise<string>} the preview data URL
 */
async function hoverTabForPreview(page, index) {
  await page.locator(sel.tabs).nth(index).hover()
  const preview = page.locator('.tabTooltip .tabTooltipPreview img:not(.retryImagePlaceholder)')
  await expect(preview).toBeVisible()
  await expect.poll(async () => (await preview.getAttribute('src'))?.startsWith('data:image/jpeg'))
    .toBe(true)
  return await preview.getAttribute('src')
}

test.describe('tab previews', () => {
  test('waits for an in-flight first capture before showing the next tooltip', async ({ page }) => {
    await page.evaluate(() => window.ftElectron.tabs.create({
      title: 'Next preview', makeActive: false, lazyLoad: true
    }))
    const tabs = page.locator(sel.tabs)
    await expect(tabs).toHaveCount(2)
    // The main process refreshes the presented tab's preview shortly after
    // startup. Run that capture now so it cannot start once the clock is paused
    // and stand in for the tooltip's capture.
    await expect.poll(() => page.evaluate(async () => {
      const { activeTabId, presentedTabId } = await window.ftElectron.tabs.getState()
      return activeTabId != null && presentedTabId === activeTabId
    })).toBe(true)
    await page.evaluate(async () => {
      const { activeTabId } = await window.ftElectron.tabs.getState()
      window.ftElectron.tabs.requestPreviewRefresh({ tabId: activeTabId, delayMs: 0 })
      await window.ftElectron.tabs.capturePreview(activeTabId)
    })
    await page.clock.install()
    await page.clock.pauseAt(new Date(Date.now() + 1000))
    await tabs.first().hover()
    await page.clock.runFor(80)
    // Capture mode is waiting for two renderer frames. Hold those frames while
    // moving the real pointer to the next anchor.
    await expect(page.locator('html')).toHaveClass(new RegExp(CAPTURE_CLASS))
    await tabs.nth(1).hover()
    await expect(page.locator('.tabTooltip')).toHaveCount(0)
    await page.clock.resume()
    await expect(page.locator('.tabTooltipTitle')).toHaveText('Next preview')
    await expect(page.locator('.tabTooltip')).toHaveCSS('visibility', 'visible')
    await expect(page.locator('html')).not.toHaveClass(new RegExp(CAPTURE_CLASS))
  })

  test('hides transient overlays while preserving interactive previews during capture', async ({ page }) => {
    await page.locator(sel.newTabButton).click()
    await expect(page.locator(sel.tabs)).toHaveCount(2)
    await hoverTabForPreview(page, 1)

    // The capture stylesheet is injected by the main process on the first
    // capture; applying its class reproduces what a capture sees.
    await expect(page.locator(`#${CAPTURE_STYLE_ID}`)).toHaveCount(1)
    const visibilities = await page.evaluate((captureClass) => {
      const transientOverlay = document.createElement('div')
      transientOverlay.dataset.tabPreviewOverlay = ''
      document.body.append(transientOverlay)
      document.documentElement.classList.add(captureClass)
      const visibilities = {
        transient: getComputedStyle(transientOverlay).visibility,
        interactive: Array.from(
          document.querySelectorAll('[data-tab-preview-preserve-visibility]'),
          element => getComputedStyle(element).visibility
        )
      }
      document.documentElement.classList.remove(captureClass)
      transientOverlay.remove()
      return visibilities
    }, CAPTURE_CLASS)

    expect(visibilities.transient).toBe('hidden')
    expect(visibilities.interactive.length).toBeGreaterThan(0)
    expect(visibilities.interactive.every(visibility => visibility === 'visible')).toBe(true)
  })

  test('does not save another tab as the preview of a tab switched away from and back to', async ({ app, page }) => {
    const nextTab = await page.evaluate(() => window.ftElectron.tabs.create({ route: '/history', makeActive: false }))
    await expect(page.locator(sel.tabs)).toHaveCount(2)
    const activeTabId = await page.locator(sel.activeTab).getAttribute('data-tab-id')
    // The renderer reports the startup tab as presented a frame after it shows,
    // which can be after the app is ready. Reports are held below, and the main
    // process only captures a tab it considers presented.
    await expect.poll(() => page.evaluate(async () => (await window.ftElectron.tabs.getState()).presentedTabId))
      .toBe(activeTabId)
    // Run the refresh that follows startup now, so the held capture below
    // cannot join one that started before the screenshot is replaced.
    await page.evaluate(async id => {
      window.ftElectron.tabs.requestPreviewRefresh({ tabId: id, delayMs: 0 })
      await window.ftElectron.tabs.capturePreview(id)
    }, activeTabId)

    // Stand in for a screenshot taken while the next tab showed with a solid
    // magenta one, returned once the first tab shows again. Hold the
    // renderer's reports of the shown tab, so the main process considers the
    // first tab presented throughout, as when the switches outpace them.
    await app.electronApp.evaluate(({ BrowserWindow, ipcMain, nativeImage }) => {
      const contents = BrowserWindow.getAllWindows()[0].webContents
      const capture = { started: false, release: null, original: contents.capturePage, heldReports: [] }
      globalThis.__heldPreviewCapture = capture
      contents.capturePage = async () => {
        capture.started = true
        await new Promise(resolve => { capture.release = resolve })
        const [width, height] = [800, 450]
        return nativeImage.createFromBitmap(Buffer.alloc(width * height * 4, Buffer.from([255, 0, 255, 255])), { width, height })
      }
      capture.listeners = ipcMain.listeners('tabs-presented')
      ipcMain.removeAllListeners('tabs-presented')
      ipcMain.on('tabs-presented', (...report) => capture.heldReports.push(report))
    })
    /** @param {string | null} dataUrl */
    const isOtherTabsScreenshot = dataUrl => page.evaluate(async dataUrl => {
      if (dataUrl == null) return false
      const image = new Image()
      image.src = dataUrl
      await image.decode()
      const canvas = new OffscreenCanvas(image.naturalWidth, image.naturalHeight)
      const context = canvas.getContext('2d')
      context.drawImage(image, 0, 0)
      const [red, green, blue] = context.getImageData(image.naturalWidth >> 1, image.naturalHeight >> 1, 1, 1).data
      return red > 200 && green < 60 && blue > 200
    }, dataUrl)
    try {
      await page.evaluate(id => { window.__heldPreview = window.ftElectron.tabs.capturePreview(id) }, activeTabId)
      await expect.poll(() => app.electronApp.evaluate(() => globalThis.__heldPreviewCapture.started)).toBe(true)
      for (const id of [nextTab.id, activeTabId]) {
        await page.evaluate(id => window.$store.dispatch('activateTab', id), id)
        await expect(page.locator(`.tabContent[data-tab-id="${id}"]`)).toHaveAttribute('aria-hidden', 'false')
      }
      await app.electronApp.evaluate(() => globalThis.__heldPreviewCapture.release())
      expect(await isOtherTabsScreenshot(await page.evaluate(() => window.__heldPreview))).toBe(false)
    } finally {
      await app.electronApp.evaluate(({ BrowserWindow, ipcMain }) => {
        const capture = globalThis.__heldPreviewCapture
        BrowserWindow.getAllWindows()[0].webContents.capturePage = capture.original
        capture.release?.()
        ipcMain.removeAllListeners('tabs-presented')
        for (const listener of capture.listeners) ipcMain.on('tabs-presented', listener)
        for (const report of capture.heldReports) for (const listener of capture.listeners) listener(...report)
        delete globalThis.__heldPreviewCapture
      })
    }
    const cachedPreview = await page.evaluate(async id => (await window.ftElectron.tabs.getCachedPreviews([id]))[id], activeTabId)
    expect(await isOtherTabsScreenshot(cachedPreview)).toBe(false)
  })

  test('keeps previews when re-enabled during an active transition', async ({ page }) => {
    await hoverTabForPreview(page, 0)
    const activeTabId = await page.locator(sel.activeTab).getAttribute('data-tab-id')

    await page.evaluate(async (tabId) => {
      const store = window.$store
      const capturePromise = window.ftElectron.tabs.capturePreview(tabId)
      window.ftElectron.tabs.setPreviewCapturePaused(true)
      await store.dispatch('updateShowTabPreviews', false)
      await capturePromise
    }, activeTabId)

    await expect.poll(async () => {
      const previews = await page.evaluate(
        tabId => window.ftElectron.tabs.getCachedPreviews([tabId]),
        activeTabId
      )
      return previews[activeTabId] ?? null
    }).toBe(null)

    await page.evaluate(async () => {
      const store = window.$store
      await store.dispatch('updateShowTabPreviews', true)
      await new Promise(resolve => requestAnimationFrame(resolve))
      window.ftElectron.tabs.setPreviewCapturePaused(false)
    })
    await expect.poll(async () => {
      const previews = await page.evaluate(
        tabId => window.ftElectron.tabs.getCachedPreviews([tabId]),
        activeTabId
      )
      return previews[activeTabId] ?? null
    }).toMatch(/^data:image\/jpeg;base64,/)
  })
})

test.describe('tab previews disabled', () => {
  test.use({ seed: { settings: { showTabPreviews: false } } })

  test('keeps a compact title tooltip and removes preview images', async ({ page }) => {
    await page.locator(sel.tabs).first().hover()

    const tooltip = page.locator('.tabTooltip')
    const title = tooltip.locator('.tabTooltipTitle')
    await expect(tooltip).toBeVisible()
    await expect(title).not.toBeEmpty()
    await expect(tooltip.locator('.tabTooltipPreview')).toHaveCount(0)

    const [tooltipBox, titleBox] = await Promise.all([
      tooltip.boundingBox(),
      title.boundingBox()
    ])
    expect(tooltipBox.width).toBeLessThanOrEqual(titleBox.width + 20)

    const activeTabId = await page.locator(sel.activeTab).getAttribute('data-tab-id')
    await expect.poll(() => page.evaluate(
      tabId => window.ftElectron.tabs.capturePreview(tabId),
      activeTabId
    )).toBe(null)

    await page.evaluate(async () => {
      for (let i = 0; i < 9; i++) {
        await window.ftElectron.tabs.create({
          makeActive: false,
          lazyLoad: true
        })
      }
    })
    await expect(page.locator(sel.tabs)).toHaveCount(10)
    await page.keyboard.down('Control')
    try {
      await page.keyboard.press('Tab')
      await expect(page.locator('.tabSwitcher.noPreviews')).toBeVisible()
      await expect(page.locator('.tabSwitcherPreview')).toHaveCount(0)

      const gridPositions = await page.locator('.tabSwitcherItem').evaluateAll((items) => ({
        rows: new Set(items.map(item => Math.round(item.getBoundingClientRect().top))).size,
        columns: new Set(items.map(item => Math.round(item.getBoundingClientRect().left))).size
      }))
      expect(gridPositions.rows).toBeGreaterThan(1)
      expect(gridPositions.columns).toBeGreaterThan(1)

      const verticalCenters = await page.locator('.tabSwitcherItem').first().evaluate((item) => {
        const center = element => {
          const bounds = element.getBoundingClientRect()
          return bounds.top + bounds.height / 2
        }
        return {
          item: center(item),
          icon: center(item.querySelector('.tabSwitcherTitle :is(.tabPageIcon, .tabAvatar)')),
          text: center(item.querySelector('.tabSwitcherTitleText'))
        }
      })
      expect(Math.abs(verticalCenters.icon - verticalCenters.item)).toBeLessThanOrEqual(1)
      expect(Math.abs(verticalCenters.text - verticalCenters.item)).toBeLessThanOrEqual(1)
    } finally {
      await page.keyboard.up('Control')
    }
  })

  for (const position of ['left']) {
    test(`shows the full title after moving from a shorter tab with the ${position} tab bar`, async ({ page }) => {
      await page.evaluate(async position => {
        window.$store.commit('setTabBarPosition', position)
        for (const title of ['Short', 'A considerably longer tab title that must wrap instead of being cut off']) {
          await window.ftElectron.tabs.create({ title, route: '/history', makeActive: false, lazyLoad: true })
        }
      }, position)
      const tabs = page.locator(sel.tabs)
      await expect(tabs).toHaveCount(3)
      const title = page.locator('.tabTooltip .tabTooltipTitle')

      await tabs.nth(1).hover()
      await expect(title).toHaveText('Short')
      await tabs.nth(2).hover()
      await expect(title).toHaveText(/must wrap/)
      await expect.poll(() => title.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
    })
  }
})
