import { test, expect, sel } from '../../helpers/app.mjs'
import { openMockedVideo, waitForPlayback } from '../../helpers/player.mjs'
import { mockPlayableWatchPage, watchViewHandle } from '../../helpers/watch.mjs'

// Search suggestions would need the network
test.use({ seed: { settings: { enableSearchSuggestions: false } } })

/**
 * @param {import('@playwright/test').Page} page
 * @param {string} query
 */
async function search(page, query) {
  await page.locator(sel.searchInput).fill(query)
  await page.locator(sel.searchInput).press('Enter')
  await expect(page).toHaveURL(new RegExp(`#/search/${encodeURIComponent(query)}`))
}

/**
 * @param {import('@playwright/test').Page} page
 * @param {string} videoId
 */
async function watch(page, videoId) {
  const video = await openMockedVideo(page, videoId)
  await expect.poll(() => video.evaluate(element => element.currentTime)).toBeGreaterThan(1)
  await video.evaluate(element => { element.currentTime = 10 })
}

/**
 * @param {import('@playwright/test').Page} page
 * @param {string} videoId
 * @param {string} query
 */
function savedHistory(page, videoId, query) {
  return page.evaluate(({ videoId, query }) => ({
    watched: window.$store.getters.getHistoryCacheById[videoId] != null,
    searched: window.$store.getters.getSearchHistoryEntries.some(entry => (entry.query ?? entry._id) === query)
  }), { videoId, query })
}

test('incognito tabs save no watch or search history, unlike regular tabs', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await page.keyboard.press('Control+Shift+P')
  await expect(page.locator('.tab.active .incognitoIcon')).toBeVisible()
  await search(page, 'incognito query')
  await watch(page, 'aaaaaaaaaaa')
  // Closing the tab while the video plays saves nothing either
  await page.evaluate(() => window.$store.dispatch('closeActiveTab'))
  await expect(page.locator('.tab .incognitoIcon')).toHaveCount(0)
  expect(await page.evaluate(() => window.$store.getters.getClosedTabs.length)).toBe(0)

  await page.keyboard.press('Control+T')
  await search(page, 'regular query')
  await watch(page, 'bbbbbbbbbbb')
  // Once the regular tab's history is saved, the incognito tab's would have been too
  await expect.poll(() => savedHistory(page, 'bbbbbbbbbbb', 'regular query')).toEqual({ watched: true, searched: true })
  expect(await savedHistory(page, 'aaaaaaaaaaa', 'incognito query')).toEqual({ watched: false, searched: false })
})

test.describe('with a watched video', () => {
  // Its title is known, so a link to it is saved to the search history right away
  test.use({ seed: { settings: { enableSearchSuggestions: false }, history: [{ videoId: 'jNQXAC9IVRw', title: 'Watched video', author: 'Channel', authorId: 'UCaaaaaaaaaaaaaaaaaaaaaa', timeWatched: Date.now(), watchProgress: 1, lengthSeconds: 60 }] } })

  test('a clip link from an incognito tab stays private when a regular tab shows before it resolves', async ({ app, page }) => {
    const clip = 'https://www.youtube.com/clip/UgkxIncognitoClip'
    const lookup = Promise.withResolvers()
    const answer = Promise.withResolvers()
    await page.route('**/youtubei/v1/navigation/resolve_url?**', async route => {
      lookup.resolve()
      await answer.promise
      await route.fulfill({
        json: { endpoint: { watchEndpoint: { videoId: 'jNQXAC9IVRw', params: 'kgMYCgl1bmRlZmluZWQQ1GEYoJwBIgF0KgFt' } } }
      })
    })
    const regularTab = page.locator('.tab.active')
    const regularTabId = await regularTab.getAttribute('data-tab-id')
    await page.keyboard.press('Control+Shift+P')
    await expect(page.locator('.tab.active .incognitoIcon')).toBeVisible()

    await page.locator(sel.searchInput).fill(clip)
    await page.locator(sel.searchInput).press('Shift+Enter')
    await lookup.promise
    await page.locator(`.tab[data-tab-id="${regularTabId}"]`).click()
    await expect(page.locator('.tab.active .incognitoIcon')).toHaveCount(0)
    const newWindow = app.electronApp.waitForEvent('window')
    answer.resolve()

    const clipWindow = await newWindow
    await expect(clipWindow).toHaveURL(/#\/watch\/jNQXAC9IVRw/)
    await expect(clipWindow.locator('.tab.active .incognitoIcon')).toBeVisible()
    // Once the regular tab's search is saved, the clip would have been too
    await search(page, 'regular query')
    await expect.poll(() => savedHistory(page, '', 'regular query')).toMatchObject({ searched: true })
    expect(await savedHistory(page, '', clip)).toMatchObject({ searched: false })
  })
})

test('finishing a playlist video in an incognito tab keeps it in a playlist that removes watched videos', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await page.keyboard.press('Control+Shift+P')
  await expect(page.locator('.tab.active .incognitoIcon')).toBeVisible()
  await openMockedVideo(page)
  const watchView = await watchViewHandle(page)
  await watchView.evaluate(async view => {
    await view.$store.dispatch('addPlaylist', {
      _id: 'ft-playlist--incognito-removal',
      playlistName: 'Incognito removal',
      removeWatchedVideos: true,
      videos: [
        { videoId: 'jNQXAC9IVRw', playlistItemId: 'first', title: 'First' },
        { videoId: 'dQw4w9WgXcQ', playlistItemId: 'second', title: 'Second' },
      ]
    })
    await view.$store.dispatch('updateUserPlaylistSortOrder', 'custom')
    await view.tabRouter.push({
      path: '/watch/jNQXAC9IVRw',
      query: { playlistId: 'ft-playlist--incognito-removal', playlistType: 'user', playlistItemId: 'first' }
    })
  })
  await expect.poll(() => watchView.evaluate(view => view.watchingPlaylist && !!view.$refs.watchVideoPlaylist)).toBe(true)
  const video = await waitForPlayback(page)
  await video.evaluate(element => { element.currentTime = element.duration - 1 })
  // A regular tab removes the video before the playlist moves on
  await expect(page).toHaveURL(/watch\/dQw4w9WgXcQ.*playlistItemId=second/)
  expect(await watchView.evaluate(view =>
    view.$store.getters.getPlaylist('ft-playlist--incognito-removal').videos.map(item => item.playlistItemId)))
    .toEqual(['first', 'second'])
})
