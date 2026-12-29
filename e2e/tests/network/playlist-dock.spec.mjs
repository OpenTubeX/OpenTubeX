import { test, expect, setPlayerFullscreen } from '../../helpers/innertube.mjs'
import { waitForPlaybackOrSkip } from '../../helpers/player.mjs'

const PLAYLIST_URL = 'https://youtu.be/g4OXlrxqIx0?list=UULFSMOQeBJ2RAnuFungnQOxLg'

/** Moves the pointer over the video, which reveals the player controls. */
async function revealControls(page) {
  const box = await page.locator('.ftVideoPlayer video').boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
}

// Rows that render above the viewport move the offset to keep the visible rows in
// place, so compare the visible rows rather than the offset.
function firstVisibleRow(list) {
  return list.evaluate((element) => {
    const top = element.getBoundingClientRect().top
    const rows = [...element.querySelectorAll(':scope > .playlistItem')]
    const index = rows.findIndex(row => row.getBoundingClientRect().bottom > top)
    return { index: Number(element.dataset.firstRow) + index, offset: rows[index].getBoundingClientRect().top - top }
  })
}

// Each of those adjustments rounds the offset to a whole pixel.
async function expectSameVisibleRow(list, expected) {
  await expect.poll(async () => {
    const { index, offset } = await firstVisibleRow(list)
    return { index, offset: Math.abs(offset - expected.offset) <= 2 ? expected.offset : offset }
  }).toEqual(expected)
}

test('large fullscreen playlist dock remains responsive and preserves its state', async ({ page, innertube }) => {
  test.skip(innertube.replay, 'playlist hydration needs the real API')

  const searchInput = page.locator('.topNav .searchInput input.ft-input')
  await searchInput.fill(PLAYLIST_URL)
  await searchInput.press('Enter')
  await page.waitForURL(/#\/watch\/g4OXlrxqIx0/, { timeout: 60000 })

  const sidebar = page.locator('.playlistItemsWrapper')
  await expect(sidebar).toBeVisible({ timeout: 60000 })
  // Later pages load once the panel scrolls near its end, and long lists only
  // keep the rows around the visible ones.
  await expect.poll(() => sidebar.evaluate(element => {
    element.scrollTop = element.scrollHeight
    return Number(element.dataset.firstRow) + element.querySelectorAll(':scope > .playlistItem').length
  }), { timeout: 60000 }).toBeGreaterThan(1000)
  await expect(sidebar).toHaveAttribute('data-overlayscrollbars-viewport')
  await expect(sidebar.locator(':scope > .os-scrollbar-vertical')).toHaveCount(1)
  await expect.poll(async () => sidebar.evaluate((element) => element.scrollHeight)).toBeGreaterThan(1000)

  const video = await waitForPlaybackOrSkip(test, page)
  await video.evaluate(element => element.pause())

  // Rows that first render above the viewport keep the visible rows in place by
  // moving the offset, so scroll again until the rows above it have rendered.
  await expect.poll(async () => sidebar.evaluate(async (element) => {
    element.scrollTop = 420
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    return element.scrollTop
  })).toBe(420)

  await setPlayerFullscreen(page, true)
  const sidebarScrollTop = await sidebar.evaluate((element) => element.scrollTop)
  const playlistToggle = page.getByRole('button', { name: 'Playlist', exact: true })
  await revealControls(page)
  await playlistToggle.click()
  await expect(playlistToggle).toHaveAttribute('aria-expanded', 'true')

  const dock = page.locator('.fullscreenPlaylistTarget .playlistItemsWrapper')
  await expect(dock).toBeVisible()
  await expect(dock).toHaveAttribute('data-overlayscrollbars-viewport')
  const currentDockItem = dock.locator('.playlistItem').filter({ has: page.locator('.videoIndexIcon') })
  await expect(currentDockItem).toBeInViewport()
  const header = page.locator('.fullscreenPlaylistTarget .playlistHeader')
  const headerBounds = await header.boundingBox()
  const dockBounds = await dock.boundingBox()
  expect(dockBounds.y).toBeGreaterThanOrEqual(headerBounds.y + headerBounds.height - 1)
  const dockDimensions = await dock.evaluate((element) => ({
    clientHeight: element.clientHeight,
    scrollHeight: element.scrollHeight,
  }))
  expect(dockDimensions.scrollHeight).toBeGreaterThan(dockDimensions.clientHeight)

  // Rows above shrink as they are measured, which lowers the offset while the
  // visible rows stay, so check that later rows came into view instead.
  const centeredDockRow = await firstVisibleRow(dock)
  await dock.evaluate((element) => element.scrollBy(0, 480))
  await expect.poll(async () => (await firstVisibleRow(dock)).index).toBeGreaterThan(centeredDockRow.index)
  const dockRow = await firstVisibleRow(dock)
  await revealControls(page)
  await page.getByRole('button', { name: 'Close Playlist' }).click()
  await expect(playlistToggle).toHaveAttribute('aria-expanded', 'false')
  await revealControls(page)
  await playlistToggle.click()
  await expect(playlistToggle).toHaveAttribute('aria-expanded', 'true')
  await expect(dock).toBeVisible()
  await expectSameVisibleRow(dock, dockRow)

  await page.locator('.playerFullscreenTitleOverlay').click({ force: true })
  const metadataOverlay = page.locator('.fullscreenMetadataOverlay.open')
  const playlistOverlay = page.locator('.fullscreenPlaylistOverlay.open')
  const playlistDockHeader = playlistOverlay.locator('.playlistDockHeader')
  await expect(metadataOverlay).toBeVisible()
  const dockContent = page.locator('.fullscreenPlaylistTarget .fullscreenPlaylistContent')
  await expect(dockContent).toHaveAttribute('data-overlayscrollbars-viewport')
  await expect(dockContent.locator(':scope > .os-scrollbar-vertical')).toHaveCount(1)
  await expect(dock).toHaveAttribute('data-overlayscrollbars-viewport')
  await expect(playlistDockHeader).toHaveCSS('cursor', 'grab')
  await playlistDockHeader.hover({ position: { x: 30, y: 26 } })
  const metadataBounds = await metadataOverlay.boundingBox()
  await page.mouse.down()
  await expect(page.locator('.ftVideoPlayer')).toHaveClass(/fullscreenDockReordering/)
  await page.mouse.move(metadataBounds.x + 30, metadataBounds.y + 10, { steps: 5 })
  await page.mouse.up()
  await expect.poll(async () => {
    const [currentMetadataBounds, playlistBounds] = await Promise.all([
      metadataOverlay.boundingBox(),
      playlistOverlay.boundingBox()
    ])
    return playlistBounds.y < currentMetadataBounds.y
  }).toBe(true)

  await playlistDockHeader.hover({ position: { x: 30, y: 26 } })
  const reorderedMetadataBounds = await metadataOverlay.boundingBox()
  await page.mouse.down()
  await page.mouse.move(
    reorderedMetadataBounds.x + 30,
    reorderedMetadataBounds.y + reorderedMetadataBounds.height - 10,
    { steps: 5 }
  )
  await page.mouse.up()
  await expect.poll(async () => {
    const [currentMetadataBounds, playlistBounds] = await Promise.all([
      metadataOverlay.boundingBox(),
      playlistOverlay.boundingBox()
    ])
    return currentMetadataBounds.y < playlistBounds.y
  }).toBe(true)
  await page.getByRole('button', { name: 'Close video information' }).click()
  await expect(metadataOverlay).toHaveCount(0)

  await setPlayerFullscreen(page, false)
  await expect.poll(async () => {
    const restoredScrollTop = await sidebar.evaluate((element) => element.scrollTop)
    return Math.abs(restoredScrollTop - sidebarScrollTop)
  }).toBeLessThan(150)

  await setPlayerFullscreen(page, true)
  await expect(playlistToggle).toHaveAttribute('aria-expanded', 'true')
  await expect(dock).toBeVisible()
  await expectSameVisibleRow(dock, dockRow)
})
