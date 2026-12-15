import { test, expect, goTo } from '../../helpers/app.mjs'

// Search keeps its own map of where each setting is. When a setting moves to
// another tab or subpage without it, search can still find the control on a
// sibling tab, but names the wrong place, or finds nothing.
const SEPARATOR = ' › '

/**
 * Lists every search result by searching for each letter: every label has a
 * word that starts with one.
 * @param {import('@playwright/test').Page} page
 */
async function collectSearchResults(page) {
  const search = page.getByRole('searchbox', { name: 'Search settings' })
  /** @type {Map<string, { label: string, location: string }>} */
  const results = new Map()
  for (const letter of 'abcdefghijklmnopqrstuvwxyz') {
    await search.fill(letter)
    const more = page.locator('.settingsSearchMore')
    // Results load in pages as the list scrolls.
    while (await more.count() > 0) {
      const count = await page.locator('.settingsSearchResultButton').count()
      await more.scrollIntoViewIfNeeded()
      await expect(page.locator('.settingsSearchResultButton')).not.toHaveCount(count)
    }
    for (const result of await page.locator('.settingsSearchResultButton').evaluateAll(buttons => buttons.map(button => ({
      label: button.querySelector('.settingsSearchResultLabel').textContent,
      location: button.querySelector('.settingsSearchResultLocation')?.textContent ?? ''
    })))) {
      results.set(`${result.label}\n${result.location}`, result)
    }
  }
  return [...results.values()]
}

/**
 * Opens a result and returns why its location is wrong, or null.
 * @param {import('@playwright/test').Page} page
 * @param {{ label: string, location: string }} result
 * @param {string[]} categoryTitles
 */
async function checkResult(page, { label, location }, categoryTitles) {
  const search = page.getByRole('searchbox', { name: 'Search settings' })
  await search.fill(label)
  await page.locator('.settingsSearchResultButton')
    .filter({ has: page.locator('.settingsSearchResultLabel', { hasText: new RegExp(`^${RegExp.escape(label)}$`) }) })
    .filter({ has: page.locator('.settingsSearchResultLocation', { hasText: new RegExp(`^${RegExp.escape(location)}$`) }) })
    .click()
  const target = page.locator('.settingsSearchTarget')
  try {
    await expect(target.first()).toBeAttached({ timeout: 3000 })
  } catch {
    return 'opens no highlighted setting'
  }
  // A category's own result shows its description instead of a location.
  if (!categoryTitles.some(title => location === title || location.startsWith(`${title}${SEPARATOR}`))) return null
  const [, ...places] = location.split(SEPARATOR)
  const selectedTab = page.locator('.settingsWindow [data-settings-tab][aria-selected="true"]')
  const shown = []
  if (await selectedTab.count() > 0) shown.push((await selectedTab.textContent()).trim())
  const subpage = page.locator('.settingsBreadcrumbLabel').last()
  // An open subpage's parents link back to them.
  if (await page.locator('.settingsBreadcrumbParent').count() > 0) shown.push((await subpage.textContent()).trim())
  // The label itself is left out of its location, like a tab that is named after it.
  const expected = places.filter(place => place !== label)
  const actual = shown.filter(place => place !== label)
  return actual.join(SEPARATOR) === expected.join(SEPARATOR) ? null : `opens ${actual.join(SEPARATOR) || 'no tab'}`
}

test.describe('settings search placement', () => {
  test.use({ seed: { settings: { currentLocale: 'en-US', reducedMotion: 'reduce' } } })
  test.setTimeout(30 * 60_000)

  test('opens every result where it says the setting is', async ({ page }) => {
    await goTo(page, 'settings')
    const categoryTitles = await page.locator('.settingsMenu [data-section] .titleText').allTextContents()
    const results = await collectSearchResults(page)
    expect(results.length).toBeGreaterThan(100)
    const failures = []
    for (const result of results) {
      const failure = await checkResult(page, result, categoryTitles.map(title => title.trim()))
      if (failure) failures.push(`${result.label} (${result.location}): ${failure}`)
      // Results inside a subpage replace the search field until it closes.
      const category = page.locator('.settingsBreadcrumbParent').first()
      if (await category.count() > 0) {
        await category.click()
        await expect(page.getByRole('searchbox', { name: 'Search settings' })).toBeVisible()
      }
      if (process.env.SETTINGS_SEARCH_PLACEMENT_DEBUG) console.log(result.label, '|', result.location, '|', failure)
    }
    expect(failures).toEqual([])
  })
})
