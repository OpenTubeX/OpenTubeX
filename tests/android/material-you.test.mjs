import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from '@playwright/test'
import { goToSettingsSection, openThemeGallery } from '../../e2e/helpers/app.mjs'
import { connectAndroidApp } from '../helpers/android-webview.mjs'

test('Android fixed Material variants use the selectable accent', {
  skip: !process.env.ANDROID_CDP_URL,
}, async () => {
  const { browser, page } = await connectAndroidApp()
  await page.locator('.profileTrigger').waitFor()
  const settingsWereOpen = await page.locator('.settingsWindow').isVisible()
  const saved = await page.evaluate(() => {
    const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
    return { baseTheme: store.getters.getBaseTheme, currentLocale: store.getters.getCurrentLocale, materialSeedColor: store.getters.getMaterialSeedColor }
  })
  try {
    await page.evaluate(async () => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      await store.dispatch('updateCurrentLocale', 'en-US')
    })
    if (await page.locator('.settingsWindow').isVisible()) {
      while (!await page.locator('.settingsMenu').isVisible()) await page.locator('.settingsBackButton').click()
    }
    await goToSettingsSection(page, 'theme')
    const gallery = page.locator('.themeGallery')
    const section = gallery.getByRole('group', { name: 'Material accent color' })
    await openThemeGallery(page)
    for (const [theme, label] of [['materialLight', 'Material Light'], ['materialDark', 'Material Dark'], ['materialBlack', 'Material Black']]) {
      await page.evaluate(theme => document.querySelector('#app').__vue_app__.config.globalProperties.$store.dispatch('updateBaseTheme', theme), theme)
      await expect(gallery.getByRole('radio', { name: label, exact: true })).toBeChecked()
      await expect(section.getByRole('button', { name: 'Material accent color' })).toBeVisible()
      await expect(page.locator('body')).toHaveClass(/dynamicColors/)
      // The colors apply as their reveal starts.
      const revealed = () => expect(page.locator('html')).not.toHaveClass(/themeRevealActive/)
      const primaryFor = async seed => {
        await page.evaluate(seed => document.querySelector('#app').__vue_app__.config.globalProperties.$store.dispatch('updateMaterialSeedColor', seed), seed)
        await revealed()
        return page.evaluate(() => getComputedStyle(document.body).getPropertyValue('--primary-color').trim())
      }
      const seeded = [await primaryFor('#006a6a'), await primaryFor('#b3261e')]
      assert.notEqual(seeded[0], seeded[1], `${theme}: accent follows the seed`)
      const wallpaper = section.getByRole('button', { name: 'Wallpaper colors' })
      await wallpaper.click()
      await expect(wallpaper).toHaveAttribute('aria-pressed', 'true')
      await revealed()
      const systemPrimary = await page.evaluate(() => getComputedStyle(document.body).getPropertyValue('--md-sys-color-primary').trim())
      assert.equal(await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$store.getters.getMaterialSeedColor), 'system')
      // The swatch previews the light scheme.
      if (theme === 'materialLight') assert.equal(systemPrimary, await wallpaper.evaluate(el => el.style.getPropertyValue('--swatch-primary')))
      if (theme === 'materialBlack') await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(0, 0, 0)')
    }
    await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$store.dispatch('updateBaseTheme', 'dynamic'))
    await expect(section.getByRole('button', { name: 'Material accent color' })).toHaveCount(0)
  } finally {
    await page.evaluate(async saved => {
      const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
      for (const [key, value] of Object.entries(saved)) await store.dispatch(`update${key[0].toUpperCase()}${key.slice(1)}`, value)
    }, saved)
    // Settings reopens on the last subpage, so leave the gallery.
    if (await page.locator('.themeGallery').isVisible()) await page.locator('.settingsBackButton').click()
    if (!settingsWereOpen && await page.locator('.settingsWindow').isVisible()) {
      await page.locator('.settingsCloseButton').click()
      await expect(page.locator('.settingsWindow')).toBeHidden()
    }
    await browser.close()
  }
})
