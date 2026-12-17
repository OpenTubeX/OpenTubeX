import { readFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'
import { test, expect, goTo, sel } from '../../helpers/app.mjs'
import { mockPlayableWatchPage, mockUnplayableWatchPage } from '../../helpers/watch.mjs'

const warning = 'This request bypasses your configured Invidious instance and connects directly to YouTube, exposing your IP address.'

test.use({
  seed: {
    settings: {
      currentLocale: 'en-US',
      backendPreference: 'invidious',
      backendFallback: true,
      defaultInvidiousInstance: 'https://invidious.test',
      enableSearchSuggestions: true,
      fetchSubscriptionsAutomatically: false,
    },
  },
})

test('warns once per direct fallback and respects disabled fallback @scale', async ({ page }, testInfo) => {
  await page.evaluate(() => {
    window.__directSuggestionRequests = []
    window.__invidiousSuggestionRequests = []
    window.__invidiousAvailable = false
    const originalFetch = window.fetch
    window.fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input.toString())
      const query = url.searchParams.get('q')
      if (url.pathname.includes('/search/suggestions')) {
        window.__invidiousSuggestionRequests.push(query)
        const body = window.__invidiousAvailable ? { query, suggestions: [`${query} suggestion`] } : { error: 'Instance unavailable' }
        return Promise.resolve(new Response(JSON.stringify(body), {
          status: window.__invidiousAvailable ? 200 : 503,
        }))
      }
      if (url.hostname.startsWith('suggestqueries')) {
        window.__directSuggestionRequests.push(query)
        return Promise.resolve(new Response(`window.google.ac.h(${JSON.stringify([query, [[`${query} suggestion`]]])})`))
      }
      return originalFetch(input, init)
    }
  })
  const input = page.locator(sel.searchInput)
  const warnings = page.getByRole('status').filter({ hasText: warning })
  const suggestions = page.locator('.topNav .options .list bdi')

  await input.fill('first query')
  await expect(suggestions).toHaveText(['first query suggestion'])
  await expect(warnings).toHaveCount(1)
  await expect(warnings).toBeVisible()
  const bounds = await warnings.boundingBox()
  const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
  expect(bounds.x).toBeGreaterThanOrEqual(0)
  expect(bounds.y).toBeGreaterThanOrEqual(0)
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width)
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height)
  await page.screenshot({ path: testInfo.outputPath('invidious-fallback-warning.png') })

  await input.fill('second query')
  await expect(suggestions).toHaveText(['second query suggestion'])
  await expect(warnings).toHaveCount(2)
  expect(await page.evaluate(() => window.__directSuggestionRequests)).toEqual(['first query', 'second query'])

  await page.evaluate(() => window.$store.commit('setBackendFallback', false))
  await input.fill('disabled query')
  await expect.poll(() => page.evaluate(() => window.__invidiousSuggestionRequests)).toContain('disabled query')
  await expect(suggestions).toHaveCount(0)
  expect(await page.evaluate(() => window.__directSuggestionRequests)).toEqual(['first query', 'second query'])
  await expect(warnings).toHaveCount(2)

  await page.evaluate(() => {
    window.$store.commit('setBackendFallback', true)
    window.__invidiousAvailable = true
  })
  await input.fill('working query')
  await expect(suggestions).toHaveText(['working query suggestion'])
  expect(await page.evaluate(() => window.__directSuggestionRequests)).toEqual(['first query', 'second query'])
  await expect(warnings).toHaveCount(2)
})

test('falls back at once when the Invidious instance refuses connections', async ({ app, page }) => {
  await mockUnplayableWatchPage(app, page)
  // Without a fallback, the network recovery would keep retrying the instance. Registered
  // after the watch page mocks, whose catch-all route would otherwise answer first.
  await page.route('https://invidious.test/**', route => route.abort('connectionrefused'))
  const channelPage = gunzipSync(await readFile(new URL('../../fixtures/innertube/channel/loads-the-glitch-channel-home-and-playlists-tabs/browse-4f0ffb6cfdfa.0.json.gz', import.meta.url)))
  await page.route('**/youtubei/v1/browse*', route => route.fulfill({ contentType: 'application/json', body: channelPage }))
  await goTo(page, 'subscribedchannels')

  // The search opens by itself on a profile without channels
  const input = page.getByRole('searchbox', { name: 'Search Channels' })
  await input.fill('https://www.youtube.com/channel/UCn_FAXem2-e3HQvmK-mOH4g')
  await input.press('Enter')
  await expect(page.locator('#subscribedChannelsList .channelName')).toHaveText(['GLITCH'])
  await expect(page.getByRole('status').filter({ hasText: warning })).toHaveCount(1)
})

test('search suggestions fall back at once when the Invidious instance refuses connections', async ({ page }) => {
  await page.route('https://invidious.test/**', route => route.abort('connectionrefused'))
  await page.route(/^https:\/\/suggestqueries[^/]*\.youtube\.com\//, route => route.fulfill({
    body: `window.google.ac.h(${JSON.stringify(['unreachable', [['unreachable suggestion']]])})`,
  }))
  await page.locator(sel.searchInput).fill('unreachable')
  await expect(page.locator('.topNav .options .list bdi')).toHaveText(['unreachable suggestion'])
  await expect(page.getByRole('status').filter({ hasText: warning })).toHaveCount(1)
})

test('warns when video playback falls back to the direct extractor', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await page.route('https://invidious.test/api/v1/videos/**', route => route.fulfill({
    status: 503, json: { error: 'Instance unavailable' },
  }))
  await page.evaluate(() => {
    window.$store.commit('setHideComments', true)
    window.$store.commit('setEnableSearchSuggestions', false)
  })
  let directRequests = 0
  page.on('request', request => {
    if (request.url().includes('/youtubei/v1/player')) directRequests++
  })
  await page.locator(sel.searchInput).fill('https://www.youtube.com/watch?v=jNQXAC9IVRw')
  await page.locator(sel.searchInput).press('Enter')
  await expect(page).toHaveURL(/#\/watch\/jNQXAC9IVRw/)
  const warnings = page.getByRole('status').filter({ hasText: warning })
  await expect(warnings).toHaveCount(1)
  await expect(warnings).toBeVisible()
  await expect.poll(() => page.locator('video').evaluate(video => video.readyState)).toBeGreaterThanOrEqual(2)
  expect(directRequests).toBeGreaterThan(0)
  await expect(warnings).toHaveCount(1)
})

test.describe('with the local API preferred', () => {
  test.use({
    seed: {
      settings: {
        currentLocale: 'en-US',
        backendPreference: 'local',
        backendFallback: true,
        defaultInvidiousInstance: 'https://invidious.test',
        fetchSubscriptionsAutomatically: false,
      },
    },
  })

  test('a video falls back at once when YouTube refuses connections', async ({ page }) => {
    await page.route('https://www.youtube.com/**', route => route.abort('connectionrefused'))
    let invidiousRequests = 0
    await page.route('https://invidious.test/api/v1/videos/**', route => {
      invidiousRequests++
      return route.fulfill({ json: { error: 'This video is unavailable' } })
    })
    await page.locator(sel.searchInput).fill('https://www.youtube.com/watch?v=jNQXAC9IVRw')
    await page.locator(sel.searchInput).press('Enter')
    // Without a fallback, the network recovery would keep retrying YouTube.
    await expect.poll(() => invidiousRequests).toBeGreaterThan(0)
    // The video's comments fall back too
    await expect(page.getByText('Falling back to Invidious API').first()).toBeVisible()
  })

  test('a search falls back at once when YouTube refuses connections', async ({ page }) => {
    // Without a fallback, the network recovery would keep retrying YouTube.
    await page.route('https://www.youtube.com/youtubei/**', route => route.abort('connectionrefused'))
    await page.route(/^https:\/\/invidious\.test\/api\/v1\/search\/?\?/, route => route.fulfill({
      // One page, so that loading more ends
      json: new URL(route.request().url()).searchParams.get('page') !== '1'
        ? []
        : [{
            type: 'video',
            title: 'Result from Invidious',
            videoId: 'abcdefghijk',
            author: 'Channel',
            authorId: 'UC' + 'a'.repeat(22),
            lengthSeconds: 60,
            viewCount: 1,
            published: 1700000000,
            videoThumbnails: [],
          }],
    }))
    await page.locator(sel.searchInput).fill('fallback query')
    await page.locator(sel.searchInput).press('Enter')
    await expect(page.getByText('Result from Invidious')).toBeVisible()
    await expect(page.getByText('Falling back to Invidious API')).toBeVisible()
  })
})
