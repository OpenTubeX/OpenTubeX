import { test, expect, sel, setWindowSize } from '../../helpers/app.mjs'
import { PLATFORM_METADATA } from '../../../src/platforms/routes.js'

const USED = ['twitch', 'dailymotion']
// A closing dialog stays in the page while it fades out
const filters = page => page.locator('.prompt:not([inert]) .searchFiltersCard')
const group = (page, title) => filters(page).locator('.searchFilterGroup').filter({ has: page.locator('legend', { hasText: title }) })
const choose = (page, title, label) => group(page, title).getByText(label, { exact: true }).click()
// Background tabs keep their results in the page, hidden
const titles = page => page.locator('.ft-list-item .h3Title').filter({ visible: true })

test.use({ seed: { settings: { disabledPlatforms: PLATFORM_METADATA.map(({ id }) => id).filter(id => !USED.includes(id)) } } })

/** Answers the searches of YouTube, Twitch and Dailymotion, which `failing` names the failing ones of */
async function mockSearches(page, failing = new Set()) {
  const requests = { youtube: [], twitch: [], dailymotion: [] }
  await page.route('https://www.youtube.com/youtubei/v1/search**', route => {
    requests.youtube.push(route.request().postDataJSON())
    const videos = [1, 2].map(index => ({
      videoRenderer: {
        videoId: `youtube-${index}`,
        title: { simpleText: `YouTube video ${index}` },
        viewCountText: { simpleText: '1 view' },
        publishedTimeText: { simpleText: '1 day ago' },
        ownerText: { runs: [{ text: 'YouTube channel', navigationEndpoint: { browseEndpoint: { browseId: 'UCexampleexampleexample1' } } }] },
        thumbnail: { thumbnails: [] },
        navigationEndpoint: { watchEndpoint: { videoId: `youtube-${index}` } }
      }
    }))
    return route.fulfill({ json: { contents: { twoColumnSearchResultsRenderer: { primaryContents: { sectionListRenderer: { contents: [{ itemSectionRenderer: { contents: videos } }] } } } } } })
  })
  await page.route('https://gql.twitch.tv/gql', route => {
    const { query, variables } = route.request().postDataJSON()
    if (!query.includes('searchFor')) return route.fulfill({ json: { data: { user: null } } })
    const type = query.match(/index: (\w+)/)[1]
    requests.twitch.push(`${type} ${variables.query}`)
    const owner = { id: '1', login: 'streamer', displayName: 'Streamer', profileImageURL: '' }
    return route.fulfill({
      json: {
        data: {
          searchFor: type === 'CHANNEL'
            ? { channels: { cursor: null, items: [owner] } }
            : { videos: { cursor: null, items: [{ id: '2', title: 'Twitch video', publishedAt: new Date().toISOString(), lengthSeconds: 60, owner }] } }
        }
      }
    })
  })
  await page.route('https://api.dailymotion.com/videos?*', route => {
    if (failing.has('dailymotion')) return route.fulfill({ status: 500, json: {} })
    requests.dailymotion.push(new URL(route.request().url()).searchParams)
    return route.fulfill({
      json: {
        has_more: false,
        list: [{ id: 'xvideo1', title: 'Dailymotion video', created_time: 1_700_000_000, duration: 60, url: 'https://www.dailymotion.com/video/xvideo1', 'owner.id': 'xuser1', 'owner.screenname': 'User', 'owner.username': 'user' }]
      }
    })
  })
  return requests
}

async function search(page, query) {
  await page.locator(sel.searchInput).fill(query)
  await page.locator(sel.searchInput).press('Enter')
}

test('the filters dialog searches the chosen platform with the filters it takes, and pages and the history keep them', async ({ app, page }) => {
  const requests = await mockSearches(page)
  const filterButton = page.locator('.navFilterButton')
  const close = () => filters(page).getByRole('button', { name: 'Close', exact: true }).click()

  await filterButton.click()
  await choose(page, 'Duration', '> 20 minutes')
  await choose(page, 'Features', 'HD')
  await choose(page, 'Platform', 'Dailymotion')
  // It has no features, and the length stays
  await expect(group(page, 'Features')).toHaveCount(0)
  await expect(group(page, 'Duration').locator('input:checked')).toHaveValue('over_twenty_mins')
  await choose(page, 'Prioritize', 'Newest')
  await close()
  await expect(page.locator(sel.searchInput)).toHaveAttribute('placeholder', /Dailymotion/)
  await expect(filterButton).toHaveClass(/filterChanged/)

  await search(page, 'chess')
  await expect(titles(page)).toHaveText(['Dailymotion video'])
  expect(requests.dailymotion).toHaveLength(1)
  expect(Object.fromEntries(['search', 'sort', 'longer_than'].map(name => [name, requests.dailymotion[0].get(name)])))
    .toEqual({ search: 'chess', sort: 'recent', longer_than: '20' })

  // Twitch only has types, so nothing is filtered there
  await filterButton.click()
  await choose(page, 'Platform', 'Twitch')
  await expect(group(page, 'Type')).toBeVisible()
  for (const title of ['Duration', 'Time', 'Prioritize']) await expect(group(page, title)).toHaveCount(0)
  await close()
  await expect(titles(page)).toHaveText(['Twitch video'])
  await expect(filterButton).not.toHaveClass(/filterChanged/)

  await filterButton.click()
  await choose(page, 'Type', 'Channels')
  await close()
  await expect(titles(page)).toHaveText(['Streamer'])
  await expect(filterButton).toHaveClass(/filterChanged/)
  expect(requests.twitch).toEqual(['VOD chess', 'CHANNEL chess'])

  // Phones reach the filters from the results, as the search bar only shows its text
  await setWindowSize(app, page, { width: 375, height: 700 })
  await page.locator('.searchFiltersButton button').click()
  await expect(group(page, 'Type').locator('input:checked')).toHaveValue('channels')
  await close()

  await page.reload()
  await expect(titles(page)).toHaveText(['Streamer'])
  await expect(page.locator('.searchControlButton button[title="Platform"]')).toBeVisible()
  expect(requests.youtube).toHaveLength(0)
})

test('the filters dialog on phones does not scroll past the filters of a platform that takes fewer', async ({ app, page }) => {
  await setWindowSize(app, page, { width: 375, height: 700 })
  await page.evaluate(() => window.$store.dispatch('showSearchFilters'))
  const scroller = filters(page).locator('.promptContentScroller')
  await expect(scroller).toHaveAttribute('data-overlayscrollbars-viewport')
  await scroller.evaluate(element => { element.scrollTop = element.scrollHeight })
  await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBeGreaterThan(0)

  // The dialog keeps the size that YouTube's filters need, which must not become empty scroll space
  const height = await filters(page).evaluate(card => card.offsetHeight)
  await group(page, 'Platform').locator('input[value="twitch"]').evaluate(input => input.click())
  await expect(group(page, 'Features')).toHaveCount(0)
  await expect.poll(() => scroller.evaluate(element => ({
    scrollTop: element.scrollTop,
    overflows: element.scrollHeight > element.clientHeight + 1
  }))).toEqual({ scrollTop: 0, overflows: false })
  expect(await filters(page).evaluate(card => card.offsetHeight)).toBe(height)
})

test('the search history opens searches on the platform they ran on', async ({ page }) => {
  const requests = await mockSearches(page)
  await search(page, 'chess')
  await expect(titles(page)).toHaveText(['YouTube video 1', 'YouTube video 2'])
  await page.getByRole('combobox', { name: 'Platform' }).click()
  await page.getByRole('option', { name: 'Twitch', exact: true }).click()
  await expect(titles(page)).toHaveText(['Twitch video'])

  await page.locator(sel.searchInput).fill('')
  const entries = page.locator('.topNav .searchInput .options li')
  await expect(entries).toHaveText(['chess (Twitch)', 'chess'])
  await entries.nth(1).click()
  await expect(titles(page)).toHaveText(['YouTube video 1', 'YouTube video 2'])
  await expect(page.locator(sel.searchInput)).not.toHaveAttribute('placeholder', /Twitch/)

  await page.locator(sel.searchInput).fill('')
  await entries.filter({ hasText: 'Twitch' }).click()
  await expect(titles(page)).toHaveText(['Twitch video'])
  expect(requests.twitch).toEqual(['VOD chess', 'VOD chess'])

  // Without Twitch, its searches would run on YouTube
  await page.evaluate(() => window.$store.dispatch('updateDisabledPlatforms', [...window.$store.getters.getDisabledPlatforms, 'twitch']))
  await page.locator(sel.searchInput).fill('')
  await expect(entries).toHaveText(['chess'])
})

test('searches all platforms at once, without the ones left out, and retries the one that failed', async ({ page }) => {
  const failing = new Set(['dailymotion'])
  const requests = await mockSearches(page, failing)
  await search(page, 'chess')
  await page.getByRole('combobox', { name: 'Platform' }).click()
  await page.getByRole('option', { name: 'All platforms' }).click()

  // The best results of each platform come first, and tell where they are from
  await expect(titles(page)).toHaveText(['YouTube video 1', 'Twitch video', 'YouTube video 2'])
  for (const [index, name] of ['YouTube', 'Twitch', 'YouTube'].entries()) {
    await expect(page.locator('.ft-list-item').nth(index).locator('.platformIcon')).toHaveAccessibleName(name)
  }
  const alert = page.locator('.allPlatformsSearch .statusMessage')
  await expect(alert).toContainText('Dailymotion')
  failing.clear()
  await alert.getByRole('button', { name: 'Retry' }).click()
  await expect(titles(page)).toHaveText(['YouTube video 1', 'Twitch video', 'YouTube video 2', 'Dailymotion video'])
  await expect(alert).toHaveCount(0)

  await page.locator('.navFilterButton').click()
  await choose(page, 'Included platforms', 'YouTube')
  await choose(page, 'Type', 'Channels')
  requests.youtube.length = 0
  await filters(page).getByRole('button', { name: 'Close', exact: true }).click()
  await expect(titles(page)).toHaveText(['Streamer'])
  expect(requests.youtube).toHaveLength(0)

  // Including a platform in another tab doesn't send it this tab's search
  await page.locator(sel.newTabButton).click()
  await page.locator('.navFilterButton').click()
  await choose(page, 'Included platforms', 'YouTube')
  await filters(page).getByRole('button', { name: 'Close', exact: true }).click()
  await search(page, 'go')
  await expect.poll(() => requests.youtube.map(({ query }) => query)).toEqual(['go'])
  await page.locator(sel.tabs).first().click()
  await expect(titles(page)).toHaveText(['Streamer'])
  expect(requests.youtube).toHaveLength(1)
})
