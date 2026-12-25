import { goTo } from '../../helpers/app.mjs'
import { test, expect, YOUTUBE_RESPONSE_TIMEOUT } from '../../helpers/innertube.mjs'
import { controlTrendingRequests, trendingCache, trendingTimestamps } from '../../helpers/trending.mjs'

test.describe('trending page', () => {
  test('shows trending videos and switches categories', async ({ page }) => {
    await goTo(page, 'trending')

    await expect(page.locator('.ft-list-video').first()).toBeVisible({ timeout: YOUTUBE_RESPONSE_TIMEOUT })

    const sportsTab = page.getByRole('tab', { name: 'Sports' })
    await sportsTab.click()
    await expect(sportsTab).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('.ft-list-video').first()).toBeVisible({ timeout: YOUTUBE_RESPONSE_TIMEOUT })

    const gamingTab = page.getByRole('tab', { name: 'Gaming' })
    await gamingTab.click()

    await expect(gamingTab).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('.ft-list-video').first()).toBeVisible({ timeout: YOUTUBE_RESPONSE_TIMEOUT })
  })

  test('shows the music chart for the selected region', async ({ page }) => {
    // Keep the gaming tab pending, so its results don't trigger requests unrelated to the music chart
    await controlTrendingRequests(page)
    const chartsRequest = page.waitForRequest(request => (
      request.url().includes('/youtubei/v1/browse') && request.postDataJSON()?.browseId === 'FEmusic_charts'
    ))

    await goTo(page, 'trending')
    const musicTab = page.getByRole('tab', { name: 'Music' })
    await musicTab.click()

    // The charts ignore the session location, the region has to be selected explicitly
    const body = (await chartsRequest).postDataJSON()
    expect(body.context.client.clientName).toBe('WEB_REMIX')
    expect(body.formData).toEqual({ selectedValues: [await page.evaluate(() => window.$store.getters.getRegion.toUpperCase())] })

    await expect(musicTab).toHaveAttribute('aria-selected', 'true')
    const videos = page.locator('#trendingPanel .ft-list-video')
    await expect(videos.first()).toBeVisible({ timeout: YOUTUBE_RESPONSE_TIMEOUT })
    await expect(videos.first().locator('.videoDuration')).toBeVisible()

    const cache = await trendingCache(page)
    expect(cache.music.length).toBeGreaterThan(0)
    await expect(videos.first().locator(`a[href^="#/watch/${cache.music[0]}"]`).first()).toBeVisible()
    expect((await trendingTimestamps(page)).music).toEqual(expect.any(Number))
  })
})
