import { test, expect, goTo, setPlayerFullscreen, setWindowSize } from '../../helpers/app.mjs'
import { clickFullscreenAction, waitForPlayback } from '../../helpers/player.mjs'
import { mockPlayableWatchPage, watchViewHandle } from '../../helpers/watch.mjs'

const VIDEO_COUNT = 1000
const PLAYABLE_VIDEO_ID = 'jNQXAC9IVRw'
const now = Date.now()

test.describe.configure({ timeout: 120_000 })

const settings = {
  animationSpeed: 0,
  playlistViewType: 'list',
  videoPlaybackEngine: 'built-in',
  ytDlpPlaybackEngineDefaultMigration: true,
}
const playlist = {
  _id: 'long',
  playlistName: 'Long playlist',
  protected: false,
  description: '',
  createdAt: now,
  lastUpdatedAt: now,
  // Newest first, so the first video is the first row in both sort orders
  videos: Array.from({ length: VIDEO_COUNT }, (_, index) => ({
    videoId: index === 0 ? PLAYABLE_VIDEO_ID : `longlist${String(index).padStart(3, '0')}`,
    title: index % 3 === 0
      ? `Long playlist video ${index + 1} with a title that wraps onto several lines in the narrow sidebar`
      : `Long playlist video ${index + 1}`,
    author: 'Playlist channel',
    authorId: 'UCplaylistchannel',
    lengthSeconds: 60,
    timeAdded: now - index * 1000,
    playlistItemId: `long-item-${index}`,
    type: 'video',
  })),
}

const rowOf = (scroller, index) => scroller.locator(`.playlistItem[data-playlist-item-id="long-item-${index}"]`)

async function openLongPlaylist(app, page, uiScale) {
  await setWindowSize(app, page, { width: 1500, height: 1000 }, uiScale)
  await mockPlayableWatchPage(app, page)
  await goTo(page, 'userplaylists')
  await page.getByText('Long playlist', { exact: true }).click()
  await page.getByText(playlist.videos[0].title, { exact: true }).click()
  await (await waitForPlayback(page)).evaluate(video => video.pause())
  const scroller = page.locator('.watchVideoPlaylist .playlistItemsWrapper').filter({ visible: true })
  await expect(rowOf(scroller, 0).locator('.ft-list-video')).toBeVisible()
  return scroller
}

/** The list shows the row, also while the page has the list below the player and out of the window. */
async function expectRowInList(scroller, index) {
  await expect.poll(() => rowOf(scroller, index).evaluate(row => {
    const list = row.parentElement.getBoundingClientRect()
    const { top, bottom } = row.getBoundingClientRect()
    return bottom > list.top && top < list.bottom
  })).toBe(true)
}

/** Rows fill the list's viewport, and only the ones around it are in the page. */
async function expectFilledViewport(scroller) {
  await expect.poll(() => scroller.evaluate(element => {
    const { top, bottom } = element.getBoundingClientRect()
    const rows = [...element.querySelectorAll(':scope > .playlistItem')]
    const visible = rows.map(row => ({ row, bounds: row.getBoundingClientRect() }))
      .filter(({ bounds }) => bounds.bottom > top && bounds.top < bottom)
    return {
      startsAtTop: visible.length > 0 && visible[0].bounds.top <= top + 3,
      // The last row keeps a margin below it
      reachesBottom: visible.length > 0 && visible.at(-1).bounds.bottom >= bottom - 20,
      mounted: visible.every(({ row }) => row.querySelector('.ft-list-video') !== null),
      windowed: rows.length < 500,
    }
  })).toEqual({ startsAtTop: true, reachesBottom: true, mounted: true, windowed: true })
}

test.describe('sorted by date', () => {
  test.use({ seed: { settings, playlists: [playlist] } })

  test('a long playlist shows rows wherever it is scrolled to', { tag: '@scale' }, async ({ app, page }) => {
    const scroller = await openLongPlaylist(app, page)
    const panel = page.locator('.watchVideoPlaylist')
    await expectFilledViewport(scroller)

    // Dragging the scrollbar jumps past the rendered rows
    await expect.poll(() => scroller.evaluate(element => {
      element.scrollTop = element.scrollHeight
      return element.scrollTop + element.clientHeight >= element.scrollHeight - 1 &&
        element.querySelector('[data-playlist-item-id="long-item-999"] .ft-list-video') !== null
    })).toBe(true)
    await expectFilledViewport(scroller)

    // Scrolling on in steps renders rows ahead and leaves the ones behind, also
    // the focused one, which a click on a video leaves behind
    await scroller.evaluate(element => { element.scrollTop = 0 })
    await rowOf(scroller, 0).locator('a[href]').first().focus()
    await scroller.evaluate(async element => {
      for (let step = 0; step < 60; step++) {
        element.scrollBy(0, element.clientHeight * 2)
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      }
    })
    await expectFilledViewport(scroller)
    await expect(rowOf(scroller, 0)).toHaveCount(0)

    // The progress bar shows the video it was clicked on
    const progressBar = panel.locator('.playlistProgressBar')
    const { width } = await progressBar.boundingBox()
    await progressBar.click({ position: { x: width * 0.3, y: 1 } })
    await expectFilledViewport(scroller)

    // A distant current video still offers the way back, and the next one is followed
    await panel.getByRole('button', { name: 'Jump to Current Video' }).click()
    await expectRowInList(scroller, 0)
    await expectFilledViewport(scroller)
    const watch = await watchViewHandle(page)
    await watch.evaluate(view => view.tabRouter.push({
      path: '/watch/longlist700',
      query: { playlistId: 'long', playlistType: 'user', playlistItemId: 'long-item-700' },
    }))
    await expect(panel.locator('.playlistIndex label')).toHaveText(`701 / ${VIDEO_COUNT}`)
    await expectRowInList(scroller, 700)
    await expectFilledViewport(scroller)
  })
})

test.describe('in the fullscreen dock', () => {
  test.use({ seed: { settings, playlists: [playlist] } })

  test('a long playlist shows rows once a second panel makes the whole dock scroll', async ({ app, page }) => {
    await openLongPlaylist(app, page)
    await setPlayerFullscreen(page, true)
    const player = page.locator('.ftVideoPlayer').first()
    await clickFullscreenAction(player, '.fullscreenPlaylistToggle')
    const scroller = player.locator('.playlistItemsWrapper')
    await expect(rowOf(scroller, 0)).toBeInViewport()
    await scroller.evaluate(element => { element.scrollTop = element.scrollHeight / 2 })
    await expectFilledViewport(scroller)
    const firstVisibleRow = () => scroller.evaluate(element => {
      const { top } = element.getBoundingClientRect()
      return [...element.querySelectorAll(':scope > .playlistItem')]
        .find(row => row.getBoundingClientRect().bottom > top + 1)?.dataset.playlistItemId
    })
    const row = await firstVisibleRow()

    // The dock starts at its top, far from the rows that the list showed
    await clickFullscreenAction(player, '.fullscreenCommentsToggle')
    await expect(scroller).toHaveCSS('overflow-y', 'visible')
    await expect(rowOf(scroller, 0).locator('.ft-list-video')).toBeInViewport()

    await clickFullscreenAction(player, '.fullscreenCommentsToggle')
    await expect(scroller).not.toHaveCSS('overflow-y', 'visible')
    await expectFilledViewport(scroller)
    expect(await firstVisibleRow()).toBe(row)
  })
})

test.describe('in a custom order', () => {
  test.use({ seed: { settings: { ...settings, userPlaylistSortOrder: 'custom' }, playlists: [playlist] } })

  test('a row moved to the other end of a long playlist keeps the focus', async ({ app, page }) => {
    const scroller = await openLongPlaylist(app, page)
    const handle = rowOf(scroller, 1).locator('.videoIndexArea')
    await handle.focus()
    await page.keyboard.press('End')
    await expect(handle).toBeFocused()
    await expect(rowOf(scroller, 1)).toBeInViewport()
    await expect.poll(() => page.evaluate(() => window.$store.getters.getPlaylist('long').videos.at(-1).playlistItemId)).toBe('long-item-1')
    await page.keyboard.press('Home')
    await expect(handle).toBeFocused()
    await expect(rowOf(scroller, 1)).toBeInViewport()
    await expect.poll(() => page.evaluate(() => window.$store.getters.getPlaylist('long').videos[0].playlistItemId)).toBe('long-item-1')
  })

  test('a dragged row passes the rows that were rendered when the drag started', { tag: '@scale' }, async ({ app, page, uiScale }) => {
    // Keep the playlist beside the video at every UI scale, so its rows are in the window.
    const scroller = await openLongPlaylist(app, page, uiScale)
    const firstRow = () => scroller.evaluate(element => Number(element.dataset.firstRow))
    await scroller.evaluate(element => { element.scrollTop = element.scrollHeight })
    await expect.poll(firstRow).toBeGreaterThan(0)
    // Just far enough from the first rendered row that no more of them render yet
    await scroller.evaluate(element => { element.scrollTop = element.querySelector('.playlistItem').offsetTop + 1800 })
    // The rows in view grow as they mount, which moves the handles
    await expect.poll(() => scroller.evaluate(element => {
      const { top, bottom } = element.getBoundingClientRect()
      return [...element.querySelectorAll('.playlistItem')].every(row => {
        const bounds = row.getBoundingClientRect()
        return bounds.bottom <= top || bounds.top >= bottom || row.querySelector('.ft-list-video') !== null
      })
    })).toBe(true)
    const renderedStart = await firstRow()
    expect(renderedStart).toBeGreaterThan(0)

    const { left, top, id } = await scroller.evaluate(element => {
      const { top, height } = element.getBoundingClientRect()
      const row = [...element.querySelectorAll('.playlistItem')].find(row => row.getBoundingClientRect().top > top + height / 2)
      const handle = row.querySelector('.videoIndexArea').getBoundingClientRect()
      return { left: handle.left + handle.width / 2, top: handle.top + handle.height / 2, id: row.dataset.playlistItemId }
    })
    await page.mouse.move(left, top)
    await page.mouse.down()
    await page.mouse.move(left, (await scroller.boundingBox()).y, { steps: 8 })
    await expect.poll(() => scroller.evaluate(element => {
      const { top } = element.getBoundingClientRect()
      const row = [...element.querySelectorAll('.playlistItem:not(.reorderDragged)')].find(row => row.getBoundingClientRect().bottom > top)
      return Number(row.dataset.playlistItemId.replace('long-item-', ''))
    }), { timeout: 45_000 }).toBeLessThan(renderedStart)
    await page.mouse.up()
    await expect(page.locator('.reorderDragged, .reorderActive')).toHaveCount(0)
    await expect.poll(() => page.evaluate(({ id, renderedStart }) => {
      const index = window.$store.getters.getPlaylist('long').videos.findIndex(video => video.playlistItemId === id)
      return index >= 0 && index <= renderedStart
    }, { id, renderedStart })).toBe(true)
  })
})
