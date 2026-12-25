import { test, expect, sel } from '../../helpers/app.mjs'

const CHANNEL_ID = 'UCSMOQeBJ2RAnuFungnQOxLg'
const CHANNEL_URL = `https://www.youtube.com/channel/${CHANNEL_ID}`

test.use({
  seed: {
    settings: {
      backendPreference: 'invidious',
      backendFallback: false,
      enableSearchSuggestions: false,
      defaultInvidiousInstance: 'https://invidious.test'
    }
  }
})

test('explains when channel videos cannot be displayed and more can be fetched', async ({ page }) => {
  await page.route(/^https:\/\/invidious\.test\/api\/v1\/channels\//, route => {
    const url = new URL(route.request().url())
    if (url.pathname.endsWith('/videos')) {
      return route.fulfill({
        json: url.searchParams.has('continuation')
          ? { videos: [] }
          : { videos: [], continuation: 'next' }
      })
    }
    return route.fulfill({
      json: {
        author: 'Example channel',
        authorId: CHANNEL_ID,
        authorThumbnails: [],
        authorBanners: [],
        subCount: 0,
        totalViews: 0,
        joined: 0,
        description: '',
        relatedChannels: [],
        isFamilyFriendly: true,
        tabs: ['videos']
      }
    })
  })
  await page.route(/^https:\/\/invidious\.test\/api\/v1\/resolveurl/, route => route.fulfill({
    json: { pageType: 'WEB_PAGE_TYPE_CHANNEL', ucid: CHANNEL_ID }
  }))
  await page.evaluate(() => {
    const store = window.$store
    store.commit('setCurrentInvidiousInstance', 'https://invidious.test')
    store.commit('setGeneralAutoLoadMorePaginatedItemsEnabled', false)
  })
  await page.locator(sel.searchInput).fill(CHANNEL_URL)
  await page.locator(sel.searchInput).press('Enter')

  const message = page.getByText('This channel has videos but none could be displayed, try fetching more')
  await expect(message).toBeVisible()
  await expect(page.getByRole('button', { name: 'Fetch more' })).toBeVisible()
  await page.getByRole('button', { name: 'Fetch more' }).click()
  await expect(message).toHaveCount(0)
  await expect(page.getByText('This channel does not currently have any videos')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Fetch more' })).toHaveCount(0)
})

test('keeps the latest sort loading when an older videos request finishes', async ({ page }) => {
  const videos = [1, 2].map(number => ({
    videoId: `alpha00000${number}`,
    title: `Video ${number}`,
    author: 'Alpha',
    authorId: CHANNEL_ID,
    videoThumbnails: [],
    lengthSeconds: 120,
    viewCount: 10,
    published: 1700000000
  }))

  await page.route(/^https:\/\/invidious\.test\/api\/v1\/channels\//, async route => {
    return route.fulfill({
      json: {
        author: 'Alpha',
        authorId: CHANNEL_ID,
        authorThumbnails: [],
        authorBanners: [],
        subCount: 0,
        totalViews: 0,
        joined: 0,
        description: '',
        relatedChannels: [],
        isFamilyFriendly: true,
        tabs: ['videos']
      }
    })
  })
  await page.route(/^https:\/\/invidious\.test\/api\/v1\/resolveurl/, route => route.fulfill({
    json: { pageType: 'WEB_PAGE_TYPE_CHANNEL', ucid: CHANNEL_ID }
  }))
  await page.evaluate((videos) => {
    const store = window.$store
    store.commit('setCurrentInvidiousInstance', 'https://invidious.test')

    // Resolve video fetches in the renderer so the two completions can be
    // ordered without Chromium queuing one intercepted network request.
    const originalFetch = window.fetch.bind(window)
    window.releaseChannelResponses = {}
    window.fetch = (...args) => {
      const url = new URL(args[0] instanceof Request ? args[0].url : args[0])
      if (!url.pathname.endsWith('/videos')) return originalFetch(...args)
      const sort = url.searchParams.get('sort_by')
      if (sort === 'newest' && !url.searchParams.has('continuation')) {
        return Promise.resolve(Response.json({ videos, continuation: 'next' }))
      }
      return new Promise(resolve => {
        window.releaseChannelResponses[sort] = () => resolve(Response.json({ videos: [] }))
      })
    }
  }, videos)

  try {
    await page.locator(sel.searchInput).fill(CHANNEL_URL)
    await page.locator(sel.searchInput).press('Enter')
    await expect(page).toHaveURL(new RegExp(`#/channel/${CHANNEL_ID}/videos$`))
    await expect(page.locator('.select-container .select-text').first()).toBeVisible()
    await expect.poll(() => page.evaluate(() => typeof window.releaseChannelResponses.newest === 'function')).toBe(true)
    await page.locator('.select-container .select-text').first().click()
    await page.getByRole('option', { name: 'Most Popular' }).click()
    await expect.poll(() => page.evaluate(() => typeof window.releaseChannelResponses.popular === 'function')).toBe(true)

    await page.evaluate(() => window.releaseChannelResponses.newest())
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await expect(page.locator('[data-tab-loading-indicator]:not(.fullscreen)')).toBeVisible()
    await expect(page.getByText('This channel has videos but none could be displayed, try fetching more')).toHaveCount(0)
  } finally {
    await page.evaluate(() => Object.values(window.releaseChannelResponses).forEach(release => release()))
  }
})

for (const tab of ['videos', 'shorts']) {
  test(`keeps the new channel loading when an older ${tab} request finishes`, async ({ page }) => {
    const firstId = CHANNEL_ID
    const secondId = 'UCfMJ2MchTSW2kWaT0kK94Yw'
    const releaseVideos = new Map()
    const emptyMessage = tab === 'videos'
      ? 'This channel does not currently have any videos'
      : 'This channel does not currently have any shorts'

    await page.route(/^https:\/\/invidious\.test\/api\/v1\/channels\//, async route => {
      const parts = new URL(route.request().url()).pathname.split('/')
      const channelId = parts[4]

      if (parts[5] === tab) {
        await new Promise(resolve => { releaseVideos.set(channelId, resolve) })
        return route.fulfill({ json: { videos: [] } })
      }
      if (parts[5] === 'videos') return route.fulfill({ json: { videos: [] } })

      return route.fulfill({
        json: {
          author: channelId === firstId ? 'Alpha' : 'Beta',
          authorId: channelId,
          authorThumbnails: [],
          authorBanners: [],
          subCount: 0,
          totalViews: 0,
          joined: 0,
          description: '',
          relatedChannels: [],
          isFamilyFriendly: true,
          tabs: ['videos', 'shorts']
        }
      })
    })
    await page.route(/^https:\/\/invidious\.test\/api\/v1\/resolveurl/, route => route.fulfill({
      json: {
        pageType: 'WEB_PAGE_TYPE_CHANNEL',
        ucid: route.request().url().includes(secondId) ? secondId : firstId
      }
    }))

    await page.evaluate(() => {
      const store = window.$store
      store.commit('setCurrentInvidiousInstance', 'https://invidious.test')
    })

    try {
      await page.locator(sel.searchInput).fill(CHANNEL_URL)
      await page.locator(sel.searchInput).press('Enter')
      await expect(page).toHaveURL(/#\/channel\//)
      await expect(page.getByText('Alpha').first()).toBeVisible()
      if (tab === 'shorts') await page.getByRole('tab', { name: 'Shorts' }).click()
      await expect.poll(() => releaseVideos.has(firstId)).toBe(true)
      await expect(page).toHaveURL(new RegExp(`#/channel/${firstId}/${tab}$`))

      await page.locator(sel.searchInput).fill(`https://www.youtube.com/channel/${secondId}`)
      await page.locator(sel.searchInput).press('Enter')
      await expect(page).toHaveURL(new RegExp(`#/channel/${secondId}`))
      await expect(page.getByText('Beta').first()).toBeVisible()
      if (tab === 'shorts') await page.getByRole('tab', { name: 'Shorts' }).click()
      await expect.poll(() => releaseVideos.has(secondId)).toBe(true)
      await expect(page.locator('[data-tab-loading-indicator]:not(.fullscreen)')).toBeVisible()

      const oldResponse = page.waitForResponse(response => response.url().includes(`/channels/${firstId}/${tab}`))
      releaseVideos.get(firstId)()
      await oldResponse
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))

      await expect(page.locator('[data-tab-loading-indicator]:not(.fullscreen)')).toBeVisible()
      await expect(page.getByText(emptyMessage)).toHaveCount(0)
    } finally {
      for (const release of releaseVideos.values()) release()
    }

    await expect(page.locator('[data-tab-loading-indicator]:not(.fullscreen)')).toHaveCount(0)
    await expect(page.getByText(emptyMessage)).toBeVisible()
  })
}
