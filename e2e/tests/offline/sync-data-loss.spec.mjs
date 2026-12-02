import { test, expect, goToSettingsSection, latestSettings, openNewWindowFromTabBar, setWindowSize, waitForAppReady, readDatastore } from '../../helpers/app.mjs'

async function reconnect(page) {
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
    window.dispatchEvent(new Event('offline'))
  })
  await expect(page.locator('.connectionStatus')).toContainText('Offline')
  await page.evaluate(() => {
    delete navigator.onLine
    window.dispatchEvent(new Event('online'))
  })
}

const profiles = Array.from({ length: 16 }, (_, index) => ({
  _id: `profile-${index}`,
  name: index < 2 ? 'Music' : `Profile ${index} <test> ${'Long name '.repeat(8)}`,
  bgColor: '#000000',
  textColor: '#FFFFFF',
  subscriptions: []
}))

for (const lastUsedVersion of [null, '0.34.0']) {
  test.describe(`automatic sync notice with saved version ${lastUsedVersion}`, () => {
    test.use({
      showTutorial: Boolean(lastUsedVersion),
      seed: {
        settings: {
          lastUsedVersion,
          uiScale: 125,
          syncServerEnabled: true,
          syncServerToken: 'test-token',
          syncServerUrl: 'https://sync.example',
          syncServerAutoSync: false,
        }
      }
    })

    test('only existing users see the notice and dismissal survives reload', async ({ page }) => {
      const notification = page.locator('.toast', { hasText: 'An earlier version may have disabled it' })
      if (lastUsedVersion) {
        await expect(notification).toBeVisible()
        await expect(notification.getByRole('button')).toHaveCount(2)
        await page.reload()
        await waitForAppReady(page)
        await expect(notification).toBeVisible()
        await notification.getByRole('button', { name: 'Dismiss', exact: true }).click()
      }
      await expect(notification).toHaveCount(0)
      await page.reload()
      await waitForAppReady(page)
      await expect(notification).toHaveCount(0)
      const sync = await goToSettingsSection(page, 'sync')
      await expect(sync.getByRole('checkbox', { name: 'Sync automatically', exact: true })).not.toBeChecked()
    })

    if (lastUsedVersion) {
      test('only one window shows the pending notice', async ({ app, page }) => {
        const notice = target => target.locator('.toast', { hasText: 'An earlier version may have disabled it' })
        await expect(notice(page)).toBeVisible()
        const otherWindow = await openNewWindowFromTabBar(app, page)
        await waitForAppReady(otherWindow)
        await expect(notice(otherWindow)).toHaveCount(0)
        // Reload both renderers together: the pending notice must survive,
        // with exactly one renderer owning it after startup.
        await Promise.all([page.reload(), otherWindow.reload()])
        await Promise.all([waitForAppReady(page), waitForAppReady(otherWindow)])
        await expect.poll(async () => (await notice(page).count()) + (await notice(otherWindow).count())).toBe(1)
        const owner = await notice(page).count() ? page : otherWindow
        await notice(owner).getByRole('button', { name: 'Dismiss', exact: true }).click()
        await Promise.all([page.reload(), otherWindow.reload()])
        await Promise.all([waitForAppReady(page), waitForAppReady(otherWindow)])
        await expect(notice(page)).toHaveCount(0)
        await expect(notice(otherWindow)).toHaveCount(0)
      })

      test('enables automatic sync from the notice and remembers the choice', async ({ page }) => {
        const notification = page.locator('.toast', { hasText: 'An earlier version may have disabled it' })
        await notification.getByRole('button', { name: 'Enable automatic sync', exact: true }).click()
        await expect(notification).toHaveCount(0)
        const sync = await goToSettingsSection(page, 'sync')
        await expect(sync.getByRole('checkbox', { name: 'Sync automatically', exact: true })).toBeChecked()
        await page.reload()
        await waitForAppReady(page)
        await expect(notification).toHaveCount(0)
        const reloadedSync = await goToSettingsSection(page, 'sync')
        await expect(reloadedSync.getByRole('checkbox', { name: 'Sync automatically', exact: true })).toBeChecked()
      })
    }
  })
}

test.describe('destructive sync', () => {
  test.use({
    seed: {
      settings: {
        syncServerEnabled: true,
        syncServerUrl: 'https://sync.example',
        syncServerUsername: 'test-user',
        syncServerToken: 'test-token',
        syncServerPrivacyMode: 'legacy',
        syncServerAutoSync: false,
        syncServerSyncSubscriptions: false,
        syncServerSyncPlaylists: false,
        syncServerSyncHistory: false,
        syncServerSyncProfiles: true,
        syncServerSnapshot: JSON.stringify({
          profiles: Object.fromEntries(profiles.map(profile => [profile._id, {
            remoteId: profile._id,
            metadata: { title: profile.name },
            channels: []
          }]))
        })
      },
      profiles: [{ _id: 'allChannels', name: 'All Channels', subscriptions: [] }, ...profiles]
    }
  })

  test('background sync warns outside Settings and keeps the warning in the bell until the review', async ({ page }) => {
    await page.route('https://sync.example/**', route => route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(route.request().url().endsWith('/health')
        ? { capabilities: { encrypted_sync: 0 } }
        : [])
    }))
    const sync = await goToSettingsSection(page, 'sync')
    const autoSync = sync.getByRole('checkbox', { name: 'Sync automatically', exact: true })
    // Register lifecycle listeners after installing the mock server route.
    const enabled = sync.getByRole('checkbox', { name: 'Enable Sync', exact: true })
    await enabled.press('Space')
    await expect(enabled).not.toBeChecked()
    const initialized = page.waitForResponse('https://sync.example/health')
    await enabled.press('Space')
    await initialized
    await autoSync.press('Space')
    await expect(autoSync).toBeChecked()
    // The checkbox changes before its asynchronous setting save completes.
    // Reconnect must see automatic sync enabled in the store.
    await expect.poll(() => page.evaluate(() => window.$store.getters.getSyncServerAutoSync)).toBe(true)
    await page.keyboard.press('Escape')
    await expect(page.locator('.settingsWindow')).toBeHidden()
    await reconnect(page)
    const notification = page.locator('.toast', { hasText: 'Sync stopped to prevent data loss.' })
    await expect(notification).toBeVisible()
    await expect(page.getByRole('dialog', { name: 'Confirm destructive sync?' })).toBeHidden()
    // The bell keeps the warning, unread until the deletions are reviewed.
    await expect(page.locator('.notificationCenter')).toHaveAttribute('data-unread-count', '1')
    await notification.getByRole('button', { name: 'Sync', exact: true }).click()
    await expect(sync).toBeVisible()
    await expect(autoSync).not.toBeChecked()
    // Sync settings opens the review of the blocked deletions without another sync.
    const warning = page.getByRole('dialog', { name: 'Confirm destructive sync?' })
    await expect(warning.locator('.dataLossItems li')).toHaveCount(profiles.length)
    await expect(warning).toContainText('previously synced items in Profiles')
    await expect(page.locator('.notificationCenter')).toHaveAttribute('data-unread-count', '1')

    // Keeping the profiles uploads them again instead of deleting them here.
    const uploads = []
    page.on('request', request => {
      if (request.method() === 'POST' && request.url().endsWith('/subscriptions/groups/')) uploads.push(request)
    })
    await warning.getByRole('button', { name: 'Keep items', exact: true }).click()
    await expect(warning).toBeHidden()
    await expect(page.locator('.toast', { hasText: 'Sync completed' })).toBeVisible()
    // Nothing is left to review, so the warning leaves the bell.
    await expect(page.locator('.notificationCenter')).not.toHaveAttribute('data-unread-count')
    await expect.poll(() => page.evaluate(async () => (await window.ftElectron.notificationHistory.list())
      .filter(entry => entry.kind === 'sync-blocked').length)).toBe(0)
    expect(uploads).toHaveLength(profiles.length)
    await expect(autoSync).toBeChecked()
    expect(await page.evaluate(() => window.$store.getters.getProfileList.length)).toBe(profiles.length + 1)
  })

  test('lists affected profiles and keeps long deletion lists usable', { tag: '@scale' }, async ({ app, page, uiScale }, testInfo) => {
    await page.route('https://sync.example/**', route => route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(route.request().url().endsWith('/health')
        ? { capabilities: { encrypted_sync: 0 } }
        : [])
    }))
    const sync = await goToSettingsSection(page, 'sync')
    await sync.getByRole('button', { name: 'Sync now', exact: true }).click()
    const warning = page.getByRole('dialog', { name: 'Confirm destructive sync?' })
    await expect(warning).toBeVisible()
    await expect(warning.locator('.dataLossItems li')).toHaveCount(profiles.length)
    for (const [index, profile] of profiles.entries()) {
      const item = warning.locator('.dataLossItems li').nth(index)
      await expect(item).toContainText(profile.name)
      await expect(item).toContainText(profile._id)
    }
    await expect(page.locator('.toast', { hasText: 'Sync stopped to prevent data loss.' })).toHaveCount(0)
    await warning.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(warning).toBeHidden()
    await expect(sync.getByRole('checkbox', { name: 'Sync automatically', exact: true })).not.toBeChecked()

    await sync.getByRole('button', { name: 'Sync now', exact: true }).click()
    await expect(warning).toBeVisible()
    await setWindowSize(app, page, { width: 650, height: 650 })
    const scroller = warning.locator('.promptContentScroller')
    const header = warning.getByRole('heading')
    await expect(warning).toHaveCSS('transform', 'none')
    const headerTop = await header.evaluate(element => element.getBoundingClientRect().top)
    await scroller.evaluate(element => { element.scrollTop = element.scrollHeight })
    await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
    expect(await header.evaluate(element => element.getBoundingClientRect().top)).toBeCloseTo(headerTop, 1)
    await expect(warning.getByRole('button', { name: 'Delete and continue' })).toBeInViewport()
    expect(await scroller.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1)
    // Native capture includes the entire window at non-100% Electron zoom.
    const screenshot = await app.electronApp.evaluate(async ({ BrowserWindow }) => (
      (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64')
    ))
    await testInfo.attach(`Destructive sync details at ${uiScale}%`, {
      body: Buffer.from(screenshot, 'base64'), contentType: 'image/png'
    })

    // Widening the dialog unwraps names and shortens its content.
    await setWindowSize(app, page, { width: 1200, height: 900 })
    await expect.poll(() => scroller.evaluate(element => {
      const content = element.firstElementChild
      const end = content.getBoundingClientRect().bottom - element.getBoundingClientRect().top + element.scrollTop
      return element.scrollTop <= Math.max(0, end - element.clientHeight) + 1
    })).toBe(true)
    const scrollbar = scroller.locator(':scope > .os-scrollbar-vertical')
    await expect(scrollbar).not.toHaveClass(/os-scrollbar-unusable/)
    const handleRatio = await scrollbar.evaluate(element => {
      return element.querySelector('.os-scrollbar-handle').getBoundingClientRect().height /
        element.querySelector('.os-scrollbar-track').getBoundingClientRect().height
    })
    const viewportRatio = await scroller.evaluate(element => element.clientHeight / element.scrollHeight)
    expect(handleRatio).toBeCloseTo(viewportRatio, 1)

    await warning.getByRole('button', { name: 'Delete and continue' }).click()
    await expect(warning).toBeHidden()
    await expect.poll(async () => latestSettings(readDatastore(app.userDataDir, 'settings')).syncServerSnapshot)
      .toBe(JSON.stringify({ profiles: {} }))
  })
})

const recoveryProfiles = ['Music', 'News', 'Sports'].map(name => ({
  _id: name.toLowerCase(), name, bgColor: '#000000', textColor: '#FFFFFF', subscriptions: []
}))

/** A server that lost every synced profile. */
async function routeServerWithoutProfiles(target) {
  await target.route('https://sync.example/**', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify(route.request().url().endsWith('/health')
      ? { capabilities: { encrypted_sync: 0 } }
      : [])
  }))
}

test.describe('automatic sync recovery', () => {
  test.use({
    seed: {
      settings: {
        baseTheme: 'openTubeXDark',
        uiScale: 100,
        currentLocale: 'en-US',
        syncServerEnabled: true,
        syncServerUrl: 'https://sync.example',
        syncServerUsername: 'example-user',
        syncServerToken: 'test-token',
        syncServerPrivacyMode: 'legacy',
        syncServerAutoSync: false,
        syncServerSyncSubscriptions: false,
        syncServerSyncPlaylists: false,
        syncServerSyncHistory: false,
        syncServerSyncProfiles: true,
        // Losing fewer synced profiles is an ordinary edit.
        syncServerSnapshot: JSON.stringify({
          profiles: Object.fromEntries(recoveryProfiles.map(profile => [profile._id, {
            remoteId: profile._id,
            metadata: { title: profile.name },
            channels: []
          }]))
        })
      },
      profiles: [{ _id: 'allChannels', name: 'All Channels', subscriptions: [] }, ...recoveryProfiles]
    }
  })

  test('shows a background window sync failure and its shortcut in the active window', async ({ app, page }) => {
    const activeWindow = await openNewWindowFromTabBar(app, page)
    await waitForAppReady(activeWindow)
    await routeServerWithoutProfiles(page)
    // Only the originating window makes a sync request. The other window must
    // receive the notification through IPC, without retrying the failed sync.
    const sourceWindow = await app.electronApp.browserWindow(page)
    await sourceWindow.evaluate(window => window.hide())
    await expect.poll(() => sourceWindow.evaluate(window => window.isVisible())).toBe(false)
    await page.evaluate(async () => {
      const store = window.$store
      await store.dispatch('setSyncServerAutoSync', true)
    })
    const failure = await page.evaluate(async () => {
      const store = window.$store
      try {
        await store.dispatch('syncWithSyncServer')
        return null
      } catch (error) {
        return error.name
      }
    })
    expect(failure).toBe('SyncServerDataLossError')
    const notification = activeWindow.locator('.toast', { hasText: 'Sync stopped to prevent data loss.' })
    await expect(notification).toBeVisible()
    await notification.getByRole('button', { name: 'Sync', exact: true }).click()
    await expect(activeWindow.locator('.settingsWindow')).toBeVisible()
    await expect(activeWindow.locator('[data-section="sync"]').getByRole('button', { name: 'Sync now', exact: true })).toBeVisible()
    await expect(activeWindow.getByRole('checkbox', { name: 'Sync automatically', exact: true })).not.toBeChecked()
    await expect(activeWindow.getByRole('dialog', { name: 'Confirm destructive sync?' })).toBeHidden()
  })

  test.describe('after an app restart', () => {
    test.use({
      // The restarted app checks the paused sync while it starts, before the
      // test can route its page.
      // eslint-disable-next-line no-empty-pattern -- Playwright requires a fixture object
      onPhase: async ({}, use) => use(async (phase, _page, electronApp) => {
        if (phase === 'electronConnected') await routeServerWithoutProfiles(electronApp.context())
      })
    })

    test('shows the review again and resumes previously enabled automatic sync after confirmation', async ({ app, page }, testInfo) => {
      const sync = await goToSettingsSection(page, 'sync')
      const enabled = sync.getByRole('checkbox', { name: 'Enable Sync', exact: true })
      await enabled.press('Space')
      const initialized = page.waitForResponse('https://sync.example/health')
      await enabled.press('Space')
      await initialized
      await sync.getByRole('checkbox', { name: 'Sync automatically' }).press('Space')
      await page.keyboard.press('Escape')
      await expect(page.locator('.settingsWindow')).toBeHidden()
      await reconnect(page)
      const notification = page.locator('.toast', { hasText: 'Sync stopped to prevent data loss.' })
      await expect(notification).toBeVisible()
      await notification.screenshot({ path: testInfo.outputPath('sync-notification.png') })

      await expect.poll(async () => latestSettings(readDatastore(app.userDataDir, 'settings')).syncServerResumeAutoSync).toBe(true)
      await app.relaunch()
      const restarted = app.page
      // The paused sync is checked again, so the notification and the review return.
      const restartedNotification = restarted.locator('.toast', { hasText: 'Sync stopped to prevent data loss.' })
      await expect(restartedNotification).toBeVisible()
      await restartedNotification.getByRole('button', { name: 'Sync', exact: true }).click()
      const restartedSync = restarted.locator('[data-section="sync"]')
      const warning = restarted.getByRole('dialog', { name: 'Confirm destructive sync?' })
      await expect(warning).toBeVisible()
      await expect(warning.locator('.dataLossItems')).toContainText('Music')
      await expect(warning).toHaveCSS('transform', 'none')
      await warning.screenshot({ path: testInfo.outputPath('sync-confirmation.png') })
      await warning.getByRole('button', { name: 'Cancel', exact: true }).click()

      // Sync settings explains the pause until the deletions are reviewed.
      const autoSync = restartedSync.getByRole('checkbox', { name: 'Sync automatically' })
      await expect(autoSync).not.toBeChecked()
      const paused = restartedSync.getByRole('status').filter({ hasText: 'Automatic sync is paused' })
      await expect(paused).toBeVisible()
      await paused.screenshot({ path: testInfo.outputPath('sync-paused.png') })
      await paused.getByRole('button', { name: 'Review deletions', exact: true }).click()
      await warning.getByRole('button', { name: 'Delete and continue' }).click()
      await expect(autoSync).toBeChecked()
      await expect(paused).toBeHidden()
      await expect.poll(async () => latestSettings(readDatastore(app.userDataDir, 'settings')).syncServerResumeAutoSync).toBe(false)
    })
  })
})
