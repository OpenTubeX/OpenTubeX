import { chooseSelectOption, test, expect, goTo, YOUTUBE_ACCOUNT, openSelect, setWindowSize } from '../../helpers/app.mjs'
import { waitForPlayback } from '../../helpers/player.mjs'
import { fulfillVisualFixture } from '../../helpers/visual-fixtures.mjs'
import { mockPlayableWatchPage } from '../../helpers/watch.mjs'
import { invidiousVideo } from '../../helpers/invidious.mjs'

const lastUpdatedAt = 1_700_000_000_000
const video = (videoId, title, index) => ({
  videoId,
  title,
  author: 'Test channel',
  authorId: 'UC-test-channel-id',
  lengthSeconds: 60,
  timeAdded: lastUpdatedAt + index,
  playlistItemId: `${videoId}-item`,
  type: 'video',
})
const videos = [video('sortorder01', 'Charlie video', 0), video('sortorder02', 'Alpha video', 1), video('sortorder03', 'Bravo video', 2)]
const customTitles = ['Charlie video', 'Alpha video', 'Bravo video']
const ascendingTitles = ['Alpha video', 'Bravo video', 'Charlie video']

test.describe.configure({ timeout: 120_000 })

test.use({
  seed: {
    settings: {
      currentLocale: 'en-US',
      animationSpeed: 0,
      userPlaylistSortOrder: 'custom',
      playlistViewType: 'list',
      videoPlaybackEngine: 'built-in',
      ytDlpPlaybackEngineDefaultMigration: true,
    },
    playlists: [
      { _id: 'sorted', playlistName: 'Sorted mix', description: '', protected: false, lastUpdatedAt, videos },
      {
        _id: 'unsorted',
        playlistName: 'Unsorted mix',
        description: '',
        protected: false,
        videos: videos.map(item => ({ ...item, playlistItemId: `${item.videoId}-other` })),
      },
      { _id: 'watchLater', playlistName: 'Watch Later', videos: [] },
    ],
  },
})

async function openPlaylist(page, name) {
  await goTo(page, 'userplaylists')
  await page.getByRole('link', { name, exact: true }).click()
  await expect(page.locator('.playlistInfo .playlistTitle')).toHaveText(name)
}

function titles(page) {
  return page.locator('.playlistItems .h3Title').filter({ visible: true })
}

test('narrow windows open search and sort from buttons beside the title', async ({ app, page }) => {
  await setWindowSize(app, page, { width: 412, height: 800 }, 100)
  await openPlaylist(page, 'Sorted mix')
  const info = page.locator('.playlistInfo')
  const search = info.getByRole('searchbox', { name: 'Search for Videos' })
  await expect(titles(page)).toHaveText(customTitles)
  await expect(search).toHaveCount(0)

  await info.getByRole('button', { name: 'Sort By' }).click()
  await page.getByRole('menuitemradio', { name: 'Title (A-Z)' }).click()
  await expect(titles(page)).toHaveText(ascendingTitles)

  await info.getByRole('button', { name: 'Search for Videos' }).click()
  await expect(search).toBeFocused()
  await search.fill('bravo')
  await expect(titles(page)).toHaveText(['Bravo video'])

  // The query survives the switch to the wide layout's field and back
  await setWindowSize(app, page, { width: 1200, height: 800 }, 100)
  await expect(page.locator('.sortSelect .select-text')).toHaveAttribute('data-value', 'video_title_ascending')
  await expect(search).toHaveValue('bravo')
  await setWindowSize(app, page, { width: 412, height: 800 }, 100)
  await expect(search).toHaveValue('bravo')

  // Closing right after typing must not let the pending query come back
  await search.fill('charlie')
  await search.press('Escape')
  await expect(search).toHaveCount(0)
  await expect(titles(page)).toHaveText(ascendingTitles)
  await expect(info.getByRole('button', { name: 'Search for Videos' })).toBeFocused()
})

test('each playlist keeps its own sort order across restarts', async ({ app, page }) => {
  await openPlaylist(page, 'Sorted mix')
  await expect(titles(page)).toHaveText(customTitles)
  await chooseSelectOption(page.locator('.sortSelect .select-text'), 'video_title_ascending')
  await expect(titles(page)).toHaveText(ascendingTitles)

  expect(await page.evaluate(() => {
    const { getters } = window.$store
    const { sortOrder, lastUpdatedAt } = getters.getPlaylist('sorted')
    return { sortOrder, lastUpdatedAt, setting: getters.getUserPlaylistSortOrder }
  })).toEqual({ sortOrder: 'video_title_ascending', lastUpdatedAt, setting: 'custom' })

  await openPlaylist(page, 'Unsorted mix')
  await expect(titles(page)).toHaveText(customTitles)
  await expect(page.locator('.sortSelect .select-text')).toHaveAttribute('data-value', 'custom')

  // A playlist deleted in another window is not recreated from its sort order.
  await page.evaluate(() => window.$store.dispatch('updatePlaylistSortOrder', { _id: 'deleted', sortOrder: 'custom' }))

  page = (await app.relaunch()).page
  expect(await page.evaluate(() => window.$store.getters.getAllPlaylists.map(playlist => playlist._id))).not.toContain('deleted')
  await openPlaylist(page, 'Sorted mix')
  await expect(page.locator('.sortSelect .select-text')).toHaveAttribute('data-value', 'video_title_ascending')
  await expect(titles(page)).toHaveText(ascendingTitles)
})

test('the watch page playlist follows the playlist sort order', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await openPlaylist(page, 'Sorted mix')
  await chooseSelectOption(page.locator('.sortSelect .select-text'), 'video_title_ascending')
  await titles(page).first().click()
  await waitForPlayback(page)

  const panelTitles = page.locator('.watchVideoPlaylist .playlistItem .h3Title')
  await expect(panelTitles).toHaveText(ascendingTitles)
  // Another tab changing the sort order re-sorts the open playlist.
  await page.evaluate(() => window.$store.dispatch('updatePlaylistSortOrder', { _id: 'sorted', sortOrder: 'video_title_descending' }))
  await expect(panelTitles).toHaveText(ascendingTitles.toReversed())
})

test('the watch page uses a sort preference saved during navigation', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await openPlaylist(page, 'Sorted mix')
  await page.evaluate(() => {
    const stop = window.$router.beforeResolve(async to => {
      if (!to.path.startsWith('/watch/')) return
      stop()
      // The playlist page has cached its old order, but the preference save
      // finishes before the watch view is mounted.
      await window.$store.dispatch('updatePlaylistSortOrder', { _id: 'sorted', sortOrder: 'video_title_ascending' })
    })
  })
  await titles(page).first().click()
  await waitForPlayback(page)

  await expect(page.locator('.watchVideoPlaylist .playlistItem .h3Title')).toHaveText(ascendingTitles)
})

test.describe('a playlist synced from YouTube', () => {
  const syncedVideos = videos.map(item => ({ ...item, youTubeSetVideoId: `set-${item.videoId}` }))
  /** @param {{ videoId: string, title: string }} item */
  const tile = item => ({
    tileRenderer: {
      contentType: 'TILE_CONTENT_TYPE_VIDEO',
      contentId: item.videoId,
      metadata: {
        tileMetadataRenderer: {
          title: { simpleText: item.title },
          lines: [{ lineRenderer: { items: [{ lineItemRenderer: { text: { simpleText: 'Test channel' } } }] } }],
        },
      },
      header: { tileHeaderRenderer: { thumbnailOverlays: [{ thumbnailOverlayTimeStatusRenderer: { text: { simpleText: '1:00' } } }] } },
      onLongPressCommand: {
        showMenuCommand: {
          menu: {
            menuRenderer: {
              items: [{
                menuServiceItemRenderer: {
                  serviceEndpoint: { playlistEditEndpoint: { actions: [{ action: 'ACTION_REMOVE_VIDEO', setVideoId: `set-${item.videoId}` }] } },
                },
              }],
            },
          },
        },
      },
    },
  })
  const surface = content => ({ contents: { tvBrowseRenderer: { content: { tvSurfaceContentRenderer: { content } } } } })
  // Bravo video was moved to the top on YouTube.
  const youTubeVideos = [videos[2], videos[0], videos[1]]
  const responses = {
    FEplaylist_aggregation: surface({
      gridRenderer: {
        items: [{
          tileRenderer: {
            contentType: 'TILE_CONTENT_TYPE_PLAYLIST',
            contentId: 'PLsortorder',
            metadata: { tileMetadataRenderer: { title: { simpleText: 'Synced mix' } } },
            header: { tileHeaderRenderer: { thumbnailOverlays: [{ thumbnailOverlayTimeStatusRenderer: { text: { simpleText: '3 videos' } } }] } },
          },
        }],
      },
    }),
    VLPLsortorder: surface({
      twoColumnRenderer: {
        leftColumn: { entityMetadataRenderer: { title: { simpleText: 'Synced mix' }, description: {} } },
        rightColumn: { playlistVideoListRenderer: { contents: youTubeVideos.map(tile) } },
      },
    }),
  }

  test.use({
    seed: {
      settings: {
        currentLocale: 'en-US',
        animationSpeed: 0,
        userPlaylistSortOrder: 'custom',
        playlistViewType: 'list',
        youTubeAccount: YOUTUBE_ACCOUNT,
        youTubeAccountSyncPlaylists: true,
      },
      playlists: [{
        _id: 'synced',
        playlistName: 'Synced mix',
        description: '',
        protected: false,
        lastUpdatedAt,
        // Sorted by date added, which YouTube switches to its manual order when a video is moved there.
        sortOrder: 'date_added_ascending',
        videos: syncedVideos,
        youTube: { playlistId: 'PLsortorder', accountKey: 'test-sign-in\n', title: 'Synced mix', signature: null },
      }],
    },
  })

  test('shows the order YouTube has, also after videos moved there', async ({ page }) => {
    await page.route('https://www.youtube.com/youtubei/v1/**', route => {
      const url = route.request().url()
      if (url.includes('/playlist/get_add_to_playlist')) {
        return route.fulfill({ json: { contents: [{ addToPlaylistRenderer: { playlists: [{ playlistAddToOptionRenderer: { playlistId: 'PLsortorder' } }] } }] } })
      }
      const response = url.includes('/browse') ? responses[route.request().postDataJSON()?.browseId] : undefined
      return response ? route.fulfill({ json: response }) : route.abort()
    })

    await goTo(page, 'userplaylists')
    // The link's name starts with the synced icon's label.
    await page.getByRole('link', { name: 'Synced mix' }).click()
    await expect(page.locator('.sortSelect .select-text')).toHaveAttribute('data-value', 'date_added_ascending')
    await expect(titles(page)).toHaveText(youTubeVideos.map(item => item.title))

    // YouTube has no title order, so that one sorts here.
    await chooseSelectOption(page.locator('.sortSelect .select-text'), 'video_title_ascending')
    await expect(titles(page)).toHaveText(ascendingTitles)
  })
})

test.describe('duration fallback on watch page', () => {
  test.use({
    seed: {
      settings: {
        currentLocale: 'en-US',
        animationSpeed: 0,
        playlistViewType: 'list',
        videoPlaybackEngine: 'built-in',
        ytDlpPlaybackEngineDefaultMigration: true,
      },
      history: [{
        _id: 'durhist0002',
        videoId: 'durhist0002',
        title: 'Medium from history',
        author: 'Test channel',
        authorId: 'UC-test-channel-id',
        lengthSeconds: 150,
        timeWatched: lastUpdatedAt,
        watchProgress: 10,
        isWatched: false,
      }],
      playlists: [{
        _id: 'duration-fallback',
        playlistName: 'Duration fallback mix',
        description: '',
        protected: false,
        lastUpdatedAt,
        sortOrder: 'video_duration_ascending',
        videos: [
          { ...video('durhist0001', 'Longest video', 0), lengthSeconds: 300 },
          { ...video('durhist0002', 'Medium from history', 1), lengthSeconds: 0 },
          { ...video('durhist0003', 'Shortest video', 2), lengthSeconds: 60 },
        ],
      }],
    },
  })

  test('orders user playlist videos by history fallback duration on both playlist and watch pages', async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    await openPlaylist(page, 'Duration fallback mix')
    const expectedOrder = ['Shortest video', 'Medium from history', 'Longest video']
    await expect(titles(page)).toHaveText(expectedOrder)

    await titles(page).first().click()
    await waitForPlayback(page)
    await expect(page.locator('.watchVideoPlaylist .playlistItem .h3Title')).toHaveText(expectedOrder)
  })
})

/** A video of an Invidious playlist response. */
const playlistVideo = (index, overrides) => ({
  type: 'video',
  author: 'Playlist channel',
  authorId: 'UCplaylistchannel',
  authorUrl: '/channel/UCplaylistchannel',
  videoThumbnails: [],
  index,
  liveNow: false,
  ...overrides,
})

test.describe('a remote YouTube playlist', () => {
  test.use({
    seed: {
      settings: {
        currentLocale: 'en-US',
        animationSpeed: 0,
        backendPreference: 'invidious',
        backendFallback: false,
        enableSearchSuggestions: false,
        defaultInvidiousInstance: 'https://invidious.test',
        generalAutoLoadMorePaginatedItemsEnabled: false,
        playlistViewType: 'list',
        videoPlaybackEngine: 'built-in',
        ytDlpPlaybackEngineDefaultMigration: true,
      },
    },
  })

  test('sorts multi-page YouTube playlists by duration and carries the order to queue and watch page', async ({ page }) => {
    await page.route('https://invidious.test/vi/**', route => fulfillVisualFixture(route, 'video-thumbnail'))
    await page.route('https://invidious.test/ggpht/**', route => fulfillVisualFixture(route, 'avatar'))
    await page.route('https://invidious.test/api/v1/videos/**', route => route.fulfill({
      json: invidiousVideo({
        title: 'Longest on page 2',
        videoId: 'remp2long00',
        genre: 'Education',
        author: 'Playlist channel',
        authorId: 'UCplaylistchannel',
        lengthSeconds: 900,
        videoThumbnails: []
      }),
    }))

    const page1Videos = Array.from({ length: 100 }, (_, index) => playlistVideo(index, {
      title: `Page 1 video ${String(index + 1).padStart(3, '0')}`,
      videoId: `remp1v${String(index).padStart(5, '0')}`,
      lengthSeconds: 120 + index,
    }))
    const page2Videos = [
      playlistVideo(100, { title: 'Shortest on page 2', videoId: 'remp2short0', lengthSeconds: 30 }),
      playlistVideo(101, { title: 'Longest on page 2', videoId: 'remp2long00', lengthSeconds: 900 }),
    ]

    const { promise: page2Released, resolve: releasePage2 } = Promise.withResolvers()
    await page.route(/\/api\/v1\/playlists\/remote-sort-test\?/, async route => {
      const pageNumber = Number(new URL(route.request().url()).searchParams.get('page') || 1)
      if (pageNumber !== 1) await page2Released
      const videosForPage = pageNumber === 1 ? page1Videos : page2Videos
      return route.fulfill({
        json: {
          type: 'playlist',
          title: 'Remote duration playlist',
          playlistId: 'remote-sort-test',
          author: 'Playlist channel',
          authorId: 'UCplaylistchannel',
          authorThumbnails: [{ url: 'https://yt3.ggpht.com/test=s76' }],
          description: 'A remote playlist with varying video durations.',
          descriptionHtml: '',
          videoCount: 102,
          viewCount: 500,
          updated: 1_700_000_000,
          videos: videosForPage,
        },
      })
    })

    const tab = await page.evaluate(() => window.ftElectron.tabs.create({ route: '/playlist/remote-sort-test', makeActive: false }))
    await page.locator(`.tab[data-tab-id="${tab.id}"]`).click()
    await expect(page.locator('.playlistInfo .playlistTitle')).toHaveText('Remote duration playlist')

    const sortSelect = page.locator('.sortSelect .select-text')
    await expect(sortSelect).toHaveAttribute('data-value', 'custom')
    const sortOptions = await openSelect(sortSelect)
    await expect(sortOptions.locator('[data-value="video_duration_ascending"]')).toHaveCount(1)
    await expect(sortOptions.locator('[data-value="video_duration_descending"]')).toHaveCount(1)
    await expect(sortOptions.locator('[data-value="date_added_descending"]')).toHaveCount(0)
    await sortSelect.press('Escape')

    // Sorting loads page 2 automatically and keeps the list as it was until then,
    // instead of sorting page 1 first and reordering again.
    await chooseSelectOption(sortSelect, 'video_duration_ascending')
    const sortLoadingStatus = page.locator('.sortLoadingStatus')
    await expect(sortLoadingStatus).toHaveAttribute('aria-valuetext', 'Loading videos to sort: 100 of 102')
    await chooseSelectOption(sortSelect, 'video_duration_descending')
    await expect(titles(page).first()).toHaveText('Page 1 video 001')
    await chooseSelectOption(sortSelect, 'video_duration_ascending')
    releasePage2()
    await expect(sortLoadingStatus).toHaveCount(0)
    await expect(titles(page).first()).toHaveText('Shortest on page 2')
    await expect(page.locator('.playlistInfo .playlistThumbnail a')).toHaveAttribute('href', /\/watch\/remp2short0\b/)
    await expect(page.locator('.playlistItems .playlistItem')).toHaveCount(102)

    await chooseSelectOption(sortSelect, 'video_duration_descending')
    await expect(titles(page).first()).toHaveText('Longest on page 2')
    await expect(page.locator('.playlistInfo .playlistThumbnail a')).toHaveAttribute('href', /\/watch\/remp2long00\b/)

    // Adding to the queue follows the active sort order.
    await page.getByTitle('Add Playlist to Queue', { exact: true }).click()
    await expect(page.getByText('Playlist added to queue', { exact: true })).toBeVisible()
    const queuedFirst = await page.evaluate(() => window.$store.getters.getWatchQueue.slice(0, 2).map(item => item.videoId))
    expect(queuedFirst).toEqual(['remp2long00', 'remp1v00099'])

    // Opening a video in a new tab carries the remote sort order via the route query.
    const visibleTabs = page.locator('.tab[data-tab-id]:visible')
    const previousTabs = await visibleTabs.count()
    await titles(page).first().click({ button: 'middle' })
    await expect(visibleTabs).toHaveCount(previousTabs + 1)
    await visibleTabs.last().click()
    const newTabWatchPlaylist = page.locator('.watchVideoPlaylist:visible')
    await expect(newTabWatchPlaylist.locator('.playlistItem')).toHaveCount(102)
    await expect(newTabWatchPlaylist.locator('.playlistItem .h3Title').first()).toHaveText('Longest on page 2')

    // Opening a video in the same tab carries the sorted order via the cache handoff.
    await page.locator(`.tab[data-tab-id="${tab.id}"]:visible`).click()
    await titles(page).first().click()
    const watchPlaylist = page.locator('.watchVideoPlaylist:visible')
    await expect(watchPlaylist.locator('.playlistItem')).toHaveCount(102)
    await expect(watchPlaylist.locator('.playlistItem .h3Title').first()).toHaveText('Longest on page 2')
  })

  test('carries the oldest first order of channel uploads to the watch page', async ({ page }) => {
    const playlistId = `UU${'u'.repeat(22)}`
    const newestFirstTitles = ['Newest upload', 'Newer upload', 'Older upload', 'Oldest upload']
    const videos = newestFirstTitles.map((title, index) => playlistVideo(index, {
      title, videoId: `uploads${String(index).padStart(4, '0')}`, lengthSeconds: 60,
    }))
    await page.route('https://invidious.test/api/v1/videos/**', route => route.fulfill({
      json: invidiousVideo({
        title: 'Oldest upload',
        videoId: 'uploads0003',
        genre: 'Education',
        author: 'Playlist channel',
        authorId: 'UCplaylistchannel',
        lengthSeconds: 60,
        videoThumbnails: []
      }),
    }))
    await page.route(new RegExp(`/api/v1/playlists/${playlistId}\\b`), route => route.fulfill({
      json: {
        type: 'playlist',
        title: 'Uploads from Playlist channel',
        playlistId,
        author: 'Playlist channel',
        authorId: 'UCplaylistchannel',
        authorThumbnails: [],
        description: '',
        descriptionHtml: '',
        videoCount: videos.length,
        viewCount: 1,
        updated: 1_700_000_000,
        videos,
      },
    }))

    const tab = await page.evaluate(route => window.ftElectron.tabs.create({ route, makeActive: false }), `/playlist/${playlistId}`)
    await page.locator(`.tab[data-tab-id="${tab.id}"]`).click()
    await expect(titles(page)).toHaveText(newestFirstTitles)
    await chooseSelectOption(page.locator('.sortSelect .select-text'), 'published_ascending')
    await expect(titles(page)).toHaveText(newestFirstTitles.toReversed())

    // The watch page sorts the handed over videos itself instead of reversing them again
    await titles(page).first().click()
    await expect(page.locator('.watchVideoPlaylist:visible .playlistItem .h3Title')).toHaveText(newestFirstTitles.toReversed())
  })
})
