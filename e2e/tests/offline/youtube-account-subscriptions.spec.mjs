import { test, expect, goToSettingsSection, readDatastore } from '../../helpers/app.mjs'

const ACCESS_TOKEN = 'test-access-token'
const SYNC_KEY = 'test-sign-in\n'
const [CHANNEL_A, CHANNEL_B, CHANNEL_C] = ['a', 'b', 'c'].map(letter => `UC${letter.repeat(22)}`)
const channel = id => ({ id, name: `Channel ${id.at(-1).toUpperCase()}`, thumbnail: '' })

/** A Subscriptions tab of the TV client, which names its channel in protobuf params. */
const channelTab = id => ({
  tabRenderer: {
    title: `Channel ${id.at(-1).toUpperCase()}`,
    endpoint: {
      browseEndpoint: {
        browseId: 'FEsubscriptions',
        params: encodeURIComponent(Buffer.from([0x8a, 0x03, id.length + 2, 0x0a, id.length, ...Buffer.from(id)]).toString('base64'))
      }
    }
  }
})

test.use({
  seed: {
    settings: {
      youTubeAccount: {
        credentials: {
          access_token: ACCESS_TOKEN,
          refresh_token: 'test-refresh-token',
          // Far enough ahead that the sign-in is never refreshed.
          expiry_date: '2999-01-01T00:00:00.000Z',
          client: { client_id: 'test-client-id', client_secret: 'test-client-secret' }
        },
        profiles: [{ name: 'Test Channel', handle: '@testchannel', thumbnail: null, pageId: null }],
        pageId: null,
        channelId: 'UCtestchannel000000000000',
        signInId: 'test-sign-in'
      },
      youTubeAccountSyncSubscriptions: true,
      // Synced just now, so the launch skips its sync.
      youTubeAccountSyncState: {
        key: SYNC_KEY,
        subscriptions: [CHANNEL_A, CHANNEL_B, CHANNEL_C],
        subscriptionsSyncedAt: Date.now(),
        playlistsSyncedAt: 0
      }
    },
    profiles: [{
      _id: 'allChannels',
      name: 'All Channels',
      bgColor: '#d50000',
      textColor: '#FFFFFF',
      icon: { type: 'initial' },
      subscriptions: [CHANNEL_A, CHANNEL_B, CHANNEL_C].map(channel)
    }]
  }
})

test('sends the unsubscribes that did not reach YouTube again with the next sync', async ({ app, page }) => {
  const remote = new Set([CHANNEL_A, CHANNEL_B, CHANNEL_C])
  /** @type {string[]} each unsubscribe request, and whether YouTube took it */
  const unsubscribes = []
  let failNext = false
  await page.route(/\/youtubei\/v1\/subscription\/unsubscribe/, route => {
    const [channelId] = JSON.parse(route.request().postData() ?? '{}').channelIds ?? []
    if (failNext) {
      failNext = false
      unsubscribes.push(`${channelId.at(-1)} failed`)
      return route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
    }
    // The first one goes through, and the one after it fails.
    failNext = unsubscribes.length === 0
    unsubscribes.push(channelId.at(-1))
    remote.delete(channelId)
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
  })
  await page.route(/\/youtubei\/v1\/browse/, (route, request) => {
    if (request.headers().authorization !== `Bearer ${ACCESS_TOKEN}` ||
      JSON.parse(request.postData() ?? '{}').browseId !== 'FEsubscriptions') return route.fallback()
    const tabs = [...remote].map(channelTab)
    const body = { contents: { tvBrowseRenderer: { content: { tvSecondaryNavRenderer: { sections: [{ tvSecondaryNavSectionRenderer: { tabs } }] } } } } }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
  const syncState = () => page.evaluate(() => window.$store.getters.getYouTubeAccountSyncState)

  // Remove all three from All Channels at once, which stops at the failed unsubscribe.
  await page.locator('.topNav .profileTrigger').click()
  await page.locator('.profileSummary').click()
  await page.locator('.profilePanelHeader').getByRole('button', { name: 'Profile', exact: true }).click()
  await page.locator('.profileSettingsContent .profileList').getByText('All Channels').click()
  await page.getByRole('tab', { name: 'Manage profile subscriptions', exact: true }).click()
  await page.locator('.selectionActions').getByRole('button', { name: 'Select All', exact: true }).click()
  await page.locator('.selectionActions').getByRole('button', { name: 'Delete Selected', exact: true }).click()
  await page.getByRole('button', { name: /^Yes, delete$/i }).click()
  await expect(page.getByText(/^Could not unsubscribe on YouTube/)).toBeVisible()
  await expect.poll(syncState).toMatchObject({
    subscriptions: [CHANNEL_B, CHANNEL_C],
    pendingSubscriptions: { [CHANNEL_B]: false, [CHANNEL_C]: false }
  })
  expect(unsubscribes).toEqual(['a', 'b failed'])

  const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
  await settings.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(settings).toBeHidden()

  // YouTube still has B and C. The next sync sends their unsubscribes again
  // instead of keeping the two apart.
  const section = await goToSettingsSection(page, 'youtube-account')
  await section.getByRole('button', { name: 'Sync now', exact: true }).click()
  await expect(page.getByText('Synced with YouTube', { exact: true })).toBeVisible()
  expect(unsubscribes).toEqual(['a', 'b failed', 'b', 'c'])
  expect(await syncState()).toMatchObject({ subscriptions: [], pendingSubscriptions: {} })
  await expect.poll(() => {
    const records = readDatastore(app.userDataDir, 'profiles').trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
    return records.findLast(record => record._id === 'allChannels').subscriptions.length
  }).toBe(0)
})
