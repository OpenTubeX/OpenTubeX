import { DBActions, IpcChannels } from '../../../src/constants.js'
import { access, mkdir, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { choosePickerPaths, expect, goToSettingsSection, launchApp, openNewWindowFromTabBar, setWindowSize, test, waitForAppReady } from '../../helpers/app.mjs'

test.use({
  seed: {
    settings: {
      currentLocale: 'en-US',
      enableVideoMetadataCache: true,
      historyRetentionDays: '30'
    },
    profiles: [{
      _id: 'allChannels',
      name: 'All Channels',
      subscriptions: [{ id: 'UCaaaaaaaaaaaaaaaaaaaaaa', name: 'Channel A' }]
    }],
    searchHistory: [{ _id: 'saved search', lastUpdatedAt: 1 }],
    subscriptionCache: [{
      _id: 'UCaaaaaaaaaaaaaaaaaaaaaa',
      videos: [{ videoId: 'aaaaaaaaaaa', title: 'Cached video' }],
      videosTimestamp: 1
    }]
  }
})

/**
 * The parts of the storage chart in order, each with its key, size, and percentage
 * @param {import('@playwright/test').Locator} breakdown
 */
function chartSizes(breakdown) {
  return breakdown.locator('[data-chart-item]').evaluateAll(items => items.map(item => [
    item.dataset.chartItem,
    item.querySelector('.storageLegendValue strong').textContent,
    item.querySelector('.storageLegendPercentage').textContent
  ]))
}

test('calculates storage usage only after the Storage tab opens', async ({ app, page }) => {
  await app.electronApp.evaluate(({ ipcMain }, channel) => {
    globalThis.__storageUsageReadCount = 0
    ipcMain.removeHandler(channel)
    ipcMain.handle(channel, () => {
      globalThis.__storageUsageReadCount++
      return { profileTotal: 0, otherProfileData: 0 }
    })
  }, IpcChannels.STORAGE_GET_USAGE)

  const dataAndStorage = await goToSettingsSection(page, 'data')
  expect(await app.electronApp.evaluate(() => globalThis.__storageUsageReadCount)).toBe(0)
  await expect(page.locator('.settingsWindow [data-settings-tab="data"]'))
    .toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('.settingsWindow [data-settings-tab="data"] [data-icon="layer-group"]'))
    .toBeVisible()
  await expect(page.locator('.settingsWindow [data-settings-tab="storage"] [data-icon="database"]'))
    .toBeVisible()
  await expect(dataAndStorage.locator('.storageBreakdown')).toHaveCount(0)

  const settingsContent = page.locator('.settingsContent')
  await settingsContent.evaluate(element => { element.scrollTop = 100 })
  const storageTab = page.locator('.settingsWindow [data-settings-tab="storage"]')
  await page.locator('.settingsWindow [data-settings-tab="data"]').focus()
  await page.keyboard.press('ArrowRight')
  await expect(storageTab).toBeFocused()
  await expect(storageTab).toHaveAttribute('aria-selected', 'true')
  await expect.poll(() => settingsContent.evaluate(element => element.scrollTop)).toBe(0)
  await expect.poll(() => app.electronApp.evaluate(
    () => globalThis.__storageUsageReadCount
  )).toBe(1)

  // Returning from the profile manager remounts the section, which must keep
  // its tabs and the selected tab.
  await page.locator('.settingsWindow [data-settings-tab="data"]').click()
  await app.electronApp.evaluate(({ BrowserWindow, Menu }) => {
    const browserWindow = BrowserWindow.getAllWindows()[0]
    Menu.getApplicationMenu().items
      .flatMap(menu => menu.submenu?.items ?? [])
      .find(item => item.label === 'Profile Manager')
      .click({}, browserWindow, browserWindow.webContents)
  })
  await expect(page.locator('.settingsBreadcrumb')).toContainText('Profile Manager')
  await page.locator('.settingsWindow .settingsBackButton').click()
  await expect(dataAndStorage).toBeVisible()
  await expect(storageTab).toBeVisible()
  await expect(page.locator('.settingsWindow [data-settings-tab="data"]'))
    .toHaveAttribute('aria-selected', 'true')
})

test('lists storage of unknown size and marks the total as partial', async ({ app, page }) => {
  await app.electronApp.evaluate(({ ipcMain }, channels) => {
    ipcMain.removeHandler(channels.STORAGE_GET_USAGE)
    ipcMain.handle(channels.STORAGE_GET_USAGE, () => ({
      tabPreviews: 1024,
      profileTotal: 1024
    }))
    ipcMain.removeHandler(channels.YT_DLP_LIST_DOWNLOADS)
    ipcMain.handle(channels.YT_DLP_LIST_DOWNLOADS, () => [])
  }, IpcChannels)

  const storage = await goToSettingsSection(page, 'storage')
  const breakdown = storage.locator('.storageBreakdown')
  await expect(breakdown.locator('.storageTotal')).toContainText('At least 1 KiB')
  await expect.poll(() => chartSizes(breakdown)).toEqual([
    ['tab-images', '1 KiB', '100%'],
    ['everything-else', 'Exact size unavailable', '']
  ])
  await breakdown.locator('li').last().getByRole('button').hover()
  await expect(page.getByRole('tooltip')).toContainText('Saved channels: Exact size unavailable')
})

test('moves storage controls into one searchable category', async ({ app, attachScreenshot, page }) => {
  const mebibyte = 1024 * 1024
  await app.electronApp.evaluate(({ ipcMain }, { channels, mebibyte }) => {
    ipcMain.removeHandler(channels.STORAGE_GET_USAGE)
    ipcMain.handle(channels.STORAGE_GET_USAGE, () => ({
      downloadRecords: mebibyte,
      videoMetadata: 8 * mebibyte,
      subscriptionCache: 4 * mebibyte,
      channelIndex: 0,
      searchHistory: mebibyte,
      commentPins: 0,
      history: 6 * mebibyte,
      watchStats: 2 * mebibyte,
      recommendations: mebibyte,
      playlists: 10 * mebibyte,
      profiles: 2 * mebibyte,
      settings: mebibyte,
      tabSessions: 3 * mebibyte,
      liveReminders: mebibyte,
      ytDlpPlayback: mebibyte,
      httpCache: 10 * mebibyte,
      tabPreviews: 2 * mebibyte,
      playerCache: 3 * mebibyte,
      downloadTools: 4 * mebibyte,
      browserCacheData: 5 * mebibyte,
      browserRuntimeData: 5 * mebibyte,
      otherProfileData: 10 * mebibyte,
      profileTotal: 80 * mebibyte
    }))
    ipcMain.removeHandler(channels.YT_DLP_LIST_DOWNLOADS)
    ipcMain.handle(channels.YT_DLP_LIST_DOWNLOADS, () => [{
      id: 'storage-preview-download',
      status: 'completed',
      sizeBytes: 20 * mebibyte
    }])
  }, { channels: IpcChannels, mebibyte })

  const storage = await goToSettingsSection(page, 'storage')

  await expect(storage.getByRole('heading', { name: 'Downloads', exact: true })).toBeVisible()
  await expect(storage.getByRole('heading', { name: 'Temporary data' })).toBeVisible()
  await expect(storage.getByRole('heading', { name: 'Stored histories' })).toBeVisible()
  await expect(storage.getByRole('heading', { name: 'Other user data' })).toBeVisible()
  await expect(storage.getByRole('checkbox', { name: 'Metadata history' })).toBeChecked()
  const playbackCaches = storage.locator('.storageItem').filter({
    has: page.getByRole('heading', { name: 'Playback caches', exact: true })
  })
  await expect(playbackCaches).toContainText(
    'The URL cache applies only to streams fetched with yt-dlp.'
  )
  const playbackCacheSize = storage.getByRole('slider', {
    name: /yt-dlp stream URL cache size per video/
  })
  const playbackCacheTooltip = 'Sets the maximum size of each cached yt-dlp stream entry. Set it to 0 MB to disable persistent caching for yt-dlp streams.'
  await playbackCaches.getByRole('button', { name: playbackCacheTooltip }).focus()
  await expect(page.getByRole('tooltip')).toHaveText(playbackCacheTooltip)
  await expect(playbackCacheSize).toHaveValue('5')
  await playbackCacheSize.fill('4')
  await expect.poll(() => page.evaluate(() => (
    window.$store
      .getters.getYtDlpPlaybackCacheMaxEntrySize
  ))).toBe(4)
  await playbackCacheSize.fill('0')
  await expect.poll(() => page.evaluate(() => (
    window.$store
      .getters.getYtDlpPlaybackCacheMaxEntrySize
  ))).toBe(0)
  await playbackCacheSize.fill('5')
  await expect.poll(() => page.evaluate(() => (
    window.$store
      .getters.getYtDlpPlaybackCacheMaxEntrySize
  ))).toBe(5)
  await expect(storage.getByRole('group', { name: 'Automatically delete history after (days)' })).toHaveCount(0)
  await expect(storage.getByRole('checkbox', { name: 'Replace HTTP cache' })).toHaveCount(0)
  await expect(storage.locator('.storageLocation').filter({ hasText: 'downloads.json' })
    .locator('[data-icon="file-lines"]')).toBeVisible()
  await expect(storage.locator('.storageLocation').filter({ hasText: 'subscription-cache.sqlite' })
    .locator('[data-icon="file-lines"]')).toBeVisible()
  await expect(storage.locator('.storageLocation').filter({ hasText: 'tab-previews/' })
    .locator('[data-icon="folder-open"]')).toBeVisible()
  await expect(storage.getByText('Measured profile data')).toHaveCount(0)
  await expect(storage.getByRole('button', { name: 'Refresh sizes' })).toHaveCount(0)
  const breakdown = storage.locator('.storageBreakdown')
  await expect(storage.getByRole('heading', { name: 'Storage breakdown' })).toHaveCount(0)
  await expect(breakdown).toHaveAttribute('aria-label', /Storage breakdown/)
  await expect(breakdown.locator('.storageTotal')).toContainText('100 MiB')
  // The largest parts by size, then all others in one item that lists them
  await expect.poll(() => chartSizes(breakdown)).toEqual([
    ['downloads', '20 MiB', '20%'],
    ['playlists', '10 MiB', '10%'],
    ['http-cache', '10 MiB', '10%'],
    ['other-profile-files', '10 MiB', '10%'],
    ['video-metadata', '8 MiB', '8%'],
    ['watch-history', '8 MiB', '8%'],
    ['browser-caches', '5 MiB', '5%'],
    ['everything-else', '29 MiB', '29%']
  ])
  await expect(breakdown.locator('.storageBarSegment')).toHaveCount(8)
  await attachScreenshot('storage settings overview')

  const everythingElse = breakdown.locator('li').last()
  await everythingElse.getByRole('button').focus()
  await everythingElse.getByRole('button').hover()
  await expect(page.getByRole('tooltip')).toContainText('Browser runtime data: 5 MiB')
  await expect(page.getByRole('tooltip')).toContainText('Subscriptions and profiles: 2 MiB')

  const settingsContent = page.locator('.settingsContent')
  await settingsContent.evaluate(element => { element.scrollTop = 80 })
  const returnScrollTop = await settingsContent.evaluate(element => element.scrollTop)
  expect(returnScrollTop).toBeGreaterThan(0)
  await storage.getByRole('button', { name: 'Open Downloads', exact: true }).click()
  const downloadsDialog = page.getByRole('dialog', { name: 'Downloads', exact: true })
  await expect(downloadsDialog.getByRole('button', { name: 'Back', exact: true })).toBeVisible()
  await attachScreenshot('downloads opened from storage settings')
  await downloadsDialog.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(storage).toBeVisible()
  await expect.poll(async () => Math.abs(
    await settingsContent.evaluate(element => element.scrollTop) - returnScrollTop
  )).toBeLessThanOrEqual(1)

  const privacy = await goToSettingsSection(page, 'privacy')
  await expect(privacy.getByRole('checkbox', { name: 'Metadata history' })).toHaveCount(0)
  const retentionGroup = privacy.getByRole('group', { name: 'Automatically delete history after (days)' })
  await expect(retentionGroup.getByRole('spinbutton', { name: 'Watch history', exact: true })).toHaveValue('30')
  // Privacy only links to the removal in Storage.
  await expect(privacy.getByRole('button', { name: 'Remove watch history' })).toHaveClass(/relatedSettingsLink/)

  const search = page.getByRole('searchbox', { name: 'Search settings' })
  await search.fill('Watch history')
  await page.getByRole('button', { name: 'Watch history', exact: true }).click()
  await expect(page.locator('.settingsContent > [data-section="privacy"]')).toBeVisible()
  await expect(retentionGroup.getByRole('spinbutton', { name: 'Watch history', exact: true })).toHaveClass(/settingsSearchTarget/)

  await search.fill('Clear search history and cache')
  await page.getByRole('button', { name: 'Clear search history and cache', exact: true }).click()
  await expect(page.locator('.settingsContent > [data-section="data"]')).toBeVisible()
  await expect(page.locator('[data-settings-tab="storage"]')).toHaveAttribute('aria-selected', 'true')
})

test('separates replaceable search results from saved search history', async ({ page }) => {
  await page.evaluate(async () => {
    const store = window.$store
    store.commit('addToSessionSearchHistory', {
      query: 'temporary search',
      data: [{ videoId: 'aaaaaaaaaaa' }]
    })
    await store.dispatch('updateSearchHistoryEntry', { _id: 'recent search', query: 'recent search', lastUpdatedAt: Date.now() })
  })

  const storage = await goToSettingsSection(page, 'storage')
  const sessionCache = storage.locator('.storageItem').filter({
    has: page.getByRole('heading', { name: 'Recent search results', exact: true })
  })
  await expect(sessionCache).toContainText('1 search is cached in memory')
  await sessionCache.getByRole('button', { name: 'Clear session search cache' }).click()
  await page.getByRole('dialog', { name: 'Clear the session search cache?' })
    .getByRole('button', { name: 'Clear cache' })
    .click()

  expect(await page.evaluate(() => ({
    cached: window.$store
      .getters.getSessionSearchHistory.length,
    saved: window.$store
      .getters.getSearchHistoryEntries.length
  }))).toEqual({ cached: 0, saved: 2 })
  await expect(storage.locator('.storageSettings')).toHaveAttribute('aria-busy', 'false')

  // Retention removes only the searches last used before its cutoff, in the saved list and its datastore.
  const privacy = await goToSettingsSection(page, 'privacy')
  const retention = privacy.getByRole('group', { name: 'Automatically delete history after (days)' })
    .getByRole('spinbutton', { name: 'Search history', exact: true })
  await retention.fill('3')
  await retention.press('Enter')
  await expect(page.locator('.toast', { hasText: 'History retention has been saved' })).toBeVisible()
  expect(await page.evaluate(async action => ({
    setting: window.$store.getters.getSearchHistoryRetentionDays,
    saved: window.$store.getters.getSearchHistoryEntries.map(entry => entry._id),
    stored: (await window.ftElectron.dbSearchHistory(action)).map(entry => entry._id)
  }), DBActions.GENERAL.FIND)).toEqual({ setting: '3', saved: ['recent search'], stored: ['recent search'] })

  // With search history off, its retention cannot be saved, since saving deletes entries.
  await privacy.locator('label.switch-label').filter({ hasText: 'Remember search history' }).click()
  await expect(retention).toBeHidden()

  await goToSettingsSection(page, 'storage')
  const searchHistory = storage.locator('.storageItem').filter({
    has: page.getByRole('heading', { name: 'Search history', exact: true })
  })
  await searchHistory.getByRole('button', { name: 'Delete search history' }).click()
  await page.getByRole('dialog', { name: 'Delete all saved search history?' })
    .getByRole('button', { name: 'Delete' })
    .click()
  await expect.poll(() => page.evaluate(
    () => window.$store
      .getters.getSearchHistoryEntries.length
  )).toBe(0)
})

test('shows the page before asynchronous size calculation finishes', async ({ app, page }) => {
  await app.electronApp.evaluate(({ ipcMain }, channel) => {
    // Held until the test has seen the page, since navigating there can take longer than any fixed delay.
    const usage = Promise.withResolvers()
    globalThis.__releaseStorageUsage = usage.resolve
    ipcMain.removeHandler(channel)
    ipcMain.handle(channel, async () => {
      await usage.promise
      return {
        downloadRecords: 0,
        videoMetadata: 0,
        subscriptionCache: 0,
        channelIndex: 0,
        searchHistory: 0,
        commentPins: 0,
        history: 0,
        watchStats: 0,
        recommendations: 0,
        playlists: 0,
        profiles: 0,
        settings: 0,
        tabSessions: 0,
        liveReminders: 0,
        ytDlpPlayback: 0,
        httpCache: 0,
        tabPreviews: 0,
        playerCache: 0,
        downloadTools: 0,
        browserCacheData: 0,
        browserRuntimeData: 0,
        otherProfileData: 0,
        profileTotal: 0
      }
    })
  }, IpcChannels.STORAGE_GET_USAGE)

  const storage = await goToSettingsSection(page, 'storage')
  const breakdown = storage.locator('.storageBreakdown')
  await expect(breakdown.locator('.storageTotal')).toContainText('Calculating…')
  await app.electronApp.evaluate(() => globalThis.__releaseStorageUsage())
  await expect(breakdown.locator('.storageTotal')).toContainText('0 B')
  await expect(breakdown.locator('li')).toHaveCount(0)
  await expect(breakdown.locator('.storageBarSegment')).toHaveCount(0)
  for (const buttonName of [
    'Clear subscription and feed cache',
    'Clear saved channels',
    'Clear session search cache',
    'Clear network cache',
    'Clear tab image cache',
    'Clear playback caches',
    'Delete language models',
    'Clear video metadata cache'
  ]) {
    await expect(storage.getByRole('button', { name: buttonName, exact: true })).toBeDisabled()
  }
})

test('reports cleanup rejection instead of success', async ({ app, page }) => {
  await app.electronApp.evaluate(({ ipcMain }, channels) => {
    ipcMain.removeHandler(channels.STORAGE_GET_USAGE)
    ipcMain.handle(channels.STORAGE_GET_USAGE, () => ({
      tabPreviews: 1024,
      otherProfileData: 0,
      profileTotal: 1024
    }))
    ipcMain.removeHandler(channels.STORAGE_CLEAR)
    ipcMain.handle(channels.STORAGE_CLEAR, () => false)
  }, IpcChannels)

  const storage = await goToSettingsSection(page, 'storage')
  await storage.getByRole('button', { name: 'Clear tab image cache' }).click()
  await page.getByRole('dialog', { name: 'Clear tab thumbnails and channel avatars?' })
    .getByRole('button', { name: 'Clear cache' })
    .click()

  await expect(page.locator('.toast', { hasText: 'Cleanup failed' })).toBeVisible()
  await expect(page.locator('.toast', { hasText: 'Storage cleanup finished' })).toHaveCount(0)
})

test('refreshes sizes when database compaction fails', async ({ app, page }) => {
  await app.electronApp.evaluate(({ ipcMain }, channels) => {
    globalThis.__searchHistoryBytes = 1024
    ipcMain.removeHandler(channels.STORAGE_GET_USAGE)
    ipcMain.handle(channels.STORAGE_GET_USAGE, () => ({
      searchHistory: globalThis.__searchHistoryBytes,
      otherProfileData: 0,
      profileTotal: globalThis.__searchHistoryBytes
    }))
    ipcMain.removeHandler(channels.STORAGE_COMPACT_DATABASES)
    ipcMain.handle(channels.STORAGE_COMPACT_DATABASES, () => {
      globalThis.__searchHistoryBytes = 0
      return false
    })
  }, IpcChannels)

  const storage = await goToSettingsSection(page, 'storage')
  const searchHistory = storage.locator('.storageItem').filter({
    has: page.getByRole('heading', { name: 'Search history', exact: true })
  })
  await expect(searchHistory.locator('.storageSize')).toHaveText('1 KiB')
  await searchHistory.getByRole('button', { name: 'Delete search history' }).click()
  await page.getByRole('dialog', { name: 'Delete all saved search history?' })
    .getByRole('button', { name: 'Delete' })
    .click()

  await expect(page.locator('.toast', { hasText: 'Cleanup failed' })).toBeVisible()
  await expect(page.locator('.toast', { hasText: 'Storage cleanup finished' })).toHaveCount(0)
  await expect(searchHistory.locator('.storageSize')).toHaveText('0 B')
})

test('measures again after a cleanup that finished during a measurement', async ({ app, page }) => {
  await app.electronApp.evaluate(({ ipcMain }, channels) => {
    globalThis.__searchHistoryBytes = 1024
    ipcMain.removeHandler(channels.STORAGE_GET_USAGE)
    ipcMain.handle(channels.STORAGE_GET_USAGE, async () => {
      // A scan reads the size before the cleanup, and returns after it.
      const bytes = globalThis.__searchHistoryBytes
      await globalThis.__heldUsage?.promise
      return { searchHistory: bytes, otherProfileData: 0, profileTotal: bytes }
    })
    ipcMain.removeHandler(channels.STORAGE_COMPACT_DATABASES)
    ipcMain.handle(channels.STORAGE_COMPACT_DATABASES, () => {
      globalThis.__searchHistoryBytes = 0
      return true
    })
  }, IpcChannels)

  const storage = await goToSettingsSection(page, 'storage')
  const searchHistory = storage.locator('.storageItem').filter({
    has: page.getByRole('heading', { name: 'Search history', exact: true })
  })
  await expect(searchHistory.locator('.storageSize')).toHaveText('1 KiB')
  await app.electronApp.evaluate(() => { globalThis.__heldUsage = Promise.withResolvers() })
  // Returning to the app measures again.
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(page.locator('.storageSettings[aria-busy="true"]')).toHaveCount(1)
  await searchHistory.getByRole('button', { name: 'Delete search history' }).click()
  await page.getByRole('dialog', { name: 'Delete all saved search history?' })
    .getByRole('button', { name: 'Delete' })
    .click()
  await expect.poll(() => app.electronApp.evaluate(() => globalThis.__searchHistoryBytes)).toBe(0)
  await app.electronApp.evaluate(() => {
    globalThis.__heldUsage.resolve()
    globalThis.__heldUsage = null
  })

  await expect(page.locator('.toast', { hasText: 'Storage cleanup finished' })).toBeVisible()
  await expect(searchHistory.locator('.storageSize')).toHaveText('0 B')
})

test('reports rejected download record cleanup', async ({ app, page }) => {
  await app.electronApp.evaluate(({ ipcMain }, channels) => {
    ipcMain.removeHandler(channels.STORAGE_GET_USAGE)
    ipcMain.handle(channels.STORAGE_GET_USAGE, () => ({
      downloadRecords: 1024,
      otherProfileData: 0,
      profileTotal: 1024
    }))
    ipcMain.removeHandler(channels.YT_DLP_LIST_DOWNLOADS)
    ipcMain.handle(channels.YT_DLP_LIST_DOWNLOADS, () => [{
      id: 'finished-download',
      status: 'completed',
      sizeBytes: 1024
    }])
    ipcMain.removeHandler(channels.YT_DLP_CLEAR_DOWNLOADS)
    ipcMain.handle(channels.YT_DLP_CLEAR_DOWNLOADS, () => false)
  }, IpcChannels)

  const storage = await goToSettingsSection(page, 'storage')
  await storage.getByRole('button', { name: 'Clear download history records' }).click()
  await page.getByRole('dialog', { name: 'Clear all finished download records?' })
    .getByRole('button', { name: 'Clear records' })
    .click()

  await expect(page.locator('.toast', { hasText: 'Cleanup failed' })).toBeVisible()
  await expect(page.locator('.toast', { hasText: 'Storage cleanup finished' })).toHaveCount(0)
})

test('reports rejected yt-dlp playback cleanup', async ({ app, page }) => {
  await app.electronApp.evaluate(({ ipcMain }, channels) => {
    globalThis.__playerCacheBytes = 1024
    ipcMain.removeHandler(channels.STORAGE_GET_USAGE)
    ipcMain.handle(channels.STORAGE_GET_USAGE, () => ({
      ytDlpPlayback: 1024,
      playerCache: globalThis.__playerCacheBytes,
      otherProfileData: 0,
      profileTotal: 1024 + globalThis.__playerCacheBytes
    }))
    ipcMain.removeHandler(channels.STORAGE_CLEAR)
    ipcMain.handle(channels.STORAGE_CLEAR, () => {
      globalThis.__playerCacheBytes = 0
      return true
    })
    ipcMain.removeHandler(channels.YT_DLP_PLAYBACK_CACHE_CLEAR)
    ipcMain.handle(channels.YT_DLP_PLAYBACK_CACHE_CLEAR, () => false)
  }, IpcChannels)

  const storage = await goToSettingsSection(page, 'storage')
  const playbackCaches = storage.locator('.storageItem').filter({
    has: page.getByRole('heading', { name: 'Playback caches', exact: true })
  })
  await expect(playbackCaches.locator('.storageSize')).toHaveText('2 KiB')
  await playbackCaches.getByRole('button', { name: 'Clear playback caches' }).click()
  await page.getByRole('dialog', { name: 'Clear the yt-dlp and player caches?' })
    .getByRole('button', { name: 'Clear cache' })
    .click()

  await expect(page.locator('.toast', { hasText: 'Cleanup failed' })).toBeVisible()
  await expect(page.locator('.toast', { hasText: 'Storage cleanup finished' })).toHaveCount(0)
  await expect(playbackCaches.locator('.storageSize')).toHaveText('1 KiB')
})

test('clears bounded disk caches without touching user data', async ({ app, page }) => {
  // Parallel Xvfb workers share window focus. This test covers cleanup, not the IPC focus guard.
  await app.electronApp.evaluate(({ webContents }) => {
    for (const contents of webContents.getAllWebContents()) {
      Object.defineProperty(contents, 'isFocused', { value: () => true })
    }
  })
  const playerCacheDirectory = path.join(app.userDataDir, 'player_cache')
  const playerCacheFile = path.join(playerCacheDirectory, 'player.js')
  const tabCacheDirectory = path.join(app.userDataDir, 'tab-previews')
  const tabCacheFile = path.join(
    tabCacheDirectory,
    '1c2f1f8e-4c9c-4f0e-8f1a-2b3c4d5e6f70.jpg'
  )
  await Promise.all([
    mkdir(playerCacheDirectory, { recursive: true }),
    mkdir(tabCacheDirectory, { recursive: true })
  ])
  await Promise.all([
    writeFile(playerCacheFile, Buffer.alloc(2 * 1024 * 1024)),
    writeFile(tabCacheFile, Buffer.alloc(1024 * 1024))
  ])

  const storage = await goToSettingsSection(page, 'storage')
  const tabCache = storage.locator('.storageItem').filter({
    has: page.getByRole('heading', { name: 'Tab thumbnails and channel avatars', exact: true })
  })
  const playbackCaches = storage.locator('.storageItem').filter({
    has: page.getByRole('heading', { name: 'Playback caches', exact: true })
  })
  await expect(tabCache.locator('.storageSize')).toHaveText('1 MiB')
  await expect(playbackCaches.locator('.storageSize')).toHaveText('2 MiB')

  await playbackCaches.getByRole('button', { name: 'Clear playback caches' }).click()
  await page.bringToFront()
  await page.getByRole('dialog', { name: 'Clear the yt-dlp and player caches?' })
    .getByRole('button', { name: 'Clear cache' })
    .click()
  await expect.poll(() => access(playerCacheFile).then(() => true, () => false)).toBe(false)
  await expect(playbackCaches.locator('.storageSize')).toHaveText('0 B')
  await expect(playbackCaches.getByRole('button', { name: 'Clear playback caches' }))
    .toBeDisabled()

  await tabCache.getByRole('button', { name: 'Clear tab image cache' }).click()
  await page.bringToFront()
  await page.getByRole('dialog', { name: 'Clear tab thumbnails and channel avatars?' })
    .getByRole('button', { name: 'Clear cache' })
    .click()
  await expect.poll(() => access(tabCacheFile).then(() => true, () => false)).toBe(false)

  // Active tabs may immediately recreate their thumbnails after cleanup.
  await expect(tabCache.locator('.storageSize')).not.toHaveText('1 MiB')
  expect(await page.evaluate(() => (
    window.$store
      .getters.getSearchHistoryEntries.length
  ))).toBe(1)
})

test('lists the downloaded language models on their own and deletes them', async ({ app, page }) => {
  const mebibyte = 1024 * 1024
  await app.electronApp.evaluate(({ ipcMain }, { channels, mebibyte }) => {
    ipcMain.removeHandler(channels.STORAGE_GET_USAGE)
    ipcMain.handle(channels.STORAGE_GET_USAGE, () => ({
      // The browser storage holds the models.
      browserRuntimeData: 5 * mebibyte,
      otherProfileData: 0,
      profileTotal: 5 * mebibyte
    }))
    ipcMain.removeHandler(channels.YT_DLP_LIST_DOWNLOADS)
    ipcMain.handle(channels.YT_DLP_LIST_DOWNLOADS, () => [])
  }, { channels: IpcChannels, mebibyte })
  await page.evaluate(async (size) => {
    const root = await navigator.storage.getDirectory()
    const translation = await root.getDirectoryHandle('translation', { create: true })
    const model = await (await translation.getDirectoryHandle('models', { create: true }))
      .getDirectoryHandle('de-en', { create: true })
    const write = async (name, contents) => {
      const writable = await (await model.getFileHandle(name, { create: true })).createWritable()
      await writable.write(contents)
      await writable.close()
    }
    await write('model.bin', new Uint8Array(size))
    await write('info.json', JSON.stringify({
      sourceLanguage: 'de',
      targetLanguage: 'en',
      version: '1.0',
      files: { model: { name: 'model.bin', size } }
    }))
  }, 2 * mebibyte)

  const storage = await goToSettingsSection(page, 'storage')
  const breakdown = storage.locator('.storageBreakdown')
  await expect.poll(() => chartSizes(breakdown)).toEqual(expect.arrayContaining([
    ['browser-runtime', '3 MiB', '60%'],
    ['language-models', '2 MiB', '40%']
  ]))
  const languageModels = storage.locator('.storageItem').filter({
    has: page.getByRole('heading', { name: 'Language models', exact: true })
  })
  await expect(languageModels.locator('.storageSize')).toHaveText('2 MiB')

  await languageModels.getByRole('button', { name: 'Delete language models' }).click()
  await page.getByRole('dialog', { name: 'Delete all downloaded language models?' })
    .getByRole('button', { name: 'Yes, Delete' })
    .click()
  await expect(languageModels.locator('.storageSize')).toHaveText('0 B')
  await expect(languageModels.getByRole('button', { name: 'Delete language models' })).toBeDisabled()
  expect(await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    const models = await (await root.getDirectoryHandle('translation')).getDirectoryHandle('models')
    return (await Array.fromAsync(models.keys())).length
  })).toBe(0)

  await languageModels.getByRole('button', { name: 'Manage language models' }).click()
  await expect(page.locator('.settingsWindow [data-settings-tab="language"]')).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('heading', { name: 'Translation', exact: true })).toBeVisible()
})

test.describe('clearing playlists', () => {
  test.use({
    seed: {
      settings: { currentLocale: 'en-US', quickBookmarkTargetPlaylistId: 'mine' },
      playlists: [{
        _id: 'mine',
        playlistName: 'Mine',
        protected: false,
        videos: [{ videoId: 'aaaaaaaaaaa', title: 'Saved video', playlistItemId: 'item-1', timeAdded: 1 }],
        createdAt: 1,
        lastUpdatedAt: 1
      }],
      history: [{
        _id: 'aaaaaaaaaaa',
        videoId: 'aaaaaaaaaaa',
        title: 'Saved video',
        author: 'Test Channel',
        authorId: 'UC-test-channel-id',
        lengthSeconds: 60,
        watchProgress: 10,
        timeWatched: 1,
        type: 'video',
        lastViewedPlaylistId: 'mine',
        lastViewedPlaylistType: 'user',
        lastViewedPlaylistItemId: 'item-1'
      }]
    }
  })

  test('recreates the default playlists and unlinks history in every window', async ({ app, page }) => {
    const otherWindow = await openNewWindowFromTabBar(app, page)
    await waitForAppReady(otherWindow)
    const playlistIds = target => target.evaluate(() => window.$store.getters.getAllPlaylists.map(playlist => playlist._id).sort())
    const lastViewedPlaylistId = target => target.evaluate(() => window.$store.getters.getHistoryCacheById.aaaaaaaaaaa?.lastViewedPlaylistId ?? null)
    await expect.poll(() => playlistIds(otherWindow)).toEqual(['mine'])
    await expect.poll(() => lastViewedPlaylistId(otherWindow)).toBe('mine')

    const storage = await goToSettingsSection(page, 'storage')
    await storage.getByRole('button', { name: 'Remove all playlists' }).click()
    await page.getByRole('dialog', { name: 'Are you sure you want to remove all your playlists?' })
      .getByRole('button', { name: 'Yes, Delete' })
      .click()
    await expect(page.locator('.toast', { hasText: 'Storage cleanup finished' })).toBeVisible()

    for (const target of [page, otherWindow]) {
      await expect.poll(() => playlistIds(target)).toEqual(['favorites', 'watchLater'])
      await expect.poll(() => lastViewedPlaylistId(target)).toBe(null)
    }
    const storedHistory = await page.evaluate(action => window.ftElectron.dbHistory(action), DBActions.GENERAL.FIND)
    expect(storedHistory.map(record => JSON.parse(record)))
      .toEqual([expect.not.objectContaining({ lastViewedPlaylistId: expect.anything() })])
    // Quick bookmarks need a target that exists, without restarting the app.
    expect(await page.evaluate(() => window.$store.getters.getQuickBookmarkTargetPlaylistId)).toBe('favorites')
  })
})

test.describe('factory reset', () => {
  const partialFolder = path.join(tmpdir(), `opentubex-download-factory-reset-${process.pid}-${Date.now()}`)
  test.use({
    seed: {
      settings: { currentLocale: 'en-US' },
      playlists: [{ _id: 'factory-reset-playlist', playlistName: 'Reset me', protected: false, createdAt: 1, lastUpdatedAt: 1, videos: [] }],
      searchHistory: [{ _id: 'saved search', lastUpdatedAt: 1 }],
      downloads: [{
        id: 1,
        videoId: 'aaaaaaaaaaa',
        playlistId: '',
        playlistKey: '',
        title: 'Paused video',
        thumbnail: '',
        mode: 'video',
        template: '',
        status: 'paused',
        queuePosition: 1,
        percent: 50,
        speed: null,
        eta: null,
        destination: null,
        destinations: [],
        temporaryFolder: partialFolder,
        errorMessage: null
      }]
    }
  })

  test('starts like the first time without data or partial downloads, but keeps saved videos', async ({ app, page }) => {
    await mkdir(partialFolder)
    await writeFile(path.join(partialFolder, 'video.mp4.part'), 'partial')
    // Portable builds can have their downloads beside the app data.
    const videoFolder = path.join(app.userDataDir, 'Videos')
    await mkdir(videoFolder)
    await writeFile(path.join(videoFolder, 'video.mp4'), 'video')
    await choosePickerPaths(app, page, { ytDlpDownloadFolderPath: videoFolder })
    await app.electronApp.evaluate(({ app, webContents }) => {
      // Parallel Xvfb workers share window focus. This test covers the reset, not the IPC focus guard.
      for (const contents of webContents.getAllWebContents()) {
        Object.defineProperty(contents, 'isFocused', { value: () => true })
      }
      // The test starts the app again itself.
      app.relaunch = () => true
    })

    const storage = await goToSettingsSection(page, 'storage')
    await storage.getByRole('button', { name: 'Factory reset' }).click()
    const closed = app.electronApp.waitForEvent('close')
    await page.getByRole('dialog', { name: 'Reset OpenTubeX and delete all its data on this device?' })
      .getByRole('button', { name: 'Factory reset' })
      .click()
    await closed
    expect(await access(partialFolder).then(() => true, () => false)).toBe(false)

    Object.assign(app, await launchApp(app.userDataDir))
    await expect(app.page.locator('.tutorialOverlay')).toBeVisible()
    expect(await app.page.evaluate(() => ({
      playlists: window.$store.getters.getAllPlaylists.map(playlist => playlist.playlistName),
      searches: window.$store.getters.getSearchHistoryEntries.length,
      downloadFolder: window.$store.getters.getYtDlpDownloadFolderPath
    }))).toEqual({ playlists: expect.not.arrayContaining(['Reset me']), searches: 0, downloadFolder: '' })
    expect(await readdir(videoFolder)).toEqual(['video.mp4'])
    // The reset also turned the close confirmation back on, which would keep the app open after the test.
    await app.page.evaluate(() => window.ftElectron.dbSettings(2, { _id: 'confirmCloseApp', value: false }))
  })
})

test.describe('compact storage settings', () => {
  test.use({
    seed: {
      settings: {
        baseTheme: 'openTubeXDark',
        currentLocale: 'en-US',
        uiScale: 95
      }
    }
  })

  test('fits a narrow settings window without horizontal scrolling', async ({ app, attachScreenshot, page }) => {
    await setWindowSize(app, page, { width: 620, height: 720 })
    await goToSettingsSection(page, 'storage')
    const content = page.locator('.settingsContent')
    expect(await content.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
    await attachScreenshot('compact dark storage settings')
  })
})
