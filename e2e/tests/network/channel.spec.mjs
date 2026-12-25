import { sel, readDatastore } from '../../helpers/app.mjs'
import { expectTabHighlightAligned } from '../../helpers/tabs.mjs'
import { test, expect, fixtureKey, YOUTUBE_RESPONSE_TIMEOUT } from '../../helpers/innertube.mjs'

// The official Blender channel.
const CHANNEL_URL = 'https://www.youtube.com/channel/UCSMOQeBJ2RAnuFungnQOxLg'
const CHANNEL_ID = 'UCSMOQeBJ2RAnuFungnQOxLg'
const GLITCH_CHANNEL_URL = 'https://www.youtube.com/channel/UCn_FAXem2-e3HQvmK-mOH4g'

test.describe('channel page', () => {
  test.use({ seed: { settings: { uiRoundness: 200, externalPlayer: 'mpv' } } })

  test('loads the GLITCH channel home and playlists tabs', async ({ page }) => {
    await page.locator(sel.searchInput).fill(GLITCH_CHANNEL_URL)
    await page.locator(sel.searchInput).press('Enter')

    await expect(page.getByText('GLITCH').first()).toBeVisible({ timeout: YOUTUBE_RESPONSE_TIMEOUT })
    await page.getByRole('tab', { name: 'Home' }).click()
    await expect(page.locator('#homePanel .ft-list-video').first()).toBeVisible({ timeout: YOUTUBE_RESPONSE_TIMEOUT })
    await expectTabHighlightAligned(page.locator('.channelDetails [role="tab"][aria-selected="true"]'))

    await page.getByRole('tab', { name: 'Playlists' }).click()
    await expect(page.locator('#playlistPanel .ft-list-video').first()).toBeVisible({ timeout: YOUTUBE_RESPONSE_TIMEOUT })
    const show = page.locator('#playlistPanel .ft-list-video')
      .filter({ has: page.getByRole('heading', { name: 'Meta Runner', exact: true }) })
      .filter({ has: page.locator('a.title[href^="#/playlist/PLTqcR5ouTGRU?"]') })
    await expect(show.locator('.videoCountContainer .inner > div').first()).toHaveText('3 seasons')
    expect(await show.locator('.videoCountContainer').evaluate(element => {
      const badge = element.getBoundingClientRect()
      const label = element.querySelector('.inner > div').getBoundingClientRect()
      return label.left >= badge.left && label.right <= badge.right
    })).toBe(true)
    await expect(show.getByRole('link', { name: 'Meta Runner' })).toHaveAttribute('href', /^#\/playlist\/PLTqcR5ouTGRU\?/)
    await expect(page.locator('[data-tab-loading-indicator]:not(.fullscreen)')).toHaveCount(0)
  })

  test('shows channel info and videos', async ({ page }) => {
    const pendingLinkIcons = []
    let failLinkIcons = false
    await page.route('https://encrypted-tbn2.gstatic.com/favicon-tbn**', route => {
      if (failLinkIcons) return route.abort()
      pendingLinkIcons.push(route)
    })
    let releaseVideos
    const heldVideos = new Promise(resolve => { releaseVideos = resolve })
    let videosRequested = false
    const keyFor = request => fixtureKey(request.url(), request.postData())

    await page.route(/\/youtubei\/v1\/browse/, async route => {
      if (keyFor(route.request()) !== 'browse-43cf009333cb') {
        return route.fallback()
      }

      videosRequested = true
      await heldVideos
      return route.fallback()
    })

    await page.locator(sel.searchInput).fill(CHANNEL_URL)
    await page.locator(sel.searchInput).press('Enter')

    await expect(page).toHaveURL(/#\/channel\/UCSMOQeBJ2RAnuFungnQOxLg/)
    await expect(page.getByText('Blender').first()).toBeVisible({ timeout: YOUTUBE_RESPONSE_TIMEOUT })
    try {
      // The channel opens on its Home tab and loads other tabs when they are
      // first opened, so opening Videos starts the held request.
      await expect(page.getByRole('tab', { name: 'Home' })).toHaveAttribute('aria-selected', 'true')
      expect(videosRequested).toBe(false)
      await page.getByRole('tab', { name: 'Videos' }).click()
      await expect.poll(() => videosRequested).toBe(true)
      await page.getByRole('tab', { name: 'Shorts' }).click()
      await expect(page.locator('#shortPanel .ft-list-video').first()).toBeVisible()
      await page.getByRole('tab', { name: 'Videos' }).click()
      await expect(page.locator('.elementList')).toHaveCount(0)
      await expect(page.locator('[data-tab-loading-indicator]:not(.fullscreen)')).toBeVisible()
      await expect(page.getByText('This channel has videos but none could be displayed, try fetching more')).toHaveCount(0)
    } finally {
      releaseVideos()
    }
    await expect(page.locator('#videoPanel .ft-list-video').first()).toBeVisible({ timeout: YOUTUBE_RESPONSE_TIMEOUT })
    // Channel tab changes must update the route and title without creating a
    // new history entry for every tab selection (796650405, 912e5ea6e).
    await expect(page.locator(sel.activeTab)).toContainText('Blender')
    const historyLength = await page.evaluate(() => history.length)

    const channelSearch = page.locator('.channelSearch input')
    await channelSearch.fill('animation')
    await channelSearch.press('Enter')
    await expect(page).toHaveURL(/searchQueryText=animation/)
    await expect(page.locator(sel.activeTab)).toContainText('Blender')
    await expect(page.locator(sel.activeTab)).not.toContainText('/channel/')

    const searchTypeFilters = page.getByRole('group', { name: 'Search result types' })
    const allResultsFilter = searchTypeFilters.getByRole('button', { name: 'All' })
    const shortsResultsFilter = searchTypeFilters.getByRole('button', { name: 'Shorts' })
    const playlistResultsFilter = searchTypeFilters.getByRole('button', { name: 'Playlists' })
    const videoResults = page.locator('.channelSearchResults .ft-list-video:not(:has(.videoCountContainer))')
    const playlistResults = page.locator('.channelSearchResults .ft-list-video:has(.videoCountContainer)')
    await expect(allResultsFilter).toHaveAttribute('aria-pressed', 'true')
    await expect(videoResults.first()).toBeVisible()
    await expect(playlistResults.first()).toBeVisible()

    await shortsResultsFilter.click()
    await expect(shortsResultsFilter).toHaveAttribute('aria-pressed', 'true')
    await expect(videoResults.first()).toBeVisible()
    await expect(playlistResults).toHaveCount(0)

    await playlistResultsFilter.click()
    await expect(playlistResultsFilter).toHaveAttribute('aria-pressed', 'true')
    await expect(videoResults).toHaveCount(0)
    await expect(playlistResults.first()).toBeVisible()

    await expect(page.locator('.channelSearch input')).toHaveAttribute('type', 'search')
    await page.locator('.channelSearch input').fill('')
    await expect(page).not.toHaveURL(/searchQueryText=/)
    await expect(page.locator(sel.activeTab)).toContainText('Blender')

    await page.locator(sel.newTabButton).click()
    // The new tab is selected once main has created it; switching back earlier
    // would leave it to take over afterwards.
    await expect(page.locator(sel.activeTab)).not.toContainText('Blender')
    await page.locator(sel.tabs).first().click()
    await expect(page.locator(sel.activeTab)).toContainText('Blender')
    await expect(page.locator(sel.activeTab)).not.toContainText('/channel/')

    const selectedChannelTab = page.locator('.channelDetails [role="tab"][aria-selected="true"]')
    const initialChannelTabId = await selectedChannelTab.getAttribute('id')

    const subscribeButton = page.locator('.ftSubscribeButton .subscribeButton').first()
    await subscribeButton.focus()
    await subscribeButton.press('ArrowRight')
    await expect(selectedChannelTab).toHaveAttribute('id', initialChannelTabId)
    await subscribeButton.evaluate((button) => button.blur())

    await page.keyboard.press('ArrowRight')
    await expect(selectedChannelTab).not.toHaveAttribute('id', initialChannelTabId)
    await expect(page.locator('.app')).toHaveClass(/hideOutlines/)
    await page.keyboard.press('ArrowLeft')
    await expect(selectedChannelTab).toHaveAttribute('id', initialChannelTabId)
    await page.keyboard.press('ArrowLeft')
    await expect(selectedChannelTab).toHaveAttribute('id', 'aboutTab')
    const aboutPanel = page.locator('#aboutPanel')
    await expect(aboutPanel).toHaveAttribute('role', 'tabpanel')
    const websiteLink = aboutPanel.getByRole('link', { name: 'blender.org https://www.blender.org/' })
    await expect(websiteLink).toHaveAttribute('href', 'https://www.blender.org/')
    await expect(aboutPanel.locator('.aboutLinks a')).toHaveCount(8)
    await expect(aboutPanel.locator('.aboutLinkIcon')).toHaveCount(8)
    await expect.poll(() => pendingLinkIcons.length).toBeGreaterThan(0)
    const linkIcon = websiteLink.locator('.aboutLinkIcon')
    await expect(linkIcon.locator('img')).toBeHidden()
    await expect(linkIcon.locator('.retryImagePlaceholder[data-icon="link"]')).toBeVisible()
    failLinkIcons = true
    while (pendingLinkIcons.length) await pendingLinkIcons.shift().abort()
    await expect(linkIcon.locator('img')).toHaveCount(0)
    await expect(linkIcon.locator('[data-icon="link"]')).toBeVisible()
    const originalViewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
    await page.setViewportSize({ width: 375, height: 812 })
    const longLink = aboutPanel.locator('.aboutLinks a').first()
    const longUrl = longLink.locator('.aboutLinkUrl')
    await longUrl.evaluate(element => {
      element.textContent = `https://example.com/${'very-long-path-segment'.repeat(8)}`
    })
    expect(await longLink.evaluate(link => link.scrollWidth <= link.clientWidth)).toBe(true)
    await page.setViewportSize(originalViewport)

    const sourceTabId = await page.locator(sel.activeTab).getAttribute('data-tab-id')
    const tagLink = aboutPanel.locator('.aboutTagLink').first()
    await expect(tagLink).toBeVisible()
    const tagName = (await tagLink.textContent()).trim()
    await tagLink.click({ button: 'middle' })

    await expect(page.locator(sel.tabs)).toHaveCount(3)
    await expect(page.locator(sel.activeTab)).toHaveAttribute('data-tab-id', sourceTabId)
    await expect(page).toHaveURL(/\/about$/)
    await expect.poll(() => page.evaluate(async () => {
      const state = await window.ftElectron.tabs.getState()
      return state.tabs.find(tab => tab.route.path.startsWith('/search/'))?.id
    })).toBeTruthy()
    const tagTabId = await page.evaluate(async () => {
      const state = await window.ftElectron.tabs.getState()
      return state.tabs.find(tab => tab.route.path.startsWith('/search/')).id
    })
    await expect(page.locator(`.tab[data-tab-id="${tagTabId}"]`)).toContainText(tagName)
    await page.evaluate(id => window.ftElectron.tabs.close(id), tagTabId)
    await expect(page.locator(sel.tabs)).toHaveCount(2)

    await aboutPanel.dispatchEvent('keydown', { key: 'ArrowRight', bubbles: true })
    await expect(selectedChannelTab).toHaveAttribute('id', initialChannelTabId)

    const channelTabIds = await page.locator('.channelDetails [role="tab"]:not(.moreTab)').evaluateAll((tabs) => (
      tabs.map((tab) => tab.id)
    ))
    const initialChannelTabIndex = channelTabIds.indexOf(initialChannelTabId)
    const rapidArrowTabId = channelTabIds[(initialChannelTabIndex + 3) % channelTabIds.length]
    await page.evaluate(() => {
      for (let index = 0; index < 3; index++) {
        document.body.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'ArrowRight',
          bubbles: true
        }))
      }
    })
    await expect(selectedChannelTab).toHaveAttribute('id', rapidArrowTabId)
    await expect(page).toHaveURL(new RegExp(`/${rapidArrowTabId.replace('Tab', '')}$`))
    await expect(page.locator('[data-tab-loading-indicator].fullscreen')).toHaveCount(0)
    await page.locator(`#${initialChannelTabId}`).click()
    await expect(selectedChannelTab).toHaveAttribute('id', initialChannelTabId)

    await page.locator(sel.tabs).nth(1).click()
    const subscriptionVideosTab = page.locator('[data-subscription-feed-tab="videos"]')
    const subscriptionShortsTab = page.locator('[data-subscription-feed-tab="shorts"]')
    const subscriptionTabs = page.getByRole('tablist', { name: 'Subscriptions Tabs' }).getByRole('tab')
    await expect(subscriptionVideosTab).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('ArrowRight')
    await expect(subscriptionShortsTab).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('.app')).toHaveClass(/hideOutlines/)
    await page.keyboard.press('ArrowLeft')
    await expect(subscriptionVideosTab).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('ArrowLeft')
    await expect(subscriptionTabs.last()).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('ArrowRight')
    await expect(subscriptionVideosTab).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('Alt+ArrowRight')
    await expect(subscriptionVideosTab).toHaveAttribute('aria-selected', 'true')

    await page.locator(sel.tabs).first().click()
    await expect(page.locator(sel.activeTab)).toContainText('Blender')

    const channelSearchInput = page.locator('.channelSearch input')
    await channelSearchInput.focus()
    await channelSearchInput.press('ArrowRight')
    await expect(selectedChannelTab).toHaveAttribute('id', initialChannelTabId)

    const videosTab = page.getByRole('tab', { name: 'Videos' })
    await videosTab.click()
    await expect(videosTab).toHaveAttribute('aria-selected', 'true')
    await expect(page).toHaveURL(/#\/channel\/UCSMOQeBJ2RAnuFungnQOxLg\/videos/)
    await expect(page.locator(sel.activeTab)).toContainText('Blender')
    await expect(page.locator(sel.activeTab)).not.toContainText('/channel/')
    expect(await page.evaluate(() => history.length)).toBe(historyLength)

    await page.locator(sel.backButton).click()
    await expect(page).toHaveURL(/#\/subscriptions/)
  })

  test('subscribing writes the channel to the profile and back out again', async ({ app, page }) => {
    await page.locator(sel.searchInput).fill(CHANNEL_URL)
    await page.locator(sel.searchInput).press('Enter')
    await expect(page.getByText('Blender').first()).toBeVisible({ timeout: YOUTUBE_RESPONSE_TIMEOUT })

    const readSubscriptions = async () => {
      const contents = readDatastore(app.userDataDir, 'profiles')
      const records = contents.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line))
      const main = records.filter((record) => record._id === 'allChannels').at(-1)
      return main?.subscriptions?.map((channel) => channel.id) ?? []
    }

    const subscribeButton = page.locator('.ftSubscribeButton .subscribeButton').first()
    await expect(subscribeButton).toHaveText(/^\s*Subscribe/)
    await subscribeButton.click()

    await expect(subscribeButton).toHaveText(/^\s*Unsubscribe/)
    await expect.poll(readSubscriptions).toContain(CHANNEL_ID)

    // Unsubscribing is immediate (no confirmation popup by default).
    await subscribeButton.click()
    await expect(subscribeButton).toHaveText(/^\s*Subscribe/)
    await expect.poll(readSubscriptions).not.toContain(CHANNEL_ID)
  })
})
