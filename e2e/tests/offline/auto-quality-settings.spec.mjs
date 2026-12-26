import { openSelect, test, expect, goTo } from '../../helpers/app.mjs'

async function openDefaultQualitySelect(page) {
  await goTo(page, 'settings')
  await page.locator('.settingsMenu [data-section="playback"]').click()

  return page.locator('[data-section="playback"] .select')
    .filter({ hasText: 'Default quality' })
    .locator('.select-text')
}

test.describe('auto quality setting', () => {
  test.describe('with SABR only built-in streams', () => {
    test.use({
      seed: {
        settings: {
          defaultQuality: 'auto',
          videoPlaybackEngine: 'built-in',
          builtInStreams: 'sabr'
        }
      }
    })

    test('is hidden and falls back to a fixed quality', async ({ page }) => {
      const defaultQuality = await openDefaultQualitySelect(page)

      // Which one depends on the screen size
      await expect(defaultQuality).toHaveAttribute('data-value', /^\d+$/)
      const qualities = await openSelect(defaultQuality)
      await expect(qualities.locator('[data-value="720"]')).toBeVisible()
      await expect(qualities.locator('[data-value="auto"]')).toHaveCount(0)
    })
  })
})
