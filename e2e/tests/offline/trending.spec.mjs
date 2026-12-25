import { test, expect, goTo } from '../../helpers/app.mjs'
import { controlTrendingRequests, trendingCache, trendingTimestamps, videoIds } from '../../helpers/trending.mjs'

test('keeps concurrent out-of-order category results with their requests', async ({ page }) => {
  const controlled = await controlTrendingRequests(page)
  const panel = page.locator('#trendingPanel')

  await goTo(page, 'trending')
  await expect.poll(() => controlled.count('gaming')).toBe(1)

  const sportsTab = page.getByRole('tab', { name: 'Sports' })
  await sportsTab.click()
  await expect.poll(() => controlled.count('sports')).toBe(1)
  expect(controlled.count('gaming')).toBe(1)
  expect(await trendingTimestamps(page)).toEqual({
    gaming: null,
    music: null,
    sports: null,
    podcasts: null
  })

  controlled.fulfill('gaming')
  await expect.poll(async () => {
    const cache = await trendingCache(page)
    return Object.values(cache).some(ids => ids?.includes(videoIds.gaming))
  }).toBe(true)

  expect(await trendingCache(page)).toEqual({
    gaming: [videoIds.gaming],
    music: null,
    sports: null,
    podcasts: null
  })
  await expect.poll(async () => (await trendingTimestamps(page)).gaming).not.toBeNull()
  expect(await trendingTimestamps(page)).toEqual({
    gaming: expect.any(Number),
    music: null,
    sports: null,
    podcasts: null
  })
  await expect(sportsTab).toHaveAttribute('aria-selected', 'true')
  await expect(panel.locator('[data-tab-loading-indicator]')).toBeVisible()
  await expect(panel.locator('.ft-list-video')).toHaveCount(0)

  controlled.fulfill('sports')
  await expect.poll(async () => (await trendingCache(page)).sports).toEqual([videoIds.sports])
  expect(await trendingCache(page)).toEqual({
    gaming: [videoIds.gaming],
    music: null,
    sports: [videoIds.sports],
    podcasts: null
  })
  expect(await trendingTimestamps(page)).toEqual({
    gaming: expect.any(Number),
    music: null,
    sports: expect.any(Number),
    podcasts: null
  })
  await expect(panel.locator('.ft-list-video')).toContainText('sports request result')

  const gamingTab = page.getByRole('tab', { name: 'Gaming' })
  await gamingTab.click()
  await expect(panel.locator('.ft-list-video')).toContainText('gaming request result')
  expect(controlled.count('gaming')).toBe(1)
})

test('a failed hidden category request does not finish the active category request', async ({ page }) => {
  const controlled = await controlTrendingRequests(page)
  const panel = page.locator('#trendingPanel')

  await goTo(page, 'trending')
  await expect.poll(() => controlled.count('gaming')).toBe(1)

  const sportsTab = page.getByRole('tab', { name: 'Sports' })
  await sportsTab.click()
  await expect.poll(() => controlled.count('sports')).toBe(1)

  const failedResponse = page.waitForResponse(response => (
    response.url().includes('/youtubei/v1/browse') && response.status() === 500
  ))
  controlled.reject('gaming')
  await (await failedResponse).finished()
  await page.evaluate(() => new Promise(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(resolve))
  }))

  await expect(page.locator('.toast', { hasText: 'Local API Error' })).toHaveCount(0)
  await expect(sportsTab).toHaveAttribute('aria-selected', 'true')
  await expect(panel.locator('[data-tab-loading-indicator]')).toBeVisible()
  expect(await trendingCache(page)).toEqual({
    gaming: null,
    music: null,
    sports: null,
    podcasts: null
  })

  controlled.fulfill('sports')
  await expect(panel.locator('.ft-list-video')).toContainText('sports request result')
  expect(await trendingCache(page)).toEqual({
    gaming: null,
    music: null,
    sports: [videoIds.sports],
    podcasts: null
  })

  const gamingTab = page.getByRole('tab', { name: 'Gaming' })
  await gamingTab.click()
  await expect(panel.getByRole('status')).toContainText('Trending could not be loaded')
  expect(controlled.count('gaming')).toBe(1)
})

test.describe('without a supported backend', () => {
  test.use({
    seed: {
      settings: {
        backendPreference: 'invidious',
        backendFallback: true
      }
    }
  })

  test('shows the unsupported state without recording a successful refresh', async ({ page }) => {
    const controlled = await controlTrendingRequests(page)

    await page.locator('a[href="#/trending"]').evaluate(link => {
      const store = window.$store
      store.commit('setBackendFallback', false)
      link.click()
    })
    await expect(page).toHaveURL(/#\/trending/)

    expect(controlled.total()).toBe(0)
    expect(await trendingTimestamps(page)).toEqual({
      gaming: null,
      music: null,
      sports: null,
      podcasts: null
    })
    await expect(page.locator('#trendingPanel [role="status"]')).toContainText(
      'Trending requires the Local API'
    )
  })
})
