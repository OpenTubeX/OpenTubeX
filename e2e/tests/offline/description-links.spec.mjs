import { goTo, test, expect } from '../../helpers/app.mjs'
import { mockWatchPage } from '../../helpers/watch.mjs'

const VIDEO_TITLE = 'Numbered video #9 #ShiorinSketch'
const VIDEO_DESCRIPTION = 'Follow @SomeCreator for more #ShiorinSketch clips'

function useUnlinkedTexts(json) {
  const { contents } = json.contents.twoColumnWatchNextResults.results.results
  contents.find(entry => entry.videoPrimaryInfoRenderer).videoPrimaryInfoRenderer.title = { runs: [{ text: VIDEO_TITLE }] }
  // YouTube links the hashtags and handles it recognised via `commandRuns`,
  // an empty list is what an unrecognised one looks like
  contents.find(entry => entry.videoSecondaryInfoRenderer).videoSecondaryInfoRenderer.attributedDescription = {
    content: VIDEO_DESCRIPTION,
    commandRuns: []
  }
}

test.describe('hashtag and handle linkification', () => {
  test.use({
    seed: {
      history: [{
        _id: 'jNQXAC9IVRw',
        videoId: 'jNQXAC9IVRw',
        title: 'Hashtag test video',
        author: 'Test Channel',
        authorId: 'UC-test-channel-id',
        published: Date.now() - 86_400_000,
        description: '',
        viewCount: 1234,
        lengthSeconds: 60,
        watchProgress: 10,
        isWatched: false,
        timeWatched: Date.now(),
        isLive: false,
        type: 'video'
      }]
    }
  })

  test('links valid tags but leaves short numeric references plain', async ({ app, page }) => {
    await mockWatchPage(app, page, { editNext: useUnlinkedTexts })

    await goTo(page, 'history')
    await page.getByText('Hashtag test video').click()
    await expect(page).toHaveURL(/#\/watch\/jNQXAC9IVRw/)

    const titleLink = page.locator('.videoTitle a')
    await expect(titleLink).toHaveCount(1)
    await expect(titleLink).toHaveText('#ShiorinSketch')
    await expect(titleLink).toHaveAttribute('href', 'https://youtube.com/hashtag/ShiorinSketch')
    await expect(page.locator('.videoTitle')).toHaveText(VIDEO_TITLE)

    const description = page.locator('.videoDescription .description')
    await expect(description.locator('a', { hasText: '#ShiorinSketch' }))
      .toHaveAttribute('href', 'https://youtube.com/hashtag/ShiorinSketch')
    await expect(description.locator('a', { hasText: '@SomeCreator' }))
      .toHaveAttribute('href', 'https://youtube.com/@SomeCreator')

    await titleLink.click()
    await expect(page).toHaveURL(/#\/hashtag\/ShiorinSketch/)
  })
})

test.describe('hashtag page', () => {
  test.use({
    seed: {
      settings: {
        backendPreference: 'invidious'
      }
    }
  })

  test('is requested in lowercase, whatever casing the link used', async ({ page }) => {
    const requestedUrls = []
    await page.route('**/api/v1/hashtag/**', async (route, request) => {
      requestedUrls.push(request.url())
      await route.fulfill({ json: { results: [] } })
    })

    const hashtagTab = await page.evaluate(() => window.ftElectron.tabs.create({
      route: '/hashtag/ShiorinSketch',
      makeActive: false
    }))
    await page.locator(`.tab[data-tab-id="${hashtagTab.id}"]`).click()

    await expect(page).toHaveURL(/#\/hashtag\/ShiorinSketch/)
    await expect(page.locator('.tabContent[aria-hidden="false"] h2 bdi')).toHaveText('shiorinsketch')
    await expect.poll(() => requestedUrls.length).toBe(1)
    expect(requestedUrls[0]).toContain('/api/v1/hashtag/shiorinsketch')
  })
})
