import { test, expect, goTo, openPlaylistMenuItem } from '../../helpers/app.mjs'

test.use({
  seed: {
    settings: {
      currentLocale: 'en-US',
      backendPreference: 'invidious',
      backendFallback: false,
      defaultInvidiousInstance: 'https://invidious.test',
      generalAutoLoadMorePaginatedItemsEnabled: false,
    },
  },
})

function video(index, videoId = `fork-${String(index).padStart(6, '0')}`) {
  return { type: 'video', title: `Fork video ${index}`, videoId, author: 'Source channel', authorId: 'UCsource', authorUrl: '/channel/UCsource', videoThumbnails: [], index, lengthSeconds: 60 }
}

function response(videos, videoCount = 102) {
  return {
    title: 'Source playlist',
    description: 'Source description',
    playlistId: 'fork-source',
    author: 'Source channel',
    authorId: 'UCsource',
    authorThumbnails: [],
    videoCount,
    viewCount: 1,
    updated: 1_700_000_000,
    videos,
  }
}

async function openPlaylist(page, route = '/playlist/fork-source') {
  const tab = await page.evaluate(route => window.ftElectron.tabs.create({ route, makeActive: false }), route)
  await page.locator(`.tab[data-tab-id="${tab.id}"]`).click()
  await expect(page.locator('.playlistTitle:visible')).toBeVisible()
}

async function getCopy(page) {
  return page.evaluate(() => {
    const store = window.$store
    return store.getters.getAllPlaylists.find(playlist => playlist.playlistName === 'My copy')
  })
}

test('forks a complete saved playlist and refreshes its editable local snapshot after restart', async ({ app, page }) => {
  let upstream = Array.from({ length: 102 }, (_, index) => video(index))
  // The source intentionally repeats a video at a different playlist position.
  upstream[101] = video(101, upstream[0].videoId)
  let failRefresh = false
  const requestedPages = []
  const mock = page => page.route(/\/api\/v1\/playlists\/fork-source\?/, route => {
    const pageNumber = Number(new URL(route.request().url()).searchParams.get('page') || 1)
    requestedPages.push(pageNumber)
    if (failRefresh && pageNumber === 2) return route.fulfill({ status: 500, json: { error: 'Refresh failed' } })
    return route.fulfill({ json: response(upstream.slice((pageNumber - 1) * 100, pageNumber * 100), upstream.length) })
  })
  await mock(page)
  await openPlaylist(page)
  await page.getByTitle('Save Playlist', { exact: true }).click()
  await goTo(page, 'userplaylists')
  await page.getByRole('link', { name: 'Source playlist', exact: true }).click()
  await expect(page.getByText('Fork video 101', { exact: true })).toHaveCount(0)

  await (await openPlaylistMenuItem(page, 'Copy Playlist')).click()
  const addDialog = page.getByRole('dialog').filter({ hasText: 'Select a playlist to add your 102 videos to' })
  await expect(addDialog).toBeVisible()
  await addDialog.getByRole('button', { name: 'Create New Playlist', exact: true }).click()
  const createDialog = page.getByRole('dialog').filter({ has: page.locator('.playlistNameInput') })
  await createDialog.locator('.playlistNameInput input').fill('My copy')
  await createDialog.getByRole('button', { name: 'Create', exact: true }).click()
  await addDialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(async () => (await getCopy(page))?.videos.length).toBe(102)
  let copy = await getCopy(page)
  expect(copy.sourcePlaylistId).toBe('fork-source')
  expect(copy.description).toBe('Source description')
  expect(copy.videos.map(video => video.videoId)).toEqual(upstream.map(video => video.videoId))
  expect(new Set(copy.videos.map(video => video.playlistItemId)).size).toBe(102)
  expect(requestedPages).toContain(2)

  await openPlaylist(page, `/playlist/${copy._id}?playlistType=user`)
  await page.getByTitle('Edit Playlist Info', { exact: true }).click()
  await page.getByRole('button', { name: 'Save Changes' }).click()
  await expect(page.getByRole('link', { name: 'Source playlist', exact: true })).toBeVisible()
  // Exercise the normal local editing actions, preserving a custom order and an added video.
  await page.evaluate(async id => {
    const store = window.$store
    const playlist = store.getters.getPlaylist(id)
    await store.dispatch('removeVideo', { _id: id, playlistItemId: playlist.videos[101].playlistItemId })
    await store.dispatch('updatePlaylist', { _id: id, videos: [...store.getters.getPlaylist(id).videos].reverse() })
    await store.dispatch('addVideo', { _id: id, videoData: { videoId: 'local-added', title: 'Local addition', lengthSeconds: 60 } })
  }, copy._id)
  copy = await getCopy(page)
  const editedIds = copy.videos.map(video => video.videoId)
  upstream = [video(102), ...upstream.slice(2), video(103, video(102).videoId)]
    .map((entry, index) => ({ ...entry, index }))

  ;({ page } = await app.relaunch())
  await mock(page)
  await openPlaylist(page, `/playlist/${copy._id}?playlistType=user`)
  failRefresh = true
  await (await openPlaylistMenuItem(page, 'Add missing videos from source playlist')).click()
  await expect(page.getByText('This playlist could not be loaded.', { exact: true })).toBeVisible()
  expect((await getCopy(page)).videos.map(video => video.videoId)).toEqual(editedIds)
  failRefresh = false
  await (await openPlaylistMenuItem(page, 'Add missing videos from source playlist')).click()
  await expect.poll(async () => (await getCopy(page)).videos.map(video => video.videoId))
    .toEqual([...editedIds, video(102).videoId])
  await (await openPlaylistMenuItem(page, 'Add missing videos from source playlist')).click()
  await expect(await openPlaylistMenuItem(page, 'Add missing videos from source playlist')).toBeEnabled()
  await page.keyboard.press('Escape')
  expect((await getCopy(page)).videos.map(video => video.videoId)).toEqual([...editedIds, video(102).videoId])
  await page.screenshot({ path: test.info().outputPath('playlist-copy-desktop.png') })
  await page.setViewportSize({ width: 375, height: 812 })
  await expect(page.getByRole('link', { name: 'Source playlist', exact: true })).toBeVisible()
  await expect(await openPlaylistMenuItem(page, 'Add missing videos from source playlist')).toBeInViewport()
  await page.keyboard.press('Escape')
  await page.screenshot({ path: test.info().outputPath('playlist-copy-mobile.png') })
})

test('the More menu of a remote playlist has no separator after its only group', async ({ page }) => {
  await page.route(/\/api\/v1\/playlists\/fork-source\?/, route => route.fulfill({ json: response([video(0)], 1) }))
  await openPlaylist(page)
  await expect(await openPlaylistMenuItem(page, 'Copy Playlist')).toBeVisible()
  const menu = page.getByRole('menu')
  await expect(menu.getByRole('menuitem')).toHaveCount(1)
  await expect(menu.getByRole('separator')).toHaveCount(0)
})

test('a failed copy leaves no partial prompt and can be retried', async ({ page }) => {
  let fail = true
  await page.route(/\/api\/v1\/playlists\/fork-source\?/, route => {
    const pageNumber = new URL(route.request().url()).searchParams.get('page')
    if (pageNumber && fail) return route.fulfill({ status: 500, json: { error: 'Continuation failed' } })
    return route.fulfill({ json: response(pageNumber ? [video(100), video(101)] : Array.from({ length: 100 }, (_, index) => video(index))) })
  })
  await openPlaylist(page)
  await (await openPlaylistMenuItem(page, 'Copy Playlist')).click()
  await expect(page.getByText('This playlist could not be loaded.', { exact: true })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await getCopy(page)).toBeUndefined()

  fail = false
  await (await openPlaylistMenuItem(page, 'Copy Playlist')).click()
  await expect(page.getByRole('dialog')).toContainText('Select a playlist to add your 102 videos to')
})

async function holdContinuation(page) {
  let release
  const continuation = new Promise(resolve => { release = resolve })
  let started
  const continuationStarted = new Promise(resolve => { started = resolve })
  let continuationRequests = 0
  await page.route(/\/api\/v1\/playlists\/fork-source\?/, async route => {
    if (new URL(route.request().url()).searchParams.has('page')) {
      continuationRequests++
      started()
      await continuation
      await route.fulfill({ json: response([video(100), video(101)]) }).catch(() => {})
    } else {
      await route.fulfill({ json: response(Array.from({ length: 100 }, (_, index) => video(index))) })
    }
  })
  return { release, continuationStarted, continuationRequests: () => continuationRequests }
}

test('the copy dialog opens while the playlist loads and the copy finishes after leaving the page', async ({ page }) => {
  const { release, continuationStarted } = await holdContinuation(page)
  await openPlaylist(page)
  await (await openPlaylistMenuItem(page, 'Copy Playlist')).click()
  await continuationStarted
  const addDialog = page.getByRole('dialog').filter({ hasText: 'Select a playlist to add your 102 videos to' })
  await expect(addDialog).toBeVisible()
  await expect(addDialog).toContainText('Fork video 0')
  const progressToast = page.getByTestId('progress-toast')
  await expect(progressToast).toContainText('Loading videos from Source playlist')
  await expect(progressToast.locator('.progress-indicator')).toHaveAttribute('data-progress', /^98\.0\d*$/)

  await addDialog.getByRole('button', { name: 'Create New Playlist', exact: true }).click()
  const createDialog = page.getByRole('dialog').filter({ has: page.locator('.playlistNameInput') })
  await createDialog.locator('.playlistNameInput input').fill('My copy')
  await createDialog.getByRole('button', { name: 'Create', exact: true }).click()
  await addDialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect((await getCopy(page)).videos).toEqual([])

  await goTo(page, 'userplaylists')
  release()
  await expect.poll(async () => (await getCopy(page))?.videos.map(video => video.videoId))
    .toEqual(Array.from({ length: 102 }, (_, index) => video(index).videoId))
  await expect(progressToast).toHaveCount(0)
  await expect(page.locator('.toast').filter({ hasText: 'Video(s) added to 1 playlist' })).toBeVisible()
})

test('the copy dialog shows the loaded videos once they arrive', async ({ page }) => {
  const { release, continuationStarted } = await holdContinuation(page)
  await page.evaluate(videos => window.$store.dispatch('addPlaylist', { playlistName: 'Full copy', protected: false, description: '', videos }),
    Array.from({ length: 102 }, (_, index) => ({ videoId: video(index).videoId, title: `Fork video ${index}`, lengthSeconds: 60 })))
  await openPlaylist(page)
  await (await openPlaylistMenuItem(page, 'Copy Playlist')).click()
  await continuationStarted
  const addDialog = page.getByRole('dialog')
  await expect(addDialog).toContainText('and 99 more videos')
  // A playlist chosen while the videos load is deselected once it turns out to contain all of them
  await addDialog.getByText('Full copy', { exact: true }).click()
  await expect(addDialog).toContainText('1 Selected')
  release()
  await expect(page.getByTestId('progress-toast')).toHaveCount(0)
  await expect(addDialog).toContainText('Select a playlist to add your 102 videos to')
  await expect(addDialog).toContainText('and 99 more videos')
  await expect(addDialog).toContainText('0 Selected')
  await expect(addDialog.locator('.playlist-selector-container.disabled')).toContainText('Full copy')
})

test('closing the copy dialog while the playlist loads cancels the loading', async ({ page }) => {
  const { release, continuationStarted, continuationRequests } = await holdContinuation(page)
  await openPlaylist(page)
  await (await openPlaylistMenuItem(page, 'Copy Playlist')).click()
  await continuationStarted
  await expect(page.getByTestId('progress-toast')).toBeVisible()
  // Cancelling also stops the request for the next page
  const cancelled = page.waitForEvent('requestfailed', request => request.url().includes('/playlists/fork-source?') && request.url().includes('page=2'))
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByTestId('progress-toast')).toHaveCount(0)
  await cancelled
  release()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(continuationRequests()).toBe(1)
  await expect(page.locator('.toast').filter({ hasText: 'This playlist could not be loaded.' })).toHaveCount(0)
})

test('adds every page of a remote playlist to the queue in order', async ({ page }) => {
  const upstream = Array.from({ length: 102 }, (_, index) => video(index))
  await page.route(/\/api\/v1\/playlists\/fork-source\?/, route => {
    const pageNumber = Number(new URL(route.request().url()).searchParams.get('page') || 1)
    return route.fulfill({ json: response(upstream.slice((pageNumber - 1) * 100, pageNumber * 100), upstream.length) })
  })
  await openPlaylist(page)
  await page.getByTitle('Add Playlist to Queue', { exact: true }).click()
  await expect(page.getByText('Playlist added to queue', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => window.$store.getters.getWatchQueue.map(item => item.videoId)))
    .toEqual(upstream.map(video => video.videoId))
})

test('a copy adds new videos of its source on its own, and leaves out the ones removed from it', async ({ page }) => {
  let upstream = [video(0), video(1)]
  await page.route(/\/api\/v1\/playlists\/fork-source\?/, route => route.fulfill({ json: response(upstream, upstream.length) }))
  const videoIds = async () => (await getCopy(page)).videos.map(entry => entry.videoId)

  await openPlaylist(page)
  await (await openPlaylistMenuItem(page, 'Copy Playlist')).click()
  const addDialog = page.getByRole('dialog').filter({ hasText: 'Select a playlist to add your 2 videos to' })
  await addDialog.getByRole('button', { name: 'Create New Playlist', exact: true }).click()
  const createDialog = page.getByRole('dialog').filter({ has: page.locator('.playlistNameInput') })
  await createDialog.locator('.playlistNameInput input').fill('My copy')
  await createDialog.getByText('Add new videos from the source playlist automatically').click()
  await createDialog.getByRole('button', { name: 'Create', exact: true }).click()
  await addDialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(videoIds).toEqual([video(0).videoId, video(1).videoId])

  // Opening the copy checks its source.
  upstream = [...upstream, video(2)]
  const copy = await getCopy(page)
  await openPlaylist(page, `/playlist/${copy._id}?playlistType=user`)
  await expect(page.getByText('Fork video 2', { exact: true })).toBeVisible()
  expect(await videoIds()).toEqual([0, 1, 2].map(index => video(index).videoId))
  await expect.poll(async () => (await getCopy(page)).sourceRead?.videoIds.length).toBe(3)

  // The hourly check, which is due as soon as its deadline has passed, adds only
  // what is new. A video that left the source stays.
  await page.evaluate(async id => {
    const store = window.$store
    const removed = store.getters.getPlaylist(id).videos[1]
    await store.dispatch('removeVideo', { _id: id, playlistItemId: removed.playlistItemId, videoId: removed.videoId })
    // As in a window that the last check of another one hasn't reached yet
    store.commit('upsertPlaylistToList', { _id: id, sourceRead: { ...store.getters.getPlaylist(id).sourceRead, videoIds: [] } })
  }, copy._id)
  upstream = [video(3), video(1), video(2)]
  await page.evaluate(() => {
    localStorage.setItem('playlistSourcesNextCheck', '1')
    window.dispatchEvent(new StorageEvent('storage', { key: 'playlistSourcesNextCheck' }))
  })
  await expect.poll(videoIds).toEqual([0, 2, 3].map(index => video(index).videoId))
})
