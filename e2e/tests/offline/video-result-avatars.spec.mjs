import { test, expect, sel } from '../../helpers/app.mjs'
import { expectImagesLoaded, fulfillVisualFixture } from '../../helpers/visual-fixtures.mjs'

const CHANNEL_ID = 'UCaaaaaaaaaaaaaaaaaaaaaa'

test.describe('Invidious search video avatars', () => {
  const instanceUrl = 'https://invidious.test'
  const avatarUrl = `${instanceUrl}/ggpht/channel-avatar`
  test.use({
    seed: {
      settings: {
        backendPreference: 'invidious',
        defaultInvidiousInstance: instanceUrl,
        generalAutoLoadMorePaginatedItemsEnabled: false,
        listType: 'list'
      }
    }
  })

  test('loads shared avatars for search results with one channel request', async ({ page }) => {
    let channelRequests = 0

    await page.route(`${instanceUrl}/api/v1/search/**`, route => route.fulfill({
      json: [
        invidiousVideo('avatar-search-1', 'First avatar search result'),
        invidiousVideo('avatar-search-2', 'Second avatar search result'),
        invidiousPlaylist()
      ]
    }))
    await page.route(`${instanceUrl}/api/v1/channels/${CHANNEL_ID}?**`, route => {
      channelRequests++
      return route.fulfill({
        json: {
          author: 'Channel A',
          authorThumbnails: [{ url: avatarUrl }],
          tabs: []
        }
      })
    })
    await page.route(avatarUrl, route => fulfillVisualFixture(route, 'avatar'))
    await page.route(`${instanceUrl}/vi/**`, route => fulfillVisualFixture(route, 'video-thumbnail'))
    await page.route('https://i.ytimg.com/**', route => fulfillVisualFixture(route, 'video-thumbnail'))

    await page.locator(sel.searchInput).fill('avatar results')
    await page.locator(sel.searchInput).press('Enter')

    const avatars = page.locator('.ft-list-video .channelAvatarImage')
    await expect(avatars).toHaveCount(3)
    await expect(avatars.first()).toHaveAttribute('src', avatarUrl)
    await expect.poll(() => avatars.evaluateAll(images => {
      return images.every(image => image.complete && image.naturalWidth === 48)
    })).toBe(true)
    await expectImagesLoaded(page.locator('.ft-list-video .thumbnailImage'))
    await expect(page.locator('.ft-list-video').filter({
      has: page.getByRole('heading', { name: 'Avatar search playlist' })
    }).locator('.channelAvatarImage')).toHaveAttribute('src', avatarUrl)
    expect(channelRequests).toBe(1)
  })
})

function invidiousVideo(videoId, title) {
  return {
    type: 'video',
    title,
    videoId,
    author: 'Channel A',
    authorId: CHANNEL_ID,
    authorUrl: `/channel/${CHANNEL_ID}`,
    authorVerified: false,
    videoThumbnails: [],
    description: '',
    descriptionHtml: '',
    viewCount: 1,
    published: Math.floor(Date.now() / 1000),
    publishedText: 'now',
    lengthSeconds: 60,
    liveNow: false,
    premium: false,
    isUpcoming: false
  }
}

function invidiousPlaylist() {
  return {
    type: 'playlist',
    title: 'Avatar search playlist',
    playlistId: 'PL-avatar-search',
    playlistThumbnail: 'https://i.ytimg.com/vi/avatar-search-1/hqdefault.jpg',
    author: 'Channel A',
    authorId: CHANNEL_ID,
    authorUrl: `/channel/${CHANNEL_ID}`,
    authorVerified: false,
    videoCount: 2,
    videos: []
  }
}
