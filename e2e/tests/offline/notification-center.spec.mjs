import { chooseSelectOption, test, expect, goTo, goToSettingsSection, readSettings, sel, setWindowSize, mainProfile, waitForAppReady } from '../../helpers/app.mjs'

const shortcutModifier = process.platform === 'darwin' ? 'Meta' : 'Control'

const CHANNEL_ID = `UC${'0'.repeat(22)}`

const seed = {
  settings: { currentLocale: 'en-US', fetchSubscriptionsAutomatically: false },
  profiles: [mainProfile([{ id: CHANNEL_ID, name: 'Alpha Channel', thumbnail: '', notificationFeedTypes: ['videos', 'shorts', 'live', 'posts'] }])]
}

test.use({ seed })

const withSettings = settings => ({ seed: { ...seed, settings: { ...seed.settings, ...settings } } })

const SYNC_KEY = Buffer.alloc(32, 1).toString('base64')
const SYNC_SALT = Buffer.alloc(16, 2).toString('base64')
// A server that would sync nothing but notifications
const SYNC_SETTINGS = {
  syncServerEnabled: false,
  syncServerAutoSync: false,
  syncServerUrl: 'https://sync-notifications.example',
  syncServerToken: 'test-token',
  syncServerPrivacyMode: 'enhanced',
  syncServerPrivacyKey: SYNC_KEY,
  syncServerPrivacySalt: SYNC_SALT,
  syncServerSyncSubscriptions: false,
  syncServerSyncPlaylists: false,
  syncServerSyncHistory: false,
  syncServerSyncProfiles: false,
  syncServerSyncSettings: false,
  syncServerSyncSessions: false,
  syncServerSyncWatchStats: false,
  syncServerSyncLiveReminders: false,
}

/**
 * Replaces system notifications with a record of them, and decides whether the
 * app counts as in use, since a test window's focus depends on the display.
 * @param {{ electronApp: import('@playwright/test').ElectronApplication }} app
 * @param {{ supported?: boolean, foreground?: boolean }} [options]
 */
function mockSystemNotifications({ electronApp }, { supported = true, foreground = false } = {}) {
  return electronApp.evaluate(({ BrowserWindow, Notification, net }, { supported, foreground }) => {
    globalThis.shownNotifications = []
    globalThis.systemNotifications = []
    // Thumbnails fail right away instead of delaying system notifications.
    const fetch = net.fetch
    net.fetch = (url, ...options) => String(url).includes('/vi/') ? Promise.reject(new Error('No thumbnails offline')) : fetch(url, ...options)
    // CI has no notification server.
    Notification.isSupported = () => supported
    Notification.prototype.show = function () {
      globalThis.shownNotifications.push({ title: this.title, body: this.body })
      globalThis.systemNotifications.push(this)
    }
    Notification.prototype.close = function () {
      this.closedByApp = true
    }
    BrowserWindow.getFocusedWindow = () => foreground ? BrowserWindow.getAllWindows()[0] : null
  }, { supported, foreground })
}

const shownNotifications = ({ electronApp }) => electronApp.evaluate(() => globalThis.shownNotifications)

/**
 * The bodies of the system notifications the app closed.
 * @param {{ electronApp: import('@playwright/test').ElectronApplication }} app
 */
const closedNotifications = ({ electronApp }) => electronApp.evaluate(() => (
  globalThis.systemNotifications.filter(notification => notification.closedByApp).map(notification => notification.body)
))

/**
 * Acts on a system notification as the user would.
 * @param {{ electronApp: import('@playwright/test').ElectronApplication }} app
 * @param {string} body
 * @param {'click' | 'close' | 'action'} event
 * @param {{ reason?: string, actionIndex?: number }} [details]
 */
const emitSystemNotification = ({ electronApp }, body, event, details = {}) => electronApp.evaluate((_electron, { body, event, details }) => {
  globalThis.systemNotifications.find(notification => notification.body === body).emit(event, details)
}, { body, event, details })

/**
 * Reports new uploads from the channel until the main process announces them.
 * @param {import('@playwright/test').Page} page
 * @param {string[]} ids
 * @param {() => Promise<number>} [announced] counts the announced uploads, by default in the bell
 */
async function announceUploads(page, ids, announced) {
  const observe = (feedIds) => page.evaluate(({ channelId, feedIds }) => (
    window.ftElectron.subscriptionAutoRefresh.observeUploads({
      channelId,
      feedType: 'videos',
      entries: feedIds.map(id => ({ id, title: `Upload ${id}`, published: Date.now(), live: false, upcoming: false, membersOnly: false }))
    })
  ), { channelId: CHANNEL_ID, feedIds })
  const historyLength = announced ?? (() => page.evaluate(async () => (await window.ftElectron.notificationHistory.list()).length))

  // The renderer configures the main process once its data is ready. Fresh IDs
  // per attempt keep an attempt that races the configuration from blocking later ones.
  // They have the length of real ones, so their links count as video links.
  let attempt = 0
  const attemptIds = () => ids.map(id => `${id}-${attempt}`.padStart(11, '0'))
  await expect.poll(async () => {
    attempt++
    await observe([`seed${attempt}`])
    await observe([...attemptIds(), `seed${attempt}`])
    return historyLength()
  }).toBe(ids.length)
  return attemptIds()
}

test('the bell lists system notifications and opens them', async ({ app, page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await mockSystemNotifications(app)
  const [first, second] = await announceUploads(page, ['b', 'a'])
  // The bell keeps a copy; the system still shows every notification, once its thumbnail loaded or failed.
  await expect.poll(() => shownNotifications(app)).toStrictEqual([
    { title: 'Alpha Channel', body: `Upload ${first}` },
    { title: 'Alpha Channel', body: `Upload ${second}` }
  ])

  // Video notifications keep their thumbnails, which follow the thumbnail settings.
  expect((await page.evaluate(() => window.ftElectron.notificationHistory.list())).map(entry => entry.thumbnail)).toStrictEqual([
    `https://i.ytimg.com/vi/${second}/mqdefault.jpg`,
    `https://i.ytimg.com/vi/${first}/mqdefault.jpg`
  ])
  const bell = page.locator('.notificationCenter')
  await expect(bell).toHaveAttribute('data-unread-count', '2')
  await page.getByRole('button', { name: 'Notifications (2 unread)', exact: true }).click()
  const dropdown = page.locator('.notificationCenterDropdown')
  const entries = dropdown.locator('.notificationEntry')
  const markRead = dropdown.getByRole('button', { name: 'Mark as read', exact: true })
  await expect(entries).toHaveCount(2)
  await expect(entries.locator('.notificationThumbnail')).toHaveCount(2)
  // The newest notification comes first.
  await expect(entries.nth(0)).toContainText('Alpha Channel')
  await expect(entries.nth(0)).toContainText(`Upload ${second}`)
  await expect(entries.nth(1)).toContainText(`Upload ${first}`)
  // Looking at the list leaves its entries unread.
  await expect(markRead).toHaveCount(2)

  // Opening an entry marks it read, and uploads open in a new tab.
  await entries.nth(1).click()
  await expect(page.locator(sel.tabs)).toHaveCount(2)
  await expect(page.locator(sel.tabs).nth(1)).toHaveClass(/active/)
  await expect(page).toHaveURL(new RegExp(`#/watch/${first}$`))
  await expect(dropdown).toHaveCount(0)
  await expect(bell).toHaveAttribute('data-unread-count', '1')

  await page.getByRole('button', { name: 'Notifications (1 unread)', exact: true }).click()
  await expect(markRead).toHaveCount(1)
  await markRead.click()
  await expect(markRead).toHaveCount(0)
  // The dropdown stays open after its button disappears.
  await expect(entries).toHaveCount(2)
  await expect(bell).not.toHaveAttribute('data-unread-count')
  await expect(page.getByRole('button', { name: 'Notifications', exact: true })).toBeVisible()

  await dropdown.getByRole('button', { name: 'Clear all', exact: true }).click()
  await expect(dropdown.getByText('No notifications yet')).toBeVisible()
  await expect(dropdown.getByRole('button', { name: 'Clear all', exact: true })).toHaveCount(0)
})

test('middle and Ctrl clicks open notifications in new tabs', async ({ app, page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await mockSystemNotifications(app)
  const [first, second] = await announceUploads(page, ['b', 'a'])
  const bell = page.locator('.notificationCenter')
  await page.getByRole('button', { name: 'Notifications (2 unread)', exact: true }).click()
  const dropdown = page.locator('.notificationCenterDropdown')
  const entries = dropdown.locator('.notificationEntry')
  const startUrl = page.url()

  // Ctrl+Alt leaves the tab unloaded, so it shows the video's title instead of its route.
  await entries.nth(1).click({ button: 'middle', modifiers: ['Control', 'Alt'] })
  await expect(page.locator(sel.tabs)).toHaveCount(2)
  await expect(page.locator(sel.tabs).first()).toHaveClass(/active/)
  await expect(page.locator(sel.tabs).nth(1)).toHaveClass(/unloaded/)
  await expect(page.locator(sel.tabs).nth(1).locator('.tabTitleText')).toHaveText(`Upload ${first}`)
  await expect.poll(() => page.evaluate(async () => {
    const state = await window.ftElectron.tabs.getState()
    return state.tabs.find(tab => tab.id !== state.activeTabId)?.route.fullPath
  })).toBe(`/watch/${first}`)
  expect(page.url()).toBe(startUrl)
  // The list stays open for more background tabs, and the opened entry is read.
  await expect(entries).toHaveCount(2)
  await expect(bell).toHaveAttribute('data-unread-count', '1')

  // The list opens the tab itself instead of leaving it to Chromium's new-window fallback.
  await app.electronApp.evaluate(({ BrowserWindow }) => {
    globalThis.windowOpenRequests = 0
    BrowserWindow.getAllWindows()[0].webContents.setWindowOpenHandler(() => {
      globalThis.windowOpenRequests++
      return { action: 'deny' }
    })
  })
  // Ctrl or Cmd+click opens a background tab too, unless new tabs switch.
  await entries.nth(0).click({ modifiers: [shortcutModifier] })
  await expect(page.locator(sel.tabs)).toHaveCount(3)
  expect(await app.electronApp.evaluate(() => globalThis.windowOpenRequests)).toBe(0)
  await expect(page.locator(sel.tabs).first()).toHaveClass(/active/)
  expect(page.url()).toBe(startUrl)
  await expect(entries).toHaveCount(2)
  await expect(bell).not.toHaveAttribute('data-unread-count')

  await page.evaluate(() => window.$store.dispatch('updateSwitchToNewTabs', true))
  await entries.nth(0).click({ modifiers: [shortcutModifier] })
  await expect(page.locator(sel.tabs)).toHaveCount(4)
  await expect(page).toHaveURL(new RegExp(`#/watch/${second}$`))
  await expect(dropdown).toHaveCount(0)
})

test('the list stays open behind the context menu of a notification', async ({ app, page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await mockSystemNotifications(app)
  const [upload] = await announceUploads(page, ['a'])
  await page.getByRole('button', { name: 'Notifications (1 unread)', exact: true }).click()
  const dropdown = page.locator('.notificationCenterDropdown')
  const entry = dropdown.locator('.notificationEntry')
  const menu = page.locator('.contextMenu')

  // The menu of a video takes focus from the list.
  await entry.click({ button: 'right' })
  await expect(menu.getByRole('menuitem').first()).toBeFocused()
  await expect(dropdown).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(entry).toBeFocused()
  await expect(dropdown).toBeVisible()

  // Its commands leave the list open for more.
  await entry.click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Open in a New Tab', exact: true }).click()
  await expect(page.locator(sel.tabs)).toHaveCount(2)
  await expect.poll(() => page.evaluate(async () => (await window.ftElectron.tabs.getState()).tabs.map(tab => tab.route.fullPath)))
    .toContain(`/watch/${upload}`)
  await expect(menu).toHaveCount(0)
  await expect(dropdown).toBeVisible()

  // Focus that leaves the list still closes it.
  const outside = page.locator('#app')
  await outside.click({ position: { x: 5, y: 300 } })
  await expect(dropdown).toHaveCount(0)

  // Also after the notification was removed elsewhere while its menu was open.
  await page.getByRole('button', { name: 'Notifications', exact: true }).click()
  await entry.click({ button: 'right' })
  await expect(menu.getByRole('menuitem').first()).toBeFocused()
  await page.evaluate(async () => {
    const [{ id }] = await window.ftElectron.notificationHistory.list()
    await window.ftElectron.notificationHistory.remove(id)
  })
  await expect(entry).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(dropdown).toBeVisible()
  await outside.click({ position: { x: 5, y: 300 } })
  await expect(dropdown).toHaveCount(0)
})

test('read notifications can be cleared one at a time', async ({ app, page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await mockSystemNotifications(app)
  const [first] = await announceUploads(page, ['b', 'a'])

  await page.getByRole('button', { name: 'Notifications (2 unread)', exact: true }).click()
  const dropdown = page.locator('.notificationCenterDropdown')
  const entries = dropdown.locator('.notificationEntry')
  const clear = dropdown.getByRole('button', { name: 'Clear', exact: true })
  // Unread entries offer marking them read instead.
  await expect(clear).toHaveCount(0)
  await dropdown.getByRole('button', { name: 'Mark as read', exact: true }).first().click()
  await expect(clear).toHaveCount(1)

  await clear.click()
  // The dropdown stays open after the entry and its button disappear.
  await expect(entries).toHaveCount(1)
  await expect(entries).toContainText(`Upload ${first}`)
  await expect(dropdown.getByRole('button', { name: 'Mark as read', exact: true })).toHaveCount(1)
  await expect.poll(async () => (await page.evaluate(() => window.ftElectron.notificationHistory.list())).map(entry => entry.body))
    .toStrictEqual([`Upload ${first}`])
})

test.describe('thumbnail buttons', () => {
  test.use(withSettings({ extraThumbnailAction: 'history' }))

  test('save videos to playlists, and marking one as watched clears its notification', async ({ app, page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await mockSystemNotifications(app)
    const [first, second] = await announceUploads(page, ['b', 'a'])
    // The details of partly watched videos load from the history instead of the network.
    await page.evaluate(videoIds => Promise.all(videoIds.map(videoId => window.$store.dispatch('updateHistory', {
      videoId,
      title: `Upload ${videoId}`,
      author: 'Alpha Channel',
      authorId: '',
      published: 1,
      description: '',
      viewCount: 1,
      lengthSeconds: 100,
      watchProgress: 10,
      isWatched: false,
      timeWatched: 1,
      isLive: false,
      type: 'video'
    }))), [first, second])
    const savedVideos = () => page.evaluate(() => window.$store.getters.getQuickBookmarkPlaylist.videos
      .map(({ videoId, author, lengthSeconds }) => ({ videoId, author, lengthSeconds })))

    await page.getByRole('button', { name: 'Notifications (2 unread)', exact: true }).click()
    const dropdown = page.locator('.notificationCenterDropdown')
    const rows = dropdown.locator('.notificationRow')
    const newest = rows.filter({ hasText: `Upload ${second}` })
    const playlistName = await page.evaluate(() => window.$store.getters.getQuickBookmarkPlaylist.playlistName)
    await newest.hover()
    await newest.getByRole('button', { name: `Add to ${playlistName}`, exact: true }).click()
    await expect.poll(savedVideos).toStrictEqual([{ videoId: second, author: 'Alpha Channel', lengthSeconds: 100 }])

    // The playlists open over the list, which stays open behind them.
    await newest.getByRole('button', { name: 'Add to Playlist', exact: true }).click()
    const playlist = page.getByRole('option', { name: playlistName })
    await expect(playlist).toHaveAttribute('aria-selected', 'true')
    await playlist.click()
    await expect.poll(savedVideos).toStrictEqual([])
    await page.keyboard.press('Escape')
    await expect(playlist).toHaveCount(0)
    await expect(rows).toHaveCount(2)

    await newest.getByRole('button', { name: 'Mark As Watched', exact: true }).click()
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText(`Upload ${first}`)
    await expect.poll(async () => (await page.evaluate(() => window.ftElectron.notificationHistory.list())).map(entry => entry.body))
      .toStrictEqual([`Upload ${first}`])

    // Leaving the playlists for the page closes both.
    await rows.hover()
    await rows.getByRole('button', { name: 'Add to Playlist', exact: true }).click()
    await expect(playlist).toBeVisible()
    await page.locator('#app').click({ position: { x: 5, y: 300 } })
    await expect(playlist).toHaveCount(0)
    await expect(dropdown).toHaveCount(0)
  })
})

test('the buttons of system notifications act on their videos, also without a window', async ({ app, page }) => {
  await mockSystemNotifications(app)
  const [first, second, third] = await announceUploads(page, ['c', 'b', 'a'])
  // The details load from the history instead of the network.
  await page.evaluate(videoIds => Promise.all(videoIds.map(videoId => window.$store.dispatch('updateHistory', {
    videoId,
    title: `Upload ${videoId}`,
    author: 'Alpha Channel',
    authorId: '',
    published: 1,
    description: '',
    viewCount: 1,
    lengthSeconds: 100,
    watchProgress: 10,
    isWatched: false,
    timeWatched: 1,
    isLive: false,
    type: 'video'
  }))), [first, second, third])
  await expect.poll(async () => (await shownNotifications(app)).length).toBe(3)
  const buttons = await app.electronApp.evaluate(() => globalThis.systemNotifications[0].actions.map(({ text }) => text))
  expect(buttons).toStrictEqual(['Watch Later', 'Add to Queue', 'Mark As Watched'])
  const press = (videoId, label) => emitSystemNotification(app, `Upload ${videoId}`, 'action', { actionIndex: buttons.indexOf(label) })

  await press(first, 'Mark As Watched')
  await expect.poll(() => page.evaluate(id => {
    const { isWatched, watchProgress } = window.$store.getters.getHistoryCacheById[id]
    return { isWatched, watchProgress }
  }, first)).toStrictEqual({ isWatched: true, watchProgress: 10 })
  await expect.poll(async () => (await page.evaluate(() => window.ftElectron.notificationHistory.list())).map(({ body }) => body).sort()).toStrictEqual([`Upload ${second}`, `Upload ${third}`].sort())

  // The app can run without a window, such as for background refreshes, and opens one for the button.
  await page.evaluate(() => window.$store.dispatch('updateEnableClosedAppSubscriptionRefresh', true))
  await expect.poll(() => app.electronApp.evaluate(({ app }) => app.getAppMetrics().some(process => process.name === 'Subscription refresh'))).toBe(true)
  await Promise.all([
    page.waitForEvent('close'),
    app.electronApp.evaluate(({ BrowserWindow }) => { for (const window of BrowserWindow.getAllWindows()) window.destroy() })
  ])
  const opened = app.electronApp.waitForEvent('window')
  await press(second, 'Mark As Watched')
  await press(third, 'Mark As Watched')
  const newPage = await opened
  await waitForAppReady(newPage)
  await expect.poll(() => newPage.evaluate(ids => ids.map(id => window.$store.getters.getHistoryCacheById[id]?.isWatched), [second, third]))
    .toStrictEqual([true, true])
  await expect.poll(() => newPage.evaluate(() => window.ftElectron.notificationHistory.list())).toStrictEqual([])
  expect(await app.electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(window => window.isVisible()))).toStrictEqual([false])
})

test('notifications appear in the app instead of the system while it is in use', async ({ app, page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await mockSystemNotifications(app, { foreground: true })
  // Notifications the user turned on are not routine, so they stay with only important ones.
  await page.evaluate(() => window.$store.dispatch('updateOnlyShowImportantToasts', true))
  const [upload] = await announceUploads(page, ['a'])
  expect(await shownNotifications(app)).toStrictEqual([])

  const toast = page.locator('.toast', { hasText: `Alpha Channel: Upload ${upload}` })
  await expect(toast).toBeVisible()
  await expect(page.locator('.notificationCenter')).toHaveAttribute('data-unread-count', '1')
  await toast.click()
  await expect(page.locator(sel.tabs)).toHaveCount(2)
  await expect(page.locator(sel.tabs).nth(1)).toHaveClass(/active/)
  await expect(page).toHaveURL(new RegExp(`#/watch/${upload}$`))
  await expect(page.locator('.notificationCenter')).not.toHaveAttribute('data-unread-count')
})

test('system notifications load the video thumbnail through the app session', async ({ app, page }) => {
  await mockSystemNotifications(app)
  await app.electronApp.evaluate(({ nativeImage, net }) => {
    globalThis.fetchedImages = []
    globalThis.createdImages = 0
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
    net.fetch = async url => {
      globalThis.fetchedImages.push(String(url))
      return new Response(png, { headers: { 'content-type': 'image/png' } })
    }
    const createFromBuffer = nativeImage.createFromBuffer
    nativeImage.createFromBuffer = (...args) => {
      globalThis.createdImages++
      return createFromBuffer(...args)
    }
  })
  const [upload] = await announceUploads(page, ['a'], async () => (await shownNotifications(app)).length)
  expect(await app.electronApp.evaluate(() => globalThis.fetchedImages)).toStrictEqual([`https://i.ytimg.com/vi/${upload}/mqdefault.jpg`])
  expect(await app.electronApp.evaluate(() => globalThis.createdImages)).toBe(1)
})

test('system notifications follow thumbnail settings changed after a reminder was set', async ({ app, page }) => {
  await mockSystemNotifications(app)
  await app.electronApp.evaluate(({ net }) => {
    globalThis.fetchedImages = []
    net.fetch = async url => {
      globalThis.fetchedImages.push(String(url))
      throw new Error('No thumbnails offline')
    }
  })
  const videoId = 'abcdefghijk'
  await page.evaluate(videoId => window.ftElectron.liveReminder.schedule({
    videoId,
    startTimestamp: Date.now() + 2000,
    notificationTitle: 'Premiere starting',
    notificationBody: 'Starting now',
    thumbnail: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`
  }), videoId)
  await page.evaluate(() => window.$store.dispatch('updateBlurThumbnails', true))

  await expect.poll(async () => (await shownNotifications(app)).map(notification => notification.title)).toStrictEqual(['Premiere starting'])
  expect(await app.electronApp.evaluate(() => globalThis.fetchedImages)).toStrictEqual([])
})

test('system notifications leave out thumbnails that a profile with its own settings blurs', async ({ app, page }) => {
  await mockSystemNotifications(app)
  await app.electronApp.evaluate(({ net }) => {
    globalThis.fetchedImages = []
    net.fetch = async url => {
      globalThis.fetchedImages.push(String(url))
      throw new Error('No thumbnails offline')
    }
  })
  // Only the car profile blurs them, so the shared settings still show them.
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('createProfile', { name: 'Car', bgColor: '#000000', textColor: '#FFFFFF', subscriptions: [], ownSettings: true })
    store.dispatch('updateActiveProfile', store.getters.getProfileList.find(profile => profile.name === 'Car')._id)
    await store.dispatch('updateBlurThumbnails', true)
  })
  const videoId = 'abcdefghijk'
  await page.evaluate(videoId => window.ftElectron.liveReminder.schedule({
    videoId,
    startTimestamp: Date.now() + 2000,
    notificationTitle: 'Premiere starting',
    notificationBody: 'Starting now',
    thumbnail: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`
  }), videoId)

  await expect.poll(async () => (await shownNotifications(app)).map(notification => notification.title)).toStrictEqual(['Premiere starting'])
  expect(await app.electronApp.evaluate(() => globalThis.fetchedImages)).toStrictEqual([])
  expect(readSettings(app.userDataDir).blurThumbnails).not.toBe(true)
})

test('the bell records notifications the system cannot show', async ({ app, page }) => {
  await mockSystemNotifications(app, { supported: false })
  await announceUploads(page, ['a'])
  expect(await shownNotifications(app)).toStrictEqual([])
  await expect(page.getByRole('button', { name: 'Notifications (1 unread)', exact: true })).toBeVisible()
})

/**
 * Scrolls a filled list to its end, clears it, and checks that the scroll range shrank with it.
 * @param {import('@playwright/test').Locator} container
 * @param {import('@playwright/test').Locator} scroller
 */
async function clearScrolledList(container, scroller) {
  await expect(scroller).toHaveAttribute('data-overlayscrollbars-viewport')
  await scroller.evaluate(element => { element.scrollTop = element.scrollHeight })
  await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBeGreaterThan(0)

  await container.getByRole('button', { name: 'Clear all', exact: true }).click()
  await expect(container.getByText('No notifications yet')).toBeVisible()
  await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBe(0)
  await expect(scroller.locator(':scope > .os-scrollbar-vertical')).toHaveClass(/os-scrollbar-unusable/)
}

/**
 * Scrolls a list of read entries to its end, clears the last one, and checks
 * that the list still ends at the bottom of the shrunk scroll range.
 * @param {import('@playwright/test').Locator} container
 * @param {import('@playwright/test').Locator} scroller
 */
async function clearLastOfScrolledList(container, scroller) {
  await container.getByRole('button', { name: 'Mark all as read', exact: true }).click()
  const entries = container.locator('.notificationEntry')
  const count = await entries.count()
  await expect(scroller).toHaveAttribute('data-overlayscrollbars-viewport')
  await scroller.evaluate(element => { element.scrollTop = element.scrollHeight })
  await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBeGreaterThan(0)

  await container.getByRole('button', { name: 'Clear', exact: true }).last().click()
  await expect(entries).toHaveCount(count - 1)
  // Fractional UI scales leave subpixel offsets that scrollTop rounds.
  await expect.poll(() => scroller.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop))
    .toBeLessThan(2)
  const [last, viewport] = await Promise.all([entries.last().boundingBox(), scroller.boundingBox()])
  expect(last.y + last.height).toBeLessThan(viewport.y + viewport.height + 2)
  expect(viewport.y + viewport.height - (last.y + last.height)).toBeLessThan(last.height)
}

const UPLOADS = Array.from({ length: 12 }, (_, index) => `upload${index}`)

test('clearing a scrolled list leaves a valid scroll range', { tag: '@scale' }, async ({ app, page }) => {
  // Dismissals shrink the range gradually.
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await mockSystemNotifications(app)
  await setWindowSize(app, page, { width: 1000, height: 760 })
  await announceUploads(page, UPLOADS)

  await page.getByRole('button', { name: 'Notifications (12 unread)', exact: true }).click()
  const dropdown = page.locator('.notificationCenterDropdown')
  await clearScrolledList(dropdown, dropdown.locator('.iconDropdownContent'))
})

test('clearing one entry of a scrolled list leaves a valid scroll range', { tag: '@scale' }, async ({ app, page }) => {
  // Dismissals shrink the range gradually.
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await mockSystemNotifications(app)
  await setWindowSize(app, page, { width: 1000, height: 760 })
  await announceUploads(page, UPLOADS)

  await page.getByRole('button', { name: 'Notifications (12 unread)', exact: true }).click()
  const dropdown = page.locator('.notificationCenterDropdown')
  await clearLastOfScrolledList(dropdown, dropdown.locator('.iconDropdownContent'))
})

test('phone layouts show the list in a sheet', { tag: '@scale' }, async ({ app, page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await mockSystemNotifications(app)
  await setWindowSize(app, page, { width: 420, height: 760 })
  const uploads = await announceUploads(page, UPLOADS)

  const bell = page.getByRole('button', { name: 'Notifications (12 unread)', exact: true })
  await bell.click()
  const sheet = page.getByRole('dialog', { name: 'Notifications', exact: true })
  await sheet.locator('.notificationEntry').first().click()
  await expect(page).toHaveURL(new RegExp(`#/watch/${uploads.at(-1)}$`))
  await expect(sheet).toHaveCount(0)

  await page.getByRole('button', { name: 'Notifications (11 unread)', exact: true }).click()
  await clearLastOfScrolledList(sheet, sheet.locator('.notificationSheetScroller'))
  await clearScrolledList(sheet, sheet.locator('.notificationSheetScroller'))
})

test('the notification setting turns the bell and the notification options off and on', async ({ app, page }) => {
  await expect(page.locator('.notificationCenter')).toBeVisible()
  const general = await goToSettingsSection(page, 'general-notifications')
  const mode = general.locator('.select').filter({ hasText: 'Notifications' }).locator('.select-text')
  await expect(mode).toHaveAttribute('data-value', 'both')

  await chooseSelectOption(mode, 'off')
  await expect.poll(() => readSettings(app.userDataDir).notificationMode).toBe('off')
  await expect(page.locator('.notificationCenter')).toHaveCount(0)
  await expect(general.getByRole('checkbox', { name: 'Notify about new uploads', exact: true })).toHaveCount(0)

  await chooseSelectOption(mode, 'system')
  await expect(page.locator('.notificationCenter')).toHaveCount(0)
  await expect(general.getByRole('checkbox', { name: 'Notify about new uploads', exact: true })).toHaveCount(1)

  await chooseSelectOption(mode, 'inApp')
  await expect(page.locator('.notificationCenter')).toBeVisible()
  await expect(general.getByRole('checkbox', { name: 'Notify about new uploads', exact: true })).toHaveCount(1)
})

test('system notifications and the bell stay in step', async ({ app, page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await mockSystemNotifications(app)
  const [dismissed, timedOut, clicked, readInApp] = await announceUploads(page, ['d', 'c', 'b', 'a'])
  await expect.poll(async () => (await shownNotifications(app)).length).toBe(4)
  const bell = page.locator('.notificationCenter')
  await expect(bell).toHaveAttribute('data-unread-count', '4')

  // Dismissing or opening a system notification marks its entry read, while one that only timed out stays unread.
  await emitSystemNotification(app, `Upload ${dismissed}`, 'close', { reason: 'userCanceled' })
  await emitSystemNotification(app, `Upload ${timedOut}`, 'close', { reason: 'timedOut' })
  await emitSystemNotification(app, `Upload ${clicked}`, 'click')
  await expect(bell).toHaveAttribute('data-unread-count', '2')

  // Reading or removing an entry in the app closes its system notification.
  await page.getByRole('button', { name: 'Notifications (2 unread)', exact: true }).click()
  const rows = page.locator('.notificationCenterDropdown .notificationRow')
  await rows.filter({ hasText: `Upload ${readInApp}` }).getByRole('button', { name: 'Mark as read', exact: true }).click()
  await expect.poll(() => closedNotifications(app)).toStrictEqual([`Upload ${readInApp}`])
  await page.locator('.notificationCenterDropdown').getByRole('button', { name: 'Clear all', exact: true }).click()
  await expect.poll(async () => (await closedNotifications(app)).toSorted()).toStrictEqual([`Upload ${timedOut}`, `Upload ${readInApp}`].toSorted())
})

test.describe('with notification sync turned off', () => {
  test.use(withSettings({ ...SYNC_SETTINGS, syncServerAutoSync: true, syncServerSyncNotifications: false }))

  test('turning it on syncs notifications right away', async ({ page }) => {
    const downloads = []
    await page.route('https://sync-notifications.example/**', async route => {
      const path = new URL(route.request().url()).pathname
      let json
      if (path === '/health') json = { capabilities: { encrypted_sync: 1, live_sync: 1, notification_dismissals: 1 } }
      else if (path === '/v1/account/sessions') json = { sessions: [] }
      else if (path === '/v1/encrypted_sync/events') json = []
      else if (path === '/v1/encrypted_sync') json = { collections: [], legacy_data: false }
      else {
        if (path === '/v1/encrypted_sync/notificationDismissals') downloads.push(route.request().method())
        json = { revision: 0, payload: null }
      }
      await route.fulfill({ json })
    })
    await page.evaluate(() => window.$store.dispatch('updateSyncServerEnabled', true))
    expect(await page.evaluate(async () => {
      await window.$store.dispatch('syncWithSyncServer')
      return window.$store.state.syncServer.syncServerStatus
    })).toBe('success')
    expect(downloads).toStrictEqual([])

    const section = await goToSettingsSection(page, 'sync')
    // Its name also holds the reset button while it differs from the default.
    const toggle = section.getByRole('checkbox', { name: /^Notifications/ })
    await expect(toggle).toBeEnabled()
    await toggle.press('Space')
    await expect(toggle).toBeChecked()
    // Live sync downloads only on changes, so nothing else would sync them.
    await expect.poll(() => downloads.length).toBeGreaterThan(0)
  })
})

test.describe('with notification sync', () => {
  test.use(withSettings(SYNC_SETTINGS))

  test('notifications read or removed on another device are handled here, and the other way around', async ({ app, page }) => {
    const { encryptSyncDocument, decryptSyncDocument, syncCollectionContext } = await import('../../../src/renderer/helpers/sync-server-privacy.js')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await mockSystemNotifications(app)
    const [removedElsewhere, readElsewhere, readHere] = await announceUploads(page, ['c', 'b', 'a'])
    await expect.poll(async () => (await shownNotifications(app)).length).toBe(3)

    const now = Date.now()
    let remote = {
      revision: 1,
      payload: await encryptSyncDocument({
        readThrough: 0,
        clearedThrough: 0,
        dismissals: [
          { key: `video:/watch/${removedElsewhere}`, at: now, removedAt: now },
          { key: `video:/watch/${readElsewhere}`, at: now }
        ]
      }, SYNC_KEY, SYNC_SALT, syncCollectionContext('notificationDismissals'))
    }
    await page.route('https://sync-notifications.example/**', async route => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      let json
      if (path === '/health') json = { capabilities: { encrypted_sync: 1, live_sync: 1, notification_dismissals: 1 } }
      else if (path === '/v1/account/sessions') json = { sessions: [] }
      else if (path === '/v1/encrypted_sync/events') json = []
      else if (path === '/v1/encrypted_sync') json = { collections: [{ collection: 'notificationDismissals', revision: remote.revision }], legacy_data: false }
      else if (path === '/v1/encrypted_sync/notificationDismissals') {
        if (request.method() === 'PUT') {
          const { revision, payload } = request.postDataJSON()
          expect(revision).toBe(remote.revision)
          remote = { revision: revision + 1, payload }
        }
        json = remote
      } else {
        json = { revision: 0, payload: null }
      }
      await route.fulfill({ json })
    })
    const sync = () => page.evaluate(async () => {
      await window.$store.dispatch('syncWithSyncServer')
      return window.$store.state.syncServer.syncServerStatus
    })
    await page.evaluate(() => window.$store.dispatch('updateSyncServerEnabled', true))
    expect(await sync()).toBe('success')

    const bell = page.locator('.notificationCenter')
    await expect(bell).toHaveAttribute('data-unread-count', '1')
    await expect.poll(async () => (await closedNotifications(app)).toSorted()).toStrictEqual([`Upload ${removedElsewhere}`, `Upload ${readElsewhere}`].toSorted())
    await page.getByRole('button', { name: 'Notifications (1 unread)', exact: true }).click()
    const rows = page.locator('.notificationCenterDropdown .notificationRow')
    await expect(rows).toHaveCount(2)
    await expect(rows.filter({ hasText: `Upload ${removedElsewhere}` })).toHaveCount(0)

    // Reading one here reaches the other devices.
    await rows.filter({ hasText: `Upload ${readHere}` }).getByRole('button', { name: 'Mark as read', exact: true }).click()
    await expect(bell).not.toHaveAttribute('data-unread-count')
    expect(await sync()).toBe('success')
    expect(remote.revision).toBe(2)
    const uploaded = await decryptSyncDocument(remote.payload, SYNC_KEY, syncCollectionContext('notificationDismissals'))
    expect(uploaded.dismissals.map(({ key, removedAt }) => [key, removedAt !== undefined]).toSorted()).toStrictEqual([
      [`video:/watch/${readHere}`, false],
      [`video:/watch/${readElsewhere}`, false],
      [`video:/watch/${removedElsewhere}`, true]
    ].toSorted())
  })
})

test.describe('with hidden thumbnails', () => {
  test.use(withSettings({ thumbnailPreference: 'hidden' }))

  test('notifications leave out thumbnails', async ({ app, page }) => {
    await mockSystemNotifications(app)
    await announceUploads(page, ['a'])
    expect((await page.evaluate(() => window.ftElectron.notificationHistory.list()))[0]).not.toHaveProperty('thumbnail')
    await page.getByRole('button', { name: 'Notifications (1 unread)', exact: true }).click()
    const entry = page.locator('.notificationCenterDropdown .notificationEntry')
    await expect(entry).toHaveCount(1)
    await expect(entry.locator('.notificationThumbnail')).toHaveCount(0)
    await expect(entry.locator('.notificationKind')).toBeVisible()
  })
})

test.describe('with blurred thumbnails', () => {
  test.use(withSettings({ blurThumbnails: true }))

  test('notifications leave out thumbnails, which toasts and the system cannot blur', async ({ app, page }) => {
    await mockSystemNotifications(app, { foreground: true })
    const [upload] = await announceUploads(page, ['a'])
    expect((await page.evaluate(() => window.ftElectron.notificationHistory.list()))[0]).not.toHaveProperty('thumbnail')
    const toast = page.locator('.toast', { hasText: `Upload ${upload}` })
    await expect(toast).toBeVisible()
    await expect(toast.locator('.image')).toHaveCount(0)
  })
})

test.describe('with system notifications only', () => {
  test.use(withSettings({ notificationMode: 'system' }))

  test('the system shows every notification and the app keeps none', async ({ app, page }) => {
    await mockSystemNotifications(app, { foreground: true })
    const [upload] = await announceUploads(page, ['a'], async () => (await shownNotifications(app)).length)
    expect(await shownNotifications(app)).toStrictEqual([{ title: 'Alpha Channel', body: `Upload ${upload}` }])
    expect(await page.evaluate(() => window.ftElectron.notificationHistory.list())).toStrictEqual([])
    await expect(page.locator('.notificationCenter')).toHaveCount(0)
    await expect(page.locator('.toast', { hasText: `Upload ${upload}` })).toHaveCount(0)
  })
})

test.describe('with in-app notifications only', () => {
  test.use(withSettings({ notificationMode: 'inApp' }))

  test('a visible window shows notifications without focus, and the bell keeps the others, without system notifications', async ({ app, page }) => {
    await mockSystemNotifications(app)
    const [shown] = await announceUploads(page, ['a'])
    await expect(page.locator('.toast', { hasText: `Upload ${shown}` })).toBeVisible()

    // A window in the tray or minimized is out of sight.
    await app.electronApp.evaluate(({ BrowserWindow }) => { BrowserWindow.prototype.isVisible = () => false })
    const [missed] = await announceUploads(page, ['b'], async () => (await page.evaluate(() => window.ftElectron.notificationHistory.list())).length - 1)
    await expect(page.locator('.notificationCenter')).toHaveAttribute('data-unread-count', '2')
    await expect(page.locator('.toast', { hasText: `Upload ${missed}` })).toHaveCount(0)
    expect(await shownNotifications(app)).toStrictEqual([])
  })
})

test.describe('with notifications off', () => {
  test.use(withSettings({ notificationMode: 'off' }))

  test('the app hides every notification option and stays silent', async ({ app, page }) => {
    await mockSystemNotifications(app)
    await expect(page.locator('.notificationCenter')).toHaveCount(0)
    await goTo(page, 'subscribedchannels')
    await expect(page.locator('.channel', { hasText: 'Alpha Channel' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Notify about new uploads', exact: true })).toHaveCount(0)

    for (const ids of [['a'], ['b', 'a']]) {
      await page.evaluate(({ channelId, ids }) => window.ftElectron.subscriptionAutoRefresh.observeUploads({
        channelId,
        feedType: 'videos',
        entries: ids.map(id => ({ id, title: `Upload ${id}`, published: Date.now(), live: false, upcoming: false, membersOnly: false }))
      }), { channelId: CHANNEL_ID, ids })
    }
    expect(await shownNotifications(app)).toStrictEqual([])
    expect(await page.evaluate(() => window.ftElectron.notificationHistory.list())).toStrictEqual([])
  })
})
