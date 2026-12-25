import { test, expect, goToSettingsSection, sel, setWindowSize } from '../../helpers/app.mjs'

test.describe('outlined selects in openTubeXDark', () => {
  test.use({ seed: { settings: { currentLocale: 'en-US', baseTheme: 'openTubeXDark', rememberHistory: true, enableWatchStats: true } } })

  test('select menus fit their full option labels without a selection gutter', { tag: '@scale' }, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    for (const [category, name] of [['general-tabs', 'Tab layout'], ['general-language', /App language/]]) {
      const section = await goToSettingsSection(page, category)
      const select = section.getByRole('combobox', { name, exact: true })
      await select.click()
      const menu = page.getByRole('listbox')
      for (const direction of ['ltr', 'rtl']) {
        await page.evaluate(value => { document.body.dir = value }, direction)
        const clipping = await menu.getByRole('option').evaluateAll(options => options.map(option => {
          const range = document.createRange()
          range.selectNodeContents(option.querySelector('.optionName'))
          const text = range.getBoundingClientRect()
          const row = option.getBoundingClientRect()
          const style = getComputedStyle(option)
          return {
            label: option.innerText,
            missingSpace: Math.max(row.left + parseFloat(style.paddingLeft) - text.left,
              text.right - row.right + parseFloat(style.paddingRight))
          }
        }))
        for (const { label, missingSpace } of clipping) {
          expect(missingSpace, `${direction}: ${label} fits inside its option`).toBeLessThanOrEqual(0.01)
        }
        // In the other direction, the locale's name keeps its own (`dir="auto"`), but stays clear of the arrow.
        expect(await select.evaluate(button => {
          const range = document.createRange()
          range.selectNodeContents(button.querySelector('.selectedValue'))
          const text = range.getBoundingClientRect()
          const arrow = button.parentElement.querySelector('.iconSelect').getBoundingClientRect()
          return text.right > arrow.left && text.left < arrow.right
        }), `${direction}: the selected value overlaps the arrow`).toBe(false)
      }
      await select.press('Escape')
    }
  })
})

test.describe('modal control regressions', () => {
  test.use({ seed: { settings: { currentLocale: 'en-US', baseTheme: 'openTubeXDark' } } })

  test('organizer combines group appearance controls', { tag: '@scale' }, async ({ app, page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.locator(sel.tabOrganizerButton).click()
    const organizer = page.getByRole('dialog', { name: 'Tab Organizer' })
    await organizer.getByRole('button', { name: 'Create Group', exact: true }).click()
    const form = page.getByRole('dialog', { name: 'Create Group', exact: true })
    const input = form.getByRole('textbox', { name: 'Group name', exact: true })
    const create = form.getByRole('button', { name: 'Create Group', exact: true })
    await input.fill('Appearance')
    await create.click()
    const group = organizer.locator('.tabGroup').filter({ hasText: 'Appearance' })
    const trigger = group.locator('.groupIconButton')
    await trigger.click()
    const colors = group.locator('.groupColorPicker')
    await expect(colors).toBeVisible({ timeout: 1000 })
    const icons = group.locator('.groupIconPicker')
    await colors.getByRole('option', { name: 'Blue', exact: true }).click()
    await expect(icons).toBeVisible()
    await expect(trigger).toHaveCSS('color', await colors.getByRole('option', { name: 'Blue', exact: true }).locator('.groupColor').evaluate(element => getComputedStyle(element).backgroundColor))
    await icons.getByRole('button', { name: 'Research', exact: true }).click()
    await expect(trigger.locator('[data-icon="flask"]')).toBeVisible()
    await expect(icons).toBeVisible({ timeout: 1000 })
    await page.keyboard.press('Escape')
    await expect(icons).toBeHidden()
    await expect(organizer).toBeVisible()
    await expect(trigger).toBeFocused()
    for (const width of [400, 360]) {
      await setWindowSize(app, page, { width, height: width + 450 })
      for (const direction of ['ltr', 'rtl']) {
        await page.evaluate(value => { document.body.dir = value }, direction)
        await trigger.click()
        const pickerBox = await group.locator('.groupAppearancePicker').boundingBox()
        const viewport = await page.evaluate(() => innerWidth)
        expect(pickerBox.x).toBeGreaterThanOrEqual(0)
        expect(pickerBox.x + pickerBox.width).toBeLessThanOrEqual(viewport)
        await organizer.getByRole('searchbox', { name: 'Search tabs', exact: true }).focus()
        await expect(icons).toBeHidden()
      }
    }
  })

  test('group Unload All is disabled for the sole open tab', async ({ page }) => {
    await page.evaluate(async () => {
      const state = await window.ftElectron.tabs.getState()
      const group = await window.ftElectron.tabs.createGroup({ name: 'Only tab' })
      await window.ftElectron.tabs.setGroup(state.tabs.map(tab => tab.id), group.id)
    })
    await page.locator(sel.tabOrganizerButton).click()
    const group = page.locator('.tabGroup').filter({ hasText: 'Only tab' })
    const unload = group.getByRole('button', { name: 'Unload All' })
    await expect(unload).toBeDisabled({ timeout: 1000 })
    const extraId = await page.evaluate(async () => (await window.ftElectron.tabs.create({ route: '/history', makeActive: false, lazyLoad: true })).id)
    await expect(unload).toBeEnabled()
    await page.evaluate(id => window.ftElectron.tabs.close(id), extraId)
    await expect(unload).toBeDisabled()
  })
})

test.describe('Material switches', () => {
  test.use({ seed: { settings: { rememberHistory: false, saveVideoHistoryWithLastViewedPlaylist: false } } })

  test('toggle from the keyboard, reveal dependent settings and keep a 48px touch target on phones', async ({ app, page }) => {
    const section = await goToSettingsSection(page, 'privacy')
    const control = section.locator('[data-setting-key="rememberHistory"]')
    const input = control.locator('input')
    const dependent = section.locator('[data-setting-key="saveVideoHistoryWithLastViewedPlaylist"] input')
    await expect(input).not.toBeChecked()
    // Settings that depend on watch history only show while it is on.
    await expect(dependent).toBeHidden()

    await input.focus()
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Tab')
    await expect(input).toBeFocused()
    await input.press('Space')
    await expect(input).toBeChecked()
    await expect(dependent).toBeEnabled()
    await input.press('Space')
    await expect(input).not.toBeChecked()
    await expect(dependent).toBeHidden()

    await setWindowSize(app, page, { width: 375, height: 812 })
    await expect.poll(() => control.locator('.switch-label').evaluate(element => element.getBoundingClientRect().height))
      .toBeGreaterThanOrEqual(48)
  })
})
