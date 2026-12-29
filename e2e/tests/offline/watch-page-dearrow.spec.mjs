import { test, expect } from '../../helpers/app.mjs'
import { openMockedVideo } from '../../helpers/player.mjs'
import { mockPlayableWatchPage } from '../../helpers/watch.mjs'
import { WATCH_PAGE_SEED } from '../../helpers/watch-page.mjs'

const VIDEO_ID = 'jNQXAC9IVRw'
const REPLACEMENT_TITLE = 'Replacement title from DeArrow'

test.use({ seed: { settings: { ...WATCH_PAGE_SEED, useDeArrowTitles: true } } })

test('the watch page shows the DeArrow title but saves the original one', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await page.route('**/api/branding/*', route => route.fulfill({
    json: { [VIDEO_ID]: { titles: [{ title: REPLACEMENT_TITLE, votes: 1 }], thumbnails: [], videoDuration: 19, randomTime: 0.5 } }
  }))

  await openMockedVideo(page)
  const title = page.locator('.watchVideoInfo .videoTitle')
  await expect(title).toHaveText(REPLACEMENT_TITLE)
  await expect.poll(() => page.title()).toBe(`${REPLACEMENT_TITLE} - OpenTubeX`)

  const toggle = page.getByRole('button', { name: 'Show Original Details' })
  await toggle.click()
  await expect(title).not.toHaveText(REPLACEMENT_TITLE)
  const originalTitle = (await title.textContent()).trim()
  await expect.poll(() => page.title()).toBe(`${originalTitle} - OpenTubeX`)
  await expect.poll(() => page.evaluate(id => window.$store.getters.getHistoryCacheById[id]?.title, VIDEO_ID)).toBe(originalTitle)

  await page.getByRole('button', { name: 'Show Modified Details' }).click()
  await expect(title).toHaveText(REPLACEMENT_TITLE)
})
