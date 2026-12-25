import { chooseSelectOption, test, expect, goToSettingsSection, setWindowSize, updateInputWithoutScrolling, expectOverlayScrollRange } from '../../helpers/app.mjs'

test.describe('screenshot settings', { tag: '@scale' }, () => {
  test.use({ seed: { settings: { enableScreenshot: true, screenshotMode: 'prompt_folder' } } })

  test('clamps the bottom offset and updates the scrollbar when screenshot settings shorten', async ({ app, page }) => {
    await setWindowSize(app, page, { width: 375, height: 850 })
    await goToSettingsSection(page, 'player-viewing')
    const content = page.locator('.settingsContent')
    const update = values => page.evaluate(async values => {
      const store = window.$store
      for (const [action, value] of Object.entries(values)) await store.dispatch(action, value)
    }, values)
    const scrollToBottom = async () => {
      await content.evaluate(element => { element.scrollTop = element.scrollHeight })
      await expect.poll(() => content.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
    }
    for (const values of [
      { updateScreenshotMode: 'prompt_folder' },
      { updateScreenshotMode: 'clipboard' },
      { updateEnableScreenshot: false },
    ]) {
      await update({ updateEnableScreenshot: true, updateScreenshotMode: 'default_folder' })
      await expect(content.locator('.screenshotFolderRow')).toBeVisible()
      await scrollToBottom()
      const previousHeight = await content.locator(':scope > .section').evaluate(element => element.getBoundingClientRect().height)
      await update(values)
      await expect.poll(() => content.locator(':scope > .section').evaluate(element => element.getBoundingClientRect().height)).toBeLessThan(previousHeight)
      await expectOverlayScrollRange(content)
    }
    await update({ updateEnableScreenshot: true, updateScreenshotMode: 'default_folder' })
    await expect(content.locator('.screenshotFolderRow')).toBeVisible()
    await scrollToBottom()
    await setWindowSize(app, page, { width: 850, height: 900 })
    await expectOverlayScrollRange(content)
    await scrollToBottom()
    await updateInputWithoutScrolling(page.getByLabel('Search settings'), 'Screenshot')
    await expect(content.locator('.settingsSearchResults')).toBeVisible()
    await expectOverlayScrollRange(content)
  })

  test('keeps screenshot controls inside the settings viewport on narrow screens', async ({ app, page }) => {
    await setWindowSize(app, page, { width: 375, height: 850 })
    await goToSettingsSection(page, 'player-viewing')
    const content = page.locator('.settingsContent')
    const mode = content.locator('.select').filter({ hasText: 'Screenshot mode' }).locator('select')
    for (const value of ['prompt_folder', 'default_folder', 'clipboard', 'prompt_folder']) {
      await chooseSelectOption(mode, value)
      await expect.poll(() => content.evaluate(element => {
        const viewport = element.querySelector('[data-overlayscrollbars-viewport]') ?? element
        return viewport.scrollWidth - viewport.clientWidth
      })).toBeLessThanOrEqual(1)
      await expect(content.locator('.os-scrollbar-horizontal')).toHaveClass(/os-scrollbar-unusable/)
    }
    await setWindowSize(app, page, { width: 850, height: 375 })
    await expect.poll(() => content.evaluate(element => {
      const viewport = element.querySelector('[data-overlayscrollbars-viewport]') ?? element
      return viewport.scrollWidth - viewport.clientWidth
    })).toBeLessThanOrEqual(1)
  })
})
