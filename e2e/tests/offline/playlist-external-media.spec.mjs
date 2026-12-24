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

test.describe('playlists synced with YouTube', () => {
  // Sync removes them with everything saved in them when the sign-in ends,
  // and backups and the sync server skip them.
  test.use({
    seed: {
      history: [EPISODE],
      settings: {
        youTubeAccount: {
          credentials: {
            access_token: 'test-access-token',
            refresh_token: 'test-refresh-token',
            expiry_date: '2999-01-01T00:00:00.000Z',
            client: { client_id: 'test-client-id', client_secret: 'test-client-secret' },
          },
          profiles: [{ name: 'Test Channel', handle: '@testchannel', thumbnail: null, pageId: null }],
          pageId: null,
          channelId: 'UCtestchannel000000000000',
          signInId: 'test-sign-in',
        },
        // Without playlist sync, the synced playlist would be removed on launch.
        youTubeAccountSyncPlaylists: true,
      },
      playlists: [{
        _id: 'synced-watch-later',
        playlistName: 'Synced Watch later',
        protected: false,
        description: '',
        videos: [{ videoId: 'abcdefghijk', title: 'Saved video', author: 'Channel', authorId: 'UCaaaaaaaaaaaaaaaaaaaaaa', lengthSeconds: 60, published: 1, timeAdded: 1, playlistItemId: 'synced-video', type: 'video' }],
        youTube: { playlistId: 'WL', accountKey: 'test-sign-in\n', title: 'Watch later', signature: null },
        createdAt: 1000,
        lastUpdatedAt: 1000,
      }, {
        _id: 'listen-later',
        playlistName: 'Listen later',
        protected: false,
        description: '',
        videos: [],
        createdAt: 1000,
        lastUpdatedAt: 2000,
      }],
    },
  })

  test('do not take podcast episodes', async ({ page, attachScreenshot }) => {
    // The sync on launch fails without removing anything.
    await page.route('https://www.youtube.com/youtubei/v1/**', route => route.abort())
    await page.route('https://podcast.example.test/**', route => fulfillVisualFixture(route, 'video-thumbnail'))
    await page.evaluate(() => window.$store.dispatch('updateQuickBookmarkTargetPlaylistId', 'synced-watch-later'))
    await goTo(page, 'history')
    const card = page.locator('.ft-list-video', { hasText: EPISODE.title })
    await card.locator('.thumbnailLink').hover()
    // The bookmark shortcut saves in the synced playlist, so the episode has none.
    await expect(card.getByRole('button', { name: /^Add to playlist$/i })).toBeVisible()
    await expect(card.getByRole('button', { name: 'Add to Synced Watch later', exact: true })).toHaveCount(0)

    await card.getByRole('button', { name: /^Add to playlist$/i }).click()
    const synced = page.getByRole('option', { name: /Synced Watch later/ })
    await expect(synced).toHaveAttribute('aria-disabled', 'true')
    await expect(synced).toContainText('YouTube playlists only take YouTube videos')
    await attachScreenshot('synced playlist refuses episode')
    // The keyboard still reaches it, and saves nothing.
    await synced.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('option', { name: /Listen later/ })).toHaveAttribute('aria-disabled', 'false')
    expect(await page.evaluate(id => window.$store.dispatch('addVideo', { _id: 'synced-watch-later', videoData: { videoId: id, title: 'Episode' } }), EPISODE.videoId)).toBe(false)
    expect(await page.evaluate(() => window.$store.getters.getPlaylist('synced-watch-later').videos.map(video => video.videoId))).toEqual(['abcdefghijk'])
    await page.keyboard.press('Escape')

    // With the episode left out, the synced playlist already has the rest of the videos.
    await page.evaluate(episode => window.$store.dispatch('showAddToPlaylistPromptForManyVideos', {
      videos: [{ videoId: 'abcdefghijk', title: 'Saved video', author: 'Channel', authorId: 'UCaaaaaaaaaaaaaaaaaaaaaa', lengthSeconds: 60, published: 1, type: 'video' }, episode],
    }), { ...EPISODE, _id: undefined })
    const prompt = page.getByRole('dialog')
    await expect(prompt.locator('.ft-playlist-selector', { hasText: 'Synced Watch later' })).toHaveAttribute('aria-disabled', 'true')
    await expect(prompt.locator('.ft-playlist-selector', { hasText: 'Listen later' })).toHaveAttribute('aria-disabled', 'false')
  })
})

test.describe('grid playlists with episodes', () => {
  const video = { videoId: 'abcdefghijk', title: 'Saved video', author: 'Channel', authorId: 'UCaaaaaaaaaaaaaaaaaaaaaa', lengthSeconds: 60, published: 1, timeAdded: 1, playlistItemId: 'item-video', type: 'video' }
  test.use({
    seed: {
      history: [EPISODE],
      settings: { userPlaylistSortOrder: 'custom', playlistViewType: 'grid' },
      playlists: [{
        _id: 'mixed',
        playlistName: 'Mixed',
        protected: false,
        description: '',
        videos: [video, { ...EPISODE, _id: undefined, timeAdded: 2, playlistItemId: 'item-episode' }],
        createdAt: 1000,
        lastUpdatedAt: 1000,
      }],
    },
  })

  test('reorder episodes with their grab bar', async ({ page }) => {
    await page.route('https://podcast.example.test/**', route => fulfillVisualFixture(route, 'video-thumbnail'))
    await goTo(page, 'userplaylists')
    await page.getByText('Mixed', { exact: true }).click()
    const entry = page.locator('.playlistItemsCard [data-playlist-drag-item]', { hasText: EPISODE.title })
    const handle = entry.getByRole('button', { name: 'Drag or use the arrow keys to reorder' })
    await handle.focus()
    await page.keyboard.press('Home')
    await expect.poll(() => page.evaluate(() => window.$store.getters.getPlaylist('mixed').videos.map(video => video.playlistItemId))).toEqual(['item-episode', 'item-video'])
    await expect(handle).toBeFocused()
  })
})
