import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expect } from '@playwright/test'
import { goToSettingsSection, openThemeGallery } from '../../e2e/helpers/app.mjs'
import { connectAndroidApp } from '../helpers/android-webview.mjs'

test('Android fixed Material variants use the selectable accent with readable text', {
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
      document.querySelector('.tutorialOverlay')?.remove()
    })
    if (await page.locator('.settingsWindow').isVisible()) {
      while (!await page.locator('.settingsMenu').isVisible()) await page.locator('.settingsBackButton').click()
    }
    await goToSettingsSection(page, 'theme')
    const gallery = page.locator('.themeGallery')
    const section = gallery.getByRole('group', { name: 'Material accent color' })
    for (const [theme, label] of [['materialLight', 'Material Light'], ['materialDark', 'Material Dark'], ['materialBlack', 'Material Black']]) {
      await openThemeGallery(page)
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
      const roles = await page.evaluate(() => {
        const probe = document.createElement('span')
        document.body.append(probe)
        const rgb = color => color.match(/[\d.]+/g).slice(0, 3).map(Number)
        const read = property => {
          probe.style.color = `var(--${property})`
          return rgb(getComputedStyle(probe).color)
        }
        const colors = Object.fromEntries(['bg-color', 'card-bg-color', 'primary-text-color', 'secondary-text-color', 'accent-color', 'border-color', 'primary-color', 'text-with-main-color'].map(property => [property, read(property)]))
        probe.remove()
        return colors
      })
      const contrast = (first, second) => {
        const luminance = rgb => rgb.map(value => value / 255).map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
          .reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i], 0)
        const [low, high] = [luminance(first), luminance(second)].sort((a, b) => a - b)
        return (high + 0.05) / (low + 0.05)
      }
      for (const bg of ['bg-color', 'card-bg-color']) {
        for (const fg of ['primary-text-color', 'secondary-text-color', 'accent-color']) assert.ok(contrast(roles[fg], roles[bg]) >= 4.5, `${theme}: ${fg} on ${bg}`)
        assert.ok(contrast(roles['border-color'], roles[bg]) >= 3, `${theme}: control boundary`)
      }
      assert.ok(contrast(roles['text-with-main-color'], roles['primary-color']) >= 4.5)
      if (theme === 'materialBlack') assert.deepEqual(roles['bg-color'], [0, 0, 0])
      // The search field is hidden while the gallery subpage is open.
      await page.locator('.settingsBackButton').click()
      await expect(gallery).toBeHidden()
      const search = await page.locator('.settingsSearch input').evaluate(el => {
        const rgba = color => color.match(/[\d.]+/g).map(Number)
          .map((value, i) => color.startsWith('color(srgb ') && i < 3 ? value * 255 : value)
        const ancestors = []
        for (let parent = el; parent; parent = parent.parentElement) ancestors.unshift(parent)
        const background = ancestors.reduce((bg, parent) => {
          const channels = rgba(getComputedStyle(parent).backgroundColor)
          return channels.slice(0, 3).map((c, i) => c * (channels[3] ?? 1) + bg[i] * (1 - (channels[3] ?? 1)))
        }, [255, 255, 255])
        return { foreground: rgba(getComputedStyle(el, '::placeholder').color).slice(0, 3), background }
      })
      assert.ok(contrast(search.foreground, search.background) >= 4.5, `${theme}: search placeholder`)
      const background = await page.locator('body').evaluate(el => getComputedStyle(el).backgroundColor)
      for (const colorScheme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme })
        await expect(page.locator('body')).toHaveCSS('background-color', background)
      }
    }
    await openThemeGallery(page)
    await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$store.dispatch('updateBaseTheme', 'dynamic'))
    await expect(section.getByRole('button', { name: 'Material accent color' })).toHaveCount(0)
  } finally {
    await page.emulateMedia({ colorScheme: null })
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
