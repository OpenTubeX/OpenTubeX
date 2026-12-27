import { rm } from 'node:fs/promises'
import { test, expect, createUserDataDir, launchApp, abortUnmockedRequest, goTo, goToSettingsSection, readSettings, openNewWindowFromTabBar, waitForAppReady } from '../../helpers/app.mjs'
import { encryptSyncDocument, decryptSyncDocument, SYNC_EVENT_CONTEXT, syncCollectionContext } from '../../../src/renderer/helpers/sync-server-privacy.js'
import { encryptSyncServerDeviceInfo } from '../../../src/renderer/helpers/sync-server-sessions.js'

const key = Buffer.alloc(32, 1).toString('base64')
const salt = Buffer.alloc(16, 2).toString('base64')
const device = Buffer.alloc(16, 3).toString('base64url')
const phone = Buffer.alloc(16, 4).toString('base64url')
const videoId = 'jNQXAC9IVRw'

/**
 * An in-memory sync server that holds each client's change request open until a collection changes.
 * @param {object} [options]
 * @param {object[]} [options.sessions] the account's devices, which it only serves when given
 * @param {(request: { request: import('@playwright/test').Request, pathname: string, since: string | null }) => object | void} [options.onRequest]
 *   sees each request first and can return its response
 * @param {(write: { client?: string, collection: string, activity?: string }) => Promise<void> | void} [options.onWrite]
 *   runs after a collection was saved, before its response
 */
function createLiveSyncServer({ sessions, onRequest, onWrite } = {}) {
  const collections = new Map()
  const waiting = new Map()
  let cursor = 1
  const wake = () => {
    cursor++
    for (const route of waiting.values()) route.fulfill({ json: { cursor: String(cursor) } }).catch(() => {})
    waiting.clear()
  }
  const serve = client => async route => {
    const request = route.request()
    const { pathname, searchParams } = new URL(request.url())
    const since = searchParams.get('since')
    const response = onRequest?.({ request, pathname, since })
    if (response) return route.fulfill(response)
    if (pathname === '/health') return route.fulfill({ json: { capabilities: { encrypted_sync: 1, live_sync: 1, ...sessions && { account_sessions: 1 } } } })
    if (pathname === '/v1/account/sessions') return route.fulfill({ json: { sessions: sessions ?? [] } })
    if (pathname === '/v1/encrypted_sync/events') return route.fulfill({ json: [] })
    if (pathname === '/v1/encrypted_sync/changes') {
      if (since !== String(cursor)) return route.fulfill({ json: { cursor: String(cursor) } })
      waiting.set(client ?? route, route)
      return
    }
    if (pathname === '/v1/encrypted_sync') {
      return route.fulfill({
        json: { collections: [...collections].map(([collection, { revision }]) => ({ collection, revision })), legacy_data: false }
      })
    }
    if (!pathname.startsWith('/v1/encrypted_sync/')) return route.fulfill({ status: 404 })
    const collection = pathname.split('/').at(-1)
    let saved = collections.get(collection)
    if (request.method() === 'PUT') {
      const { revision, payload, activity } = request.postDataJSON()
      if (revision !== (saved?.revision ?? 0)) return route.fulfill({ status: 409 })
      saved = { revision: revision + 1, payload }
      collections.set(collection, saved)
      wake()
      await onWrite?.({ client, collection, activity })
    }
    return route.fulfill({ json: saved ?? { revision: 0, payload: null } })
  }
  return { collections, waiting, wake, serve }
}

test.describe('automatic sync efficiency', () => {
  test.use({
    seed: {
      settings: {
        syncServerEnabled: false,
        syncServerAutoSync: false,
        syncServerUrl: 'https://sync-efficiency.example',
        syncServerToken: 'test-token',
        syncServerPrivacyMode: 'enhanced',
        syncServerPrivacyKey: key,
        syncServerPrivacySalt: salt,
        syncServerDeviceId: device,
        syncServerSyncSubscriptions: true,
        syncServerSyncSettings: true,
        syncServerSyncPlaylists: false,
        syncServerSyncProfiles: false,
        syncServerSyncHistory: false,
        syncServerSyncWatchStats: false,
        syncServerSyncLiveReminders: false,
        syncServerSyncNotifications: false,
        syncServerSyncCommentPins: false,
        syncServerSyncSessions: false,
        baseTheme: 'openTubeXDark',
        autoplayVideos: true,
      },
      profiles: [{
        _id: 'allChannels',
        name: 'All Channels',
        subscriptions: [{
          id: 'UCaaaaaaaaaaaaaaaaaaaaaa',
          name: 'Old channel',
          thumbnail: 'https://yt3.googleusercontent.com/old=s176',
        }],
      }],
    },
  })

  test('ignores channel refreshes and coalesces upload checks without losing a peer edit', async ({ page }) => {
    const requests = []
    let holdUploads = false
    let batchWrites = 0
    const uploadBlocked = Promise.withResolvers()
    const uploadReached = Promise.withResolvers()
    const { collections, waiting, wake, serve } = createLiveSyncServer({
      onRequest: ({ request, pathname }) => { requests.push({ path: pathname, method: request.method() }) },
      onWrite: async () => {
        if (holdUploads && ++batchWrites === 2) {
          uploadReached.resolve()
          await uploadBlocked.promise
        }
      },
    })
    await page.route('https://sync-efficiency.example/**', serve())
    const advanceDebounce = async () => {
      await page.clock.fastForward(2000)
      // Timer callbacks can enqueue an async sync. Wait behind its lock so the
      // request assertions also cover that work, rather than just the timer.
      await page.evaluate(() => navigator.locks.request('opentubex-sync-server', () => {}))
    }
    try {
      await page.clock.install()
      const sync = await goToSettingsSection(page, 'sync')
      await sync.getByRole('checkbox', { name: /^Enable sync/ }).press('Space')
      await sync.getByRole('button', { name: 'Sync now', exact: true }).click()
      await expect.poll(() => collections.size).toBe(2)
      await sync.getByRole('checkbox', { name: /^Sync automatically/ }).press('Space')
      await expect.poll(() => waiting.size).toBe(1)
      requests.length = 0

      await page.evaluate(() => window.$store.dispatch(
        'batchUpdateSubscriptionDetails', [{ channelId: 'UCaaaaaaaaaaaaaaaaaaaaaa', channelName: 'Refreshed channel' }]
      ))
      await expect.poll(() => page.evaluate(() => window.$store
        .getters.getProfileList.find(profile => profile._id === 'allChannels').subscriptions[0].name)).toBe('Refreshed channel')
      // Observe beyond the 1.5-second scheduling debounce to catch unwanted work.
      await advanceDebounce()
      expect(requests.filter(request => request.path !== '/v1/encrypted_sync/changes')).toEqual([])

      holdUploads = true
      const syncing = page.evaluate(async () => {
        const store = window.$store
        await store.dispatch('updateBaseTheme', 'openTubeXLight')
        await store.dispatch('addChannelToProfiles', {
          channel: { id: 'UCbbbbbbbbbbbbbbbbbbbbbb', name: 'New channel', thumbnail: 'https://yt3.googleusercontent.com/new=s176' },
          profileIds: ['allChannels'],
        })
        await store.dispatch('syncWithSyncServer')
      })
      await uploadReached.promise
      // A peer edits the server after our upload committed but before its
      // response arrives. Coalescing must still compare the newest revisions.
      const saved = collections.get('settings')
      // Devices share only settings they changed, so the peer may add the entry.
      const autoplay = { key: 'autoplayVideos', value: false, updatedAt: Date.now() + 10000 }
      const remote = (await decryptSyncDocument(saved.payload, key, syncCollectionContext('settings')))
        .filter(entry => entry.key !== autoplay.key).concat(autoplay)
      collections.set('settings', { revision: saved.revision + 1, payload: await encryptSyncDocument(remote, key, salt, syncCollectionContext('settings')) })
      wake()
      uploadBlocked.resolve()
      await syncing
      await expect.poll(() => waiting.size).toBe(1)
      await expect.poll(() => page.evaluate(() => window.$store.getters.getAutoplayVideos)).toBe(false)
      await expect.poll(() => ({
        uploads: requests.filter(request => request.method === 'PUT').length,
        manifests: requests.filter(request => request.path === '/v1/encrypted_sync').length,
        discoveries: requests.filter(request => request.path === '/health').length,
      })).toEqual({ uploads: 2, manifests: 2, discoveries: 1 })
      // Once the expected work finishes, watch for an extra scheduled check.
      await advanceDebounce()
      expect(requests.filter(request => request.method === 'PUT').map(request => request.path)).toEqual([
        '/v1/encrypted_sync/subscriptions', '/v1/encrypted_sync/settings',
      ])
      expect(requests.filter(request => request.path === '/v1/encrypted_sync')).toHaveLength(2)
      expect(requests.filter(request => request.path === '/health')).toHaveLength(1)
    } finally {
      uploadBlocked.resolve()
      for (const route of waiting.values()) await route.abort().catch(() => {})
    }
  })
})

test.describe('live sync', () => {
  test.use({
    seed: {
      settings: {
        syncServerEnabled: false,
        syncServerAutoSync: false,
        syncServerUrl: 'https://sync.example',
        syncServerUsername: 'test',
        syncServerToken: 'test-token',
        syncServerPrivacyMode: 'enhanced',
        syncServerPrivacyKey: key,
        syncServerPrivacySalt: salt,
        syncServerDeviceId: device,
        syncServerDeviceName: 'Laptop',
        syncServerSyncSubscriptions: false,
        syncServerSyncPlaylists: false,
        syncServerSyncHistory: false,
        syncServerSyncProfiles: false,
        syncServerSyncSessions: false,
        syncServerSyncSettings: true,
      },
      history: [{
        _id: videoId,
        videoId,
        title: 'Send this video',
        author: 'Test Channel',
        authorId: 'UCaaaaaaaaaaaaaaaaaaaaaa',
        timeWatched: Date.now(),
        lengthSeconds: 60,
        watchProgress: 10,
        type: 'video'
      }],
    }
  })

  test('finishes library sync while the encrypted activity download is still pending', async ({ page }) => {
    const pending = Promise.withResolvers()
    const started = Promise.withResolvers()
    let eventRequests = 0
    const payload = await encryptSyncDocument({
      version: 1, type: 'activity', deviceName: 'Phone', changes: [{ key: 'baseTheme', value: 'openTubeXLight' }],
    }, key, salt, SYNC_EVENT_CONTEXT)
    await page.route('https://sync.example/**', async route => {
      const request = route.request()
      const pathname = new URL(request.url()).pathname
      if (pathname === '/health') return route.fulfill({ json: { capabilities: { encrypted_sync: 1, account_sessions: 1, live_sync: 1 } } })
      if (pathname === '/v1/account/sessions') return route.fulfill({ json: { sessions: [] } })
      if (pathname === '/v1/encrypted_sync') return route.fulfill({ json: { collections: [], legacy_data: false } })
      if (pathname === '/v1/encrypted_sync/events') {
        eventRequests++
        started.resolve()
        await pending.promise
        return route.fulfill({ json: [{ id: 'pending-activity', recipient: '', payload, created_at: Date.now(), expires_at: Date.now() + 60000 }] })
      }
      if (pathname.startsWith('/v1/encrypted_sync/')) {
        return route.fulfill({ json: { revision: request.method() === 'PUT' ? 1 : 0, payload: null } })
      }
      return abortUnmockedRequest(route)
    })
    const syncing = page.evaluate(async () => {
      const store = window.$store
      store.commit('setSyncServerEnabled', true)
      await store.dispatch('syncWithSyncServer')
      return { status: store.getters.getSyncServerStatus, lastSync: store.state.settings.syncServerLastSyncAt }
    })
    try {
      await started.promise
      await expect.poll(() => page.evaluate(() =>
        window.$store.getters.getSyncServerStatus
      ), { timeout: 5000 }).toBe('success')
      const result = await syncing
      expect(result.lastSync).toBeGreaterThan(0)
      expect(eventRequests).toBe(1)
      expect(await page.evaluate(() => window.$store.getters.getSyncServerActivity.length)).toBe(0)
    } finally {
      pending.resolve()
      await syncing
    }
    await expect.poll(() => page.evaluate(() =>
      window.$store.getters.getSyncServerActivity.length
    )).toBe(1)
  })

  test('receives live settings and activity, skips unchanged downloads, and sends and receives videos', async ({ page, app }) => {
    const events = []
    const sent = []
    const downloads = []
    const eventCursors = []
    let acknowledgments = 0
    const sessions = await Promise.all([[device, 'Laptop'], [phone, 'Phone']].map(async ([id, name]) => ({
      id,
      device_id: id,
      current: id === device,
      created_at: Date.now(),
      last_active_at: Date.now(),
      expires_at: Date.now() + 86400000,
      encrypted_device_info: await encryptSyncServerDeviceInfo({ name, platform: id === phone ? 'android' : 'linux', architecture: '', release: '' }, key, id),
    })))
    const { collections, waiting, wake, serve } = createLiveSyncServer({
      sessions,
      onRequest({ request, pathname, since }) {
        if (pathname.startsWith('/v1/account/sessions/') && request.method() === 'PATCH') return { status: 204 }
        if (pathname === '/v1/encrypted_sync/events') {
          eventCursors.push(since)
          if (request.method() === 'POST') {
            sent.push(request.postDataJSON())
            return { status: 204 }
          }
          return { json: events.filter(event => event.recipient || event.id > (since ?? '')) }
        }
        if (pathname.startsWith('/v1/encrypted_sync/events/')) {
          if (++acknowledgments === 1) return { status: 503 }
          const index = events.findIndex(event => event.id === pathname.split('/').at(-1))
          if (index !== -1) events.splice(index, 1)
          return { status: 204 }
        }
        if (/^\/v1\/encrypted_sync\/(?!changes$)/.test(pathname) && request.method() === 'GET') downloads.push(pathname.split('/').at(-1))
      },
      onWrite({ activity }) {
        if (activity) events.push({ id: String(Date.now()), recipient: '', payload: activity, created_at: Date.now(), expires_at: Date.now() + 86400000 })
      },
    })
    page.context().on('requestfailed', request => {
      for (const route of waiting.values()) {
        if (route.request() === request) waiting.delete(route)
      }
    })
    await page.context().route('https://sync.example/**', serve())
    await page.route('https://sync.example/**', serve())
    const sync = await goToSettingsSection(page, 'sync')
    await sync.getByRole('checkbox', { name: /^Enable sync/ }).press('Space')
    await expect(sync.locator('.syncActivity')).toBeVisible()
    await sync.getByRole('button', { name: 'Sync now', exact: true }).click()
    await expect.poll(() => collections.has('settings')).toBe(true)
    const auto = sync.getByRole('checkbox', { name: /^Sync automatically/ })
    await auto.press('Space')
    await expect(auto).toBeChecked()
    await expect.poll(() => waiting.size).toBeGreaterThan(0)
    const baselineDownloads = downloads.length
    // Devices share only settings they changed, so the peer may add the entry.
    const theme = { key: 'baseTheme', value: 'openTubeXLight', updatedAt: Date.now() + 10000 }
    const remote = (await decryptSyncDocument(collections.get('settings').payload, key, syncCollectionContext('settings')))
      .filter(entry => entry.key !== theme.key).concat(theme)
    collections.set('settings', { revision: collections.get('settings').revision + 1, payload: await encryptSyncDocument(remote, key, salt, syncCollectionContext('settings')) })
    events.push({
      id: 'remote-activity',
      recipient: '',
      created_at: Date.now(),
      expires_at: Date.now() + 86400000,
      payload: await encryptSyncDocument({ version: 1, type: 'activity', deviceName: 'Phone', changes: [{ key: 'baseTheme', value: 'openTubeXLight' }, { key: 'autoUpdateChannelPlaybackSpeeds', value: true }, { key: 'subscriptionChannelSettings', value: null }] }, key, salt, SYNC_EVENT_CONTEXT)
    })
    wake()
    await expect.poll(async () => readSettings(app.userDataDir).baseTheme).toBe('openTubeXLight')
    await expect(sync.locator('.activityList')).toContainText(/Phone changed Base theme to Tally Light/i)
    await expect.poll(() => waiting.size).toBeGreaterThan(0)
    expect(downloads.slice(baselineDownloads)).toEqual(['settings'])
    await sync.locator('.syncActivity').scrollIntoViewIfNeeded()
    const activity = sync.locator('.activityList li').filter({ hasText: 'Phone changed Base theme to Tally Light' })
    await expect(activity.locator('time')).toContainText(/ago/)
    await expect(activity.locator('time')).toHaveAttribute('title', /\d/)
    // The highlight lasts about two seconds, so wait for it from before the click
    await Promise.all([
      expect(page.locator('.settingsSearchTarget')).toContainText('Subscription settings'),
      sync.locator('.activityList').getByRole('button', { name: 'Subscription settings', exact: true }).click()
    ])
    await expect(page.locator('.settingsContent.settingsSearchTarget')).toHaveCount(0)
    await page.locator('.settingsContent').getByRole('button', { name: 'Subscription settings', exact: true }).click()
    await expect(page.locator('.settingsSubpageContent')).toBeVisible()
    await page.getByRole('dialog', { name: 'Settings', exact: true }).getByRole('button', { name: 'Back', exact: true }).click()
    await goToSettingsSection(page, 'sync')
    await activity.getByRole('button', { name: 'Base theme', exact: true }).focus()
    await Promise.all([
      expect(page.locator('.themeModes.settingsSearchTarget')).toHaveAttribute('aria-label', /Base theme/i),
      page.keyboard.press('Enter')
    ])
    await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('.settingsWindow'))).toBe(true)
    // Base theme lives on the theme gallery subpage.
    await page.locator('.settingsBackButton').click()
    await goToSettingsSection(page, 'sync')
    await Promise.all([
      expect(page.locator('.settingsRow.settingsSearchTarget [data-setting-key="autoUpdateChannelPlaybackSpeeds"]')).toBeVisible(),
      sync.locator('.activityList').getByRole('button', {
        name: 'Automatically save playback speed changes', exact: true
      }).click()
    ])

    await page.getByRole('dialog', { name: 'Settings', exact: true }).getByRole('button', { name: 'Close', exact: true }).click()
    await goTo(page, 'history')
    await page.locator('.ft-list-video .title').first().click({ button: 'right' })
    const menu = page.getByRole('menu', { name: 'Context menu', exact: true })
    await menu.getByRole('menuitem', { name: 'Open on another device', exact: true }).click()
    await expect(menu.getByRole('menuitem', { name: 'Phone', exact: true })).toBeVisible()
    await expect(menu.getByRole('menuitem', { name: 'Phone', exact: true }).locator('[data-icon="smartphone"]')).toBeVisible()
    await menu.getByRole('menuitem', { name: 'Phone', exact: true }).click()
    await expect.poll(() => sent.length).toBe(1)
    expect(sent[0].recipient).toBe(phone)
    // The other device continues at the position in the history
    expect(await decryptSyncDocument(sent[0].payload, key, SYNC_EVENT_CONTEXT)).toMatchObject({ videoId, position: 10 })
    const otherWindow = await openNewWindowFromTabBar(app, page)
    await waitForAppReady(otherWindow)
    const otherSync = await goToSettingsSection(otherWindow, 'sync')
    await expect(otherSync.locator('.syncActivity')).toBeVisible()
    await expect.poll(() => waiting.size).toBe(1)
    const otherAuto = otherSync.getByRole('checkbox', { name: /^Sync automatically/ })
    await otherAuto.press('Space')
    await expect(otherAuto).not.toBeChecked()
    await expect.poll(() => waiting.size).toBe(0)
    await otherAuto.press('Space')
    await expect.poll(() => waiting.size).toBe(1)
    events.push({
      id: 'received-video',
      recipient: device,
      created_at: Date.now(),
      expires_at: Date.now() + 86400000,
      payload: await encryptSyncDocument({ version: 1, type: 'openVideo', recipient: device, videoId, title: 'Remote video', position: 12, expiresAt: Date.now() + 86000000 }, key, salt, SYNC_EVENT_CONTEXT)
    })
    wake()
    await expect.poll(() => events.some(event => event.id === 'received-video')).toBe(false)
    expect(eventCursors).toContain('remote-activity')
    const states = await Promise.all([page, otherWindow].map(target => target.evaluate(() => window.ftElectron.tabs.getState())))
    expect(states.flatMap(state => state.tabs).filter(tab => tab.route?.fullPath?.includes(videoId) || tab.url?.includes?.(videoId))).toHaveLength(1)
    for (const route of waiting.values()) await route.abort().catch(() => {})
  })
})

test('two independent devices settle after live sync and propagate a real edit once', async () => {
  test.setTimeout(90000)
  const clients = []
  const writes = []
  const { waiting, wake, serve } = createLiveSyncServer({
    onWrite: ({ client, collection }) => { writes.push({ name: client, collection }) },
  })
  try {
    for (const [name, id, excluded] of [['Desktop', device, []], ['Phone', phone, ['autoplayVideos']]]) {
      const userDataDir = await createUserDataDir({
        settings: {
          syncServerEnabled: false,
          syncServerAutoSync: true,
          syncServerUrl: 'https://two-devices.example',
          syncServerToken: name,
          syncServerUsername: 'test',
          syncServerPrivacyMode: 'enhanced',
          syncServerPrivacyKey: key,
          syncServerPrivacySalt: salt,
          syncServerDeviceId: id,
          syncServerDeviceName: name,
          syncServerSettingsExcluded: excluded,
          syncServerSyncSettings: true,
          baseTheme: 'openTubeXDark',
        },
        history: [{
          _id: videoId,
          videoId,
          title: 'History conflict',
          author: 'Test channel',
          authorId: 'test-channel',
          timeWatched: 1000,
          lengthSeconds: 300,
          isWatched: false,
          watchProgress: name === 'Desktop' ? 0 : 169.743,
        }]
      })
      const client = { userDataDir }
      clients.push(client)
      Object.assign(client, await launchApp(userDataDir))
      const { page } = client
      await page.context().route(/^https?:\/\//, abortUnmockedRequest)
      await page.clock.install()
      await page.route('https://two-devices.example/**', serve(name))
      const sync = await goToSettingsSection(page, 'sync')
      await sync.getByRole('checkbox', { name: /^Enable sync/ }).press('Space')
      await expect(sync.getByRole('checkbox', { name: /^Enable sync/ })).toBeChecked()
      await expect.poll(() => waiting.has(name)).toBe(true)
    }
    await expect.poll(() => waiting.size).toBe(2)
    const progress = client => client.page.evaluate(videoId => window.$store.getters.getHistoryCacheById[videoId].watchProgress, videoId)
    await expect.poll(() => progress(clients[0])).toBe(169.743)
    await expect.poll(() => progress(clients[1])).toBe(169.743)
    const initialWrites = writes.length
    // Runs the timers due within the period, and waits for the sync they start.
    const advance = async ({ page }, milliseconds) => {
      await page.clock.fastForward(milliseconds)
      await page.evaluate(() => navigator.locks.request('opentubex-sync-server', () => {}))
    }
    for (let notification = 0; notification < 3; notification++) {
      wake()
      await expect.poll(() => waiting.size).toBe(2)
    }
    expect(writes).toHaveLength(initialWrites)
    await clients[0].page.evaluate(() => window.$store.dispatch('updateBaseTheme', 'openTubeXLight'))
    await expect.poll(() => clients[1].page.evaluate(() => window.$store.getters.getBaseTheme)).toBe('openTubeXLight')
    await expect.poll(() => waiting.size).toBe(2)
    // Allow the local-change debounce on both devices to finish as well.
    await Promise.all(clients.map(client => advance(client, 2000)))
    expect(writes.slice(initialWrites)).toEqual([{ name: 'Desktop', collection: 'settings' }])
    await clients[0].page.evaluate(videoId => window.$store.dispatch('updateWatchProgress', { videoId, watchProgress: 12 }), videoId)
    expect(await progress(clients[0])).toBe(12)
    // The debounced history upload must not reach the peer within this period.
    await advance(clients[0], 2000)
    expect(await progress(clients[1])).toBe(169.743)
    expect(writes.slice(initialWrites)).toEqual([{ name: 'Desktop', collection: 'settings' }])
    await advance(clients[0], 40_000)
    await expect.poll(() => progress(clients[1])).toBe(12)
    await expect.poll(() => waiting.size).toBe(2)
    // Prove that receiving the edit does not trigger further writes.
    await Promise.all(clients.map(client => advance(client, 2000)))
    expect(writes.slice(initialWrites)).toEqual([
      { name: 'Desktop', collection: 'settings' },
      { name: 'Desktop', collection: 'history' },
    ])
  } finally {
    for (const client of clients) {
      await client.electronApp?.close()
      await rm(client.userDataDir, { recursive: true, force: true })
    }
  }
})
