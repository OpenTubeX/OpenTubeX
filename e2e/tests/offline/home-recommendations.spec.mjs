import { readFile } from 'node:fs/promises'

import { test, expect, goTo, goToSettingsSection, latestSettings, readDatastore, sel, setWindowSize, openNewWindowFromTabBar, waitForAppReady } from '../../helpers/app.mjs'
import { DEMO_MEDIA_URL, fulfillDashDemoRange } from '../../helpers/media.mjs'
import { mockWatchPage } from '../../helpers/watch.mjs'
import { expectImagesLoaded } from '../../helpers/visual-fixtures.mjs'
import { DBActions } from '../../../src/constants.js'
import { DEFAULT_HOME_SECTION_LAYOUT } from '../../../src/renderer/helpers/homeSections.js'

const INSTANCE_URL = 'https://invidious.test'
const CHANNEL_ID = 'UCaaaaaaaaaaaaaaaaaaaaaa'
const DISCOVERY_CHANNEL_ID = 'UCbbbbbbbbbbbbbbbbbbbbbb'
const BLOCKED_CHANNEL_ID = 'UCcccccccccccccccccccccc'
const UNRELATED_CHANNEL_ID = 'UCdddddddddddddddddddddd'
const now = Date.now()
const thumbnailSvg = await readFile(new URL('../../fixtures/media/video-thumbnail.svg', import.meta.url))
const thumbnail = `data:image/svg+xml;base64,${thumbnailSvg.toString('base64')}`

function historyEntry(videoId = 'rechist0001') {
  return {
    _id: videoId,
    videoId,
    title: 'Linux desktop customization',
    author: 'Linux Desktop Channel',
    authorId: CHANNEL_ID,
    published: now - 86_400_000,
    description: '',
    viewCount: 100,
    lengthSeconds: 600,
    watchProgress: 480,
    isWatched: false,
    timeWatched: now,
    isLive: false,
    type: 'video',
    thumbnailUrl: thumbnail,
  }
}

// Invidious supplies seconds; its API helper normalizes these to milliseconds.
function video(videoId, title, authorId = CHANNEL_ID) {
  return {
    type: 'video',
    videoId,
    title,
    author: authorId === CHANNEL_ID ? 'Linux Desktop Channel' : 'Discovery Channel',
    authorId,
    authorUrl: `/channel/${authorId}`,
    authorVerified: false,
    description: '',
    descriptionHtml: '',
    viewCount: 100,
    viewCountText: '100 views',
    lengthSeconds: 600,
    published: Math.floor((now - 3_600_000) / 1000),
    publishedText: '1 hour ago',
    liveNow: false,
    isUpcoming: false,
    premiereTimestamp: 0,
    premium: false,
    videoThumbnails: [{ quality: 'medium', url: thumbnail, width: 320, height: 180 }],
  }
}

const channelCandidate = video('recchan0001', 'Linux desktop shortcuts')
const searchCandidate = video('recsrch0001', 'Linux desktop themes', DISCOVERY_CHANNEL_ID)
const NO_HISTORY = 'Watch some videos with history enabled to get recommendations.'
const UNAVAILABLE = 'Could not load recommendations. Try again later.'
const REFRESH = 'Refresh feed with latest content'
const excludedCandidates = [
  video('rechist0001', 'Linux desktop customization'),
  video('recseen0001', 'Linux desktop customization completed'),
  video('recbloc0001', 'Linux desktop panels', BLOCKED_CHANNEL_ID),
  video('rectext0001', 'Spoiler Linux desktop customization', DISCOVERY_CHANNEL_ID),
  video('recaway0001', 'Sourdough bread baking', UNRELATED_CHANNEL_ID),
]
const history = [
  historyEntry(),
  { ...historyEntry('recseen0001'), watchProgress: 600, isWatched: true },
]
const settings = {
  landingPage: 'subscriptions',
  backendPreference: 'invidious',
  backendFallback: false,
  defaultInvidiousInstance: INSTANCE_URL,
  uiScale: 95,
  channelsHidden: JSON.stringify([{ name: BLOCKED_CHANNEL_ID, preferredName: '', icon: '' }]),
  forbiddenTitles: JSON.stringify(['spoiler']),
  // The feed's tab loads more on its own with this on, which tests of the
  // Load more button turn off.
  generalAutoLoadMorePaginatedItemsEnabled: false,
}

// Deliberately omit enableHomeRecommendations to exercise its false default.
test.use({ seed: { settings, history } })

// The links of the overview's tiles and of the cards in the feed's tab
const RECOMMENDATION_LINKS = '.mediaGrid a, a.title'

function recommendations(page) {
  return page.locator('[data-home-section="recommendations"]')
}

function candidateSource(url) {
  if (url.origin !== INSTANCE_URL) return null
  // getInvidiousChannelTab places the channel ID before the tab name.
  if (/^\/api\/v1\/channels\/UC[\w-]{22}\/videos\/?$/.test(url.pathname)) return 'channel'
  if (/^\/api\/v1\/search\/?$/.test(url.pathname)) return 'search'
  if (/^\/api\/v1\/videos\//.test(url.pathname)) return 'related'
  return null
}

async function renderTurn(page) {
  // Let response consumers and Vue's DOM updates finish before negative assertions.
  await page.evaluate(() => new Promise(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  }))
}

async function mockCandidates(page) {
  const requests = []
  const finished = new Set()
  const backend = {
    requests,
    relatedVideos: [],
    get holding() { return gate !== null },
    aborted: [],
    failures: new Set(),
    channelVideos: [channelCandidate, ...excludedCandidates],
    searchVideos: [searchCandidate, channelCandidate, ...excludedCandidates],
    // Each search takes the next queued page before falling back to searchVideos,
    // so pages the app loads on its own get them however quickly it asks.
    searchPages: [],
    holdResponses(source = null) {
      let release
      heldSource = source
      gate = new Promise(resolve => { release = resolve })
      return () => {
        gate = null
        release()
      }
    },
    async settled(source = null) {
      await expect.poll(() => {
        const started = source ? requests.filter(request => request.source === source).length : requests.length
        const completed = source ? [...finished].filter(request => candidateSource(new URL(request.url())) === source).length : finished.size
        return started > 0 && completed === started
      }).toBe(true)
      await renderTurn(page)
    },
  }
  let gate = null
  let heldSource = null
  const recordFinished = request => {
    if (candidateSource(new URL(request.url()))) finished.add(request)
  }
  page.on('requestfinished', recordFinished)
  page.on('requestfailed', request => {
    recordFinished(request)
    if (candidateSource(new URL(request.url())) && /abort|cancel/i.test(request.failure()?.errorText ?? '')) {
      backend.aborted.push(request)
    }
  })

  // An unmocked endpoint is an HTTP error, not a disconnected server. A
  // transport abort would pause this entire origin in network recovery.
  await page.route(/^https?:\/\//, route => route.fulfill({
    status: 404, contentType: 'application/json', body: JSON.stringify({ error: 'Unmocked endpoint' }),
  }))
  await page.route('**/vi/**', route => route.fulfill({
    contentType: 'image/svg+xml',
    body: thumbnailSvg,
  }))
  await page.route(url => candidateSource(url) !== null, async route => {
    const url = new URL(route.request().url())
    const source = candidateSource(url)
    requests.push({ source, url })
    const failed = backend.failures.has(source)
    // Capture each response before holding it so later fixture changes cannot
    // accidentally replace the stale result with the next generation's data.
    const body = JSON.stringify(failed
      ? { error: 'Recommendation backend unavailable' }
      : source === 'related'
        ? { recommendedVideos: backend.relatedVideos }
        : source === 'channel'
          ? { videos: backend.channelVideos, continuation: null }
          : backend.searchPages.shift() ?? backend.searchVideos)
    if (gate && (heldSource === null || heldSource === source)) await gate
    const wasAborted = () => /abort|cancel/i.test(route.request().failure()?.errorText ?? '')
    if (wasAborted()) return
    try {
      await route.fulfill({ status: failed ? 503 : 200, contentType: 'application/json', body })
    } catch (error) {
      // AbortSignal may cancel a held request just as its response is released.
      // Keep unrelated interception errors visible to the test runner.
      if (!wasAborted()) throw error
    }
  })
  return backend
}

async function expectBothSources(backend, since = 0) {
  if (backend.holding) {
    await expect.poll(() => backend.requests.length).toBeGreaterThan(since)
    return
  }
  await expect.poll(() => [...new Set(backend.requests.slice(since).map(request => request.source).filter(source => source !== 'related'))].sort())
    .toEqual(['channel', 'search'])
}

async function openRecommendationsTab(page) {
  const tab = page.getByRole('tab', { name: 'Recommended for you', exact: true })
  await tab.click()
  await expect(tab).toHaveAttribute('aria-selected', 'true')
}

async function chooseRecommendationOption(page, label) {
  await recommendations(page).locator('.recommendationOptions .iconButton').click()
  await page.getByRole('button', { name: label, exact: true }).click()
}

/**
 * Turns the recommendations on or off. Turning them on opens their tab, which
 * shows the cards of the whole feed, unless `openTab` is false.
 */
async function setEnabled(page, enabled, { openTab = true } = {}) {
  const section = recommendations(page)
  const enableButton = section.getByRole('button', { name: 'Enable recommendations', exact: true })
  if (enabled) {
    await enableButton.click()
    await expect(enableButton).toHaveCount(0)
    if (openTab) await openRecommendationsTab(page)
  } else {
    await chooseRecommendationOption(page, 'Turn off recommendations')
    await expect(enableButton).toBeVisible()
  }
  await expect.poll(() => page.evaluate(() => {
    return window.$store
      .getters.getEnableHomeRecommendations
  })).toBe(enabled)
}

async function clearHistory(page) {
  expect(await page.evaluate(async () => {
    const store = window.$store
    return await store.dispatch('removeAllHistory')
  })).toBe(true)
}

async function expectNoHistory(page) {
  const section = recommendations(page)
  await expect(section.getByRole('status')).toHaveText(NO_HISTORY)
  await expect(section.locator('.recommendationFeed')).toHaveCount(0)
}

test('opts in before requesting candidates and shows only unseen matching videos at 95% scale', async ({ page }, testInfo) => {
  const backend = await mockCandidates(page)
  await goTo(page, 'home')
  const section = recommendations(page)
  await expect(section.getByRole('heading', { name: 'Recommended for you', exact: true })).toBeVisible()
  await expect(section.getByRole('button', { name: 'Enable recommendations', exact: true })).toBeVisible()
  await expect(section.locator('.recommendationFeed')).toHaveCount(0)
  await renderTurn(page)
  expect(backend.requests).toEqual([])

  await setEnabled(page, true, { openTab: false })
  await expectBothSources(backend)
  await backend.settled()
  expect(backend.requests.filter(request => request.source === 'channel').map(request => request.url.pathname))
    .toEqual([`/api/v1/channels/${CHANNEL_ID}/videos`])
  for (const { url } of backend.requests.filter(request => request.source === 'search')) {
    expect(url.searchParams.get('q')).toMatch(/linux|desktop|customization/i)
    expect(url.searchParams.get('type')).toBe('video')
  }

  // The overview shows a row of compact tiles.
  const tiles = section.locator('.recommendationFeed a')
  await expect(tiles).toHaveCount(2)
  for (const candidate of [channelCandidate, searchCandidate]) {
    await expect(tiles.filter({ hasText: new RegExp(candidate.title) })).toBeVisible()
    await expect(tiles.filter({ hasText: new RegExp(candidate.title) }))
      .toHaveAttribute('href', `#/watch/${candidate.videoId}`)
  }
  for (const candidate of excludedCandidates) {
    await expect(section.locator(`a[href*="/watch/${candidate.videoId}"]`)).toHaveCount(0)
  }
  await section.scrollIntoViewIfNeeded()
  await expectImagesLoaded(section.locator('.mediaThumbnail img'))
  const screenshotPath = testInfo.outputPath('home-recommendations-95.png')
  await page.screenshot({ path: screenshotPath, animations: 'disabled' })
  await testInfo.attach('Home recommendations at 95 percent scale', {
    path: screenshotPath,
    contentType: 'image/png',
  })
  await expect.poll(() => page.evaluate(async findAction => {
    const entries = await window.ftElectron.dbSettings(findAction)
    return entries.find(entry => entry._id === 'enableHomeRecommendations')?.value
  }, DBActions.GENERAL.FIND)).toBe(true)
})

test('only streams hovered videos after opt-in and drops stale requests across Home and search', async ({ page }) => {
  await mockCandidates(page)
  await goTo(page, 'home')
  await setEnabled(page, true, { openTab: false })
  const thumbnail = recommendations(page).locator(`a[href="#/watch/${channelCandidate.videoId}"] .mediaThumbnail`)
  const shelf = page.locator('[data-home-section="continueWatching"] .mediaThumbnail').first()
  await expect(thumbnail).toBeVisible()
  await page.evaluate(() => window.$store.commit('setProxyVideos', true))

  const requests = []
  const media = []
  await page.route('**/videoplayback?*', route => {
    media.push(new URL(route.request().url()).origin)
    return fulfillDashDemoRange(route)
  })
  await page.route(`${INSTANCE_URL}/api/v1/videos/*`, route => {
    const videoId = new URL(route.request().url()).pathname.split('/').pop()
    requests.push(videoId)
    // Keep the shelf's request pending while moving to a recommendation.
    if (videoId === history[0].videoId && requests.length === 1) return
    return route.fulfill({
      json: {
        videoId,
        adaptiveFormats: [{ type: 'video/webm; codecs="vp9"', size: '640x360', url: DEMO_MEDIA_URL }]
      }
    })
  })

  await page.clock.install()
  await thumbnail.hover()
  await page.clock.fastForward(2000)
  await renderTurn(page)
  expect(requests).toEqual([])

  await page.evaluate(() => window.$store.dispatch('updateThumbnailPreviewMode', 'video'))
  const canceled = page.waitForEvent('requestfailed', request => request.url().includes(`/videos/${history[0].videoId}`))
  await shelf.hover()
  await expect.poll(() => requests).toEqual([history[0].videoId])
  await thumbnail.hover()
  await canceled
  const player = thumbnail.locator('video')
  await expect(player).toBeVisible()
  await expect(player).toHaveJSProperty('muted', true)
  await expect.poll(() => player.evaluate(video => video.currentTime)).toBeGreaterThan(0)
  expect(requests).toEqual([history[0].videoId, channelCandidate.videoId])
  expect(new Set(media)).toEqual(new Set([INSTANCE_URL]))
  expect(await page.evaluate(id => window.$store.getters.getHistoryCacheById[id], channelCandidate.videoId)).toBeUndefined()
  await page.mouse.move(0, 0)
  await expect(player).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => window.$store.getters.getWellbeing.day.unrecordedSeconds)).toBeGreaterThan(0)

  // The history record has no Shorts classification. A synced limit takes effect mid-preview.
  await shelf.hover()
  await expect(shelf.locator('video')).toBeVisible()
  await page.evaluate(() => window.$store.commit('setDailyShortsLimit', 10))
  await renderTurn(page)
  expect(await shelf.locator('video').count()).toBe(0)
  await page.evaluate(() => window.$store.commit('setDailyShortsLimit', 0))

  // The same preference applies outside Home, including results without animated previews.
  await page.locator(sel.searchInput).fill('linux')
  await page.locator(sel.searchInput).press('Enter')
  await expect(page).toHaveURL(/#\/search\//)
  const result = page.locator(`a.thumbnailLink[href*="/watch/${searchCandidate.videoId}"]:visible`).first()
  await result.hover()
  await expect(result.locator('video')).toBeVisible()
  expect(requests.at(-1)).toBe(searchCandidate.videoId)
  await page.evaluate(() => window.$store.dispatch('updateThumbnailPreviewMode', 'off'))
  await expect(result.locator('video')).toHaveCount(0)
})

test('restores blocked channel and title recommendations while block lists are off', async ({ page }) => {
  const backend = await mockCandidates(page)
  await goTo(page, 'home')
  await setEnabled(page, true)
  await backend.settled()

  const section = recommendations(page)
  const blockedChannel = section.locator('a[href*="/watch/recbloc0001"]')
  const blockedTitle = section.locator('a[href*="/watch/rectext0001"]')
  await expect(blockedChannel).toHaveCount(0)
  await expect(blockedTitle).toHaveCount(0)

  await changeLayoutSetting(page, 'updateBlockedItemsMode', 'show')
  await expect(blockedChannel.first()).toBeVisible()
  await expect(blockedTitle.first()).toBeVisible()
  await section.locator('.ft-list-video').filter({ hasText: 'Linux desktop panels' }).locator('.title').click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Show channel', exact: true })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Hide Channel', exact: true })).toHaveCount(0)
  await page.keyboard.press('Escape')

  await changeLayoutSetting(page, 'updateBlockedItemsMode', 'hide')
  await expect(blockedChannel).toHaveCount(0)
  await expect(blockedTitle).toHaveCount(0)
})

test('hides a video from its menu until Undo or its removal in Settings', async ({ app, page }) => {
  await mockCandidates(page)
  await goTo(page, 'home')
  await setEnabled(page, true)
  const section = recommendations(page)
  const card = section.locator(RECOMMENDATION_LINKS).filter({ hasText: /Linux desktop themes/ })
  const hideFromMenu = async () => {
    await section.locator('.ft-list-video').filter({ hasText: 'Linux desktop themes' }).locator('.title').click({ button: 'right' })
    await page.getByRole('menuitem', { name: /^Hide video$/i }).click()
  }
  await expect(card).toHaveCount(1)
  await hideFromMenu()
  await expect(card).toHaveCount(0)
  await page.locator('.toast', { hasText: 'Video hidden from search, recommendations, and subscriptions' })
    .getByRole('button', { name: 'Undo' }).click()
  await expect(card).toHaveCount(1)

  await hideFromMenu()
  await expect(card).toHaveCount(0)
  await expect.poll(() => JSON.parse(latestSettings(readDatastore(app.userDataDir, 'settings')).videosHidden)
    .map(video => [video.videoId, video.title])).toEqual([['recsrch0001', 'Linux desktop themes']])
  const hiddenVideos = (await goToSettingsSection(page, 'distraction')).getByRole('group', { name: 'Hidden videos', exact: true })
  await expect(hiddenVideos.getByText('Linux desktop themes', { exact: true })).toBeVisible()
  await hiddenVideos.getByRole('button', { name: 'Remove', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.$store.getters.getVideosHiddenParsed)).toEqual([])
  await expect(hiddenVideos).toHaveCount(0)
})

test('reuses recommendations when revisiting Home and bypasses the cache with Refresh', async ({ page }) => {
  const backend = await mockCandidates(page)
  await goTo(page, 'home')
  await setEnabled(page, true)
  await expectBothSources(backend)
  await backend.settled()
  await expect(recommendations(page).locator(RECOMMENDATION_LINKS).filter({ hasText: /Linux desktop shortcuts/ })).toBeVisible()

  const requestCount = backend.requests.length
  backend.channelVideos = [video('recfresh001', 'Linux desktop fresh results')]
  backend.searchVideos = []
  await goTo(page, 'history')
  const loadingStates = await page.evaluateHandle(() => {
    const states = []
    const observer = new MutationObserver(() => {
      if (document.querySelector('[data-home-section="recommendations"][aria-busy="true"]')) states.push(true)
    })
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-busy'] })
    return { states, observer }
  })
  await goTo(page, 'home')
  await expect(recommendations(page).locator(RECOMMENDATION_LINKS).filter({ hasText: /Linux desktop shortcuts/ })).toBeVisible()
  await renderTurn(page)
  expect(backend.requests).toHaveLength(requestCount)
  expect(await loadingStates.evaluate(({ states, observer }) => {
    observer.disconnect()
    return states
  })).toEqual([])
  await loadingStates.dispose()

  await recommendations(page).getByRole('button', { name: REFRESH, exact: true }).click()
  await expectBothSources(backend, requestCount)
  await backend.settled()
  await expect(recommendations(page).locator(RECOMMENDATION_LINKS).filter({ hasText: /Linux desktop fresh results/ })).toBeVisible()
  await expect(recommendations(page).locator('.recommendationEntry')).toHaveCount(1)
})

test.describe('history clearing with saved recommendation seeds', () => {
  test.use({ seed: { settings, history, playlists: [{ _id: 'favorites', playlistName: 'Favorites', protected: true, videos: [historyEntry('recfavorite')] }] } })

  test('discards the loaded feed when history is cleared and waits for Refresh', async ({ page }) => {
    const backend = await mockCandidates(page)
    await goTo(page, 'home')
    await setEnabled(page, true)
    await backend.settled()
    const section = recommendations(page)
    await expect(section.locator('.recommendationEntry')).toHaveCount(2)
    const requestCount = backend.requests.length
    backend.channelVideos = [video('recfresh001', 'Linux desktop fresh results')]
    backend.searchVideos = []

    await clearHistory(page)
    await expect(section.locator('.recommendationEntry')).toHaveCount(0)
    await renderTurn(page)
    expect(backend.requests).toHaveLength(requestCount)
    await section.getByRole('button', { name: REFRESH, exact: true }).click()
    await backend.settled()
    await expect(section.locator(RECOMMENDATION_LINKS).filter({ hasText: /Linux desktop fresh results/ })).toBeVisible()
  })
})

test('publishes recommendations once after all discovery sources settle', async ({ page }) => {
  const backend = await mockCandidates(page)
  const release = backend.holdResponses('search')
  try {
    await goTo(page, 'home')
    await setEnabled(page, true)
    await backend.settled('channel')
    const section = recommendations(page)
    await expect(section).toHaveAttribute('aria-busy', 'true')
    await expect(section.locator('.recommendationEntry')).toHaveCount(0, { timeout: 1000 })
    release()
    await backend.settled()
    await expect(section).toHaveAttribute('aria-busy', 'false')
    await expect(section.locator('.recommendationEntry')).toHaveCount(2)
  } finally {
    release()
  }
})

test('keeps existing suggestions through new watches and learning updates', async ({ page }) => {
  const backend = await mockCandidates(page)
  await goTo(page, 'home')
  await setEnabled(page, true)
  await backend.settled()
  const titles = recommendations(page).locator('.ft-list-video .title')
  const originalTitles = await titles.allTextContents()
  const requestCount = backend.requests.length
  backend.channelVideos = [video('recfresh001', 'Linux desktop fresh results')]
  backend.searchVideos = []
  await page.evaluate(async record => {
    const store = window.$store
    await store.dispatch('updateHistory', record)
    await store.dispatch('recordRecommendationEvent', { type: 'positive', video: record })
    await store.dispatch('removeFromHistory', 'recseen0001')
  }, { ...historyEntry('recchan0001'), title: channelCandidate.title })
  await renderTurn(page)
  await expect(titles).toHaveText(originalTitles)
  expect(backend.requests).toHaveLength(requestCount)
  await recommendations(page).getByRole('button', { name: REFRESH, exact: true }).click()
  await backend.settled()
  await expect(titles).toHaveText(['Linux desktop fresh results'])
})

test('restarts an interrupted initial feed but preserves a completed feed after backend setting', async ({ page }) => {
  const backend = await mockCandidates(page)
  const changeContext = () => page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateShowFamilyFriendlyOnly', !store.getters.getShowFamilyFriendlyOnly)
  })
  let release = backend.holdResponses()
  try {
    await goTo(page, 'home')
    await setEnabled(page, true)
    await expectBothSources(backend)
    const requestCount = backend.requests.length
    backend.channelVideos = [video('recfresh001', 'Linux desktop fresh results')]
    backend.searchVideos = []
    await changeContext()
    await expect.poll(() => backend.aborted.length).toBeGreaterThan(0)
    await expectBothSources(backend, requestCount)
    release()
    await backend.settled()
    const section = recommendations(page)
    const titles = section.locator('.ft-list-video .title')
    await expect(titles).toHaveText(['Linux desktop fresh results'])

    backend.channelVideos = [video('recextra001', 'Linux desktop extra suggestions')]
    release = backend.holdResponses()
    const completedRequestCount = backend.requests.length
    await section.getByRole('button', { name: 'Load more videos', exact: true }).click()
    // The held batch starts related and channel requests concurrently. Wait
    // for all of them before counting; later arrivals are still this batch.
    await expect.poll(() => backend.requests.slice(completedRequestCount).map(request => request.source).sort())
      .toEqual(['channel', 'related', 'related'])
    const pendingRequestCount = backend.requests.length
    const abortedCount = backend.aborted.length
    await changeContext()
    await expect.poll(() => backend.aborted.length).toBeGreaterThan(abortedCount)
    release()
    await backend.settled()
    await expect(titles).toHaveText(['Linux desktop fresh results'])
    expect(backend.requests).toHaveLength(pendingRequestCount)

    await section.getByRole('button', { name: REFRESH, exact: true }).click()
    await backend.settled()
    await expect(titles).toHaveText(['Linux desktop extra suggestions'])
  } finally {
    release()
  }
})

test('keeps the loaded feed stable while loading more and when cancelling that load', async ({ page }) => {
  const backend = await mockCandidates(page)
  await goTo(page, 'home')
  await setEnabled(page, true)
  await backend.settled()
  const section = recommendations(page)
  const titles = section.locator('.ft-list-video .title')
  const originalTitles = await titles.allTextContents()
  const homeTabId = await page.locator('.tab.active').getAttribute('data-tab-id')
  // A strongly matching video would rank first; Load more must still append it.
  backend.searchVideos = [video('recextra001', 'Linux desktop customization extra suggestions')]
  let release = backend.holdResponses('search')
  try {
    const requestCount = backend.requests.length
    await section.getByRole('button', { name: 'Load more videos', exact: true }).click()
    await expectBothSources(backend, requestCount)
    await backend.settled('channel')
    await expect(titles).toHaveText(originalTitles)
    await expect(section.getByRole('status', { name: 'Loading more', exact: true })).toBeVisible()
    await expect(section.getByRole('button', { name: 'Load more videos', exact: true })).toHaveCount(0)
    release()
    await backend.settled()
    await expect(section.getByRole('status', { name: 'Loading more', exact: true })).toHaveCount(0)
    await expect(titles).toHaveText([...originalTitles, /Linux desktop customization extra suggestions/])
    const loadedTitles = await titles.allTextContents()

    release = backend.holdResponses()
    const nextRequestCount = backend.requests.length
    await section.getByRole('button', { name: 'Load more videos', exact: true }).click()
    await expectBothSources(backend, nextRequestCount)
    await page.evaluate(() => window.ftElectron.tabs.create({ route: '/history', makeActive: true }))
    await expect(page).toHaveURL(/#\/history$/)
    release()
    await backend.settled()
    const finalRequestCount = backend.requests.length
    await page.locator(`.tab[data-tab-id="${homeTabId}"]`).click()
    await expect(page).toHaveURL(/#\/home\?tab=recommendations$/)
    await renderTurn(page)
    await expect(titles).toHaveText(loadedTitles)
    expect(backend.requests).toHaveLength(finalRequestCount)
  } finally {
    release()
  }
})

test('hiding through Customize invalidates pending results and stops requests until shown again', async ({ page }) => {
  const backend = await mockCandidates(page)
  const release = backend.holdResponses()
  try {
    await goTo(page, 'home')
    await setEnabled(page, true)
    await expectBothSources(backend)
    await page.getByRole('button', { name: 'Customize Home' }).click()
    const customizer = page.getByRole('region', { name: 'Customize Home' })
    await customizer.getByText('Recommended for you', { exact: true }).click()
    await expect(customizer.getByRole('checkbox', { name: 'Recommended for you' })).not.toBeChecked()
    await expect(recommendations(page)).toHaveCount(0)
    release()
    await backend.settled()

    const requestCount = backend.requests.length
    await page.evaluate(async entry => {
      const store = window.$store
      await store.dispatch('updateHistory', entry)
    }, historyEntry('rechist0002'))
    await renderTurn(page)
    expect(backend.requests).toHaveLength(requestCount)
    await expect(recommendations(page)).toHaveCount(0)

    await customizer.getByText('Recommended for you', { exact: true }).click()
    await expectBothSources(backend, requestCount)
    await expect(recommendations(page).locator(RECOMMENDATION_LINKS).filter({ hasText: /Linux desktop shortcuts/ })).toBeVisible()
  } finally {
    release()
  }
})

test.describe('Home in a background tab', () => {
  test.use({
    seed: {
      settings,
      history: [
        historyEntry(),
        { ...historyEntry('rechist0002'), authorId: DISCOVERY_CHANNEL_ID, title: 'Linux window management' },
        { ...historyEntry('rechist0003'), authorId: UNRELATED_CHANNEL_ID, title: 'Desktop panel configuration' },
      ],
    },
  })

  test('aborts active related-video requests and leaves searches queued when switching away', async ({ page }) => {
    const backend = await mockCandidates(page)
    await goTo(page, 'home')
    const homeTabId = await page.locator('.tab.active').getAttribute('data-tab-id')
    const historyTab = await page.evaluate(() => window.ftElectron.tabs.create({
      route: '/history',
      makeActive: false,
      lazyLoad: true,
    }))
    const release = backend.holdResponses()
    try {
      await setEnabled(page, true)
      // Three related-video seeds occupy all workers, leaving the topic searches queued.
      await expect.poll(() => backend.requests.map(request => request.source))
        .toEqual(['related', 'related', 'related'])
      await page.locator(`.tab[data-tab-id="${historyTab.id}"]`).click()
      await expect(page).toHaveURL(/#\/history$/)
      await expect(page.locator(`.tab[data-tab-id="${homeTabId}"]`)).not.toHaveClass(/\bactive\b/)

      // Observe actual network cancellation before releasing the mock responses.
      await expect.poll(() => backend.aborted.length).toBe(3)
      release()
      await backend.settled()
      expect(backend.requests.map(request => request.source)).toEqual(['related', 'related', 'related'])

      backend.channelVideos = [video('recfresh001', 'Linux desktop fresh results')]
      backend.searchVideos = []
      await page.locator(`.tab[data-tab-id="${homeTabId}"]`).click()
      await expect(page).toHaveURL(/#\/home\?tab=recommendations$/)
      await expectBothSources(backend, 3)
      await backend.settled()
      await expect(recommendations(page).locator(RECOMMENDATION_LINKS).filter({ hasText: /Linux desktop fresh results/ })).toBeVisible()
      await expect(recommendations(page).locator(RECOMMENDATION_LINKS).filter({ hasText: /Linux desktop shortcuts/ })).toHaveCount(0)
    } finally {
      release()
    }
  })
})

test('hides disabled recommendations persistently and restores them through Home customization', async ({ app, page }, testInfo) => {
  const backend = await mockCandidates(page)
  await goTo(page, 'home')
  const hide = recommendations(page).getByRole('button', { name: 'Keep disabled and hide this section', exact: true })
  const enable = recommendations(page).getByRole('button', { name: 'Enable recommendations', exact: true })
  for (const size of [{ width: 1100, height: 800 }, { width: 375, height: 700 }]) {
    await setWindowSize(app, page, size)
    await expect(enable).toBeVisible()
    await expect(hide.locator('.ft-icon')).toBeVisible()
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
  }
  await hide.evaluate(element => element.scrollIntoView({ block: 'center' }))
  await page.screenshot({ path: testInfo.outputPath('hide-disabled-recommendations.png'), animations: 'disabled' })
  await hide.click()
  await expect(recommendations(page)).toHaveCount(0)
  expect(backend.requests).toEqual([])
  // The section hides optimistically; a relaunch before the save would restore it.
  await expect.poll(() => page.evaluate(async findAction => {
    const settings = await window.ftElectron.dbSettings(findAction)
    return settings.find(setting => setting._id === 'homeSectionLayout')?.value
      ?.find(section => section.id === 'recommendations')?.visible
  }, DBActions.GENERAL.FIND)).toBe(false)

  const relaunched = await app.relaunch()
  page = relaunched.page
  const restoredBackend = await mockCandidates(page)
  await goTo(page, 'home')
  await expect(recommendations(page)).toHaveCount(0)
  await page.getByRole('button', { name: 'Customize Home', exact: true }).click()
  const toggle = page.getByRole('checkbox', { name: 'Recommended for you', exact: true })
  await expect(toggle).not.toBeChecked()
  await page.getByRole('region', { name: 'Customize Home' }).getByText('Recommended for you', { exact: true }).click()
  await expect(toggle).toBeChecked()
  await expect(recommendations(page).getByRole('button', { name: 'Enable recommendations', exact: true })).toBeVisible()
  expect(restoredBackend.requests).toEqual([])
})

test.describe('without watch history', () => {
  test.use({ seed: { settings, history: [] } })

  test('loads saved positive feedback before checking for recommendation seeds after restart', async ({ app, page }) => {
    await page.evaluate(async record => {
      const store = window.$store
      await store.dispatch('updateEnableHomeRecommendations', true)
      await store.dispatch('recordRecommendationEvent', { type: 'positive', video: record })
    }, historyEntry())
    const relaunched = await app.relaunch()
    page = relaunched.page
    await mockCandidates(page)
    await goTo(page, 'home')
    await expect(recommendations(page).locator(RECOMMENDATION_LINKS).filter({ hasText: /Linux desktop shortcuts/ })).toBeVisible()
  })
})

for (const failedSources of [['channel', 'search', 'related'], ['channel']]) {
  test(`recovers with Refresh after ${failedSources.join(' and ')} failure`, async ({ page }) => {
    const backend = await mockCandidates(page)
    backend.failures = new Set(failedSources)
    backend.searchVideos = [searchCandidate]
    await goTo(page, 'home')
    await setEnabled(page, true)
    await expectBothSources(backend)
    await backend.settled()
    const section = recommendations(page)
    if (failedSources.length === 3) {
      await expect(section.getByRole('status')).toHaveText(UNAVAILABLE)
      await expect(section.locator('.recommendationFeed')).toHaveCount(0)
    } else {
      await expect(section.locator(RECOMMENDATION_LINKS).filter({ hasText: /Linux desktop themes/ })).toBeVisible()
      await expect(section.locator(RECOMMENDATION_LINKS).filter({ hasText: /Linux desktop shortcuts/ })).toHaveCount(0)
      await expect(section.getByText(UNAVAILABLE, { exact: true })).toHaveCount(0)
    }

    const requestCount = backend.requests.length
    backend.failures.clear()
    await section.getByRole('button', { name: REFRESH, exact: true }).click()
    await expectBothSources(backend, requestCount)
    await backend.settled()
    await expect(section.getByText(UNAVAILABLE, { exact: true })).toHaveCount(0)
    await expect(section.locator(RECOMMENDATION_LINKS).filter({ hasText: /Linux desktop shortcuts/ })).toBeVisible()
    await expect(section.locator(RECOMMENDATION_LINKS).filter({ hasText: /Linux desktop themes/ })).toBeVisible()
  })
}

for (const change of ['clearing history', 'disabling recommendations']) {
  test(`ignores delayed candidates after ${change}`, async ({ page }) => {
    const backend = await mockCandidates(page)
    const release = backend.holdResponses()
    try {
      await goTo(page, 'home')
      await setEnabled(page, true)
      await expectBothSources(backend)
      await expect(recommendations(page).getByRole('button', { name: REFRESH, exact: true })).toBeDisabled()
      if (change === 'clearing history') {
        await clearHistory(page)
        await expectNoHistory(page)
      } else {
        await setEnabled(page, false)
      }
      release()
      await backend.settled()
      await expect(recommendations(page).locator('.recommendationFeed')).toHaveCount(0)

      // Re-enable with different results: stale candidates must not reappear
      // while the new generation is loading, or remain after it completes.
      const requestCount = backend.requests.length
      backend.channelVideos = [video('recfresh001', 'Linux desktop fresh results')]
      backend.searchVideos = []
      const releaseFresh = backend.holdResponses()
      try {
        if (change === 'clearing history') {
          await page.evaluate(async entry => {
            const store = window.$store
            await store.dispatch('updateHistory', entry)
          }, historyEntry('rechist0002'))
        } else {
          await setEnabled(page, true)
        }
        await expectBothSources(backend, requestCount)
        await expect(recommendations(page).getByRole('button', { name: REFRESH, exact: true })).toBeDisabled()
        await expect(recommendations(page).locator('.recommendationFeed')).toHaveCount(0)
        releaseFresh()
        await backend.settled()
        await expect(recommendations(page).locator(RECOMMENDATION_LINKS).filter({ hasText: /Linux desktop fresh results/ })).toBeVisible()
        await expect(recommendations(page).locator('.recommendationEntry')).toHaveCount(1)
      } finally {
        releaseFresh()
      }
    } finally {
      release()
    }
  })
}

test('learns from feedback across restarts and lets the user reset recommendations', async ({ app, page }) => {
  await mockCandidates(page)
  await goTo(page, 'home')
  await setEnabled(page, true)
  const section = recommendations(page)
  await expect(section.locator(RECOMMENDATION_LINKS).filter({ hasText: /Linux desktop shortcuts/ })).toBeVisible()
  await section.getByRole('button', { name: 'Not interested: Linux desktop shortcuts', exact: true }).click()
  await expect(section.locator(RECOMMENDATION_LINKS).filter({ hasText: /Linux desktop shortcuts/ })).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.$store
    .getters.getRecommendationRecords.find(record => record.videoId === 'recchan0001')?.feedback)).toBe('dismiss')

  const relaunched = await app.relaunch()
  page = relaunched.page
  await mockCandidates(page)
  await goTo(page, 'home')
  await expect(recommendations(page).getByRole('button', { name: 'Enable recommendations', exact: true })).toHaveCount(0)
  await expect(recommendations(page).locator(RECOMMENDATION_LINKS).filter({ hasText: /Linux desktop themes/ })).toBeVisible()
  await expect(recommendations(page).locator(RECOMMENDATION_LINKS).filter({ hasText: /Linux desktop shortcuts/ })).toHaveCount(0)
  await chooseRecommendationOption(page, 'Reset recommendations')
  await expect(recommendations(page).locator(RECOMMENDATION_LINKS).filter({ hasText: /Linux desktop shortcuts/ })).toBeVisible()
  await clearHistory(page)
  await expectNoHistory(page)
  await expect.poll(() => page.evaluate(() => window.$store.getters.getRecommendationRecords.length)).toBe(0)
})

test('records real grid impressions once per feed and supports clearing positive feedback and undoing a hidden channel', async ({ page }) => {
  await mockCandidates(page)
  await goTo(page, 'home')
  await setEnabled(page, true)
  const section = recommendations(page)
  await section.scrollIntoViewIfNeeded()
  const getRecord = id => page.evaluate(id => window.$store
    .getters.getRecommendationRecords.find(record => record.videoId === id), id)
  await expect.poll(async () => (await getRecord('recchan0001'))?.impressions?.length).toBe(1)
  const positive = section.getByRole('button', { name: 'More like this: Linux desktop shortcuts', exact: true })
  await expect(positive).toHaveAttribute('aria-pressed', 'false')
  await positive.click()
  await page.mouse.move(0, 0)
  await expect.poll(async () => (await getRecord('recchan0001'))?.feedback).toBe('positive')
  await expect(positive).toHaveAttribute('aria-pressed', 'true')
  await expect(positive.locator('[data-icon="thumbs-up-filled"] svg')).toBeVisible()
  await positive.click()
  await expect(positive).toHaveAttribute('aria-pressed', 'false')
  await expect.poll(async () => (await getRecord('recchan0001'))?.feedback ?? null).toBeNull()
  const hideChannel = section.locator('.recommendationEntry').filter({ hasText: 'Linux desktop themes' })
    .getByRole('button', { name: /^Hide this channel:/ })
  await expect(hideChannel).toHaveAttribute('title', 'Hide this channel: Discovery Channel')
  await expect(hideChannel).toHaveAccessibleName('Hide this channel: Discovery Channel')
  await hideChannel.click()
  await expect(section.locator(RECOMMENDATION_LINKS).filter({ hasText: /Linux desktop themes/ })).toHaveCount(0)
  await expect.poll(async () => (await getRecord('recsrch0001'))?.feedback).toBe('blockChannel')
  await page.locator('.toast', { hasText: 'Discovery Channel hidden from recommendations' })
    .getByRole('button', { name: 'Undo' }).click()
  await expect(section.locator(RECOMMENDATION_LINKS).filter({ hasText: /Linux desktop themes/ })).toHaveCount(1)
  await expect.poll(async () => (await getRecord('recsrch0001'))?.feedback ?? null).toBeNull()
})

test.describe('saved-video cold start', () => {
  test.use({ seed: { settings, history: [], playlists: [{ _id: 'favorites', playlistName: 'Favorites', protected: true, videos: [historyEntry()] }] } })
  test('uses favorites before the first watch and offers discovery controls', async ({ page }) => {
    const backend = await mockCandidates(page)
    await goTo(page, 'home')
    await setEnabled(page, true)
    await expectBothSources(backend)
    await expect(recommendations(page).locator(RECOMMENDATION_LINKS).filter({ hasText: /Linux desktop shortcuts/ })).toBeVisible()
    await expect(recommendations(page).getByRole('combobox', { name: 'Discovery', exact: true })).toHaveCount(0)
    await recommendations(page).locator('.recommendationOptions .iconButton').click()
    await page.getByRole('radio', { name: 'Explore', exact: true }).check()
    await page.keyboard.press('Escape')
    await expect.poll(() => page.evaluate(() => window.$store.getters.getRecommendationExploration)).toBe(0.5)
  })
})

test('syncs feedback and resets across windows even before the second window loads learning', async ({ app, page }) => {
  await mockCandidates(page)
  await goTo(page, 'home')
  await setEnabled(page, true)
  const second = await openNewWindowFromTabBar(app, page)
  await waitForAppReady(second)
  await mockCandidates(second)
  await recommendations(page).getByRole('button', { name: 'Not interested: Linux desktop shortcuts', exact: true }).click()
  const state = target => target.evaluate(() => {
    const store = window.$store
    return { epoch: store.getters.getRecommendationEpoch, feedback: store.getters.getRecommendationRecords.find(record => record.videoId === 'recchan0001')?.feedback ?? null }
  })
  await expect.poll(async () => (await state(second)).feedback).toBe('dismiss')
  await goTo(second, 'home')
  await expect(recommendations(second).locator(RECOMMENDATION_LINKS).filter({ hasText: /Linux desktop themes/ })).toBeVisible()
  await expect(recommendations(second).locator(RECOMMENDATION_LINKS).filter({ hasText: /Linux desktop shortcuts/ })).toHaveCount(0)
  const oldEpoch = (await state(page)).epoch
  await chooseRecommendationOption(second, 'Reset recommendations')
  await expect.poll(async () => (await state(page)).epoch).not.toBe(oldEpoch)
  await expect.poll(async () => (await state(page)).feedback).toBe(null)
  await expect(recommendations(page).locator(RECOMMENDATION_LINKS).filter({ hasText: /Linux desktop shortcuts/ })).toBeVisible()
})

test.describe('local related discovery', () => {
  test.use({ seed: { settings: { ...settings, backendPreference: 'local' }, history: [historyEntry('jNQXAC9IVRw')] } })
  test('parses recorded YouTube related videos without fetching players or streams', async ({ app, page }) => {
    await mockWatchPage(app, page)
    // This fixture covers related videos. Channel and search data are unavailable,
    // but must not trigger an origin-wide outage that stalls the /next calls.
    await page.route(/\/youtubei\/v1\/(?:browse|search)(?:\?|$)/, route => route.fulfill({
      status: 404, contentType: 'application/json', body: JSON.stringify({ error: { code: 404, message: 'No discovery fixture' } }),
    }))
    const requests = []
    page.on('request', request => requests.push(request.url()))
    await goTo(page, 'home')
    await setEnabled(page, true)
    await expect(recommendations(page).locator('.recommendationFeed .ft-list-video').first()).toBeVisible()
    await expect(recommendations(page).getByText('Related to Linux desktop customization', { exact: true }).first()).toBeVisible()
    await expect(recommendations(page).locator('a[href*="/watch/jNQXAC9IVRw"]')).toHaveCount(0)
    expect(requests.some(url => url.includes('/youtubei/v1/next'))).toBe(true)
    expect(requests.some(url => url.includes('/youtubei/v1/player') || url.includes('/videoplayback'))).toBe(false)
  })
})

const gridTitles = ['Kernel internals', 'Desktop shortcuts', 'Terminal commands', 'Gaming performance', 'Network setup', 'Storage tuning', 'Security basics', 'Audio production', 'Window managers', 'Package tools', 'Power management', 'Graphics drivers']
const gridVideos = gridTitles.map((title, i) => video(`recgrid${String(i).padStart(4, '0')}`, `Linux ${title}`, `UC${String(i).padStart(22, '0')}`))

async function changeLayoutSetting(page, action, value) {
  await page.evaluate(([action, value]) => window.$store.dispatch(action, value), [action, value])
}

async function expectRecommendationScrollRange(page) {
  await expect.poll(() => page.evaluate(() => {
    const content = document.querySelector('.app > .routerView')
    const renderedEnd = content.getBoundingClientRect().bottom + window.scrollY + (Number.parseFloat(getComputedStyle(content).marginBottom) || 0)
    const maximum = Math.max(0, renderedEnd - window.innerHeight)
    const documentMaximum = Math.max(0, document.documentElement.scrollHeight - window.innerHeight)
    const scrollbar = document.querySelector('body > .os-scrollbar-vertical')
    const track = scrollbar?.querySelector('.os-scrollbar-track')?.getBoundingClientRect()
    const handle = scrollbar?.querySelector('.os-scrollbar-handle')?.getBoundingClientRect()
    const scrollbarMatches = documentMaximum <= 1
      ? scrollbar?.classList.contains('os-scrollbar-unusable')
      : track && handle && scrollbar.classList.contains('os-scrollbar-visible') &&
        Math.abs(handle.top - track.top - window.scrollY / documentMaximum * (track.height - handle.height)) <= 1
    return {
      // scrollHeight and viewport dimensions round separately at fractional zoom.
      rangeMatches: Math.abs(documentMaximum - maximum) <= 2,
      withinRange: window.scrollY <= maximum + 1,
      scrollbarMatches: Boolean(scrollbarMatches),
    }
  })).toEqual({ rangeMatches: true, withinRange: true, scrollbarMatches: true })
}

test.describe('recommendation grid and list', () => {
  test.use({ seed: { settings: { ...settings, listType: 'grid', alwaysShowScrollbars: true }, history } })

  for (const trigger of ['grid layout', 'window resize', 'thumbnail size', 'refresh after dismissal', 'channel hiding', 'hidden-channel filter', 'forbidden-title filter', 'live-stream filter', 'premiere filter', 'refresh', 'disable', 'section hiding', 'history clearing']) {
    test(`clamps the scrolled feed after ${trigger} at 95% scale`, async ({ app, page }) => {
      const backend = await mockCandidates(page)
      backend.channelVideos = gridVideos
      backend.searchVideos = []
      if (trigger === 'live-stream filter' || trigger === 'premiere filter') {
        backend.channelVideos = gridVideos.map((video, index) => index === gridVideos.length - 1
          ? { ...video, liveNow: trigger === 'live-stream filter', isUpcoming: trigger === 'premiere filter', premiereTimestamp: trigger === 'premiere filter' ? Math.floor(Date.now() / 1000) + 3600 : 0 }
          : video)
      }
      await goTo(page, 'home')
      await changeLayoutSetting(page, 'updateListType', 'list')
      if (trigger === 'window resize' || trigger === 'thumbnail size') {
        await changeLayoutSetting(page, 'updateListType', 'grid')
        await setWindowSize(app, page, { width: 750, height: 700 })
      }
      await setEnabled(page, true)
      await expect(recommendations(page).locator('.recommendationEntry')).toHaveCount(12)
      await page.evaluate(() => { document.activeElement?.blur(); window.scrollTo(0, document.documentElement.scrollHeight) })
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100)
      const before = await page.evaluate(() => window.scrollY)

      if (trigger === 'grid layout') await changeLayoutSetting(page, 'updateListType', 'grid')
      if (trigger === 'window resize') await setWindowSize(app, page, { width: 1600, height: 900 })
      if (trigger === 'thumbnail size') await changeLayoutSetting(page, 'updateThumbnailSize', 60)
      if (trigger === 'hidden-channel filter') {
        await changeLayoutSetting(page, 'updateChannelsHidden', JSON.stringify([{ name: gridVideos.at(-1).authorId, preferredName: '', icon: '' }]))
        await expect(recommendations(page).locator('.recommendationEntry')).toHaveCount(11)
      }
      if (trigger === 'forbidden-title filter') {
        await changeLayoutSetting(page, 'updateForbiddenTitles', JSON.stringify(['graphics drivers']))
        await expect(recommendations(page).locator('.recommendationEntry')).toHaveCount(11)
      }
      if (trigger === 'live-stream filter' || trigger === 'premiere filter') {
        await changeLayoutSetting(page, trigger === 'live-stream filter' ? 'updateHideLiveStreams' : 'updateHideUpcomingPremieres', true)
        await expect(recommendations(page).locator('.recommendationEntry')).toHaveCount(11)
      }
      if (trigger === 'refresh after dismissal' || trigger === 'channel hiding') {
        // Windowing keeps only an empty shell for the bottom card until it remounts after
        // the scroll, so the last mounted button can belong to another card.
        const lastEntry = recommendations(page).locator('.recommendationEntry').last()
        await lastEntry.getByRole('button', { name: new RegExp(`^${trigger === 'refresh after dismissal' ? 'Not interested' : 'Hide this channel'}:`) }).evaluate(button => button.click())
        if (trigger === 'refresh after dismissal') {
          await expect(lastEntry.getByRole('button', { name: /^Not interested:/ })).toHaveAttribute('aria-pressed', 'true')
          await expect(recommendations(page).locator('.recommendationEntry')).toHaveCount(12)
          await recommendations(page).getByRole('button', { name: REFRESH, exact: true }).evaluate(button => button.click())
        }
        await expect(recommendations(page).locator('.recommendationEntry')).toHaveCount(11)
      }
      if (trigger === 'refresh') {
        backend.channelVideos = gridVideos.slice(0, 2)
        await recommendations(page).getByRole('button', { name: REFRESH, exact: true }).evaluate(button => button.click())
        await expect(recommendations(page).locator('.recommendationEntry')).toHaveCount(2)
      }
      if (trigger === 'disable') await changeLayoutSetting(page, 'updateEnableHomeRecommendations', false)
      if (trigger === 'section hiding') await changeLayoutSetting(page, 'updateHomeSectionLayout', [{ id: 'recommendations', visible: false }])
      if (trigger === 'history clearing') await clearHistory(page)
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(before - 1)
      await expectRecommendationScrollRange(page)
    })
  }
})

test.describe('feed tab with automatic loading', () => {
  test.use({ seed: { settings: { ...settings, generalAutoLoadMorePaginatedItemsEnabled: true }, history } })

  test('previews a row on the overview and loads more in its tab past failed sources until pages add nothing', async ({ page }) => {
    const backend = await mockCandidates(page)
    backend.channelVideos = gridVideos
    backend.searchVideos = []
    await goTo(page, 'home')
    await setEnabled(page, true, { openTab: false })
    await backend.settled()
    const section = recommendations(page)
    const entries = section.locator('.recommendationEntry')
    await expect(entries.first()).toBeVisible()
    expect(await entries.count()).toBeLessThan(gridVideos.length)
    await expect(section.getByRole('button', { name: 'Load more videos', exact: true })).toHaveCount(0)

    const moreVideo = (title, i) => video(`recmore${String(i).padStart(4, '0')}`, `Linux desktop ${title}`, `UCmore${String(i).padStart(18, '0')}`)
    const extraVideos = ['wallpapers', 'icon themes'].map(moreVideo)
    const laterVideos = ['cursor themes', 'fonts'].map((title, i) => moreVideo(title, i + extraVideos.length))
    // A page too short to move the end of the feed out of view loads the next one
    // right away, so both pages are queued before the first one loads. Later
    // pages repeat the last one and add nothing.
    backend.searchPages = [extraVideos, laterVideos]
    backend.searchVideos = laterVideos
    // One failing source leaves the others to add their cards.
    backend.failures = new Set(['channel'])
    await section.getByRole('link', { name: 'View all', exact: true }).click()
    await expect(page.getByRole('tab', { name: 'Recommended for you', exact: true })).toHaveAttribute('aria-selected', 'true')
    await expect(page).toHaveURL(/#\/home\?tab=recommendations$/)
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    // The failed source doesn't stop automatic loading. The next page may already
    // have loaded on its own, before scrolling asks for it.
    await expect.poll(() => entries.count()).toBeGreaterThanOrEqual(gridVideos.length + extraVideos.length)
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await expect(entries).toHaveCount(gridVideos.length + extraVideos.length + laterVideos.length)
    await expect(section.getByRole('button', { name: 'Load more videos', exact: true })).toHaveCount(0)
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    // The next pages add nothing, so the button takes over instead of a loop of requests.
    const loadMore = section.getByRole('button', { name: 'Load more videos', exact: true })
    await expect(loadMore).toBeVisible()
    await backend.settled()
    const requestCount = backend.requests.length
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await renderTurn(page)
    expect(backend.requests).toHaveLength(requestCount)

    await page.getByRole('tab', { name: 'Overview', exact: true }).click()
    await expect(page).toHaveURL(/#\/home$/)
    await expect(section.locator('.homeShelf')).toBeVisible()
    expect(backend.requests).toHaveLength(requestCount)

    // View all switches the tab in place like the tabs do, so Back leaves Home.
    await page.locator('.topNav .navBackButton button').click()
    await expect(page).not.toHaveURL(/#\/home/)
  })

  test('shows the whole feed on the overview when chosen or when it is the only section, loading more only when last', async ({ page }) => {
    const backend = await mockCandidates(page)
    backend.channelVideos = gridVideos
    backend.searchVideos = []
    const layout = (...visible) => [...visible, ...DEFAULT_HOME_SECTION_LAYOUT
      .filter(section => !visible.some(entry => entry.id === section.id))
      .map(section => ({ ...section, visible: false }))]
    // Continue watching follows the feed.
    await goTo(page, 'home')
    await changeLayoutSetting(page, 'updateHomeSectionLayout', layout({ id: 'recommendations', visible: true }, { id: 'continueWatching', visible: true }))
    await setEnabled(page, true, { openTab: false })
    await backend.settled()
    const section = recommendations(page)
    const entries = section.locator('.recommendationEntry')
    const loadMore = section.getByRole('button', { name: 'Load more videos', exact: true })
    const feedTab = page.getByRole('tab', { name: 'Recommended for you', exact: true })
    const fullOption = page.getByRole('checkbox', { name: 'Show in full on the overview', exact: true })
    await expect(section.locator('.homeShelf')).toBeVisible()
    await expect(feedTab).toBeVisible()

    await section.locator('.recommendationOptions .iconButton').click()
    // The trailing switch's label covers its input.
    await page.locator('.switch-label', { hasText: 'Show in full on the overview' }).click()
    await expect(fullOption).toBeChecked()
    await page.keyboard.press('Escape')
    await expect(feedTab).toHaveCount(0)
    await expect(section.locator('.homeShelf')).toHaveCount(0)
    await expect(entries).toHaveCount(gridVideos.length)
    await expect(section.getByRole('link', { name: 'View all', exact: true })).toHaveCount(0)
    await expect.poll(() => page.evaluate(async findAction => {
      const settings = await window.ftElectron.dbSettings(findAction)
      return settings.find(setting => setting._id === 'homeSectionLayout')?.value
        ?.find(section => section.id === 'recommendations')?.full
    }, DBActions.GENERAL.FIND)).toBe(true)

    // A section follows, so the feed waits for its button instead of pushing it away.
    const requestCount = backend.requests.length
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await expect(loadMore).toBeVisible()
    await renderTurn(page)
    expect(backend.requests).toHaveLength(requestCount)

    // Last, it loads more as it scrolls.
    backend.searchPages = [['wallpapers', 'icon themes'].map((title, i) => video(`recmore${String(i).padStart(4, '0')}`, `Linux desktop ${title}`, `UCmore${String(i).padStart(18, '0')}`))]
    await changeLayoutSetting(page, 'updateHomeSectionLayout', layout({ id: 'continueWatching', visible: true }, { id: 'recommendations', visible: true, full: true }))
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await expect(entries).toHaveCount(gridVideos.length + 2)

    // As the only section, it always shows in full, and the option can't turn that off.
    await changeLayoutSetting(page, 'updateHomeSectionLayout', layout({ id: 'recommendations', visible: true }))
    await expect(page.getByRole('tablist')).toHaveCount(0)
    await expect(section.locator('.homeShelf')).toHaveCount(0)
    await expect(entries).toHaveCount(gridVideos.length + 2)
    await section.locator('.recommendationOptions .iconButton').click()
    await expect(fullOption).toBeChecked()
    await expect(fullOption).toBeDisabled()
  })
})

test('keeps the discovery heading fixed while its constrained menu scrolls and shrinks', async ({ app, page }) => {
  await mockCandidates(page)
  await goTo(page, 'home')
  await setEnabled(page, true)
  // Just taller than the phone layout, which shows the menu in a bottom sheet
  await setWindowSize(app, page, { width: 700, height: 640 })
  await recommendations(page).locator('.recommendationOptions .iconButton').click()
  const panel = page.locator('.recommendationOptionsPopover')
  const header = panel.getByText('Discovery', { exact: true })
  // Too tall for either side of its button, the menu's CSS places it above it
  // under the top chrome, and a viewport correction moves it below the chrome.
  // Measure where it settles.
  await expect.poll(() => panel.evaluate(menu => {
    const chromeBottom = Math.max(...[...document.querySelectorAll('.topNav, .tabBar.position-top')]
      .map(element => element.getBoundingClientRect().bottom))
    return menu.getBoundingClientRect().top - chromeBottom
  })).toBeGreaterThanOrEqual(0)
  const before = await header.boundingBox()
  // Use the actual scrollable element, including the old implementation.
  await panel.evaluate(element => {
    const scroller = element.querySelector('.iconDropdownContent') ?? element
    scroller.scrollTop = scroller.scrollHeight
  })
  await expect.poll(async () => (await header.boundingBox()).y).toBeCloseTo(before.y, 0)
  const scroller = panel.locator('.iconDropdownContent')
  await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
  await setWindowSize(app, page, { width: 800, height: 900 })
  await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBe(0)
  await expect.poll(() => scroller.evaluate(element => element.scrollHeight - element.clientHeight)).toBeLessThanOrEqual(1)
  await expect(scroller.locator('.os-scrollbar-vertical')).toHaveClass(/os-scrollbar-unusable/)
})

test('shows the options in a bottom sheet on phones that scrolls to its last action', async ({ app, page }) => {
  await mockCandidates(page)
  await goTo(page, 'home')
  await setEnabled(page, true)
  // A phone in landscape leaves the sheet the least room
  await setWindowSize(app, page, { width: 700, height: 300 })
  await recommendations(page).locator('.recommendationOptions .iconButton').click()
  const sheet = page.locator('[data-bottom-sheet]')
  await expect(sheet.getByRole('radiogroup', { name: 'Discovery', exact: true })).toBeVisible()
  await expect(page.locator('.recommendationOptionsPopover')).toHaveCount(0)
  await sheet.getByRole('button', { name: 'Turn off recommendations', exact: true }).click()
  await expect(sheet).toHaveCount(0)
  await expect(recommendations(page).getByRole('button', { name: 'Enable recommendations', exact: true })).toBeVisible()
})

test('broadcasts expired learning removals when another window reloads its snapshot', async ({ app, page }) => {
  await page.evaluate(async record => {
    const store = window.$store
    await store.dispatch('updateEnableHomeRecommendations', true)
    await store.dispatch('recordRecommendationEvent', { type: 'dismiss', video: record })
  }, channelCandidate)
  const second = await openNewWindowFromTabBar(app, page)
  await waitForAppReady(second)
  await second.evaluate(() => window.$store.dispatch('loadRecommendations'))
  const feedback = target => target.evaluate(() => window.$store
    .getters.getRecommendationRecords.find(record => record.videoId === 'recchan0001')?.feedback ?? null)
  await expect.poll(() => feedback(second)).toBe('dismiss')
  const restoreClock = await app.electronApp.evaluateHandle(() => {
    const original = Date.now
    Date.now = () => original() + 181 * 86_400_000
    return () => { Date.now = original }
  })
  try {
    await page.evaluate(() => window.$store.dispatch('loadRecommendations'))
    await expect.poll(() => feedback(page)).toBe(null)
    await expect.poll(() => feedback(second)).toBe(null)
  } finally {
    await restoreClock.evaluate(restore => restore())
    await restoreClock.dispose()
  }
})

for (const subscriptions of [{ invalid: true }, [null, { id: CHANNEL_ID }]]) {
  test(`discovers videos with malformed profile subscriptions ${JSON.stringify(subscriptions)}`, async ({ page }) => {
    await mockCandidates(page)
    await page.evaluate(subscriptions => {
      window.$store.getters.getActiveProfile.subscriptions = subscriptions
    }, subscriptions)
    await goTo(page, 'home')
    await setEnabled(page, true)
    await expect(recommendations(page).locator(RECOMMENDATION_LINKS).filter({ hasText: /Linux desktop shortcuts/ })).toBeVisible()
  })
}

test.describe('keyboard navigation through windowed recommendations', () => {
  test.use({ seed: { settings: { ...settings, listType: 'list' }, history } })

  test('arrow keys reach the next card after it was scrolled out of the DOM', async ({ app, page }) => {
    const backend = await mockCandidates(page)
    backend.channelVideos = gridVideos
    backend.searchVideos = []
    await setWindowSize(app, page, { width: 900, height: 500 })
    await goTo(page, 'home')
    await setEnabled(page, true)
    const entries = recommendations(page).locator('.recommendationEntry')
    await expect(entries).toHaveCount(12)
    const title = index => entries.nth(index).locator('a.title')
    await title(0).focus()
    // Scrolling away keeps the focused card, but the next one leaves only its windowed shell.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await expect(title(1)).toHaveCount(0)
    await page.keyboard.press('ArrowDown')
    await expect(title(1)).toBeFocused()
  })
})
