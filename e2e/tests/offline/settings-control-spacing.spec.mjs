import { test, expect, goToSettingsSection } from '../../helpers/app.mjs'
import { captureAppFramebuffer } from '../../helpers/screenshots.mjs'

async function resize(app, page, width, uiScale) {
  await app.electronApp.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setBounds({ width, height: 1000 }), width)
  await expect.poll(() => page.evaluate(({ width, uiScale }) => Math.abs(window.innerWidth - width * 100 / uiScale), { width, uiScale })).toBeLessThanOrEqual(1)
  // Let ResizeObserver switch the settings layout before selecting a category.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
}

async function openCategory(page, category) {
  const menuSection = category === 'channel' ? 'playback' : category
  if (await page.locator('.settingsWindow').isVisible() && !await page.locator(`.settingsMenu [data-section="${menuSection}"]`).isVisible()) {
    await page.locator('.settingsBackButton').click()
  }
  return goToSettingsSection(page, category)
}

async function expectReadableRows(app, page, testInfo, uiScale, category, widths) {
  const locale = 'de-DE'
  const section = await goToSettingsSection(page, category)
  const content = page.locator('.settingsContent')
  await page.evaluate(locale => window.$store.dispatch('updateCurrentLocale', locale), locale)
  for (const width of widths) {
    await content.evaluate(element => { element.scrollTop = element.scrollHeight })
    // Keep a 480 CSS px viewport so the forced 450px content still fits at 125%.
    await resize(app, page, width === 450 ? Math.round(480 * uiScale / 100) : 1600, uiScale)
    await content.evaluate((element, width) => { element.style.inlineSize = `${width}px` }, width)
    for (const highlight of [false, true]) {
      await page.evaluate(value => window.$store.dispatch('updateHighlightChangedSettings', value), highlight)
      for (const direction of ['ltr', 'rtl']) {
        await page.evaluate(value => { document.body.dir = value }, direction)
        const rows = await section.locator('.settingsRow').evaluateAll(elements => elements.map(row => {
          const bounds = row.getBoundingClientRect()
          const title = row.querySelector('.settingsRowTitle')
          const element = row.querySelector('.settingsRowControl > *')
          // A slider's padding, or the marker gutter, extends past its track.
          const style = element && getComputedStyle(element)
          const inset = element?.matches('.pure-material-slider')
            ? { start: parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth), end: parseFloat(style.paddingRight) }
            : { start: 0, end: 0 }
          const rect = element?.getBoundingClientRect()
          const control = rect && { top: rect.top, left: rect.left + inset.start, right: rect.right - inset.end }
          const text = row.querySelector('.settingsRowText').getBoundingClientRect()
          return {
            title: title.textContent.trim(),
            clipped: title.scrollWidth - title.clientWidth,
            outsideRow: control ? Math.max(bounds.left - control.left, control.right - bounds.right) : 0,
            // Beside the text, a control must not cover it; below it, it starts after the text.
            overlap: control && control.top < text.bottom - 1
              ? Math.max(0, Math.min(text.right, control.right) - Math.max(text.left, control.left))
              : 0
          }
        }))
        for (const row of rows) {
          expect.soft(row.clipped, `${category} ${width}px ${row.title}`).toBeLessThanOrEqual(1)
          expect.soft(row.outsideRow, `${category} ${width}px ${direction} ${row.title} control`).toBeLessThanOrEqual(1)
          expect.soft(row.overlap, `${category} ${width}px ${direction} ${row.title} overlap`).toBeLessThanOrEqual(1)
        }
      }
    }
    await page.evaluate(() => { document.body.dir = 'ltr' })
    expect(await content.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1)
    await expect.poll(() => content.evaluate(element => {
      const section = element.querySelector(':scope > .section:not([style*="display: none"])')
      const maximum = Math.max(0, section.offsetTop + section.offsetHeight + Number.parseFloat(getComputedStyle(element).paddingBottom) - element.clientHeight)
      const scrollbar = element.querySelector('.os-scrollbar-vertical')
      if (maximum <= 1) return element.scrollTop <= 1 && scrollbar.classList.contains('os-scrollbar-unusable')
      const track = scrollbar.querySelector('.os-scrollbar-track').getBoundingClientRect()
      const thumb = scrollbar.querySelector('.os-scrollbar-handle').getBoundingClientRect()
      return element.scrollTop <= maximum + 1 && Math.abs(thumb.height / track.height - element.clientHeight / element.scrollHeight) < 0.02
    })).toBe(true)
    if (uiScale === 100 && width === widths[0]) {
      await section.locator('.settingsRow').first().scrollIntoViewIfNeeded()
      await captureAppFramebuffer(app, testInfo, `${category}-readable-rows-${locale}`)
    }
  }
}

test.describe('settings control spacing', { tag: '@scale' }, () => {
  test.use({
    seed: {
      settings: {
        currentLocale: 'en-US',
        baseTheme: 'openTubeXDark',
        useSponsorBlock: true,
        sponsorBlockEnableSubmission: true,
        bounds: { x: 0, y: 0, width: 1600, height: 1000, maximized: false }
      }
    }
  })

  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.evaluate(() => localStorage.setItem('opentubex-settings-window-bounds', JSON.stringify({ x: 40, y: 40, width: 1400, height: 900 })))
  })

  test('General rows keep long de-DE titles readable beside their controls', async ({ app, page, uiScale }, testInfo) => {
    await expectReadableRows(app, page, testInfo, uiScale, 'general', [1000, 800, 561, 560, 450, 1000])
  })

  test('channel settings searches span their subpage content at every width', async ({ app, page, uiScale }, testInfo) => {
    await page.evaluate(() => {
      const settings = window.$store.state.settings
      settings.channelPlaybackSpeeds = JSON.stringify(Object.fromEntries(Array.from({ length: 8 }, (_, index) => [`UC${String(index).padStart(22, '0')}`, 1.25])))
    })
    for (const [category, name, selector] of [
      ['subscriptions', 'Subscription settings', '.channelSettingsHeader .ft-input-component'],
      ['channel', /Manage saved channels/, '.settingsSubpageContent .channelSearch']
    ]) {
      await resize(app, page, 1600, uiScale)
      const section = await openCategory(page, category)
      await section.getByRole('button', { name, exact: typeof name === 'string' }).click()
      const field = page.locator(selector)
      await expect(field).toBeVisible()
      for (const width of [1600, 480, 1600]) {
        await resize(app, page, width, uiScale)
        const gap = await field.evaluate(element => {
          const parent = element.parentElement
          const style = getComputedStyle(parent)
          return parent.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - element.getBoundingClientRect().width
        })
        expect.soft(Math.abs(gap), `${category} ${width}px unused search width`).toBeLessThanOrEqual(1)
        const scroller = page.locator(category === 'subscriptions' ? '.channelSettingsScroller' : '.channelListContainer')
        await scroller.evaluate(element => { element.scrollTop = element.scrollHeight })
        await field.locator('input').fill('No matching channel')
        await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBeLessThanOrEqual(1)
        await expect(scroller.locator(':scope > .os-scrollbar-vertical')).toHaveClass(/os-scrollbar-unusable/)
        expect(await page.locator('.settingsSubpageContent').evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1)
        await field.locator('input').clear()
        if (width === 480) await captureAppFramebuffer(app, testInfo, `${category}-full-width-search`)
      }
      await page.locator('.settingsBackButton').click()
    }
  })

  test('Appearance and Playback rows keep long de-DE titles readable and a valid scroll range after reflow', async ({ app, page, uiScale }, testInfo) => {
    await expectReadableRows(app, page, testInfo, uiScale, 'layout', [1000, 560, 450, 1000])
    await page.evaluate(() => window.$store.dispatch('updateCurrentLocale', 'en-US'))
    await expectReadableRows(app, page, testInfo, uiScale, 'playback', [1000, 560, 450, 1000])
  })
})
