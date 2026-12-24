import { test, expect, sel } from '../../helpers/app.mjs'

const INSTANCE_URL = 'https://invidious.test'

test.use({
  seed: {
    settings: {
      backendPreference: 'invidious',
      defaultInvidiousInstance: INSTANCE_URL
    }
  }
})

test('sends the Invidious popularity sort parameter', async ({ page }) => {
  await page.route(`${INSTANCE_URL}/api/v1/search/**`, route => route.fulfill({ json: [] }))

  await page.locator('.navFilterButton').click()
  await page.locator('.searchFilterGroup', { hasText: 'Prioritize' })
    .getByText('Popularity', { exact: true }).click()
  await page.getByRole('button', { name: 'Close', exact: true }).click()

  const requestPromise = page.waitForRequest(request => {
    return request.url().startsWith(`${INSTANCE_URL}/api/v1/search/?`)
  })
  await page.locator(sel.searchInput).fill('linux')
  await page.locator(sel.searchInput).press('Enter')

  const requestUrl = new URL((await requestPromise).url())
  expect(requestUrl.searchParams.get('sort')).toBe('views')
  expect(requestUrl.searchParams.has('sort_by')).toBe(false)
})

test('a search of all platforms with Invidious looks nothing up at YouTube', async ({ page }) => {
  const youTubeRequests = []
  await page.route('https://www.youtube.com/**', route => {
    youTubeRequests.push(new URL(route.request().url()).pathname)
    return route.fulfill({ status: 404, json: {} })
  })
  // Without a publication date, which the local API would look up
  await page.route(`${INSTANCE_URL}/api/v1/search/**`, route => route.fulfill({
    json: [{ type: 'video', videoId: 'invidious-1', title: 'Invidious video', author: 'Channel', lengthSeconds: 60, viewCount: 5, videoThumbnails: [] }]
  }))

  await page.locator('.navFilterButton').click()
  await page.locator('.searchFilterGroup', { hasText: 'Platform' }).first().getByText('All platforms', { exact: true }).click()
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  youTubeRequests.length = 0
  await page.locator(sel.searchInput).fill('linux')
  await page.locator(sel.searchInput).press('Enter')

  await expect(page.locator('.allPlatformsSearch .ft-list-video .h3Title')).toHaveText('Invidious video')
  // The lookup would start with the results
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 1000)))
  expect(youTubeRequests).toEqual([])
})
