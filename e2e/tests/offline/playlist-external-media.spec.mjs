import { expect, goTo, test } from '../../helpers/app.mjs'
import { swipeAction } from '../../helpers/thumbnail-swipe.mjs'
import { expectImagesLoaded, fulfillVisualFixture } from '../../helpers/visual-fixtures.mjs'

// A podcast episode the media page played, which the history keys by its address
const EPISODE = {
  _id: 'https://podcast.example.test/episodes/42.mp3',
  videoId: 'https://podcast.example.test/episodes/42.mp3',
  title: 'Episode 42: Saved for later',
  author: 'Example Podcast',
  authorId: '',
  thumbnail: 'https://podcast.example.test/cover.jpg',
  published: Date.parse('2026-11-01T00:00:00Z'),
  description: '',
  lengthSeconds: 3600,
  watchProgress: 0,
  isWatched: false,
  timeWatched: Date.parse('2026-12-01T00:00:00Z'),
  isLive: false,
  isUpcoming: false,
  type: 'video',
}

test.use({ seed: { history: [EPISODE] } })

test.beforeEach(async ({ page }) => {
  await page.evaluate(() => window.$store.dispatch('updateQuickBookmarkTargetPlaylistId', 'watchLater'))
})

/** @param {import('@playwright/test').Page} page */
function watchLaterVideos(page) {
  return page.evaluate(() => window.$store.getters.getPlaylist('watchLater').videos.map(({ videoId, title, thumbnail, lengthSeconds, playlistItemId }) => ({ videoId, title, thumbnail, lengthSeconds, playlistItemId })))
}

test('podcast episodes save to Watch Later from their thumbnail and keep the row actions in the playlist', async ({ page, attachScreenshot }) => {
  await page.route('https://podcast.example.test/**', route => fulfillVisualFixture(route, 'video-thumbnail'))
  await goTo(page, 'history')
  const card = page.locator('.ft-list-video', { hasText: EPISODE.title })
  await card.locator('.thumbnailLink').hover()
  await card.getByRole('button', { name: 'Add to Watch Later', exact: true }).click()
  await expect.poll(() => watchLaterVideos(page)).toEqual([expect.objectContaining({ videoId: EPISODE.videoId, title: EPISODE.title, thumbnail: EPISODE.thumbnail, lengthSeconds: EPISODE.lengthSeconds })])
  await expect(card.getByRole('button', { name: 'Remove from Watch Later', exact: true })).toBeVisible()
  await card.getByRole('button', { name: /^Add to playlist$/i }).click()
  await expect(page.getByRole('option', { name: /Watch Later/ })).toHaveAttribute('aria-selected', 'true')
  await attachScreenshot('episode thumbnail quick actions')
  await page.keyboard.press('Escape')

  const [{ playlistItemId }] = await watchLaterVideos(page)
  const tab = await page.evaluate(() => window.ftElectron.tabs.create({ route: '/playlist/watchLater?playlistType=user', makeActive: false }))
  await page.locator(`.tab[data-tab-id="${tab.id}"]`).click()
  await expect(page).toHaveURL(/#\/playlist\/watchLater/)
  for (const view of ['grid', 'list']) {
    await page.evaluate(view => window.$store.dispatch('updatePlaylistViewType', view), view)
    const entry = page.locator('.playlistItemsCard .ft-list-video', { hasText: EPISODE.title })
    await expect(entry).toBeVisible()
    await expectImagesLoaded(entry.locator('img.thumbnailImage'))
    // The episode opens on the media page, which continues with the playlist.
    const href = await entry.locator('.title').getAttribute('href')
    const query = new URLSearchParams(href.slice(href.indexOf('?')))
    expect(Object.fromEntries(query)).toEqual({ url: EPISODE.videoId, playlistId: 'watchLater', playlistType: 'user', playlistItemId })
    await entry.locator('.thumbnailLink').hover()
    await expect(entry.getByRole('button', { name: /^Remove from playlist$/i })).toBeVisible()
    await attachScreenshot(`episode in Watch Later ${view}`)
  }
  const playLink = page.locator('.playlistInfo .playlistThumbnail a')
  expect(new URL(await playLink.getAttribute('href'), 'https://app.invalid').hash).toMatch(/^#\/external-media\?url=/)

  const entry = page.locator('.playlistItemsCard .ft-list-video', { hasText: EPISODE.title })
  await entry.locator('.thumbnailLink').hover()
  await entry.getByRole('button', { name: /^Remove from playlist$/i }).click()
  await expect(entry).toHaveCount(0)
  await expect.poll(() => watchLaterVideos(page), { timeout: 10_000 }).toEqual([])
})

test('swipes save podcast episodes to playlists on phones and undo the bookmark', async ({ page, attachScreenshot }) => {
  await page.route('https://podcast.example.test/**', route => fulfillVisualFixture(route, 'video-thumbnail'))
  await page.setViewportSize({ width: 375, height: 812 })
  await goTo(page, 'history')
  const session = await page.context().newCDPSession(page)
  try {
    await session.send('Emulation.setTouchEmulationEnabled', { enabled: true })
    const target = page.locator('.ft-list-video .title', { hasText: EPISODE.title })
    await page.evaluate(() => {
      window.$store.commit('setThumbnailLeftSwipeAction', 'quickBookmark')
      window.$store.commit('setThumbnailRightSwipeAction', 'disabled')
    })
    await swipeAction(page, session, target, 'Add to Watch Later', attachScreenshot)
    await expect.poll(async () => (await watchLaterVideos(page)).map(video => video.videoId)).toEqual([EPISODE.videoId])
    await swipeAction(page, session, target, 'Remove from Watch Later', attachScreenshot)
    await expect.poll(() => watchLaterVideos(page)).toEqual([])

    await page.evaluate(() => window.$store.commit('setThumbnailLeftSwipeAction', 'addToPlaylist'))
    await swipeAction(page, session, target, /^Add to playlist$/i)
    const sheet = page.getByRole('dialog', { name: 'Save to…', exact: true })
    await expect(sheet).toBeVisible()
    await sheet.getByRole('option', { name: /Favorites/ }).click()
    await expect.poll(() => page.evaluate(() => window.$store.getters.getPlaylist('favorites').videos.map(video => video.videoId))).toEqual([EPISODE.videoId])
  } finally { await session.detach() }
})
