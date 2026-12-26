import { test, expect, goTo, goToSettingsSection, setWindowSize, chooseSelectOption, expectOverlayScrollRange } from '../../helpers/app.mjs'

test.use({ seed: { settings: { currentLocale: 'en-US' } } })

/** @param {import('@playwright/test').Locator} appearance */
function densitySelect(appearance) {
  return appearance.locator('.select').filter({
    has: appearance.page().getByRole('combobox', { name: 'Spacing' })
  }).locator('.select-text')
}

for (const reveal of ['back', 'resize']) {
  test.describe(`hidden settings menu revealed by ${reveal}`, { tag: '@scale' }, () => {
    test('clamps the denser category menu when it becomes visible', async ({ app, page }) => {
      await setWindowSize(app, page, { width: 1500, height: 550 })
      const appearance = await goToSettingsSection(page, 'layout')
      const menu = page.locator('.settingsMenu')
      await menu.evaluate(element => { element.scrollTop = element.scrollHeight })
      await expect.poll(() => menu.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
      await setWindowSize(app, page, { width: 480 })
      await expect(menu).toBeHidden()
      await chooseSelectOption(densitySelect(appearance), 'compact')
      await expect.poll(() => page.evaluate(() => window.$store.getters.getUiDensity)).toBe('compact')
      if (reveal === 'back') {
        await page.locator('.settingsBackButton').click()
      } else {
        await setWindowSize(app, page, { width: 1500 })
      }
      await expect(menu).toBeVisible()
      await expectOverlayScrollRange(menu)
    })
  })
}

test.describe('UI density at 480px', { tag: '@scale' }, () => {
  test('preserves category navigation and valid scrollbars after compacting categories at the bottom', async ({ app, page }) => {
    await setWindowSize(app, page, { width: 480, height: 650 })
    // Slow the opening transition to exercise measurement during animation.
    await page.addStyleTag({ content: '.settingsWindow.settings-window-enter-active { transition-duration: 2s !important; }' })
    await goTo(page, 'settings')
    const menu = page.locator('.settingsMenu')
    await expect(menu).toBeVisible()
    await expect(page.locator('.settingsWindow')).toHaveCSS('transform', 'none')
    const category = menu.locator('.titleItem').first()
    const defaultHeight = await category.evaluate(element => element.getBoundingClientRect().height)
    await menu.evaluate(element => { element.scrollTop = element.scrollHeight })
    await expect.poll(() => menu.evaluate(element => element.scrollTop)).toBeGreaterThan(0)

    // The control lives on another view in compact layouts. Change the same
    // preference directly to exercise shortening the currently visible menu.
    await page.evaluate(() => window.$store.dispatch('updateUiDensity', 'compact'))
    await expect.poll(() => category.evaluate(element => element.getBoundingClientRect().height))
      .toBeLessThan(defaultHeight - 3)
    await expectOverlayScrollRange(menu)

    const appearance = await goToSettingsSection(page, 'layout')
    await chooseSelectOption(densitySelect(appearance), 'default')
    await page.locator('.settingsBackButton').click()
    await expect(menu).toBeVisible()
    await expect.poll(() => category.evaluate(element => element.getBoundingClientRect().height)).toBeCloseTo(defaultHeight, 0)
  })
})
