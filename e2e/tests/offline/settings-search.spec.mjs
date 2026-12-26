import { test, expect, goTo } from '../../helpers/app.mjs'

test.describe('settings search results', () => {
  test.use({ seed: { settings: { currentLocale: 'en-US', useQuickPlaybackSpeedBar: true } } })

  test('lists every matching setting with its location', async ({ page }) => {
    await goTo(page, 'settings')
    const search = page.getByRole('searchbox', { name: 'Search settings' })
    const labels = page.locator('.settingsSearchResultLabel')

    await search.fill('FFmpeg source')
    await expect(labels).toHaveText(['FFmpeg source'])
    const result = page.getByRole('button', { name: 'FFmpeg source', exact: true })
    await expect(result).toHaveAccessibleDescription('Advanced › External software')
    await expect(result.locator('mark')).toHaveText('FFmpeg source')

    // Longer labels that contain a shorter matching one stay, and the labels
    // of each speed in the quick playback speed bar name no setting.
    await search.fill('speed')
    await expect(page.getByRole('button', { name: 'Default playback speed', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Maximum playback speed', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Playback speed', exact: true })).toHaveCount(0)
    // The highlight lasts about two seconds, so wait for it from before the click
    await Promise.all([
      expect(page.locator('.settingsSearchTarget')).toContainText('Maximum playback speed'),
      page.getByRole('button', { name: 'Maximum playback speed', exact: true }).click()
    ])
    await expect(page.locator('.settingsContent > [data-section="playback"]')).toBeVisible()
    await expect(page.locator('.settingsSubpageScroll')).toBeHidden()

    // The arrow keys move from the search field through the results, and
    // Enter opens the best one.
    await search.fill('speed max')
    await expect(labels).toHaveText(['Maximum playback speed'])
    await search.press('ArrowDown')
    await expect(page.getByRole('button', { name: 'Maximum playback speed', exact: true })).toBeFocused()
    await page.keyboard.press('ArrowUp')
    await expect(search).toBeFocused()
    await search.fill('FFmpeg source')
    await Promise.all([
      expect(page.locator('.select.settingsSearchTarget')).toContainText('FFmpeg source'),
      search.press('Enter')
    ])
    await expect(page.locator('.settingsContent > [data-section="advanced"]')).toBeVisible()

    // Opening a subpage replaces the search field, and Escape still goes back.
    await search.fill('Add playback speed')
    await search.press('Enter')
    const subpage = page.locator('.settingsSubpageScroll')
    await expect(subpage).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(subpage).toBeHidden()
  })
})

test.describe('settings search in a partially translated locale', () => {
  // en-GB lacks this label, so the select renders the en-US fallback.
  test.use({ seed: { settings: { currentLocale: 'en-GB' } } })

  test('finds settings that use the en-US fallback label', async ({ page }) => {
    await goTo(page, 'settings')
    const search = page.getByRole('searchbox', { name: 'Search settings' })

    await search.fill('Title lines')
    await expect(page.locator('.settingsSearchResultLabel'))
      .toHaveText(['Title lines'])
    await page.getByRole('button', { name: 'Title lines', exact: true }).click()
    await expect(page.locator('.settingsRow.settingsSearchTarget')).toContainText('Title lines')
  })
})

test.describe('settings', () => {
  test('focuses its search and closes with Escape', async ({ page }) => {
    await goTo(page, 'settings')
    const search = page.getByRole('searchbox', { name: 'Search settings' })
    await expect(search).toBeFocused()
    await search.evaluate(element => element.blur())
    await search.click()
    await expect(search).toBeFocused()

    await page.keyboard.press('Escape')
    await expect(page.locator('.settingsWindow')).toBeHidden()
  })

  test('searches setting labels and opens their category', async ({ page }) => {
    await page.evaluate(() => window.$store.dispatch('updateCurrentLocale', 'en-US'))
    await goTo(page, 'settings')
    const search = page.getByRole('searchbox', { name: 'Search settings' })
    await expect(search).toBeVisible()

    // Descriptions match too, so a whole label keeps the results to one category.
    await search.fill('check for updates')
    await expect(page.locator('.settingsMenu .title.active')).toHaveCount(0)
    await expect(page.locator('.settingsContent > .section')).toHaveCount(0)
    await expect(page.locator('.settingsSearchResult')).toHaveCount(1)
    expect(await page.locator('.settingsMenu .title').evaluateAll(elements => (
      elements.every(element => element.scrollHeight <= element.clientHeight + 1)
    ))).toBe(true)

    await search.fill('a')
    const searchContent = page.locator('.settingsContent')
    const searchScrollbar = searchContent.locator(':scope > .os-scrollbar-vertical')
    await searchContent.evaluate(element => { element.scrollTop = element.scrollHeight })
    await expect.poll(() => searchContent.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
    await expect(searchScrollbar).not.toHaveClass(/os-scrollbar-unusable/)
    // Search renders the best matches first and the rest as the list scrolls
    // toward its end, so every match stays reachable.
    const results = page.locator('.settingsSearchResult')
    await search.fill('e')
    await expect(results).toHaveCount(50)
    await expect.poll(async () => {
      await searchContent.evaluate(element => { element.scrollTop = element.scrollHeight })
      return page.locator('.settingsSearchMore').count()
    }).toBe(0)
    expect(await results.count()).toBeGreaterThan(100)

    await search.fill('FFmpeg source')
    await expect.poll(() => searchContent.evaluate(element => element.scrollTop)).toBe(0)
    await expect.poll(() => searchContent.evaluate(
      element => element.scrollHeight <= element.clientHeight + 1
    )).toBe(true)
    await expect(searchScrollbar).toHaveClass(/os-scrollbar-unusable/)
    // The menu keeps every category, not only the ones with matches.
    await expect(page.locator('.settingsMenu [data-section="appearance"]')).toBeVisible()
    await expect(page.locator('.settingsMenu [data-section="advanced"]')).toBeVisible()
    await expect(page.locator('.settingsSearchResult')).toContainText('FFmpeg source')
    await page.getByRole('button', { name: 'FFmpeg source', exact: true }).click()
    await expect(page.locator('.settingsContent > [data-section="advanced"]')).toBeVisible()
    await expect(page.locator('.settingsBreadcrumbCategoryIcon[data-icon="flask"]')).toBeVisible()
    await expect(page.locator('.select.settingsSearchTarget')).toContainText('FFmpeg source')
    await expect(page.locator('.section.settingsSearchTarget')).toHaveCount(0)

    await search.fill('Region for trending')
    await page.getByRole('button', { name: /Region for trending/i }).click()
    await expect(page.locator('.settingsSearchTarget')).toContainText(/Region for trending/i)
    await expect.poll(() => page.locator('.settingsContent').evaluate(element => element.scrollTop))
      .toBeGreaterThan(0)

    await search.fill('External player')
    await page.getByRole('button', { name: 'External player', exact: true }).click()
    await expect(page.locator('.settingsRow.settingsSearchTarget')).toContainText('External player')

    await page.getByRole('combobox', { name: 'External player', exact: true }).click()
    await page.getByRole('option', { name: 'mpv', exact: true }).click()
    await search.fill('Executable path')
    await page.getByRole('button', { name: 'Executable path', exact: true }).click()
    const executableHighlight = page.locator('input.settingsSearchTarget')
    await expect(executableHighlight).toHaveAccessibleName('Executable path')
    await expect(page.locator('.ft-input-component.settingsSearchTarget')).toHaveCount(0)

    // Proxying through Invidious only shows while Invidious is in use, so search leaves it out.
    await search.fill('Proxy videos through Invidious')
    await expect(page.getByRole('button', { name: 'Proxy videos through Invidious', exact: true })).toHaveCount(0)
    // Tabbed categories hide their headings, so a tab's label highlights its panel.
    await search.fill('YouTube account')
    await page.getByRole('button', { name: 'YouTube account', exact: true }).click()
    await expect(page.locator('.settingsWindow [data-settings-tab="youtube-account"]'))
      .toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('.section.settingsSearchTarget[data-section="sync"]')).toBeVisible()

    for (const query of [
      'test',
      'Clicking on Test proxy will send a request to https://ipwho.is/?output=json&fields=ip,country,city,region&lang=en',
      'Manage saved channels',
      'How do I import my subscriptions?',
      'successfully imported',
      'checking',
      'No default instance has been set',
      'Current instance will be randomized on startup',
      'Catppuccin Latte',
      'Application language',
    ]) {
      await search.fill(query)
      await expect(page.locator('.settingsSearchResult'), query).toHaveCount(0)
    }

    await search.fill('Base Theme')
    await expect(page.getByRole('button', { name: /^Base theme$/i })).toBeVisible()

    await search.fill('Default landing page')
    await page.getByRole('button', { name: /^Default landing page$/i }).click()
    const landingPageSelect = page.getByRole('combobox', { name: /Default landing page/i })
    await landingPageSelect.click()
    await expect(page.getByRole('option', { name: 'Settings', exact: true })).toHaveCount(0)
    await page.keyboard.press('Escape')

    await search.fill('no setting has this name')
    await expect(page.locator('.settingsContent .settingsNoResults')).toContainText('No settings found')
    // Opening a category from the menu ends the search.
    await page.locator('.settingsMenu [data-section="appearance"]').click()
    await expect(search).toHaveValue('')
    await expect(page.locator('.settingsContent > [data-section="appearance"]')).toBeVisible()
  })
})
