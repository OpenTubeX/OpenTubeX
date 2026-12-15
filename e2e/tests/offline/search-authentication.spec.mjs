import { chmod, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import { choosePickerPaths, test, expect, sel, setWindowSize, defaultThemeClass } from '../../helpers/app.mjs'
import { expectImagesLoaded, fulfillVisualFixture } from '../../helpers/visual-fixtures.mjs'

const QUERY = 'age restricted search'
test.use({
  seed: {
    settings: {
      generalAutoLoadMorePaginatedItemsEnabled: false,
      baseTheme: 'system',
    }
  }
})
const ageGate = {
  contents: {
    twoColumnSearchResultsRenderer: {
      primaryContents: {
        sectionListRenderer: {
          contents: [{
            itemSectionRenderer: {
              contents: [{
                backgroundPromoRenderer: {
                  title: { simpleText: 'Confirm your age' },
                  bodyText: { simpleText: 'These results may be inappropriate for some users.' },
                  icon: { iconType: 'EMPTY_SEARCH' },
                  ctaButton: { buttonRenderer: { text: { simpleText: 'Sign in' }, navigationEndpoint: { signInEndpoint: {} } } }
                }
              }]
            }
          }]
        }
      }
    }
  }
}

async function searchForAgeGate(page) {
  const requests = []
  await page.route('https://www.youtube.com/youtubei/v1/search**', route => {
    requests.push(route.request().postDataJSON())
    return route.fulfill({ json: ageGate })
  })
  await page.locator(sel.searchInput).fill(QUERY)
  await page.locator(sel.searchInput).press('Enter')
  await expect(page.getByRole('heading', { name: 'Confirm your age' })).toBeVisible()
  await expect(page.getByText('These results may be inappropriate for some users.')).toBeVisible()
  await expect(page.getByText('Your search results have returned 0 results')).toHaveCount(0)
  await expect(page.locator('.searchHint')).toHaveCount(0)
  return requests
}

async function configureCookieSearch(app, mode = 'file', responseDelay = 300) {
  test.skip(process.platform === 'win32', 'The fixture executable uses a POSIX shebang')
  const executable = path.join(app.userDataDir, 'search-fixture.cjs')
  const log = path.join(app.userDataDir, 'search-args.json')
  const response = path.join(app.userDataDir, 'search-response.json')
  const pendingResponse = path.join(app.userDataDir, 'search-response.pending')
  const playlistResponse = path.join(app.userDataDir, 'playlist-response.json')
  await writeFile(response, JSON.stringify({ entries: [] }))
  await writeFile(playlistResponse, JSON.stringify({}))
  await writeFile(executable, `#!${process.execPath}
const fs = require('node:fs')
// Renamed into place, as tests poll the log and could read a partial write.
// Concurrent playlist lookups each need their own temporary file.
const temporaryLog = ${JSON.stringify(log)} + '.' + process.pid + '.tmp'
fs.writeFileSync(temporaryLog, JSON.stringify(process.argv.slice(2)))
fs.renameSync(temporaryLog, ${JSON.stringify(log)})
const response = process.argv.at(-1).includes('/playlist?') ? ${JSON.stringify(playlistResponse)} : ${JSON.stringify(response)}
function sendResponse() {
  if (fs.existsSync(${JSON.stringify(pendingResponse)})) return setTimeout(sendResponse, 50)
  process.stdout.write(fs.readFileSync(response, 'utf8'))
}
setTimeout(sendResponse, ${responseDelay})
`)
  await chmod(executable, 0o755)
  await choosePickerPaths(app, app.page, { ytDlpPath: executable, ytDlpPlaybackCookiesPath: '/fixture/cookies.txt', ytDlpPlaybackCookiesBrowserProfile: '/fixture/profile' })
  await app.page.evaluate(async mode => {
    const store = window.$store
    await store.dispatch('updateYtDlpSource', 'system')
    await store.dispatch('updateYtDlpPlaybackAuthMode', mode)
    await store.dispatch('updateYtDlpPlaybackCookiesBrowser', 'firefox')
  }, mode)
  return { log, response, playlistResponse, pendingResponse }
}

async function captureSearchNotice(page, filename, animations = 'allow') {
  const box = await page.locator('.searchNotice').boundingBox()
  const width = Math.min(750, box.width)
  await page.screenshot({
    path: test.info().outputPath(filename),
    animations,
    clip: {
      x: box.x + (box.width - width) / 2, y: box.y - 12, width, height: box.height + 24
    }
  })
}

for (const responseType of ['ads-only']) {
  test(`offers a cookie retry for ${responseType} search responses without an age notice`, async ({ app, page }) => {
    const { log, response } = await configureCookieSearch(app, 'file', 1000)
    const anonymousResponse = structuredClone(ageGate)
    anonymousResponse.contents.twoColumnSearchResultsRenderer.primaryContents.sectionListRenderer.contents[0].itemSectionRenderer.contents =
      responseType === 'empty' ? [] : [{ searchPyvRenderer: { ads: [] } }, { adSlotRenderer: {} }]
    let searchRequest
    await page.route('https://www.youtube.com/youtubei/v1/search**', route => {
      searchRequest = route.request().postDataJSON()
      return route.fulfill({ json: anonymousResponse })
    })
    await page.locator(sel.searchInput).fill('opentubex')
    await page.locator(sel.searchInput).press('Enter')
    await expect(page.getByText('Your search results have returned 0 results')).toBeVisible()
    const restrictionHint = page.getByText('YouTube may have age-restricted this search query.', { exact: true })
    await expect(restrictionHint).toBeVisible()
    await expect(page.locator('.searchNotice')).toHaveCount(0)
    const retry = page.getByRole('button', { name: 'Try with configured cookies' })
    await expect(retry).toBeVisible()
    for (const theme of ['dark', 'light']) {
      await page.emulateMedia({ colorScheme: theme })
      await expect(page.locator('body')).toHaveClass(defaultThemeClass(theme))
      const messageBox = await page.locator('.searchStatus').boundingBox()
      const retryBox = await retry.boundingBox()
      expect(messageBox, 'The empty-search message must have visible bounds').not.toBeNull()
      expect(retryBox, 'The cookie retry button must have visible bounds').not.toBeNull()
      const width = Math.min(750, messageBox.width)
      await page.screenshot({
        path: test.info().outputPath(`empty-search-cookie-retry-${theme}.png`),
        animations: 'disabled',
        clip: { x: messageBox.x + (messageBox.width - width) / 2, y: messageBox.y - 16, width, height: retryBox.y + retryBox.height - messageBox.y + 32 }
      })
    }
    await page.locator(sel.searchInput).fill('another empty search')
    await page.locator(sel.searchInput).press('Enter')
    await expect(page).toHaveURL(/another%20empty%20search/)
    await page.locator(sel.searchInput).fill('opentubex')
    await page.locator(sel.searchInput).press('Enter')
    await expect(page).toHaveURL(/\/search\/opentubex/)
    await expect(retry).toBeVisible()
    await expect(restrictionHint).toBeVisible()
    await page.evaluate(() => window.$store.dispatch('updateUiScale', 125))
    await setWindowSize(app, page, { width: 390, height: 844 })
    await expect(retry).toBeVisible()
    await expect(restrictionHint).toBeVisible()
    await retry.click()
    await expect(retry).toBeDisabled()
    await expect(page.getByRole('status', { name: 'Fetching results. Please wait', exact: true })).toBeVisible()
    await expect(page.getByRole('alert')).toContainText('Search failed with the configured cookies.')
    await expect(retry).toBeEnabled()
    await writeFile(response, JSON.stringify({ entries: [{ id: 'dQw4w9WgXcQ', title: 'Recovered cookie search result' }] }))
    await retry.click()
    await expect(page.getByRole('heading', { name: 'Recovered cookie search result', exact: true })).toBeVisible()
    await expect(retry).toHaveCount(0)
    await expect(restrictionHint).toHaveCount(0)
    await expect(page.getByRole('status', { name: 'Fetching results. Please wait', exact: true })).toHaveCount(0)
    await expect(page.getByRole('alert')).toHaveCount(0)
    const args = JSON.parse(await readFile(log, 'utf8'))
    const url = new URL(args.at(-1))
    expect(url.searchParams.get('search_query')).toBe('opentubex')
    expect(url.searchParams.get('sp')).toBe(decodeURIComponent(searchRequest.params))
    const cache = await page.evaluate(() => window.$store.getters.getSessionSearchHistory)
    expect(cache.flatMap(entry => entry.data)).toEqual([])
  })
}

for (const invalidSearch of ['failed request', 'overlong query']) {
  test(`does not offer an age hint or cookie retry after ${invalidSearch}`, async ({ app, page }) => {
    await configureCookieSearch(app)
    const emptyResponse = structuredClone(ageGate)
    emptyResponse.contents.twoColumnSearchResultsRenderer.primaryContents.sectionListRenderer.contents[0].itemSectionRenderer.contents = []
    await page.route('https://www.youtube.com/youtubei/v1/search**', route => route.fulfill({ json: emptyResponse }))
    await page.locator(sel.searchInput).fill('successful empty search')
    await page.locator(sel.searchInput).press('Enter')
    await expect(page.getByRole('button', { name: 'Try with configured cookies' })).toBeVisible()
    const query = invalidSearch === 'overlong query' ? 'x'.repeat(101) : 'failed filtered search'
    await page.route('https://www.youtube.com/youtubei/v1/search**', route => route.fulfill({ status: 503, json: { error: { message: 'Search unavailable' } } }))
    await page.locator('.navFilterButton').click()
    await page.locator('.searchFilterGroup', { hasText: 'Type' }).getByText('Videos', { exact: true }).click()
    await page.getByRole('button', { name: 'Close', exact: true }).click()
    await page.locator(sel.searchInput).fill(query)
    await page.locator(sel.searchInput).press('Enter')
    await expect(page.getByText(invalidSearch === 'overlong query'
      ? 'Search query is over the 100 character limit'
      : 'Local API Error (Click to copy)')).toBeVisible()
    await expect(page.locator('.card')).toBeVisible()
    await expect(page.locator('.searchHint')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Try with configured cookies' })).toHaveCount(0)
  })
}

test('does not offer an empty-search cookie retry without cookies or with family-friendly search', async ({ app, page }) => {
  const emptyResponse = structuredClone(ageGate)
  emptyResponse.contents.twoColumnSearchResultsRenderer.primaryContents.sectionListRenderer.contents[0].itemSectionRenderer.contents = []
  await page.route('https://www.youtube.com/youtubei/v1/search**', route => route.fulfill({ json: emptyResponse }))
  await page.locator(sel.searchInput).fill('empty search without cookies')
  await page.locator(sel.searchInput).press('Enter')
  await expect(page.getByText('Your search results have returned 0 results')).toBeVisible()
  await expect(page.getByText('YouTube may have age-restricted this search query.', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Try with configured cookies' })).toHaveCount(0)
  await configureCookieSearch(app)
  await page.evaluate(async () => {
    await window.$store.dispatch('updateShowFamilyFriendlyOnly', true)
  })
  await page.locator(sel.searchInput).fill('empty family-friendly search')
  await page.locator(sel.searchInput).press('Enter')
  await expect(page.getByText('Your search results have returned 0 results')).toBeVisible()
  await expect(page.getByText('YouTube may have age-restricted this search query.', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Try with configured cookies' })).toHaveCount(0)
})

test('cookie search loads video, playlist, and channel avatars and disposes empty Watch hosts', async ({ app, page }) => {
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const { response } = await configureCookieSearch(app)
  const channelId = 'UCn_FAXem2-e3HQvmK-mOH4g'
  const avatar = 'https://yt3.ggpht.com/cookie-search-avatar'
  const thumbnail = 'https://i.ytimg.com/vi/jNQXAC9IVRw/hqdefault.jpg'
  const channelResponse = gunzipSync(await readFile(new URL('../../fixtures/innertube/channel/loads-the-glitch-channel-home-and-playlists-tabs/browse-4f0ffb6cfdfa.0.json.gz', import.meta.url)))
  let channelRequests = 0
  await page.route('**/youtubei/v1/browse*', route => {
    channelRequests++
    return route.fulfill({ contentType: 'application/json', body: channelResponse })
  })
  await page.route(/https:\/\/yt3\.(?:ggpht|googleusercontent)\.com\//, route => fulfillVisualFixture(route, 'avatar'))
  await page.route('https://i.ytimg.com/**', route => fulfillVisualFixture(route, 'video-thumbnail'))
  await writeFile(response, JSON.stringify({
    entries: [
      { id: 'jNQXAC9IVRw', title: 'Cookie search video', channel: 'GLITCH', channel_id: channelId, duration: 120 },
      { id: 'PLcookieavatars', ie_key: 'YoutubeTab', title: 'Cookie search playlist', channel: 'GLITCH', channel_id: channelId, playlist_count: 2, thumbnails: [{ url: thumbnail }] },
      { id: channelId, title: 'Cookie search channel', thumbnails: [{ url: avatar }] }
    ]
  }))
  await searchForAgeGate(page)
  await page.getByRole('button', { name: 'Try with configured cookies' }).click()
  const bylineAvatars = page.locator('.ft-list-item .channelAvatarImage')
  await expect(bylineAvatars).toHaveCount(2)
  await expectImagesLoaded(bylineAvatars)
  const channelAvatar = page.locator('.ft-list-channel img')
  await expect(channelAvatar).toHaveAttribute('src', avatar)
  await expectImagesLoaded(channelAvatar)
  expect(channelRequests).toBe(1)
  for (const theme of ['dark', 'light']) {
    await page.emulateMedia({ colorScheme: theme })
    await expect(page.locator('body')).toHaveClass(defaultThemeClass(theme))
    await page.locator('.ft-list-channel').screenshot({ path: test.info().outputPath(`cookie-search-channel-${theme}.png`), animations: 'disabled' })
  }
  await page.evaluate(() => window.$store.dispatch('updateUiScale', 125))
  await setWindowSize(app, page, { width: 390, height: 844 })
  await expectImagesLoaded(channelAvatar)
  await setWindowSize(app, page, { width: 1600, height: 900 })
  await page.locator(sel.searchInput).fill('replacement search')
  await page.locator(sel.searchInput).press('Enter')
  await expect(page.getByRole('heading', { name: 'Confirm your age' })).toBeVisible()
  await page.locator(sel.newTabButton).click()
  await expect(page.locator(sel.tabs)).toHaveCount(2)
  await page.locator(sel.tabs).last().getByRole('button', { name: 'Close Tab', exact: true }).click()
  await expect(page.locator(sel.tabs)).toHaveCount(1)
  expect(errors).toEqual([])
})

test('cookie search shows the playlist thumbnail and total count omitted by flat search', async ({ app, page }) => {
  const { log, response, playlistResponse } = await configureCookieSearch(app)
  const thumbnail = 'https://i.ytimg.com/vi/NIqqE7fdOPU/hq720.jpg'
  await page.route(thumbnail, route => route.fulfill({
    contentType: 'image/jpeg',
    path: new URL('../../fixtures/images/opentubex-playlist.jpg', import.meta.url).pathname
  }))
  await writeFile(response, JSON.stringify({
    entries: [{
      id: 'PLWgYtX0fBKnQ',
      ie_key: 'YoutubeTab',
      title: 'Instalar desde cero OpenTubeX | Guía de actualización automática para no perder las nuevas funciones de este año',
      channel: 'Vartrot Gassky',
      channel_id: 'UCiet5KCxObauWjx3-xjlJ4A',
      thumbnails: [{ url: thumbnail }]
    }]
  }))
  await writeFile(playlistResponse, JSON.stringify({ playlist_count: 10, entries: [{ id: 'NIqqE7fdOPU' }] }))
  await searchForAgeGate(page)
  await page.getByRole('button', { name: 'Try with configured cookies' }).click()
  const card = page.locator('.ft-list-item', { hasText: 'Instalar desde cero OpenTubeX' })
  await expect(card).toBeVisible()
  await expect(card.locator('.videoCountContainer .inner')).toHaveText('10')
  const image = card.locator('.thumbnailImage')
  await expect(image).toHaveAttribute('src', thumbnail)
  await expect.poll(() => image.evaluate(image => image.complete && image.naturalWidth > 0)).toBe(true)
  const args = JSON.parse(await readFile(log, 'utf8'))
  expect(args.at(-1)).toBe('https://www.youtube.com/playlist?list=PLWgYtX0fBKnQ')
  expect(args[args.indexOf('--playlist-start') + 1]).toBe('1')
  expect(args[args.indexOf('--playlist-end') + 1]).toBe('1')
  expect(args[args.indexOf('--cookies') + 1]).toBe('/fixture/cookies.txt')
  await card.screenshot({ path: test.info().outputPath('corrected-playlist.png') })
  await setWindowSize(app, page, { width: 390, height: 844 })
  await expect(card.locator('.videoCountContainer .inner')).toHaveText('10')
  await expect(image).toHaveAttribute('src', thumbnail)
})

test('stalled playlist metadata is bounded and its subprocesses are stopped', async ({ app, page }) => {
  const { response } = await configureCookieSearch(app)
  const executable = path.join(app.userDataDir, 'search-fixture.cjs')
  const pidsFile = path.join(app.userDataDir, 'playlist-pids.txt')
  const source = await readFile(executable, 'utf8')
  await writeFile(executable, source
    .replace("const fs = require('node:fs')", `const fs = require('node:fs')
if (process.argv.at(-1).includes('/playlist?')) fs.appendFileSync(${JSON.stringify(pidsFile)}, process.pid + ${JSON.stringify('\n')})`)
    .replace(', 300)', ", process.argv.at(-1).includes('/playlist?') ? 60000 : 300)"))
  await writeFile(response, JSON.stringify({
    entries: Array.from({ length: 20 }, (_, index) => ({
      id: `PLstalled${index}`, ie_key: 'YoutubeTab', title: `Stalled playlist ${index}`
    }))
  }))
  await searchForAgeGate(page)
  await page.getByRole('button', { name: 'Try with configured cookies' }).click()
  const cards = page.locator('.ft-list-item', { hasText: 'Stalled playlist' })
  await expect(cards.first()).toBeVisible()
  await expect(cards.first().locator('.videoCountContainer .inner')).toHaveText('')
  await page.getByRole('button', { name: 'Fetch more results' }).scrollIntoViewIfNeeded()
  await expect(page.getByRole('heading', { name: 'Stalled playlist 19', exact: true })).toBeVisible()
  const pids = (await readFile(pidsFile, 'utf8')).trim().split('\n').map(Number)
  expect(pids).toHaveLength(2)
  await expect.poll(() => pids.filter(pid => {
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }).length).toBe(0)
})

test('shows the age gate, cookie setup hint, and cached notice at desktop and phone widths', async ({ app, page }) => {
  await searchForAgeGate(page)
  await expect(page.getByText('Configure cookies in Settings → Advanced → External software → yt-dlp cookies.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Try with configured cookies' })).toHaveCount(0)
  await page.locator(sel.searchInput).fill('different search')
  await page.locator(sel.searchInput).press('Enter')
  await expect(page).toHaveURL(/different%20search/)
  await page.locator(sel.searchInput).fill(QUERY)
  await page.locator(sel.searchInput).press('Enter')
  await expect(page.getByRole('heading', { name: 'Confirm your age' })).toBeVisible()
  await setWindowSize(app, page, { width: 390, height: 844 })
  await expect(page.getByRole('heading', { name: 'Confirm your age' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

for (const mode of ['file', 'browser']) {
  test(`retries through yt-dlp with ${mode} cookies and the original filters`, async ({ app, page }) => {
    const { log, response } = await configureCookieSearch(app, mode, 3000)
    await page.locator('.navFilterButton').click()
    await page.locator('.searchFilterGroup', { hasText: 'Prioritize' }).getByText('Popularity', { exact: true }).click()
    await page.getByRole('button', { name: 'Close', exact: true }).click()
    const requests = await searchForAgeGate(page)
    await expect(readFile(log)).rejects.toThrow()
    await expect(page.getByRole('button', { name: 'Try with configured cookies' })).toBeVisible()
    if (mode === 'file') {
      for (const theme of ['dark', 'light']) {
        await page.emulateMedia({ colorScheme: theme })
        await expect(page.locator('body')).toHaveClass(defaultThemeClass(theme))
        await captureSearchNotice(page, `age-restricted-search-${theme}.png`, 'disabled')
      }
    }
    await writeFile(response, JSON.stringify({ entries: [{ id: 'dQw4w9WgXcQ', title: 'Authenticated search result', channel: 'Creator', duration: 120 }] }))
    const retry = page.getByRole('button', { name: 'Try with configured cookies' })
    await retry.click()
    await expect(retry).toBeDisabled()
    await expect(page.locator('.searchNotice .loadingIndicator')).toBeVisible({ timeout: 1000 })
    await expect(page.getByText('Fetching results. Please wait')).toHaveCount(0)
    await expect(page.locator('.searchNotice [data-tab-loading-indicator]')).toBeVisible()
    const theme = mode === 'file' ? 'dark' : 'light'
    await page.emulateMedia({ colorScheme: theme })
    await expect(page.locator('body')).toHaveClass(defaultThemeClass(theme))
    await captureSearchNotice(page, `age-restricted-search-loading-${theme}.png`)
    await expect(page.getByText('Authenticated search result', { exact: true })).toBeVisible()
    await expect(page.locator('.searchNotice .loadingIndicator')).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Confirm your age' })).toHaveCount(0)
    const args = JSON.parse(await readFile(log, 'utf8'))
    const cookieFlag = mode === 'file' ? '--cookies' : '--cookies-from-browser'
    expect(args[args.indexOf(cookieFlag) + 1]).toBe(mode === 'file' ? '/fixture/cookies.txt' : 'firefox:/fixture/profile')
    expect(args.indexOf(cookieFlag)).toBeLessThan(args.indexOf('--'))
    const url = new URL(args.at(-1))
    expect(url.searchParams.get('search_query')).toBe(QUERY)
    expect(url.searchParams.get('sp')).toBe(decodeURIComponent(requests[0].params))
    const cache = await page.evaluate(() => window.$store.getters.getSessionSearchHistory)
    expect(cache.flatMap(entry => entry.data)).toEqual([])
  })
}

test('preserves the restriction and allows another retry when cookies return no results', async ({ app, page }) => {
  await configureCookieSearch(app)
  await searchForAgeGate(page)
  await page.getByRole('button', { name: 'Try with configured cookies' }).click()
  await expect(page.getByRole('alert')).toContainText('Search failed with the configured cookies.')
  await expect(page.getByRole('heading', { name: 'Confirm your age' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Try with configured cookies' })).toBeEnabled()
  await expect(page.locator('.searchNotice .loadingIndicator')).toHaveCount(0)
  await expect(page.getByText('Your search results have returned 0 results')).toHaveCount(0)
})

test('does not offer an authenticated retry while family-friendly search is enabled', async ({ app, page }) => {
  await configureCookieSearch(app)
  await page.evaluate(async () => {
    await window.$store.dispatch('updateShowFamilyFriendlyOnly', true)
  })
  await searchForAgeGate(page)
  await expect(page.getByRole('button', { name: 'Try with configured cookies' })).toHaveCount(0)
})

for (const pendingRetry of [true, false]) {
  test(`discards ${pendingRetry ? 'pending' : 'loaded'} cookie results when family-friendly search is enabled`, async ({ app, page }) => {
    const { log, response } = await configureCookieSearch(app)
    await searchForAgeGate(page)
    await writeFile(response, JSON.stringify({
      entries: Array.from({ length: 20 }, (_, index) => ({
        id: String(index).padStart(11, '0'), title: `Restricted result ${index}`, channel: 'Creator', duration: 120
      }))
    }))
    await page.getByRole('button', { name: 'Try with configured cookies' }).click()
    if (pendingRetry) {
      await expect.poll(() => readFile(log, 'utf8').catch(() => '')).not.toBe('')
    } else {
      await expect(page.getByRole('heading', { name: 'Restricted result 0', exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Fetch more results' })).toHaveCount(1)
    }
    await page.evaluate(async () => {
      await window.$store.dispatch('updateShowFamilyFriendlyOnly', true)
    })
    // Give the discarded cookie results time to (wrongly) reappear.
    await page.waitForTimeout(500)
    await expect(page.getByRole('heading', { name: 'Confirm your age' })).toBeVisible()
    await expect(page.getByText('Restricted result', { exact: false })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Fetch more results' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Try with configured cookies' })).toHaveCount(0)
  })
}

test('paginates authenticated results and stops at an empty final page', async ({ app, page }) => {
  const { log, response } = await configureCookieSearch(app)
  await searchForAgeGate(page)
  await writeFile(response, JSON.stringify({
    entries: Array.from({ length: 20 }, (_, index) => ({
      id: String(index).padStart(11, '0'), title: `Authenticated video ${index}`, channel: 'Creator', duration: 120
    }))
  }))
  await page.getByRole('button', { name: 'Try with configured cookies' }).click()
  await expect(page.getByRole('heading', { name: 'Authenticated video 0', exact: true })).toBeVisible()
  await writeFile(response, JSON.stringify({ entries: [] }))
  await page.getByRole('button', { name: 'Fetch more results' }).click()
  await expect(page.getByText('There are no more results for this search')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Authenticated video 19', exact: true })).toBeVisible()
  await expect(page.locator('.ft-auto-load-next-page-wrapper')).toHaveCount(0)
  const args = JSON.parse(await readFile(log, 'utf8'))
  expect(args[args.indexOf('--playlist-start') + 1]).toBe('21')
})

test('keeps loaded results and retries the same page after a pagination error', async ({ app, page }) => {
  const { log, response } = await configureCookieSearch(app)
  await searchForAgeGate(page)
  await writeFile(response, JSON.stringify({
    entries: Array.from({ length: 20 }, (_, index) => ({
      id: String(index).padStart(11, '0'), title: `Authenticated video ${index}`, channel: 'Creator', duration: 120
    }))
  }))
  await page.getByRole('button', { name: 'Try with configured cookies' }).click()
  await expect(page.getByRole('heading', { name: 'Authenticated video 0', exact: true })).toBeVisible()
  await writeFile(response, 'invalid JSON')
  await page.getByRole('button', { name: 'Fetch more results' }).click()
  await expect(page.getByRole('alert')).toContainText('Search failed with the configured cookies.')
  await expect(page.getByText('There are no more results for this search')).toHaveCount(0)
  await writeFile(response, JSON.stringify({ entries: [{ id: 'dQw4w9WgXcQ', title: 'Recovered next page', channel: 'Creator', duration: 120 }] }))
  await page.getByRole('button', { name: 'Try with configured cookies' }).click()
  await expect(page.getByText('There are no more results for this search')).toBeVisible()
  await page.getByText('There are no more results for this search').scrollIntoViewIfNeeded()
  await expect(page.getByRole('heading', { name: 'Recovered next page', exact: true })).toBeVisible()
  const args = JSON.parse(await readFile(log, 'utf8'))
  expect(args[args.indexOf('--playlist-start') + 1]).toBe('21')
})

test('ignores an authenticated retry that finishes after changing the search', async ({ app, page }) => {
  const { log, response } = await configureCookieSearch(app)
  await searchForAgeGate(page)
  await writeFile(response, JSON.stringify({ entries: [{ id: 'dQw4w9WgXcQ', title: 'Stale authenticated result' }] }))
  await page.getByRole('button', { name: 'Try with configured cookies' }).click()
  await expect.poll(() => readFile(log, 'utf8').catch(() => '')).not.toBe('')
  await page.locator(sel.searchInput).fill('new search')
  await page.locator(sel.searchInput).press('Enter')
  await expect(page).toHaveURL(/new%20search/)
  await expect(page.getByRole('heading', { name: 'Confirm your age' })).toBeVisible()
  // Give the stale retry time to (wrongly) render.
  await page.waitForTimeout(500)
  await expect(page.getByText('Stale authenticated result', { exact: true })).toHaveCount(0)
})

test('ignores an authenticated retry after navigating to an oversized search', async ({ app, page }) => {
  const { log, response } = await configureCookieSearch(app)
  await searchForAgeGate(page)
  await writeFile(response, JSON.stringify({ entries: [{ id: 'dQw4w9WgXcQ', title: 'Stale authenticated result' }] }))
  await page.getByRole('button', { name: 'Try with configured cookies' }).click()
  await expect.poll(() => readFile(log, 'utf8').catch(() => '')).not.toBe('')
  const oversizedQuery = 'x'.repeat(101)
  await page.locator(sel.searchInput).fill(oversizedQuery)
  await page.locator(sel.searchInput).press('Enter')
  await expect(page).toHaveURL(new RegExp(`/search/${oversizedQuery}(\\?|$)`))
  await expect(page.getByRole('button', { name: oversizedQuery, exact: true })).toBeVisible()
  // Give the stale retry time to (wrongly) render.
  await page.waitForTimeout(500)
  await expect(page.getByText('Stale authenticated result', { exact: true })).toHaveCount(0)
})

test('clears prior results and loading after replacing a pending search with an oversized query', async ({ app, page }) => {
  const { response } = await configureCookieSearch(app)
  await searchForAgeGate(page)
  await writeFile(response, JSON.stringify({
    entries: Array.from({ length: 20 }, (_, index) => ({
      id: String(index).padStart(11, '0'), title: `Prior result ${index}`, channel: 'Creator', duration: 120
    }))
  }))
  await page.getByRole('button', { name: 'Try with configured cookies' }).click()
  await expect(page.getByRole('heading', { name: 'Prior result 0', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Fetch more results' })).toHaveCount(1)
  let finishRequest
  let notifyRequestStarted
  const pendingResponse = new Promise(resolve => { finishRequest = resolve })
  const requestStarted = new Promise(resolve => { notifyRequestStarted = resolve })
  await page.route('https://www.youtube.com/youtubei/v1/search**', async route => {
    notifyRequestStarted()
    await pendingResponse
    await route.fulfill({ json: ageGate })
  })
  await page.locator(sel.searchInput).fill('pending local search')
  await page.locator(sel.searchInput).press('Enter')
  await requestStarted
  const oversizedQuery = 'x'.repeat(101)
  await page.locator(sel.searchInput).fill(oversizedQuery)
  await page.locator(sel.searchInput).press('Enter')
  await expect(page).toHaveURL(new RegExp(`/search/${oversizedQuery}(\\?|$)`))
  finishRequest()
  // Give the replaced request time to (wrongly) apply its response.
  await page.waitForTimeout(500)
  await expect(page.getByRole('heading', { name: 'Search results', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Confirm your age' })).toHaveCount(0)
  await expect(page.getByText('Prior result', { exact: false })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Fetch more results' })).toHaveCount(0)
})

test.describe('with a YouTube account', () => {
  const ACCESS_TOKEN = 'test-access-token'
  test.use({
    seed: {
      settings: {
        generalAutoLoadMorePaginatedItemsEnabled: false,
        baseTheme: 'system',
        youTubeAccount: {
          credentials: {
            access_token: ACCESS_TOKEN,
            refresh_token: 'test-refresh-token',
            // Far enough ahead that the sign-in is never refreshed.
            expiry_date: '2999-01-01T00:00:00.000Z',
            client: { client_id: 'test-client-id', client_secret: 'test-client-secret' }
          },
          profiles: [{ name: 'Test Channel', handle: '@testchannel', thumbnail: null, pageId: null }],
          pageId: null,
          channelId: 'UCtestchannel000000000000',
          signInId: 'test-sign-in'
        }
      }
    }
  })

  test('searches with the YouTube account only when asked, and continues its results', async ({ page }) => {
    const firstPage = JSON.parse(await readFile(new URL('../../fixtures/innertube/youtube-account/search.json', import.meta.url), 'utf8'))
    const [video] = firstPage.contents.sectionListRenderer.contents[1].shelfRenderer.content.horizontalListRenderer.items
      .filter(item => item.lockupViewModel?.contentType === 'LOCKUP_CONTENT_TYPE_MUSIC')
    const nextVideo = structuredClone(video)
    nextVideo.lockupViewModel.contentId = 'sampleVid02'
    nextVideo.lockupViewModel.metadata.lockupMetadataViewModel.title.content = 'Next sample video'
    const nextPage = {
      continuationContents: {
        sectionListContinuation: {
          contents: [{ shelfRenderer: { content: { horizontalListRenderer: { items: [nextVideo] } } } }]
        }
      }
    }
    await page.route(/https:\/\/yt3\.(?:ggpht|googleusercontent)\.com\//, route => fulfillVisualFixture(route, 'avatar'))
    await page.route('https://i.ytimg.com/**', route => fulfillVisualFixture(route, 'video-thumbnail'))
    // Observed from the start, so a request the account sends unasked fails the test
    const accountRequests = []
    page.on('request', request => {
      if (!request.url().startsWith('https://www.youtube.com/youtubei/v1/search') ||
        request.headers().authorization !== `Bearer ${ACCESS_TOKEN}`) return
      const { context, query, params, continuation } = request.postDataJSON()
      accountRequests.push({ client: context?.client?.clientName, query, params, continuation })
    })
    const requests = await searchForAgeGate(page)

    let accountResponses = 0
    await page.route('https://www.youtube.com/youtubei/v1/search**', route => {
      const request = route.request()
      if (request.headers().authorization !== `Bearer ${ACCESS_TOKEN}`) return route.fallback()
      // The first try finds nothing, like an account that YouTube hides the results from too.
      if (++accountResponses === 1) return route.fulfill({ json: {} })
      return route.fulfill({ json: request.postDataJSON().continuation ? nextPage : firstPage })
    })
    // The account takes the place of the cookie setup hint.
    await expect(page.getByText('Configure cookies in Settings', { exact: false })).toHaveCount(0)
    const retry = page.getByRole('button', { name: 'Retry with YouTube account' })
    await expect(retry).toBeVisible()
    expect(accountRequests, 'YouTube learns nothing about the search from the account until asked').toEqual([])

    await retry.click()
    await expect(page.getByRole('alert')).toContainText('Search failed with your YouTube account.')
    await expect(page.getByRole('heading', { name: 'Confirm your age' })).toBeVisible()
    await expect(retry).toBeEnabled()

    await retry.click()
    await expect(page.getByRole('heading', { name: 'Sample restricted video', exact: true })).toBeVisible()
    await expect(page.locator('.ft-list-channel')).toContainText('Sample Channel')
    await expect(page.getByRole('link', { name: 'Sample Creator' }).first()).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Sample playlist', exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Confirm your age' })).toHaveCount(0)
    await expect(page.getByRole('alert')).toHaveCount(0)
    const accountSearch = { client: 'TVHTML5', query: QUERY, params: requests[0].params, continuation: undefined }
    expect(accountRequests).toEqual([accountSearch, accountSearch])

    await page.getByRole('button', { name: 'Fetch more results' }).click()
    await expect(page.getByRole('heading', { name: 'Next sample video', exact: true })).toBeVisible()
    await expect(page.getByText('There are no more results for this search')).toBeVisible()
    expect(accountRequests.at(-1)).toEqual({ client: 'TVHTML5', query: undefined, params: undefined, continuation: 'sample-continuation' })
    const cache = await page.evaluate(() => window.$store.getters.getSessionSearchHistory)
    expect(cache.flatMap(entry => entry.data)).toEqual([])
  })
})
