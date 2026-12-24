import { test, expect } from '../../helpers/app.mjs'

const CHANNEL_ID = 'UCaaaaaaaaaaaaaaaaaaaaaa'
const SECOND_CHANNEL_ID = 'UCcccccccccccccccccccccc'
const DAY = 24 * 60 * 60

const video = (videoId, title, daysAgo) => ({
  type: 'video',
  title,
  videoId,
  author: 'Garden Channel',
  authorId: CHANNEL_ID,
  videoThumbnails: [],
  description: '',
  viewCount: 1234,
  published: Math.floor(Date.now() / 1000) - daysAgo * DAY,
  publishedText: `${daysAgo} days ago`,
  lengthSeconds: 600,
  liveNow: false,
  isUpcoming: false
})

// Newest first, like the Videos tab
const VIDEOS = [
  video('video000003', 'Winter garden tour', 3),
  video('video000002', 'Sourdough bread basics', 20),
  video('video000001', 'Planting tomato seedlings', 40),
]

test.use({
  seed: {
    settings: {
      backendPreference: 'invidious',
      backendFallback: false,
      defaultInvidiousInstance: 'https://invidious.test',
      saveChannelData: true,
      // Feed refreshes save subscribed channels on their own
      fetchSubscriptionsAutomatically: false
    },
    profiles: [{
      _id: 'allChannels',
      name: 'All Channels',
      bgColor: '#000000',
      textColor: '#FFFFFF',
      subscriptions: [
        { id: CHANNEL_ID, name: 'Garden Channel', thumbnail: '' },
        { id: SECOND_CHANNEL_ID, name: 'Kitchen Channel', thumbnail: '' },
      ]
    }]
  }
})

/**
 * Serves the channel until `state.offline` is set, then fails like a lost
 * connection, unless `state.isBackOnline` resolves to true
 */
async function mockChannel(page, state) {
  await page.route('https://invidious.test/api/v1/channels/**', async route => {
    if (state.offline && !await state.isBackOnline?.()) return route.abort('internetdisconnected')
    const url = new URL(route.request().url())
    const channelId = url.pathname.split('/')[4]
    const tab = url.pathname.split('/')[5]
    if (tab === 'search') {
      // Invidious ends its pages with an empty one
      return route.fulfill({
        json: url.searchParams.get('page') === '1' ? VIDEOS.filter(item => item.title.toLowerCase().includes(url.searchParams.get('q'))) : []
      })
    }
    return route.fulfill({
      json: tab
        // Each channel's own uploads, which subscription feeds keep
        ? { videos: VIDEOS.map(item => ({ ...item, authorId: channelId })), playlists: [], comments: [], continuation: null }
        : {
            author: 'Garden Channel',
            authorId: channelId,
            authorThumbnails: [],
            authorBanners: [],
            description: 'Videos about gardening and baking',
            subCount: 1000,
            totalViews: 0,
            joined: 0,
            tabs: ['videos'],
            relatedChannels: []
          }
    })
  })
}

async function openChannel(page) {
  const tab = await page.evaluate(id => window.ftElectron.tabs.create({
    route: `/channel/${id}`,
    makeActive: true
  }), CHANNEL_ID)
  await expect(page.locator(`.tab[data-tab-id="${tab.id}"]`)).toHaveClass(/\bactive\b/)
  return page.locator('.channelContent:visible')
}

test('a channel that cannot load shows its saved copy, and the command palette finds its videos', async ({ page }) => {
  const state = { offline: false }
  await mockChannel(page, state)
  let content = await openChannel(page)
  const titles = content.locator('#videoPanel').getByRole('heading', { level: 3 })
  await expect(titles).toHaveText(VIDEOS.map(item => item.title))

  state.offline = true
  content = await openChannel(page)
  await expect(content.locator('.savedChannelNotice')).toContainText('could not be loaded')
  await expect(page.locator('.channelDetails:visible')).toContainText('Garden Channel')
  await expect(content.locator('#videoPanel').getByRole('heading', { level: 3 })).toHaveText(VIDEOS.map(item => item.title))

  // The saved copy can be searched
  const search = page.locator('.channelDetails:visible .channelSearch input')
  await search.fill('garden')
  await search.press('Enter')
  await expect(content.locator('.channelSearchResults').getByRole('heading', { level: 3 })).toHaveText(['Winter garden tour'])

  await page.keyboard.press('Control+k')
  await page.getByRole('combobox', { name: 'Search commands, settings, and local videos' }).fill('sourdough')
  const option = page.getByRole('option', { name: /Sourdough bread basics/ })
  await expect(option).toBeVisible()
  await expect(page.locator('.commandPaletteGroup', { has: option })).toHaveAttribute('aria-label', 'Subscriptions')
  await page.keyboard.press('Escape')

  // Back online, the channel loads again with the search. The connection returns
  // with the click on Retry, as the request that waits for it retries on its own
  // after a backoff, which would load the channel before the click.
  await page.evaluate(() => document.addEventListener('pointerdown', (event) => {
    if (event.target.closest('.savedChannelNotice button')) window.e2eRetried = true
  }, { capture: true }))
  state.isBackOnline = () => page.evaluate(() => window.e2eRetried === true)
  await content.locator('.savedChannelNotice').getByRole('button', { name: 'Retry' }).click()
  await expect(content.locator('.savedChannelNotice')).toBeHidden()
  // The search results stay shown, not only in the DOM
  await expect(content.locator('.channelSearchResults')).toBeVisible()
  await expect(content.locator('.channelSearchResults').getByRole('heading', { level: 3 })).toHaveText(['Winter garden tour'])
  await page.locator('.channelDetails:visible #videosTab').click()
  await expect(content.locator('#videoPanel').getByRole('heading', { level: 3 })).toHaveText(VIDEOS.map(item => item.title))
})

test('a channel search that its route keeps shows saved results offline', async ({ page }) => {
  const state = { offline: false }
  await mockChannel(page, state)
  await expect((await openChannel(page)).locator('#videoPanel').getByRole('heading', { level: 3 })).toHaveText(VIDEOS.map(item => item.title))

  state.offline = true
  await page.evaluate(id => window.ftElectron.tabs.create({ route: `/channel/${id}/search?searchQueryText=garden`, makeActive: true }), CHANNEL_ID)
  const content = page.locator('.channelContent:visible')
  await expect(content.locator('.savedChannelNotice')).toBeVisible()
  await expect(content.locator('.channelSearchResults').getByRole('heading', { level: 3 })).toHaveText(['Winter garden tour'])

  // Retrying while still offline shows them again
  await content.locator('.savedChannelNotice').getByRole('button', { name: 'Retry' }).click()
  await expect(content.locator('.savedChannelNotice')).toBeVisible()
  await expect(content.locator('.channelSearchResults').getByRole('heading', { level: 3 })).toHaveText(['Winter garden tour'])
})

test('a channel opened in an incognito tab or while saving channel data is off is not saved, until saving is turned on', async ({ page }) => {
  await mockChannel(page, { offline: false })
  // Subscribed channels, whose pages also update the subscription feeds
  const incognitoId = CHANNEL_ID
  const offId = SECOND_CHANNEL_ID
  const laterId = 'UCbbbbbbbbbbbbbbbbbbbbbb'
  const titles = page.locator('.channelContent:visible #videoPanel').getByRole('heading', { level: 3 })
  const incognito = await page.evaluate(id => window.ftElectron.tabs.create({
    route: `/channel/${id}`,
    makeActive: true,
    isIncognito: true
  }), incognitoId)
  await expect(page.locator(`.tab[data-tab-id="${incognito.id}"] .incognitoIcon`)).toBeVisible()
  await expect(titles).toHaveText(VIDEOS.map(item => item.title))

  await page.evaluate(() => window.$store.dispatch('updateSaveChannelData', false))
  const off = await page.evaluate(id => window.ftElectron.tabs.create({ route: `/channel/${id}`, makeActive: true }), offId)
  await expect(page.locator(`.tab[data-tab-id="${off.id}"]`)).toHaveClass(/\bactive\b/)
  await expect(titles).toHaveText(VIDEOS.map(item => item.title))
  await page.evaluate(tabId => window.ftElectron.tabs.close(tabId), off.id)
  await expect(page.locator(`.tab[data-tab-id="${off.id}"]`)).toHaveCount(0)

  // A channel that is still open when saving is turned on is saved with what it loaded,
  // after any write of the others
  const later = await page.evaluate(id => window.ftElectron.tabs.create({ route: `/channel/${id}`, makeActive: true }), laterId)
  await expect(page.locator(`.tab[data-tab-id="${later.id}"]`)).toHaveClass(/\bactive\b/)
  await expect(titles).toHaveText(VIDEOS.map(item => item.title))
  await page.evaluate(() => window.$store.dispatch('updateSaveChannelData', true))
  // The channel index's methods, see src/datastores/opentubex/api.js, which reply with text
  const read = async (method, argument) => JSON.parse(await page.evaluate(request => window.ftElectron.dbChannelIndex(...request), [method, [argument]]))
  const savedChannels = () => read('getChannels', [incognitoId, offId, laterId])
  await expect.poll(async () => (await savedChannels()).map(doc => [doc.channelId, doc.name])).toContainEqual([laterId, 'Garden Channel'])
  await expect.poll(async () => {
    const { items } = await read('getChannel', laterId)
    return items.length
  }).toBe(VIDEOS.length)

  expect((await savedChannels()).map(doc => doc.channelId)).toEqual([laterId])
  for (const channelId of [incognitoId, offId]) {
    const { items } = await read('getChannel', channelId)
    expect(items).toEqual([])
  }
})
