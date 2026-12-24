import { test, expect, goTo, goToSettingsSection, openAdvancedSettings, sel } from '../../helpers/app.mjs'
import { DEFAULT_SEARCH_ENGINES } from '../../../src/searchEngines.js'

const allExternalSearchEnginesEnabled = JSON.stringify(
  DEFAULT_SEARCH_ENGINES.map(engine => ({ ...engine, enabled: true }))
)

test('searching selected text in a new tab uses the default filters', async ({ page }) => {
  const contextMenu = await page.evaluate(() => window.ftElectron.contextMenu.open({
    selectionText: 'context search'
  }))
  const search = contextMenu.items.find(item => item.label === 'Search "context search" in a New Tab')
  expect(search).toMatchObject({
    labelKey: 'Context Menu.Search Selection in New Tab',
    labelParameters: { selection: 'context search' }
  })

  await page.evaluate(({ sessionId, actionId }) => {
    return window.ftElectron.contextMenu.execute(sessionId, actionId)
  }, { sessionId: contextMenu.sessionId, actionId: search.actionId })

  await expect(page.locator(sel.tabs)).toHaveCount(2)
  await expect(page).toHaveURL(/#\/search\/context%20search/)

  const filterButton = page.locator('.navFilterButton')
  await expect(filterButton).not.toHaveClass(/filterChanged/)
  await filterButton.click()

  await expect(page.locator('input[type="radio"][value="relevance"]')).toBeChecked()
  await expect(page.locator('.searchFilterGroup', { hasText: 'Type' }).locator('input[value="all"]')).toBeChecked()
  await expect(page.locator('.searchFilterGroup', { hasText: 'Time' }).locator('input[value=""]')).toBeChecked()
  await expect(page.locator('.searchFilterGroup', { hasText: 'Duration' }).locator('input[value=""]')).toBeChecked()
})

test('opens in-app links in a new tab behind the current one unless set to switch to new tabs', async ({ page }) => {
  async function openLinkInNewTab(route) {
    const pageURL = page.url()
    const contextMenu = await page.evaluate(parameters => window.ftElectron.contextMenu.open(parameters), {
      pageURL,
      linkURL: `${pageURL.split('#')[0]}#${route}`
    })
    const newTab = contextMenu.items.find(item => item.label === 'Open in a New Tab')
    await page.evaluate(({ sessionId, actionId }) => {
      return window.ftElectron.contextMenu.execute(sessionId, actionId)
    }, { sessionId: contextMenu.sessionId, actionId: newTab.actionId })
  }

  await goTo(page, 'history')
  const { activeTabId } = await page.evaluate(() => window.ftElectron.tabs.getState())
  await openLinkInNewTab('/settings')

  await expect(page.locator(sel.tabs)).toHaveCount(2)
  const state = await page.evaluate(() => window.ftElectron.tabs.getState())
  expect(state.activeTabId).toBe(activeTabId)
  expect(state.tabs.find(tab => tab.id !== activeTabId).route.path).toBe('/settings')
  await expect(page).toHaveURL(/#\/history$/)

  const general = await goToSettingsSection(page, 'general-tabs')
  const switchToNewTabs = general.locator('[data-setting-key="switchToNewTabs"]')
  await expect(switchToNewTabs.locator('input')).not.toBeChecked()
  await switchToNewTabs.locator('.switch-label').click()
  await expect(switchToNewTabs.locator('input')).toBeChecked()
  await goTo(page, 'history')
  await openLinkInNewTab('/userplaylists')

  await expect(page.locator(sel.tabs)).toHaveCount(3)
  await expect(page).toHaveURL(/#\/userplaylists$/)
  const switched = await page.evaluate(() => window.ftElectron.tabs.getState())
  expect(switched.tabs.find(tab => tab.id === switched.activeTabId).route.path).toBe('/userplaylists')
})

test('truncates long selections so the rest of the label is never cut off', async ({ page }) => {
  const selectionText = 'OpenTubeX is a privacy respecting YouTube client for the desktop'
  const contextMenu = await page.evaluate((selection) => window.ftElectron.contextMenu.open({
    selectionText: selection
  }), selectionText)

  const newTab = contextMenu.items.find(item => item.labelKey === 'Context Menu.Search Selection in New Tab')
  const newWindow = contextMenu.items.find(item => item.labelKey === 'Context Menu.Search Selection in New Window')

  for (const item of [newTab, newWindow]) {
    expect(item.labelParameters.selection).toBe('OpenTubeX is a privacy respect…')
  }
  expect(newTab.label).toBe('Search "OpenTubeX is a privacy respect…" in a New Tab')
  expect(newWindow.label).toBe('Search "OpenTubeX is a privacy respect…" in a New Window')

  // Searching still uses the full selection, only the label is shortened
  await page.evaluate(({ sessionId, actionId }) => {
    return window.ftElectron.contextMenu.execute(sessionId, actionId)
  }, { sessionId: contextMenu.sessionId, actionId: newTab.actionId })

  await expect.poll(() => page.url()).toContain(`#/search/${encodeURIComponent(selectionText)}`)
})

test('keeps tall top-level menus inside the viewport and scrollable', async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 180 })
  await page.locator(sel.newTabButton).click()
  await page.locator(sel.tabs).first().click({ button: 'right' })

  const menu = page.getByRole('menu', { name: 'Context Menu' })
  await expect(menu).toBeVisible()

  const geometry = await menu.evaluate(element => {
    const bounds = element.getBoundingClientRect()
    return {
      top: bounds.top,
      bottom: bounds.bottom,
      viewportBottom: innerHeight - 8,
      overflowY: getComputedStyle(element.querySelector('.menuScroll')).overflowY,
      scrollable: element.querySelector('.menuScroll').scrollHeight > element.querySelector('.menuScroll').clientHeight
    }
  })

  expect(geometry.top).toBeGreaterThanOrEqual(8)
  expect(geometry.bottom).toBeLessThanOrEqual(geometry.viewportBottom + 1)
  expect(geometry.overflowY).toBe('auto')
  expect(geometry.scrollable).toBe(true)

  const lastTopLevelItem = menu
    .locator('.menuScroll > .menuContent > .menuItem, .menuScroll > .menuContent > .submenuContainer > .menuItem')
    .last()
  await lastTopLevelItem.scrollIntoViewIfNeeded()
  await expect(lastTopLevelItem).toBeInViewport()
})

test('does not clip fly-out submenus', async ({ page }) => {
  await page.locator(sel.newTabButton).click()
  await page.locator(sel.tabs).first().click({ button: 'right' })

  const closeTabs = page.getByRole('menuitem', { name: 'Close Tabs', exact: true })
  await closeTabs.hover()
  const submenu = closeTabs.locator('xpath=following-sibling::*[@role="menu"]')
  await expect(submenu).toBeVisible()

  // Fixed-position fly-outs escape the top-level menu's scrollport.
  await expect.poll(() => submenu.evaluate((element) => {
    const menu = element.closest('.contextMenu')
    const style = getComputedStyle(menu.querySelector('.menuScroll'))
    const bounds = element.getBoundingClientRect()
    return {
      overflowX: style.overflowX,
      overflowY: style.overflowY,
      position: getComputedStyle(element).position,
      reachable: document.elementFromPoint(
        (bounds.left + bounds.right) / 2,
        (bounds.top + bounds.bottom) / 2
      )?.closest('[role="menu"]') === element
    }
  })).toEqual({
    overflowX: 'auto',
    overflowY: 'auto',
    position: 'fixed',
    reachable: true
  })
})

test('does not offer external search engines when they are disabled by default', async ({ page }) => {
  const contextMenu = await page.evaluate(() => window.ftElectron.contextMenu.open({
    selectionText: 'private search'
  }))

  expect(contextMenu.items.some(item => typeof item.label === 'string' && item.label.startsWith('Search with'))).toBe(false)

  const favicon = await page.evaluate(() => {
    return window.ftElectron.resolveFavicon('https://duckduckgo.com/?q=%s')
  })
  expect(favicon).toBe('')
})

test.describe('with all built-in external search engines enabled', () => {
  test.use({
    seed: {
      settings: {
        contextMenuSearchEngines: allExternalSearchEnginesEnabled
      }
    }
  })

  test('offers enabled external search engines in a submenu', async ({ page }) => {
    const contextMenu = await page.evaluate(() => window.ftElectron.contextMenu.open({
      selectionText: 'private search'
    }))
    const searchWith = contextMenu.items.find(item => item.label === 'Search with...')

    expect(searchWith).toMatchObject({
      labelKey: 'Context Menu.Search With Multiple',
      labelParameters: {}
    })
    expect(searchWith.submenu.map(item => item.label)).toEqual([
      'DuckDuckGo',
      'Startpage',
      'Qwant',
      'Brave Search'
    ])
    // The renderer must not request engines itself; the main process resolves their icons
    expect(searchWith.submenu.every(item => item.icon === undefined)).toBe(true)
    expect(searchWith.submenu.map(item => item.faviconSource)).toEqual([
      'https://duckduckgo.com/?q=%s',
      'https://www.startpage.com/sp/search?query=%s',
      'https://www.qwant.com/?q=%s',
      'https://search.brave.com/search?q=%s'
    ])
    expect(searchWith.submenu.every(item => item.labelKey == null)).toBe(true)
  })

  test('never offers to copy or search a selected password', async ({ page }) => {
    const privacy = await goToSettingsSection(page, 'privacy')
    const password = privacy.getByLabel('Password', { exact: true })
    await password.fill('private-password')
    await password.selectText()
    await password.click({ button: 'right' })

    const menu = page.locator('.contextMenu')
    await expect(menu.getByRole('menuitem', { name: 'Paste' })).toBeEnabled()
    await expect(menu.getByRole('menuitem', { name: 'Cut' })).toBeDisabled()
    await expect(menu.getByRole('menuitem', { name: 'Copy' })).toBeDisabled()
    await expect(menu.getByRole('menuitem', { name: /^Search/ })).toHaveCount(0)
  })

  test('opens the fly-out towards the start without a horizontal scrollbar', async ({ page }) => {
    await goTo(page, 'settings')
    const input = page.locator('.settingsSearch input')
    await input.fill('private search')
    await input.selectText()

    // Right-clicking past the middle of the viewport makes the fly-out open
    // towards the start, which is the side its hover bridge sits on.
    const box = await input.boundingBox()
    await page.mouse.click(box.x + box.width - 4, box.y + box.height / 2, { button: 'right' })

    const searchWith = page.getByRole('menuitem', { name: 'Search with...', exact: true })
    await searchWith.hover()
    const submenu = searchWith.locator('xpath=following-sibling::*[@role="menu"]')
    await expect(submenu).toBeVisible()
    await expect(submenu.locator('xpath=..')).toHaveClass(/submenuOpenStart/)

    // Re-hover on every attempt, the fly-out closes if the pointer state is lost
    await expect.poll(async () => {
      await searchWith.hover()
      return submenu.evaluate((element) => {
        const scrollsHorizontally = (node) => {
          const overflowX = getComputedStyle(node).overflowX
          return (overflowX === 'auto' || overflowX === 'scroll') &&
            node.scrollWidth > node.clientWidth
        }
        const bounds = element.getBoundingClientRect()
        return {
          submenu: scrollsHorizontally(element),
          insideSubmenu: [...element.querySelectorAll('*')].some(scrollsHorizontally),
          // The hover bridge still has to be hit-testable outside the fly-out
          bridgeReachable: document.elementFromPoint(bounds.right + 12, bounds.top + 30) === element
        }
      })
    }).toEqual({ submenu: false, insideSubmenu: false, bridgeReachable: true })
  })
})

test('keeps the newest overlapping context menu session executable', async ({ page }) => {
  const contextMenus = await page.evaluate(() => {
    return Promise.all(Array.from({ length: 10 }, (_, index) => {
      return window.ftElectron.contextMenu.open({ selectionText: `overlap ${index}` })
    }))
  })
  const contextMenu = contextMenus.at(-1)
  const search = contextMenu.items.find(item => item.label === 'Search "overlap 9" in a New Tab')

  await page.evaluate(({ sessionId, actionId }) => {
    return window.ftElectron.contextMenu.execute(sessionId, actionId)
  }, { sessionId: contextMenu.sessionId, actionId: search.actionId })

  await expect(page.locator(sel.tabs)).toHaveCount(2)
  await expect(page).toHaveURL(/#\/search\/overlap%209/)
})

test('adds a custom search engine from settings', async ({ page }) => {
  const general = await goToSettingsSection(page, 'context-menu-search')
  const section = general.locator('.settingsSection').filter({
    has: page.getByRole('heading', { name: 'Search selected text', exact: true })
  })
  await openAdvancedSettings(section)
  await section.getByLabel('Engine name').fill('Example Search')
  await section.getByLabel('Search URL').fill('https://example.com/search?q=%s')
  const addButton = section.getByRole('button', { name: 'Add engine' })
  await expect(addButton).toBeVisible()

  await addButton.click()
  await expect(section.getByRole('checkbox', { name: 'Example Search' })).toBeChecked()

  const customRow = section.locator('.engineRow').filter({ hasText: 'Example Search' })
  const removeButton = customRow.getByRole('button', { name: 'Remove Example Search' })
  await expect(removeButton).toBeVisible()
  expect(await section.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)

  const editUrlButton = customRow.getByRole('button', { name: 'Edit search URL of Example Search' })
  await editUrlButton.click()
  const urlInput = customRow.getByRole('textbox', { name: 'Search URL' })
  await expect(urlInput).toBeFocused()
  await urlInput.fill('not a search URL')
  await urlInput.blur()
  await expect(editUrlButton).toHaveText('https://example.com/search?q=%s')

  await editUrlButton.click()
  await urlInput.fill('https://example.org/find?q=%s')
  await urlInput.press('Enter')
  await expect(editUrlButton).toHaveText('https://example.org/find?q=%s')
  await expect(editUrlButton).toBeFocused()

  await customRow.getByRole('button', { name: 'Rename Example Search' }).click()
  const nameInput = customRow.getByRole('textbox', { name: 'Engine name' })
  await expect(nameInput).toBeFocused()
  await nameInput.fill('Renamed Search')
  await nameInput.press('Enter')
  await expect(section.getByRole('checkbox', { name: 'Renamed Search' })).toBeChecked()

  const contextMenu = await page.evaluate(() => window.ftElectron.contextMenu.open({
    selectionText: 'custom search'
  }))
  // Built-ins are disabled by default, so a single custom engine is a direct action.
  const searchWith = contextMenu.items.find(item => item.labelKey === 'Context Menu.Search With')

  expect(searchWith).toMatchObject({
    labelKey: 'Context Menu.Search With',
    labelParameters: { engine: 'Renamed Search' }
  })
  expect(searchWith.submenu).toBeUndefined()
  expect(searchWith.icon).toBeUndefined()
})

test.describe('with one external search engine enabled', () => {
  test.use({
    seed: {
      settings: {
        contextMenuSearchEngines: JSON.stringify([
          {
            id: 'duckduckgo',
            name: 'DuckDuckGo',
            url: 'https://duckduckgo.com/?q=%s',
            enabled: true
          },
          {
            id: 'startpage',
            name: 'Startpage',
            url: 'https://www.startpage.com/sp/search?query=%s',
            enabled: false
          },
          {
            id: 'qwant',
            name: 'Qwant',
            url: 'https://www.qwant.com/?q=%s',
            enabled: false
          },
          {
            id: 'brave',
            name: 'Brave Search',
            url: 'https://search.brave.com/search?q=%s',
            enabled: false
          }
        ])
      }
    }
  })

  test('shows a direct action and opens the encoded URL in the default browser', async ({ app, page }) => {
    await app.electronApp.evaluate(({ shell }) => {
      globalThis.openedExternalSearchUrls = []
      shell.openExternal = async (url) => {
        globalThis.openedExternalSearchUrls.push(url)
      }
    })

    const contextMenu = await page.evaluate(() => window.ftElectron.contextMenu.open({
      selectionText: 'privacy & cats'
    }))
    const searchWith = contextMenu.items.find(item => item.label === 'Search with DuckDuckGo')

    expect(searchWith.submenu).toBeUndefined()
    expect(searchWith).toMatchObject({
      labelKey: 'Context Menu.Search With',
      labelParameters: { engine: 'DuckDuckGo' }
    })
    expect(searchWith.icon).toBeUndefined()
    expect(searchWith.faviconSource).toBe('https://duckduckgo.com/?q=%s')
    await page.evaluate(({ sessionId, actionId }) => {
      return window.ftElectron.contextMenu.execute(sessionId, actionId)
    }, { sessionId: contextMenu.sessionId, actionId: searchWith.actionId })

    await expect.poll(() => app.electronApp.evaluate(() => {
      return globalThis.openedExternalSearchUrls
    })).toEqual(['https://duckduckgo.com/?q=privacy%20%26%20cats'])
  })
})

test.describe('with the maximum custom search engines configured', () => {
  test.use({
    seed: {
      settings: {
        contextMenuSearchEngines: JSON.stringify(Array.from({ length: 20 }, (_, index) => ({
          id: `custom-${index}`,
          name: `Engine ${index}`,
          url: `https://example${index}.com/search?q=%s`,
          enabled: true
        })))
      }
    }
  })

  test('custom engine delete buttons identify and remove their own engine', async ({ page }) => {
    const section = await goToSettingsSection(page, 'context-menu-search')
    await section.getByRole('button', { name: 'Remove Engine 0', exact: true }).click()
    await expect(section.getByRole('button', { name: /^Remove Engine / })).toHaveCount(19)
    await expect(section.getByRole('button', { name: 'Remove Engine 0', exact: true })).toHaveCount(0)
    await expect(section.getByRole('button', { name: 'Remove Engine 1', exact: true })).toBeVisible()
  })
})
