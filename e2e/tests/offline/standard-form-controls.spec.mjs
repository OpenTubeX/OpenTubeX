import { test, expect, expectOverlayScrollRange, goToSettingsSection, setWindowSize } from '../../helpers/app.mjs'
import { DBActions } from '../../../src/constants.js'

test.describe('standard form controls', () => {
  test.use({ seed: { settings: { useQuickPlaybackSpeedBar: true } } })

  test('edits playback speed numbers and names with shared fields at wide and narrow widths', { tag: '@scale' }, async ({ app, page }) => {
    await goToSettingsSection(page, 'playback')
    await page.getByRole('button', { name: 'Customize quick playback speed bar' }).click()
    const row = page.locator('.quickPlaybackSpeedEntry').first()
    const speed = row.getByRole('spinbutton', { name: 'Playback speed', exact: true })
    await expect(row.locator('[data-icon="gauge-high"]')).toBeVisible()
    await speed.fill('1.25')
    await speed.press('Tab')
    await expect(speed).toHaveValue('1.25')
    await speed.fill('1')
    await speed.press('Tab')
    for (const value of ['0', '', '1.001', '0.004']) {
      await speed.fill(value)
      await speed.press('Tab')
      await expect(speed).toHaveValue('1')
    }
    await speed.fill('1.25')
    await speed.press('Tab')

    // The step buttons replace the native spin buttons, which differ between browsers.
    const [stepDown, stepUp] = await row.locator('.numberStep').all()
    const savedSpeed = () => page.evaluate(() => JSON.parse(window.$store.getters.getQuickPlaybackSpeedBarOptions)[0].speed)
    await stepUp.click()
    await expect(speed).toHaveValue('1.26')
    await expect.poll(savedSpeed).toBe(1.26)
    await stepDown.click()
    await expect(speed).toHaveValue('1.25')
    await expect.poll(savedSpeed).toBe(1.25)

    await row.getByRole('button', { name: 'Edit Playback Speed Name' }).click()
    const name = row.getByRole('textbox', { name: 'Name', exact: true })
    await name.fill('Comfortable')
    await name.press('Tab')
    await expect(name).toHaveValue('Comfortable')
    for (const width of [1100, 375, 812]) {
      await setWindowSize(app, page, { width, height: width === 812 ? 500 : width === 1100 ? 880 : 900 })
      await row.scrollIntoViewIfNeeded()
      await expect(speed).toBeInViewport()
      expect(await row.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    }
    await row.getByRole('button', { name: 'Use automatic playback speed name' }).click()
    await expect(row.locator('.quickPlaybackSpeedName')).toContainText('1.25')

    await row.getByRole('button', { name: 'Move 1.25x down' }).click()
    await expect(page.locator('.quickPlaybackSpeedName').nth(1)).toHaveText('1.25x')
    await expect.poll(() => page.evaluate(() => JSON.parse(window.$store.getters.getQuickPlaybackSpeedBarOptions)[1].speed)).toBe(1.25)

    // A row leaves the document for a moment to move up, which must not take the focus from its button.
    const moveUp = position => page.locator('.quickPlaybackSpeedEntry').nth(position).getByRole('button', { name: /^Move .* up$/ })
    await moveUp(2).focus()
    for (const position of [1, 0]) {
      await page.keyboard.press('Enter')
      await expect(moveUp(position)).toBeFocused()
    }
  })

  test('keeps a playback speed edit while its save is still pending', async ({ app, page }) => {
    await app.electronApp.evaluate(({ ipcMain }, upsert) => {
      const original = ipcMain._invokeHandlers.get('db-settings')
      let held = false
      ipcMain.removeHandler('db-settings')
      ipcMain.handle('db-settings', async (event, request) => {
        if (!held && request.action === upsert && request.data._id === 'quickPlaybackSpeedBarOptions') {
          held = true
          await new Promise(resolve => { globalThis.releaseQuickPlaybackSpeedWrite = resolve })
        }
        return original(event, request)
      })
    }, DBActions.GENERAL.UPSERT)
    await goToSettingsSection(page, 'playback')
    await page.getByRole('button', { name: 'Customize quick playback speed bar' }).click()
    const row = page.locator('.quickPlaybackSpeedEntry').first()
    const speed = row.getByRole('spinbutton', { name: 'Playback speed', exact: true })
    await speed.fill('1.25')
    await speed.press('Tab')
    await expect.poll(() => app.electronApp.evaluate(() => typeof globalThis.releaseQuickPlaybackSpeedWrite)).toBe('function')

    await row.getByRole('button', { name: 'Edit Playback Speed Name' }).click()
    await row.getByRole('textbox', { name: 'Name', exact: true }).fill('Comfortable')
    await app.electronApp.evaluate(() => globalThis.releaseQuickPlaybackSpeedWrite())
    await expect(speed).toHaveValue('1.25')
    await expect.poll(() => page.evaluate(() => (
      JSON.parse(window.$store.getters.getQuickPlaybackSpeedBarOptions)[0]
    ))).toMatchObject({ speed: 1.25, name: 'Comfortable' })
  })

  test('keeps the playback speed list scroll range valid when it gets shorter', { tag: '@scale' }, async ({ app, page }) => {
    // More speeds than the defaults, so resetting shortens the list too
    const options = JSON.stringify([0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5].map(speed => ({ speed, name: '' })))
    await setWindowSize(app, page, { width: 900, height: 560 })
    await page.evaluate(value => window.$store.dispatch('updateQuickPlaybackSpeedBarOptions', value), options)
    await goToSettingsSection(page, 'playback')
    await page.getByRole('button', { name: 'Customize quick playback speed bar' }).click()
    const scroller = page.locator('.quickPlaybackSpeedScroll')
    const entries = scroller.locator('.quickPlaybackSpeedEntry')
    await expect(entries).toHaveCount(12)
    const scrollToEnd = () => scroller.evaluate(element => { element.scrollTop = element.scrollHeight })

    await scrollToEnd()
    await entries.last().getByRole('button', { name: 'Delete' }).click()
    await expect(entries).toHaveCount(11)
    await expectOverlayScrollRange(scroller)

    await scrollToEnd()
    await page.getByRole('button', { name: 'Reset to defaults' }).click()
    await expect.poll(() => entries.count()).toBeLessThan(11)
    await expectOverlayScrollRange(scroller)

    await page.evaluate(value => window.$store.dispatch('updateQuickPlaybackSpeedBarOptions', value), options)
    await expect(entries).toHaveCount(12)
    await scrollToEnd()
    await setWindowSize(app, page, { width: 1000, height: 760 })
    await expectOverlayScrollRange(scroller)
  })
})
