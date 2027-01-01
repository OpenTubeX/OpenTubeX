import { test, expect, sel, waitForAppReady, clickSearchCancel } from '../../helpers/app.mjs'

test.use({
  seed: {
    settings: {
      enableSearchSuggestions: false,
      keyboardShortcuts: JSON.stringify({
        APP: {
          GENERAL: {
            SEARCH_IN_NEW_WINDOW: 'ctrl+enter'
          }
        }
      })
    }
  }
})

test.describe('search input', () => {
  test.use({
    seed: {
      settings: { enableSearchSuggestions: false },
      searchHistory: [{ _id: 'recent search', lastUpdatedAt: Date.now() }]
    }
  })

  test('uses the native cancel control and restores recent searches in RTL', async ({ page }) => {
    await page.locator('body').evaluate(element => { element.dir = 'rtl' })
    const input = page.locator(sel.searchInput)
    const suggestions = page.locator('.topNav .searchContainer .options .list li')
    await expect(input).toHaveAttribute('type', 'search')
    await expect(page.locator('.topNav .clearInputTextButton')).toHaveCount(0)

    await input.fill('unmatched query')
    await expect(suggestions).toHaveCount(0)
    await clickSearchCancel(input)

    await expect(input).toHaveValue('')
    await expect(input).toBeFocused()
    await expect(suggestions).toHaveCount(1)
    await expect(suggestions.first()).toContainText('recent search')

    await input.press('ArrowDown')
    await expect(input).toHaveValue('recent search')
    await clickSearchCancel(input)
    await expect(input).toHaveValue('')
    await input.press('Enter')
    await expect(page).not.toHaveURL(/#\/search\//)
  })

  test('takes the keys of blank new tabs without covering them, and releases them with the tab', async ({ app, page }) => {
    const input = page.locator(sel.searchInput)
    const suggestions = page.locator('.topNav .searchContainer .options .list li')
    const tabs = page.locator(sel.tabs)

    await page.keyboard.press('Control+t')
    await expect(tabs).toHaveCount(2)
    await expect(input).toBeFocused()
    await expect(suggestions).toHaveCount(0)
    await page.keyboard.type('typed')
    await expect(input).toHaveValue('typed')

    await page.keyboard.press('Control+1')
    await expect(tabs.first()).toHaveClass(/active/)
    await expect(input).toHaveValue('')
    await expect(input).not.toBeFocused()

    await page.locator(sel.newTabButton).click()
    await expect(input).toBeFocused()
    await expect(suggestions).toHaveCount(0)
    // The window gives the focus back to the field
    await input.evaluate(element => element.dispatchEvent(new FocusEvent('focus')))
    await page.keyboard.press('Shift')
    await expect(suggestions).toHaveCount(0)
    await page.keyboard.press('ArrowDown')
    await expect(suggestions).toHaveCount(1)

    // A list under the pointer stays open when the focus leaves, but not when the tab does
    await suggestions.first().hover()
    // The app menu creates its tabs in the main process
    await app.electronApp.evaluate(({ BrowserWindow, Menu }) => {
      const findItem = items => items.flatMap(item => [item, ...(item.submenu ? findItem(item.submenu.items) : [])])
      findItem(Menu.getApplicationMenu().items).find(item => item.label === 'New Tab').click({}, BrowserWindow.getAllWindows()[0])
    })
    await expect(tabs).toHaveCount(4)
    await expect(suggestions).toHaveCount(0)
    await expect(input).toBeFocused()

    await page.evaluate(() => window.ftElectron.tabs.create({ route: '/history', makeActive: true }))
    await expect(page).toHaveURL(/#\/history/)
    await expect(input).not.toBeFocused()
  })
})

test('back navigation restores the previous search text', async ({ page }) => {
  const searchInput = page.locator(sel.searchInput)

  await searchInput.fill('first search')
  await searchInput.press('Enter')
  await expect(page).toHaveURL(/#\/search\/first%20search/)

  await searchInput.fill('second search')
  await searchInput.press('Enter')
  await expect(page).toHaveURL(/#\/search\/second%20search/)

  await page.locator(sel.backButton).click()

  await expect(page).toHaveURL(/#\/search\/first%20search/)
  await expect(searchInput).toHaveValue('first search')
})

test('Shift+Enter searches in a new window', async ({ app, page }) => {
  await page.locator(sel.searchInput).fill('shift enter search')

  const [newWindow] = await Promise.all([
    app.electronApp.waitForEvent('window'),
    page.locator(sel.searchInput).press('Shift+Enter')
  ])
  await waitForAppReady(newWindow)

  await expect(newWindow).toHaveURL(/#\/search\/shift%20enter%20search/)
  await expect(newWindow.locator('.navFilterButton')).not.toHaveClass(/filterChanged/)
  await expect(page).not.toHaveURL(/#\/search\//)
  await expect(newWindow.locator(sel.searchInput)).toHaveValue('shift enter search')
  await expect(page.locator(sel.searchInput)).toHaveValue('')
})
