import { test, expect } from '../../helpers/app.mjs'

const CHANNEL_ID = 'UCaaaaaaaaaaaaaaaaaaaaaa'

test.use({
  seed: {
    settings: {
      backendPreference: 'invidious',
      backendFallback: false,
      defaultInvidiousInstance: 'https://invidious.test'
    }
  }
})

test('opening a channel requests only its first tab and each other tab on its first visit', async ({ page }) => {
  const requests = []
  await page.route('https://invidious.test/api/v1/channels/**', route => {
    const tab = new URL(route.request().url()).pathname.split('/')[5] ?? 'channel'
    requests.push(tab)
    return route.fulfill({
      json: tab === 'channel'
        ? {
            author: 'Channel',
            authorId: CHANNEL_ID,
            authorThumbnails: [],
            authorBanners: [],
            description: '',
            subCount: 0,
            totalViews: 0,
            joined: 0,
            tabs: ['videos', 'shorts', 'streams', 'playlists', 'posts', 'about'],
            relatedChannels: []
          }
        : { videos: [], playlists: [], comments: [], continuation: null }
    })
  })

  const tab = await page.evaluate(id => window.ftElectron.tabs.create({
    route: `/channel/${id}`,
    makeActive: false
  }), CHANNEL_ID)
  await page.locator(`.tab[data-tab-id="${tab.id}"]`).click()

  const channel = page.locator('.channelDetails:visible')
  const message = page.locator('.channelContent:visible .statusMessage')
  await expect(channel.locator('#playlistsTab')).toBeVisible()
  await expect(message).toBeVisible()
  expect(requests).toEqual(['channel', 'videos'])

  await channel.locator('#playlistsTab').click()
  await expect(channel.locator('#playlistsTab')).toHaveAttribute('aria-selected', 'true')
  await expect(message).toBeVisible()
  await channel.locator('#videosTab').click()
  await channel.locator('#playlistsTab').click()
  await expect(message).toBeVisible()
  expect(requests).toEqual(['channel', 'videos', 'playlists'])
})

test('the About tab of an Invidious channel can be reached with the arrow keys', async ({ page }) => {
  // Invidious never lists the About tab, because the channel response already contains its contents
  await page.route('https://invidious.test/api/v1/channels/**', route => route.fulfill({
    json: new URL(route.request().url()).pathname.split('/')[5]
      ? { videos: [], continuation: null }
      : {
          author: 'Channel',
          authorId: CHANNEL_ID,
          authorThumbnails: [],
          authorBanners: [],
          description: '',
          subCount: 0,
          totalViews: 0,
          joined: 0,
          tabs: ['videos'],
          relatedChannels: []
        }
  }))

  const tab = await page.evaluate(id => window.ftElectron.tabs.create({
    route: `/channel/${id}`,
    makeActive: false
  }), CHANNEL_ID)
  await page.locator(`.tab[data-tab-id="${tab.id}"]`).click()

  const channel = page.locator('.channelDetails:visible')
  const videosTab = channel.locator('#videosTab')
  const aboutTab = channel.locator('#aboutTab')
  await expect(videosTab).toHaveAttribute('aria-selected', 'true')

  await videosTab.focus()
  await page.keyboard.press('ArrowRight')
  await expect(aboutTab).toBeFocused()
  await expect(aboutTab).toHaveAttribute('aria-selected', 'true')

  await page.keyboard.press('ArrowRight')
  await expect(videosTab).toBeFocused()
  await expect(videosTab).toHaveAttribute('aria-selected', 'true')
})

for (const listTab of ['shows']) {
  test(`opening another channel does not keep the previous channel's ${listTab}`, async ({ page }) => {
    const OTHER_ID = 'UCbbbbbbbbbbbbbbbbbbbbbb'
    let otherListFails = true
    await page.route('https://invidious.test/api/v1/channels/**', route => {
      const [, , , , channelId, tab] = new URL(route.request().url()).pathname.split('/')
      if (tab === listTab && channelId === OTHER_ID && otherListFails) return route.fulfill({ status: 500, body: '' })
      return route.fulfill({
        json: tab
          ? {
              playlists: tab === listTab
                ? [{ type: 'playlist', title: 'First channel list item', playlistId: 'PLfirst', playlistThumbnail: '', author: 'Second', authorId: OTHER_ID, videoCount: 3 }]
                : [],
              videos: [],
              continuation: null
            }
          : {
              author: channelId === OTHER_ID ? 'Second' : 'First',
              authorId: channelId,
              authorThumbnails: [],
              authorBanners: [],
              description: '',
              subCount: 0,
              totalViews: 0,
              joined: 0,
              tabs: ['videos', listTab],
              relatedChannels: []
            }
      })
    })

    const tab = await page.evaluate(id => window.ftElectron.tabs.create({
      route: `/channel/${id}`,
      makeActive: false
    }), CHANNEL_ID)
    await page.locator(`.tab[data-tab-id="${tab.id}"]`).click()
    const channel = page.locator('.channelDetails:visible')
    const content = page.locator('.channelContent:visible')
    await channel.locator(`#${listTab}Tab`).click()
    await expect(content.locator('.ft-list-item')).toHaveCount(1)

    // The listed item belongs to the second channel, so its channel link opens it in this tab.
    await content.locator('.ft-list-item').getByRole('link', { name: 'Second', exact: true }).click()
    await expect(page.locator('.channelDetails:visible').getByText('Second', { exact: true })).toBeVisible()
    await channel.locator(`#${listTab}Tab`).click()
    await expect(channel.locator(`#${listTab}Tab`)).toHaveAttribute('aria-selected', 'true')
    // The failed list is an error that loads again, not an empty list
    await expect(content.getByText('This tab could not be loaded.')).toBeVisible()
    await expect(content.locator('.ft-list-item')).toHaveCount(0)

    otherListFails = false
    await content.getByRole('button', { name: 'Retry' }).click()
    await expect(content.locator('.ft-list-item')).toHaveCount(1)
    await expect(content.getByText('This tab could not be loaded.')).toHaveCount(0)
  })
}

test('switching channel tabs keeps the scroll position', async ({ page }) => {
  const playlists = Array.from({ length: 40 }, (_, index) => ({
    type: 'playlist',
    title: `Playlist ${index}`,
    playlistId: `PL${index}`,
    playlistThumbnail: '',
    author: 'Channel',
    authorId: CHANNEL_ID,
    videoCount: 3
  }))
  await page.route('https://invidious.test/api/v1/channels/**', route => route.fulfill({
    json: new URL(route.request().url()).pathname.split('/')[5]
      ? { playlists, videos: [], continuation: null }
      : {
          author: 'Channel',
          authorId: CHANNEL_ID,
          authorThumbnails: [],
          authorBanners: [],
          description: '',
          subCount: 0,
          totalViews: 0,
          joined: 0,
          tabs: ['videos', 'playlists', 'shows'],
          relatedChannels: []
        }
  }))

  const tab = await page.evaluate(id => window.ftElectron.tabs.create({
    route: `/channel/${id}/playlists`,
    makeActive: false
  }), CHANNEL_ID)
  await page.locator(`.tab[data-tab-id="${tab.id}"]`).click()
  const channel = page.locator('.channelDetails:visible')
  const content = page.locator('.channelContent:visible')
  await expect(content.locator('.ft-list-item').first()).toBeVisible()

  const scrollTop = await page.evaluate(() => {
    window.scrollTo(0, 100)
    return window.scrollY
  })
  expect(scrollTop).toBeGreaterThan(0)
  await channel.locator('#showsTab').click()
  await expect(content.locator('.ft-list-item').first()).toBeVisible()
  // The tab's navigation restores the scroll position a frame after it shows the new route.
  await expect(page).toHaveURL(/\/channel\/[^/]+\/shows$/)
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  expect(await page.evaluate(() => window.scrollY)).toBe(scrollTop)
})
