import { sel } from '../../helpers/app.mjs'
import { test, expect, YOUTUBE_RESPONSE_TIMEOUT } from '../../helpers/innertube.mjs'

test.describe('search filters', () => {
  test('filtering by type returns channel results', async ({ page }) => {
    await page.locator(sel.searchInput).fill('blender')
    await page.locator(sel.searchInput).press('Enter')
    await expect(page.locator('.ft-list-video').first()).toBeVisible({ timeout: YOUTUBE_RESPONSE_TIMEOUT })

    await page.locator('.navFilterButton').click()
    await page.locator('.searchFilterGroup', { hasText: 'Type' }).getByText('Channels', { exact: true }).click()
    await page.getByRole('button', { name: 'Close', exact: true }).click()

    // Filters apply to the next submitted search.
    await page.locator(sel.searchInput).fill('blender')
    await page.locator(sel.searchInput).press('Enter')

    await expect(page.locator('.ft-list-channel').first()).toBeVisible({ timeout: YOUTUBE_RESPONSE_TIMEOUT })
    await expect(page.locator('.ft-list-video')).toHaveCount(0)
  })
})
