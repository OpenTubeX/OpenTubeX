import { DBActions } from '../../../src/constants.js'
import { openNewWindowFromTabBar, test, expect, waitForAppReady, readDatastore } from '../../helpers/app.mjs'
import { expectTabStripSettled } from '../../helpers/tabs.mjs'

test('new windows move from the app header to the tab bar context menu', async ({ app, page }) => {
  await expect(page.locator('.topNav .navNewWindowButton')).toHaveCount(0)

  const newWindowMenuItem = page.getByRole('menuitem', { name: /^New [Ww]indow$/ })
  await page.locator('.newTabButton').click({ button: 'right' })
  await expect(newWindowMenuItem).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(newWindowMenuItem).toBeHidden()

  const viewportBounds = await page.locator('.tabsViewport').boundingBox()
  if (!viewportBounds) throw new Error('Tab viewport was not found')
  const newWindowPromise = app.electronApp.waitForEvent('window')
  await page.mouse.click(
    viewportBounds.x + viewportBounds.width - 4,
    viewportBounds.y + viewportBounds.height / 2,
    { button: 'right' }
  )
  await newWindowMenuItem.click()
  const newWindow = await newWindowPromise

  await waitForAppReady(newWindow)

  // Both windows stay usable and navigate independently.
  await newWindow.locator('.sideNav a[href="#/history"]:visible').first().click()
  await expect(newWindow).toHaveURL(/#\/history/)
  await expect(page).not.toHaveURL(/#\/history/)
})

test('moves a tab from its context menu to a new window', async ({ app, page }) => {
  const tabIds = async target => (await target.evaluate(() => window.ftElectron.tabs.getState())).tabs.map(tab => tab.id)
  const moved = await page.evaluate(() => window.ftElectron.tabs.create({
    route: '/history', makeActive: false, lazyLoad: true
  }))
  await page.evaluate(id => window.ftElectron.tabs.setColor(id, 'purple'), moved.id)
  const [remainingTabId] = (await tabIds(page)).filter(id => id !== moved.id)

  await expectTabStripSettled(page)
  await page.locator(`.tab[data-tab-id="${moved.id}"]`).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Move Tab to Window', exact: true }).click()
  const newWindowPromise = app.electronApp.waitForEvent('window')
  await page.getByRole('menuitem', { name: /^New [Ww]indow$/ }).click()
  const newWindow = await newWindowPromise
  await waitForAppReady(newWindow)

  // The new window holds only the moved tab, which keeps its metadata.
  await expect.poll(() => tabIds(newWindow)).toEqual([moved.id])
  await expect(newWindow).toHaveURL(/#\/history/)
  expect((await newWindow.evaluate(() => window.ftElectron.tabs.getState())).tabs[0].color).toBe('purple')
  await expect.poll(() => tabIds(page)).toEqual([remainingTabId])
})

async function openSecondWindowWithTwoTabs(app, page) {
  const existingWindowIds = await app.electronApp.evaluate(({ BrowserWindow }) => (
    BrowserWindow.getAllWindows().map(window => window.id)
  ))
  const newWindow = await openNewWindowFromTabBar(app, page)
  await waitForAppReady(newWindow)
  await newWindow.locator('.newTabButton').click()
  // The click only dispatches the renderer's tab creation; wait until the main
  // process owns both tabs before tests read or close them.
  await expect.poll(() => newWindow.evaluate(async () => (
    (await window.ftElectron.tabs.getState()).tabs.length
  ))).toBe(2)

  const windowId = await app.electronApp.evaluate(({ BrowserWindow }, knownIds) => (
    BrowserWindow.getAllWindows().find(window => !knownIds.includes(window.id))?.id
  ), existingWindowIds)
  if (windowId == null) throw new Error('New browser window was not found')

  return { newWindow, windowId, primaryWindowId: existingWindowIds[0] }
}

test('a starting window keeps history that another window saves after its read', async ({ app, page }) => {
  // Hold the reply to the next full history read, the new window's.
  await app.electronApp.evaluate(({ ipcMain }, find) => {
    const original = ipcMain._invokeHandlers.get('db-history')
    ipcMain.removeHandler('db-history')
    ipcMain.handle('db-history', async (event, request) => {
      const reply = await original(event, request)
      if (request.action === find && request.data === undefined && !globalThis.releaseHistoryRead) {
        await new Promise(resolve => { globalThis.releaseHistoryRead = resolve })
      }
      return reply
    })
  }, DBActions.GENERAL.FIND)
  const other = await openNewWindowFromTabBar(app, page)
  await expect.poll(() => app.electronApp.evaluate(() => typeof globalThis.releaseHistoryRead)).toBe('function')
  // History is requested once the settings are loaded, before the profiles.
  await expect.poll(() => other.evaluate(() => (
    document.querySelector('#app')?.__vue_app__?.config.globalProperties.$store.getters.getProfileList.length ?? 0
  ))).toBeGreaterThan(0)

  const videoId = 'aaaaaaaaaaa'
  await page.evaluate(videoId => window.$store.dispatch('updateHistory', {
    videoId,
    title: 'Placeholder video',
    author: 'Placeholder channel',
    authorId: 'UCaaaaaaaaaaaaaaaaaaaaaa',
    lengthSeconds: 60,
    isLive: false,
    watchProgress: 0,
    timeWatched: Date.now(),
    published: 0,
    type: 'video'
  }), videoId)
  await app.electronApp.evaluate(() => globalThis.releaseHistoryRead())

  await waitForAppReady(other)
  await expect.poll(() => other.evaluate(videoId => window.$store.getters.getHistoryCacheById[videoId]?.title, videoId))
    .toBe('Placeholder video')
})

test.describe('multi-tab window close confirmation', () => {
  test.use({ seed: { settings: { confirmCloseWindowWithMultipleTabs: true } } })

  test('can cancel or disable closing confirmation for a window with multiple tabs', async ({ app, page }) => {
    const { newWindow, windowId } = await openSecondWindowWithTwoTabs(app, page)

    await app.electronApp.evaluate(({ dialog }) => {
      globalThis.windowCloseDialogResponse = 1
      globalThis.windowCloseDialogs = []
      dialog.showMessageBox = async (_window, options) => {
        globalThis.windowCloseDialogs.push({
          message: options.message,
          detail: options.detail,
          buttons: options.buttons
        })
        return { response: globalThis.windowCloseDialogResponse }
      }
    })

    await app.electronApp.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id)?.close(), windowId)
    await expect.poll(() => app.electronApp.evaluate(() => globalThis.windowCloseDialogs)).toEqual([{
      message: 'This window contains 2 tabs. Are you sure you want to close it?',
      detail: 'You can re-enable this confirmation in Settings → General → Confirm before…',
      buttons: ['Close Window', 'Cancel', 'Never ask again']
    }])
    expect(newWindow.isClosed()).toBe(false)

    const closed = newWindow.waitForEvent('close')
    await app.electronApp.evaluate(({ BrowserWindow }, id) => {
      globalThis.windowCloseDialogResponse = 2
      BrowserWindow.fromId(id)?.close()
    }, windowId)
    await closed
    await expect.poll(() => page.evaluate(() => {
      const store = window.$store
      return store.getters.getConfirmCloseWindowWithMultipleTabs
    })).toBe(false)
  })

  test.describe('with app close confirmation enabled', () => {
    test.use({
      seed: {
        settings: {
          confirmCloseApp: true,
          confirmCloseWindowWithMultipleTabs: true
        }
      }
    })

    test('preserves the session if the window becomes last while confirming', async ({ app, page }) => {
      const { newWindow, windowId, primaryWindowId } = await openSecondWindowWithTwoTabs(app, page)

      await app.electronApp.evaluate(({ dialog }) => {
        globalThis.windowCloseDialogMessages = []
        globalThis.windowCloseDialogResolvers = []
        dialog.showMessageBox = async (_window, options) => new Promise(resolve => {
          globalThis.windowCloseDialogMessages.push(options.message)
          globalThis.windowCloseDialogResolvers.push(response => resolve({ response }))
        })
      })

      await app.electronApp.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id)?.close(), windowId)
      await expect.poll(() => app.electronApp.evaluate(() => globalThis.windowCloseDialogMessages)).toEqual([
        'This window contains 2 tabs. Are you sure you want to close it?'
      ])

      const primaryClosed = page.waitForEvent('close')
      await app.electronApp.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id)?.close(), primaryWindowId)

      await app.electronApp.evaluate(() => globalThis.windowCloseDialogResolvers[0](0))
      await expect.poll(() => app.electronApp.evaluate(() => globalThis.windowCloseDialogMessages)).toEqual([
        'This window contains 2 tabs. Are you sure you want to close it?',
        'Are you sure you want to quit OpenTubeX?'
      ])
      await primaryClosed

      const secondaryClosed = newWindow.waitForEvent('close')
      await app.electronApp.evaluate(() => globalThis.windowCloseDialogResolvers[1](0))
      await secondaryClosed

      await expect.poll(async () => {
        const contents = readDatastore(app.userDataDir, 'tab-session')
        const sessions = new Map()
        for (const record of contents.trim().split('\n').filter(Boolean).map(line => JSON.parse(line))) {
          if (record.$$deleted) sessions.delete(record._id)
          else if (record.value) sessions.set(record._id, record.value)
        }
        return [...sessions.values()].some(session => session.tabs.length === 2)
      }).toBe(true)
    })

    for (const source of ['tab bar', 'context menu']) {
      test(`confirms quitting when a ${source} close becomes the last window while confirming`, async ({ app, page }) => {
        const { newWindow, primaryWindowId } = await openSecondWindowWithTwoTabs(app, page)
        await app.electronApp.evaluate(({ dialog }) => {
          globalThis.windowCloseDialogMessages = []
          globalThis.windowCloseDialogResolvers = []
          dialog.showMessageBox = async (_window, options) => new Promise(resolve => {
            globalThis.windowCloseDialogMessages.push(options.message)
            globalThis.windowCloseDialogResolvers.push(response => resolve({ response }))
          })
        })

        if (source === 'tab bar') {
          // The renderer's call stays pending while the confirmation is open.
          await newWindow.evaluate(async () => {
            const { tabs } = await window.ftElectron.tabs.getState()
            window.ftElectron.tabs.closeMultiple(tabs.map(tab => tab.id))
          })
        } else {
          await newWindow.evaluate(async () => {
            const { tabs } = await window.ftElectron.tabs.getState()
            const group = await window.ftElectron.tabs.createGroup({ name: 'Research' })
            await window.ftElectron.tabs.setGroup(tabs.map(tab => tab.id), group.id)
            await window.ftElectron.tabs.updateGroup(group.id, { isCollapsed: true })
          })
          // The new tab button slides across the header while it wipes open.
          await expectTabStripSettled(newWindow)
          await newWindow.locator('.tabGroupHeader').click({ button: 'right' })
          await newWindow.getByRole('menuitem', { name: 'Close 2 Tabs', exact: true }).click()
        }
        await expect.poll(() => app.electronApp.evaluate(() => globalThis.windowCloseDialogMessages)).toEqual([
          'This window contains 2 tabs. Are you sure you want to close it?'
        ])

        const primaryClosed = page.waitForEvent('close')
        await app.electronApp.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id)?.close(), primaryWindowId)
        await primaryClosed

        await app.electronApp.evaluate(() => globalThis.windowCloseDialogResolvers[0](0))
        await expect.poll(() => app.electronApp.evaluate(() => globalThis.windowCloseDialogMessages)).toEqual([
          'This window contains 2 tabs. Are you sure you want to close it?',
          'Are you sure you want to quit OpenTubeX?'
        ])
        await app.electronApp.evaluate(() => globalThis.windowCloseDialogResolvers[1](1))
        await expect.poll(() => newWindow.evaluate(async () => (await window.ftElectron.tabs.getState()).tabs.length)).toBe(2)
        expect(newWindow.isClosed()).toBe(false)

        // Let the fixture quit the app without the held prompts.
        await app.electronApp.evaluate(({ dialog }) => {
          dialog.showMessageBox = async () => ({ response: 0 })
        })
      })
    }

    test('confirms quitting while a window that is not an app window stays open', async ({ app, page }) => {
      // Like the window where the user passes Rumble's check
      await app.electronApp.evaluate(({ BrowserWindow, dialog }) => {
        globalThis.windowCloseDialogMessages = []
        globalThis.windowCloseDialogResponse = 1
        dialog.showMessageBox = async (_window, options) => {
          globalThis.windowCloseDialogMessages.push(options.message)
          return { response: globalThis.windowCloseDialogResponse }
        }
        const [parent] = BrowserWindow.getAllWindows()
        globalThis.otherWindow = new BrowserWindow({ parent, show: false })
      })

      await app.electronApp.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows().find(window => window !== globalThis.otherWindow)?.close()
      })
      // With one tab, only the quit confirmation can ask
      await expect.poll(() => app.electronApp.evaluate(() => globalThis.windowCloseDialogMessages)).toHaveLength(1)
      expect(page.isClosed()).toBe(false)

      // Let the fixture quit the app
      await app.electronApp.evaluate(() => { globalThis.windowCloseDialogResponse = 0 })
    })
  })

  test('confirms when the renderer closes every tab in a multi-tab window', async ({ app, page }) => {
    const { newWindow } = await openSecondWindowWithTwoTabs(app, page)

    await app.electronApp.evaluate(({ dialog }) => {
      globalThis.windowCloseDialogs = []
      dialog.showMessageBox = async (_window, options) => {
        globalThis.windowCloseDialogs.push(options.message)
        return { response: 1 }
      }
    })

    const result = await newWindow.evaluate(async () => {
      const state = await window.ftElectron.tabs.getState()
      return await window.ftElectron.tabs.closeMultiple(state.tabs.map(tab => tab.id))
    })

    expect(result).toEqual({ hasRemainingTabs: true })
    await expect.poll(() => app.electronApp.evaluate(() => globalThis.windowCloseDialogs)).toEqual([
      'This window contains 2 tabs. Are you sure you want to close it?'
    ])
    expect(newWindow.isClosed()).toBe(false)
  })
})

test.describe('disabled multi-tab window close confirmation', () => {
  test.use({ seed: { settings: { confirmCloseWindowWithMultipleTabs: false } } })

  for (const closeMethod of ['closing the window', 'closing the final tab', 'closing all tabs']) {
    test(`reopens a closed window after ${closeMethod} with Ctrl+Shift+N`, async ({ app, page }) => {
      const { newWindow, windowId } = await openSecondWindowWithTwoTabs(app, page)
      await newWindow.locator('.sideNav a[href="#/history"]:visible').first().click()
      await expect(newWindow).toHaveURL(/#\/history/)
      if (closeMethod === 'closing the final tab') {
        const state = await newWindow.evaluate(() => window.ftElectron.tabs.getState())
        await newWindow.evaluate(id => window.ftElectron.tabs.close(id), state.tabs[0].id)
      }
      const before = await newWindow.evaluate(() => window.ftElectron.tabs.getState())
      const closed = newWindow.waitForEvent('close')
      if (closeMethod === 'closing the window') {
        await app.electronApp.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id)?.close(), windowId)
      } else {
        await newWindow.evaluate(async method => {
          const state = await window.ftElectron.tabs.getState()
          if (method === 'closing the final tab') await window.ftElectron.tabs.close(state.activeTabId)
          else await window.ftElectron.tabs.closeMultiple(state.tabs.map(tab => tab.id))
        }, closeMethod).catch(error => {
          if (!newWindow.isClosed()) throw error
        })
      }
      await closed

      const reopenedPromise = app.electronApp.waitForEvent('window')
      await page.bringToFront()
      await page.keyboard.press('Control+Shift+N')
      const reopened = await reopenedPromise
      await waitForAppReady(reopened)
      await expect(reopened).toHaveURL(/#\/history/)
      const after = await reopened.evaluate(() => window.ftElectron.tabs.getState())
      expect(after.tabs.map(tab => tab.url)).toEqual(before.tabs.map(tab => tab.url))
      expect(after.tabs.findIndex(tab => tab.id === after.activeTabId))
        .toBe(before.tabs.findIndex(tab => tab.id === before.activeTabId))
    })
  }

  test('reopens a window closed before a restart', async ({ app, page }) => {
    const { newWindow, windowId } = await openSecondWindowWithTwoTabs(app, page)
    await newWindow.locator('.sideNav a[href="#/history"]:visible').first().click()
    await expect(newWindow).toHaveURL(/#\/history/)
    const closedTabUrls = (await newWindow.evaluate(() => window.ftElectron.tabs.getState())).tabs.map(tab => tab.url)
    const closed = newWindow.waitForEvent('close')
    await app.electronApp.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id)?.close(), windowId)
    await closed

    const { electronApp, page: restartedPage } = await app.relaunch()
    // Only the window that stayed open comes back by itself
    await expect.poll(() => electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1)
    const reopenedPromise = electronApp.waitForEvent('window')
    await restartedPage.evaluate(() => window.ftElectron.reopenClosedWindow())
    const reopened = await reopenedPromise
    await waitForAppReady(reopened)
    await expect(reopened).toHaveURL(/#\/history/)
    expect((await reopened.evaluate(() => window.ftElectron.tabs.getState())).tabs.map(tab => tab.url))
      .toEqual(closedTabUrls)
  })

  test('reopened window keeps one session across a failed retry and restart', async ({ app, page }) => {
    const source = await openNewWindowFromTabBar(app, page)
    await waitForAppReady(source)
    await source.locator('.newTabButton').click()
    await source.locator('.sideNav a[href="#/history"]:visible').first().click()
    await expect(source).toHaveURL(/#\/history/)
    const expectedTabUrls = (await source.evaluate(() => window.ftElectron.tabs.getState())).tabs.map(tab => tab.url)
    const sourceWindowId = await app.electronApp.evaluate(({ BrowserWindow }) =>
      Math.max(...BrowserWindow.getAllWindows().map(window => window.id))
    )
    const closed = source.waitForEvent('close')
    await app.electronApp.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id)?.close(), sourceWindowId)
    await closed
    await expect.poll(() => app.electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1)
    await app.electronApp.evaluate(({ BrowserWindow }) => {
      const original = BrowserWindow.prototype.loadURL
      globalThis.reopenFailureInjected = false
      BrowserWindow.prototype.loadURL = async function () {
        BrowserWindow.prototype.loadURL = original
        globalThis.reopenFailureInjected = true
        throw new Error('Injected reopen initialization failure')
      }
    })
    await page.evaluate(() => window.ftElectron.reopenClosedWindow())
    await expect.poll(() => app.electronApp.evaluate(() => globalThis.reopenFailureInjected)).toBe(true)
    await expect.poll(() => app.electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1)
    // The window whose initialization failed can be reported after it is gone.
    // It closes without ever loading the app.
    const reopenedPromise = app.electronApp.waitForEvent('window', {
      predicate: window => window.waitForURL(url => url.protocol !== 'about:', { waitUntil: 'commit' }).then(() => true, () => false)
    })
    await page.evaluate(() => window.ftElectron.reopenClosedWindow())
    const reopened = await reopenedPromise
    await waitForAppReady(reopened)
    await expect(reopened).toHaveURL(/#\/history/)
    await expect(reopened.locator('.tab[data-tab-id]')).toHaveCount(2)
    expect((await reopened.evaluate(() => window.ftElectron.tabs.getState())).tabs.map(tab => tab.url))
      .toEqual(expectedTabUrls)

    await app.relaunch()
    await expect.poll(() => app.electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(2)
    const restoredUrls = await Promise.all((await app.electronApp.windows()).map(window => (
      window.evaluate(() => window.ftElectron.tabs.getState()).then(state => state.tabs.map(tab => tab.url))
    )))
    expect(restoredUrls.filter(urls => urls.length === expectedTabUrls.length)).toEqual([expectedTabUrls])
  })
})
