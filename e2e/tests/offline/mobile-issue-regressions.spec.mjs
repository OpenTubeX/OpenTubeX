import { test, expect, goToSettingsSection, setWindowSize } from '../../helpers/app.mjs'
import { sendTouch } from '../../helpers/touch.mjs'

test.use({ seed: { settings: { thumbnailSize: 100, fetchSubscriptionsAutomatically: false } } })

test('touch sliders allow scrolling without changing settings', { tag: '@scale' }, async ({ app, page }) => {
  await setWindowSize(app, page, { width: 480, height: 850 })
  await goToSettingsSection(page, 'content-appearance')
  const slider = page.getByRole('slider', { name: /^Thumbnail size:/ })
  async function centerSlider() {
    // The tab's animation or the scroll of the gesture before can still move the slider, so wait until it rests.
    // While it moves, the trial click can scroll it to the top of the page, so center it afterward.
    await slider.click({ trial: true })
    await slider.evaluate(element => element.scrollIntoView({ block: 'center' }))
  }
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true })
  async function gesture(dx, dy) {
    await centerSlider()
    const bounds = await slider.boundingBox()
    const x = bounds.x + bounds.width * 0.2
    const y = bounds.y + bounds.height / 2
    await sendTouch(cdp, 'touchStart', { x, y })
    for (let i = 1; i <= 10; i++) {
      await sendTouch(cdp, 'touchMove', { x: x + dx * i / 10, y: y + dy * i / 10 })
    }
    await sendTouch(cdp, 'touchEnd')
  }
  const viewport = page.locator('.settingsContent')
  await centerSlider()
  const before = await viewport.evaluate(element => element.scrollTop)
  // The slider sits near the end of the page, so scroll back towards the top.
  await gesture(4, 120)
  await expect(slider).toHaveValue('100')
  await expect.poll(() => viewport.evaluate(element => element.scrollTop)).toBeLessThan(before)
  await gesture(35, 0)
  await expect(slider).not.toHaveValue('100')
  // A tap remains an alternative to dragging, and keyboard input still works.
  await gesture(0, 0)
  await expect(slider).toHaveValue('70')
  await slider.press('ArrowRight')
  await expect(slider).toHaveValue('80')
})

test('header sync indicator follows active sync stages, opens sync settings, and disappears on completion', async ({ page }) => {
  const indicator = page.locator('.topNav .syncIndicator')
  await expect(indicator).toHaveCount(0)
  await page.evaluate(() => {
    const store = window.$store
    store.commit('setSyncServerStatus', 'syncing')
    store.commit('setSyncServerProgress', { stage: 'subscriptions' })
  })
  await expect(indicator).toHaveAttribute('type', 'button')
  await expect(indicator).toHaveAccessibleName('Sync: Syncing subscriptions…')
  await page.evaluate(() => window.$store.commit('setSyncServerProgress', { stage: 'history' }))
  await expect(indicator).toHaveAccessibleName('Sync: Syncing watch history…')
  const focusSettings = await goToSettingsSection(page, 'focus')
  const hideIndicator = focusSettings.getByRole('checkbox', { name: 'Hide header sync indicator' })
  await expect(hideIndicator).not.toBeChecked()
  await hideIndicator.click()
  await expect(hideIndicator).toBeChecked()
  await expect(indicator).toHaveCount(0)
  await hideIndicator.click()
  await expect(hideIndicator).not.toBeChecked()
  await expect(indicator).toHaveAccessibleName('Sync: Syncing watch history…')
  await indicator.focus()
  await indicator.press('Enter')
  await expect(page.locator('.settingsWindow')).toBeVisible()
  await expect(page.locator('.settingsContent > [data-section="sync"]')).toBeVisible()
  await page.evaluate(() => window.$store.commit('setSyncServerStatus', 'idle'))
  await expect(indicator).toHaveCount(0)
})

test.describe('translated download actions', () => {
  test.use({ seed: { settings: { currentLocale: 'de-DE', fetchSubscriptionsAutomatically: false } } })

  test('downloads modal keeps long Clear labels within mobile widths', { tag: '@scale' }, async ({ app, page }) => {
    await setWindowSize(app, page, { width: 375, height: 850 })
    await page.evaluate(async () => {
      const store = window.$store
      store.commit('upsertYtDlpDownload', {
        id: 999,
        title: 'Canceled download',
        mode: 'video',
        status: 'cancelled',
        destinations: [],
        files: []
      })
      await store.dispatch('showSettingsWindow', 'downloads')
    })
    const label = 'Fehlgeschlagene, abgebrochene, übersprungene und fehlende Einträge entfernen'
    const clear = page.locator('.downloadHeaderActions button').filter({ hasText: label })
    const menuButton = page.locator('.downloadHeaderActions').getByRole('button', { name: 'Weitere Optionen' })
    // Measure the label itself: the decorative ripple extends beyond the button.
    const labelFits = (element, containerSelector) => {
      const bounds = element.getBoundingClientRect()
      const container = element.closest(containerSelector).getBoundingClientRect()
      const isLabel = node => node.nodeType === Node.TEXT_NODE && node.textContent.trim()
      const text = [...element.childNodes].find(isLabel) ??
        [...element.querySelectorAll('*')].flatMap(node => [...node.childNodes]).find(isLabel)
      const range = document.createRange()
      range.selectNodeContents(text)
      return bounds.left >= container.left - 1 && bounds.right <= container.right + 1 &&
        [...range.getClientRects()].every(rect => rect.left >= bounds.left && rect.right <= bounds.right &&
          rect.top >= bounds.top && rect.bottom <= bounds.bottom)
    }
    for (const width of [375, 480, 850]) {
      if (width !== 375) await setWindowSize(app, page, { width, height: width === 480 ? 851 : 850 })
      await expect.poll(() => page.locator('.settingsDownloadsPage').evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1)
      // Pages up to 600px wide move the bulk actions into a menu. Whether a
      // window width crosses that depends on the UI scale.
      await expect(clear.or(menuButton).filter({ visible: true })).toHaveCount(1)
      if (await clear.isVisible()) {
        await expect.poll(() => clear.evaluate(labelFits, '.downloadsPage')).toBe(true)
        continue
      }
      await expect.poll(() => menuButton.evaluate(element => {
        const bounds = element.getBoundingClientRect()
        const container = element.closest('.downloadsPage').getBoundingClientRect()
        return bounds.left >= container.left - 1 && bounds.right <= container.right + 1
      })).toBe(true)
      await menuButton.click()
      const item = page.getByRole('menuitem', { name: label })
      await expect.poll(() => item.evaluate(labelFits, 'body')).toBe(true)
      await page.keyboard.press('Escape')
      await expect(item).toBeHidden()
    }
  })
})
