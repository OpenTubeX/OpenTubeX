import { test, expect, goTo, sel, setPlayerFullscreen, setWindowSize } from '../../helpers/app.mjs'
import { clickFullscreenAction, waitForPlayback } from '../../helpers/player.mjs'
import { mockPlayableWatchPage, watchViewHandle } from '../../helpers/watch.mjs'

async function expectValidScrollRange(scroller) {
  await expect.poll(() => scroller.evaluate(element => {
    const scrollbar = element.querySelector('.os-scrollbar-vertical')
    const lastItem = [...element.querySelectorAll(':scope > .playlistItem')].at(-1)
    const viewport = element.getBoundingClientRect()
    const end = lastItem
      ? lastItem.getBoundingClientRect().bottom + (Number.parseFloat(getComputedStyle(lastItem).marginBlockEnd) || 0)
      : viewport.top
    const scrollable = element.scrollHeight > element.clientHeight
    return {
      // scrollHeight and clientHeight are rounded, while the end offset at a
      // fractional UI scale is not. Allow both roundings, in device pixels.
      offsetValid: (element.scrollTop - Math.max(0, element.scrollHeight - element.clientHeight)) * devicePixelRatio <= 2,
      contentEndValid: element.scrollTop === 0 || end >= viewport.bottom - 1,
      scrollbarValid: !!scrollbar && (scrollable || !scrollbar.classList.contains('os-scrollbar-visible') || scrollbar.classList.contains('os-scrollbar-unusable')),
      scrollTop: element.scrollTop,
      contentEnd: end,
      viewportEnd: viewport.bottom
    }
  })).toMatchObject({ offsetValid: true, contentEndValid: true, scrollbarValid: true })
}

const videos = Array.from({ length: 12 }, (_, index) => ({
  videoId: index === 0 ? 'jNQXAC9IVRw' : `layoutvideo${index}`,
  title: `Playlist video ${index + 1}`,
  author: 'Test channel',
  authorId: 'UC-test-channel-id',
  lengthSeconds: 120,
  ...(index === 11 ? {} : { viewCount: index === 10 ? null : index === 9 ? 0 : 12345 }),
  published: Date.now() - 86400000,
  timeAdded: Date.now() + index,
  playlistItemId: `layout-item-${index}`,
  type: 'video'
}))

// Every test launches Electron, starts playback and then runs several layout
// phases, which leaves little headroom under the default timeout when parallel
// workers share the CPU.
test.describe.configure({ timeout: 120_000 })

const seed = {
  settings: {
    animationSpeed: 0,
    shortenViewCounts: false,
    userPlaylistSortOrder: 'custom',
    videoPlaybackEngine: 'built-in',
    ytDlpPlaybackEngineDefaultMigration: true
  },
  history: [{ ...videos[1], _id: videos[1].videoId, isWatched: true, watchProgress: 60, timeWatched: Date.now() }],
  playlists: [{
    _id: 'layout-playlist',
    playlistName: 'Layout test playlist',
    protected: false,
    description: '',
    videos,
    createdAt: Date.now(),
    lastUpdatedAt: Date.now()
  }]
}

test.use({ seed })

async function openPlaylist(app, page, beforeOpen = null) {
  await mockPlayableWatchPage(app, page)
  await beforeOpen?.()
  await goTo(page, 'userplaylists')
  await page.getByText('Layout test playlist', { exact: true }).click()
  await page.getByText('Playlist video 1', { exact: true }).click()
  // Ending the 30-second demo on a slow run would advance the playlist to
  // another video, which recenters, rebuilds and can close the playlist.
  await (await waitForPlayback(page)).evaluate(video => video.pause())
  await expect(page.locator('.watchVideoPlaylist .playlistItem')).toHaveCount(videos.length)
  return watchViewHandle(page)
}

test.describe('SponsorBlock video labels', () => {
  test.use({
    seed: {
      ...seed,
      settings: { ...seed.settings, useSponsorBlock: true, externalPlayer: 'mpv' },
      // Music videos add a note before the duration.
      playlists: [{ ...seed.playlists[0], videos: videos.map((video, index) => index < 2 ? { ...video, isMusic: true } : video) }]
    }
  })

  const mockFullVideoLabels = page => () => page.route('**/api/videoLabels/**', route => route.fulfill({
    body: JSON.stringify(videos.slice(0, 2).map(video => ({ videoID: video.videoId, segments: [{ category: 'exclusive_access', actionType: 'full' }] }))),
    contentType: 'application/json'
  }))

  test('open their category in a prompt by click and keyboard without opening the video', async ({ app, page }) => {
    await openPlaylist(app, page, mockFullVideoLabels(page))
    const panel = page.locator('.watchVideoPlaylist').filter({ visible: true })
    const label = panel.locator('.playlistItem').nth(1).getByRole('button', { name: 'Exclusive Access', exact: true })
    const prompt = page.getByRole('dialog', { name: 'Exclusive Access · Full Video' })
    const closeButton = prompt.getByRole('button', { name: 'Close' })
    const expectStillOnFirstVideo = async () => {
      await expect(page.locator(sel.tabs)).toHaveCount(1)
      await expect(panel.locator('.playlistIndex label')).toHaveText('1 / 12')
      expect(await page.evaluate(async () => {
        const state = await window.ftElectron.tabs.getState()
        return state.tabs.find(tab => tab.id === state.activeTabId)?.route.path
      })).toBe(`/watch/${videos[0].videoId}`)
    }

    await expect(label).toHaveAttribute('aria-haspopup', 'dialog')
    await label.click()
    await expect(prompt).toBeVisible()
    await expect(prompt.getByRole('heading')).toHaveText('Exclusive Access · Full Video')
    await expect(closeButton).toBeFocused()
    await expectStillOnFirstVideo()
    await closeButton.click()
    await expect(prompt).toBeHidden()
    await expect(label).toBeFocused()

    // A middle-click does not open the video in a background tab either, and it
    // starts no autoscroll that would swallow the next key press.
    await label.click({ button: 'middle' })
    await expect(prompt).toBeHidden()
    await expectStillOnFirstVideo()

    await label.focus()
    await page.keyboard.press('Enter')
    await expect(prompt).toBeVisible()
    await expect(closeButton).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(prompt).toBeHidden()
    await expect(label).toBeFocused()

    // Space opens it too instead of toggling playback.
    await page.keyboard.press('Space')
    await expect(prompt).toBeVisible()
    await expect(closeButton).toBeFocused()
    expect(await page.locator('.ftVideoPlayer video').evaluate(element => element.paused)).toBe(true)
    await page.keyboard.press('Enter')
    await expect(prompt).toBeHidden()
    await expect(label).toBeFocused()
    await expectStillOnFirstVideo()
  })
})

test('playlist row menu adds, moves and removes videos while thumbnail shortcuts stay contained', { tag: '@scale' }, async ({ app, page, attachScreenshot }) => {
  await openPlaylist(app, page)
  const item = page.locator('.watchVideoPlaylist .playlistItem').nth(1)
  const expectContainedActions = async () => {
    await item.hover()
    await expect.poll(() => item.evaluate(element => {
      const image = [...element.querySelectorAll('.thumbnailImage')]
        .find(image => getComputedStyle(image).visibility !== 'hidden').getBoundingClientRect()
      const buttons = [...element.querySelectorAll('.playlistIcons button')]
      return buttons.length > 0 && buttons.every(button => {
        const bounds = button.getBoundingClientRect()
        return bounds.left >= image.left - 0.5 && bounds.right <= image.right + 0.5 &&
        bounds.top >= image.top - 0.5 && bounds.bottom <= image.bottom + 0.5
      })
    })).toBe(true)
  }
  await expectContainedActions()
  await page.evaluate(async () => {
    await window.$store.dispatch('addPlaylist', { _id: 'bookmarks', playlistName: 'Bookmarks', videos: [] })
    await window.$store.dispatch('updateQuickBookmarkTargetPlaylistId', 'bookmarks')
    await window.$store.dispatch('updateExtraThumbnailAction', 'history')
  })
  await expect(item.locator('.extraThumbnailActionIcon')).toBeVisible()
  await expect(item.locator('.playlistIcons button')).toHaveCount(3)
  await expect(item.locator('.trashIcon')).toBeVisible()
  await expectContainedActions()
  // One-tap removal takes the place of Add to Playlist, which moves to the row menu.
  await expect(item.locator('.addToPlaylistIcon, .upArrowIcon, .downArrowIcon')).toHaveCount(0)
  await item.locator('.playlistItemMenu button').click()
  await page.getByRole('menuitem', { name: /^Add to playlist$/i }).click()
  const prompt = page.getByRole('dialog', { name: 'Select a playlist to add your video to', exact: true })
  await expect(prompt.locator('.videoSummaryTitle')).toHaveText('Playlist video 2')
  await prompt.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(prompt).toHaveCount(0)
  await expect.poll(() => item.evaluate(element => {
    const menu = element.querySelector('.playlistItemMenu').getBoundingClientRect()
    const info = element.querySelector('.info').getBoundingClientRect()
    return menu.left >= info.right - 0.5 && menu.right <= element.getBoundingClientRect().right + 0.5
  })).toBe(true)
  await item.locator('.playlistItemMenu button').click()
  await expect(page.getByRole('menuitem', { name: /^Move video up$/i })).toBeEnabled()
  await expect(page.getByRole('menuitem', { name: /^Move video down$/i })).toBeEnabled()
  await page.getByRole('menuitem', { name: /^Move video up$/i }).click()
  const titles = page.locator('.watchVideoPlaylist .playlistItem .h3Title')
  await expect(titles.first()).toHaveText('Playlist video 2')
  const movedItem = page.locator('.watchVideoPlaylist .playlistItem').first()
  await movedItem.locator('.playlistItemMenu button').click()
  await expect(page.getByRole('menuitem', { name: /^Move video up$/i })).toBeDisabled()
  await page.getByRole('menuitem', { name: /^Move video down$/i }).click()
  await expect(titles.nth(1)).toHaveText('Playlist video 2')
  await item.locator('.playlistItemMenu button').click()
  await page.getByRole('menuitem', { name: /^Remove from playlist$/i }).click()
  await expect(titles).toHaveCount(videos.length - 1)
  await expect(page.locator('.watchVideoPlaylist .playlistItem').filter({ has: page.getByRole('heading', { name: 'Playlist video 2', exact: true }) })).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => window.$store.getters.getPlaylist('layout-playlist').videos.some(video => video.title === 'Playlist video 2'))).toBe(false)
  await item.locator('.playlistItemMenu button').click()
  await expect(page.getByRole('menuitem', { name: /^Remove from playlist$/i })).toBeVisible()
  await expect(page.locator('.contextMenu')).toHaveCSS('opacity', '1')
  await attachScreenshot('playlist row actions menu')
  await page.keyboard.press('Escape')

  // Without the optional menu buttons, the right-click menu offers the row actions.
  await page.evaluate(() => window.$store.dispatch('updateShowWatchPlaylistMenuButtons', false))
  await expect(page.locator('.watchVideoPlaylist .playlistItemMenu')).toHaveCount(0)
  await item.locator('.h3Title').click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: /^Add to playlist$/i })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: /^Move video up$/i })).toBeEnabled()
  await page.getByRole('menuitem', { name: /^Remove from playlist$/i }).click()
  await expect(titles).toHaveCount(videos.length - 2)
})

test('playlist thumbnails remove videos with one click or tap, and phones from the long-press menu', { tag: '@scale' }, async ({ app, page, attachScreenshot, uiScale }) => {
  await openPlaylist(app, page)
  const storedTitles = () => page.evaluate(() => window.$store.getters.getPlaylist('layout-playlist').videos.map(video => video.title))
  const rowOf = (scope, title) => scope.locator('.playlistItem').filter({ has: page.getByRole('heading', { name: title, exact: true }) })
  const removeButton = row => row.locator('.videoThumbnail').getByRole('button', { name: 'Remove from playlist', exact: true })
  const expectContained = row => expect.poll(() => row.evaluate(element => {
    const image = [...element.querySelectorAll('.thumbnailImage')]
      .find(image => getComputedStyle(image).visibility !== 'hidden').getBoundingClientRect()
    const button = element.querySelector('.trashIcon button').getBoundingClientRect()
    return button.width > 0 && button.left >= image.left - 0.5 && button.right <= image.right + 0.5 &&
      button.top >= image.top - 0.5 && button.bottom <= image.bottom + 0.5
  })).toBe(true)
  const panel = page.locator('.watchVideoPlaylist').filter({ visible: true })

  await rowOf(panel, 'Playlist video 2').hover()
  await panel.screenshot({ path: test.info().outputPath('playlist-quick-remove-hover.png') })
  await removeButton(rowOf(panel, 'Playlist video 2')).click()
  await expect(rowOf(panel, 'Playlist video 2')).toHaveCount(0)
  await expect.poll(storedTitles).not.toContain('Playlist video 2')
  await expect(page.locator('.contextMenu')).toHaveCount(0)

  const session = await page.context().newCDPSession(page)
  await session.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  await expect.poll(() => page.evaluate(() => matchMedia('(hover: none)').matches)).toBe(true)
  const touchPoint = async locator => {
    await expect(locator).toBeVisible()
    const bounds = await locator.boundingBox()
    const point = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2, id: 0 }
    // Nothing, such as the toast from the previous removal, may cover the target.
    expect(await locator.evaluate((element, { x, y }) => element.contains(document.elementFromPoint(x, y)), point)).toBe(true)
    return point
  }
  const tap = async locator => {
    const point = await touchPoint(locator)
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  await page.mouse.move(0, 0)
  const touchRemove = removeButton(rowOf(panel, 'Playlist video 3'))
  await expect.poll(() => touchRemove.evaluate(element => Number(getComputedStyle(element.closest('.playlistIcons')).opacity))).toBeGreaterThan(0)
  await expectContained(rowOf(panel, 'Playlist video 3'))
  await tap(touchRemove)
  await expect.poll(storedTitles).not.toContain('Playlist video 3')

  // Phones keep every thumbnail action in the long-press menu instead (#1465).
  await setWindowSize(app, page, { width: 480, height: 800 })
  await page.setViewportSize({ width: Math.round(480 * uiScale / 100), height: Math.round(800 * uiScale / 100) })
  await page.locator('.phonePlaylistButton').click()
  const sheet = page.locator('.dockedSheet[open]')
  await sheet.evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished.catch(() => {}))))
  const phoneRow = rowOf(sheet, 'Playlist video 4')
  await expect(phoneRow.locator('.videoThumbnail')).toBeVisible()
  await expect(phoneRow.locator('.playlistIcons button').filter({ visible: true })).toHaveCount(0)
  // Without the row menu buttons, a right click at phone width still offers
  // the row actions, and the long-press sheet below does not repeat them.
  await page.evaluate(() => window.$store.dispatch('updateShowWatchPlaylistMenuButtons', false))
  await expect(sheet.locator('.playlistItemMenu')).toHaveCount(0)
  await phoneRow.locator('.h3Title').click({ button: 'right' })
  await expect(page.locator('.contextMenu').getByRole('menuitem', { name: /^Move video up$/i })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.contextMenu')).toHaveCount(0)
  const menu = page.locator('.mobileLinkActions')
  // The toasts of both removals stack at the bottom of the phone sheet, over
  // the row, until they time out.
  await expect(page.getByRole('status').filter({ hasText: 'Video has been removed' })).toHaveCount(0)
  const holdPoint = await touchPoint(phoneRow.locator('.thumbnailLink'))
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [holdPoint] })
  await expect(menu).toBeVisible()
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await expect(menu).toHaveAttribute('aria-label', 'Playlist video 4')
  await expect(menu.getByRole('menuitem', { name: 'Save, Add to playlist', exact: true })).toBeVisible()
  const menuRemove = menu.getByRole('menuitem', { name: 'Remove from playlist', exact: true })
  await expect(menuRemove).toBeVisible()
  await menu.evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished.catch(() => {}))))
  await page.screenshot({ path: test.info().outputPath('playlist-remove-phone-long-press.png') })
  await attachScreenshot('phone playlist long-press removal')
  await tap(menuRemove)
  await expect(menu).toHaveCount(0)
  await expect(phoneRow).toHaveCount(0)
  await expect.poll(storedTitles).not.toContain('Playlist video 4')
  await expect.poll(async () => (await storedTitles()).length).toBe(videos.length - 3)
  await session.detach()
})

test('playlist preview batches pointer measurements', { tag: '@scale' }, async ({ app, page }) => {
  const watch = await openPlaylist(app, page)
  const panel = page.locator('.watchVideoPlaylist').filter({ visible: true })
  const container = panel.locator('.playlistProgressBarContainer')
  await container.hover()
  await expect(panel.locator('.progressBarPreview')).toBeVisible()
  const reads = await container.evaluate(async element => {
    const bar = element.querySelector('.playlistProgressBar')
    const original = bar.getBoundingClientRect
    const bounds = original.call(bar)
    let reads = 0
    bar.getBoundingClientRect = function () { reads++; return original.call(this) }
    try {
      for (let index = 0; index < 50; index++) {
        element.dispatchEvent(new MouseEvent('mousemove', {
          bubbles: true, clientX: bounds.left + bounds.width * index / 49
        }))
      }
      await new Promise(resolve => requestAnimationFrame(resolve))
      await new Promise(resolve => requestAnimationFrame(resolve))
      return reads
    } finally {
      bar.getBoundingClientRect = original
    }
  })
  console.log('Rendered playlist preview pointer work:', { reads })
  expect(reads).toBe(1)
  await expect(panel.locator('.previewText')).toContainText('12 / 12')
  const expectInsidePanel = async () => {
    const panelBounds = await panel.boundingBox()
    const tooltip = await panel.locator('.previewTooltip').boundingBox()
    expect(tooltip.x).toBeGreaterThanOrEqual(panelBounds.x + 7)
    expect(tooltip.x + tooltip.width).toBeLessThanOrEqual(panelBounds.x + panelBounds.width - 7)
  }
  await expectInsidePanel()
  await setWindowSize(app, page, { width: 1200, height: 800 })
  await container.hover({ position: { x: 2, y: 5 } })
  await expect(panel.locator('.previewText')).toContainText('1 / 12')
  await expectInsidePanel()
  await page.mouse.move(10, 10)
  await expect(panel.locator('.progressBarPreview')).toHaveCount(0)
  await watch.dispose()
})

test('portrait playlist button opens the sheet with Space instead of toggling playback', async ({ app, page }) => {
  const watch = await openPlaylist(app, page)
  await setWindowSize(app, page, { width: 480, height: 800 })
  const video = page.locator('.ftVideoPlayer video')
  const paused = await video.evaluate(element => element.paused)
  await page.locator('.phonePlaylistButton').press('Space')
  await expect(page.locator('.dockedSheet[open] .mobileSheetHeader')).toContainText('Layout test playlist')
  expect(await video.evaluate(element => element.paused)).toBe(paused)
  await watch.dispose()
})

test('portrait playlist opens below the video and clamps after resize and removal', { tag: '@scale' }, async ({ app, page, attachScreenshot, uiScale }) => {
  const watch = await openPlaylist(app, page)
  await setWindowSize(app, page, { width: 480, height: 800 })
  await page.setViewportSize({ width: Math.round(480 * uiScale / 100), height: Math.round(800 * uiScale / 100) })
  await watch.evaluate(vm => { vm.videoDescription = 'Description line\n'.repeat(30); vm.videoDescriptionHtml = '' })
  const excerpt = page.locator('.phoneDescriptionExcerpt')
  await expect.poll(() => excerpt.evaluate(el =>
    el.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(el).lineHeight)
  )).toBeCloseTo(2, 1)
  expect(await excerpt.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true)
  await expect(page.locator('.watchVideoPlaylist')).toBeHidden()
  // The bottom nav covers the button at the top of the page. A click would
  // scroll the page to uncover it, by an amount that varies between attempts,
  // and the sheet docks below wherever the video ends up.
  await page.locator('.phonePlaylistButton').press('Enter')
  const sheet = page.locator('.dockedSheet[open]')
  await expect(sheet).toBeVisible()
  await sheet.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished.catch(() => {}))))
  await expect(sheet.locator('.mobileSheetHeader')).toContainText('Layout test playlist')
  await expect(sheet.locator('.playlistIndex')).toBeHidden()
  await expect(sheet.locator('.playlistProgressBarContainer')).toBeHidden()
  const list = sheet.locator('.playlistItemsWrapper')
  await expect(list).toHaveAttribute('data-overlayscrollbars-viewport')
  await expect.poll(async () => {
    const header = await sheet.locator('.playlistHeader').boundingBox()
    const viewport = await list.boundingBox()
    return viewport.y >= header.y + header.height - 1
  }).toBe(true)
  const videoBox = await page.locator('.ftVideoPlayer').boundingBox()
  const sheetBox = await sheet.boundingBox()
  expect(sheetBox.y).toBeGreaterThanOrEqual(videoBox.y + videoBox.height - 1)
  const actions = sheet.locator('.mobileSheetHeader .playlistButtons')
  await expect(actions).toBeVisible()
  await expect(sheet.locator('.phonePanelContent .playlistButtons')).toHaveCount(0)
  for (const button of await actions.getByRole('button').all()) {
    const bounds = await button.boundingBox()
    // Chromium rounds fractional CSS pixels at non-100% UI scales.
    expect(bounds.width).toBeGreaterThanOrEqual(47.9)
    expect(bounds.height).toBeGreaterThanOrEqual(47.9)
  }
  await actions.getByRole('button', { name: 'Shuffle Playlist' }).click()
  await expect(actions.getByRole('button', { name: 'Shuffle Playlist' })).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => actions.getByRole('button', { name: 'Shuffle Playlist' }).evaluate(el => getComputedStyle(el).color))
    .toBe(await page.evaluate(() => {
      const el = document.createElement('span')
      el.style.color = 'var(--accent-color)'
      document.body.append(el)
      const color = getComputedStyle(el).color
      el.remove()
      return color
    }))
  await actions.getByRole('button', { name: 'Shuffle Playlist' }).click()
  await list.evaluate(el => { el.scrollTop = 200 })
  await expect.poll(() => list.evaluate(el => el.scrollTop)).toBe(200)
  const actionBounds = await actions.boundingBox()
  const headerBounds = await sheet.locator('.mobileSheetHeader').boundingBox()
  expect(actionBounds.y).toBeGreaterThanOrEqual(headerBounds.y)
  expect(actionBounds.y + actionBounds.height).toBeLessThanOrEqual(headerBounds.y + headerBounds.height)
  expect(actionBounds.x + actionBounds.width).toBeLessThanOrEqual(headerBounds.x + headerBounds.width)
  await attachScreenshot('portrait playlist header actions')
  const position = await list.evaluate(el => el.scrollTop)
  await sheet.locator('.mobileSheetHeader').getByRole('button', { name: 'Close', exact: true }).click()
  await expect(sheet).toHaveCount(0)
  await page.locator('.phonePlaylistButton').click()
  await expect.poll(() => list.evaluate(el => el.scrollTop)).toBe(position)

  await list.evaluate(async el => {
    for (let i = 0; i < 3; i++) {
      el.scrollTop = el.scrollHeight
      await new Promise(resolve => requestAnimationFrame(resolve))
    }
  })
  // A taller sheet increases the viewport while the list is at its old end.
  await app.electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ width: 480, height: 950 }))
  await page.setViewportSize({ width: Math.round(480 * uiScale / 100), height: Math.round(950 * uiScale / 100) })
  await expectValidScrollRange(list)
  await list.evaluate(el => { el.scrollTop = el.scrollHeight })
  await watch.evaluate(async vm => {
    for (const video of vm.$store.getters.getPlaylist('layout-playlist').videos.slice(1)) {
      await vm.$store.dispatch('removeVideo', { _id: 'layout-playlist', videoId: video.videoId, playlistItemId: video.playlistItemId })
    }
  })
  await expect(list.locator('.playlistItem')).toHaveCount(1)
  await expectValidScrollRange(list)
  await expect.poll(() => list.evaluate(el => el.scrollTop)).toBe(0)
  await attachScreenshot('portrait playlist')
  await sheet.press('Escape')
  await expect(sheet).toHaveCount(0)
  await app.electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ width: 1280, height: 800 }))
  await page.setViewportSize({ width: Math.round(1280 * uiScale / 100), height: Math.round(800 * uiScale / 100) })
  await expect(page.locator('.watchVideoPlaylist')).toBeVisible()
  await expect(page.locator('.watchVideoPlaylist .playlistTitle')).toContainText('Layout test playlist')
  await expect(page.locator('.watchVideoPlaylist .playlistHeader .playlistButtons')).toBeVisible()
  await expect(page.locator('.watchVideoPlaylist .playlistIndex')).toBeVisible()
  await expect(page.locator('.watchVideoPlaylist .playlistProgressBarContainer')).toBeVisible()
})

test('keyboard moves watch playlist videos to the top and bottom', async ({ app, page }) => {
  const watch = await openPlaylist(app, page)
  const titles = page.locator('.watchVideoPlaylist .playlistItem .h3Title')
  const handleOf = title => page.locator('.watchVideoPlaylist .playlistItem')
    .filter({ has: page.getByText(title, { exact: true }) })
    .getByRole('button', { name: 'Drag or use the arrow keys to reorder' })

  await handleOf('Playlist video 3').focus()
  await page.keyboard.press('End')
  await expect(titles.last()).toHaveText('Playlist video 3')
  await expect(handleOf('Playlist video 3')).toBeFocused()
  await page.keyboard.press('Home')
  await expect(titles.first()).toHaveText('Playlist video 3')
  await expect(handleOf('Playlist video 3')).toBeFocused()
  await expect.poll(() => page.evaluate(() => window.$store.getters.getPlaylist('layout-playlist').videos[0].title))
    .toBe('Playlist video 3')
  await watch.dispose()
})

test('quick watch playlist moves keep their order while earlier ones save, and a failed one is undone', async ({ app, page }) => {
  const watch = await openPlaylist(app, page)
  const titles = page.locator('.watchVideoPlaylist .playlistItem .h3Title')
  const moveToTop = async title => {
    await page.locator('.watchVideoPlaylist .playlistItem')
      .filter({ has: page.getByText(title, { exact: true }) })
      .getByRole('button', { name: 'Drag or use the arrow keys to reorder' })
      .focus()
    await page.keyboard.press('Home')
  }
  const savedOrder = () => page.evaluate(() => window.$store.getters.getPlaylist('layout-playlist').videos.slice(0, 3).map(video => video.title))
  // Hold each save until the test releases it, as a slow disk would, and let the test fail saves
  await page.evaluate(() => {
    const actions = window.$store._actions.reorderPlaylistVideos
    const save = actions[0]
    window.heldReorders = []
    window.holdReorders = true
    window.releaseReorder = () => window.heldReorders.shift()?.()
    actions[0] = async payload => {
      if (window.holdReorders) await new Promise(resolve => window.heldReorders.push(resolve))
      return window.failReorder ? false : save(payload)
    }
  })

  await moveToTop('Playlist video 3')
  await expect(titles.first()).toHaveText('Playlist video 3')
  await moveToTop('Playlist video 5')
  await expect(titles.first()).toHaveText('Playlist video 5')
  // A video removed meanwhile goes away right away, so it can't play next
  const removedRow = page.locator('.watchVideoPlaylist .playlistItem').filter({ has: page.getByRole('heading', { name: 'Playlist video 4', exact: true }) })
  await removedRow.locator('.playlistItemMenu button').click()
  await page.getByRole('menuitem', { name: /^Remove from playlist$/i }).click()
  await expect(removedRow).toHaveCount(0)
  await expect(titles.first()).toHaveText('Playlist video 5')
  // Saving the first move must not show its order over the second one, which a next move would build on.
  await page.evaluate(() => window.releaseReorder())
  await expect.poll(savedOrder).toEqual(['Playlist video 3', 'Playlist video 1', 'Playlist video 2'])
  await expect(titles.first()).toHaveText('Playlist video 5')
  await moveToTop('Playlist video 7')
  await expect(titles.nth(1)).toHaveText('Playlist video 5')
  await page.evaluate(() => {
    window.holdReorders = false
    while (window.heldReorders.length > 0) window.releaseReorder()
  })
  await expect.poll(savedOrder).toEqual(['Playlist video 7', 'Playlist video 5', 'Playlist video 3'])
  await expect(titles.nth(2)).toHaveText('Playlist video 3')

  await page.evaluate(() => { window.failReorder = true })
  await moveToTop('Playlist video 9')
  await expect(page.locator('.toast').filter({ hasText: 'There was an issue with updating this playlist.' })).toBeVisible()
  await expect(titles.first()).toHaveText('Playlist video 7')
  expect(await savedOrder()).toEqual(['Playlist video 7', 'Playlist video 5', 'Playlist video 3'])
  await watch.dispose()
})

test('scrolls the watch playlist while a dragged video nears its edge', { tag: '@scale' }, async ({ app, page, uiScale }) => {
  // Keep the playlist beside the video at every UI scale, so the page itself does not scroll.
  if (uiScale !== 100) await setWindowSize(app, page, { width: Math.round(1600 * uiScale / 100), height: Math.round(900 * uiScale / 100) })
  const watch = await openPlaylist(app, page)
  const panel = page.locator('.watchVideoPlaylist .playlistItemsWrapper')
  const rows = page.locator('.watchVideoPlaylist .playlistItem')
  const handle = await rows.nth(1).locator('.videoIndexArea').boundingBox()
  const bounds = await panel.boundingBox()
  const start = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 }
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(start.x, bounds.y + bounds.height - 4, { steps: 8 })
  await expect.poll(() => panel.evaluate(element => element.scrollTop)).toBeGreaterThan(200)
  // The dragged row stays under the pointer while the panel scrolls.
  const dragged = await page.locator('.reorderDragged').boundingBox()
  expect(dragged.y + dragged.height).toBeGreaterThan(bounds.y + bounds.height - dragged.height)
  await page.mouse.up()
  await expect(page.locator('.reorderDragged, .reorderActive')).toHaveCount(0)
  const storedIndex = () => page.evaluate(() => window.$store.getters.getPlaylist('layout-playlist').videos.findIndex(video => video.title === 'Playlist video 2'))
  await expect.poll(storedIndex).toBeGreaterThan(3)
  await expect(rows.nth(await storedIndex()).locator('.h3Title')).toHaveText('Playlist video 2')
  await watch.dispose()
})

test('playlist saves retain available view counts across restart', async ({ app, page }) => {
  await openPlaylist(app, page)
  await page.evaluate(async () => {
    await window.$store.dispatch('addPlaylist', { _id: 'saved-counts', playlistName: 'Saved counts', videos: [] })
    await window.$store.dispatch('updateQuickBookmarkTargetPlaylistId', 'saved-counts')
  })
  const rows = page.locator('.watchVideoPlaylist .playlistItem')
  await rows.nth(1).hover()
  await rows.nth(1).locator('.quickBookmarkVideoIcon button').click()
  await rows.nth(2).locator('.playlistItemMenu button').click()
  await page.getByRole('menuitem', { name: /^Add to playlist$/i }).click()
  const prompt = page.getByRole('dialog', { name: 'Select a playlist to add your video to', exact: true })
  await prompt.locator('.ft-playlist-selector', { hasText: 'Saved counts' }).click()
  await prompt.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.$store.getters.getPlaylist('saved-counts').videos.map(video => video.viewCount))).toEqual([12345, 12345])
  await expect(prompt).toHaveCount(0)
  for (const index of [9, 10, 11]) {
    await rows.nth(index).hover()
    await rows.nth(index).locator('.quickBookmarkVideoIcon button').click()
  }
  const counts = target => target.evaluate(() => window.$store?.getters.getPlaylist('saved-counts')?.videos.map(video => ({
    hasCount: Object.hasOwn(video, 'viewCount'), count: video.viewCount ?? null
  })))
  const expected = [
    { hasCount: true, count: 12345 }, { hasCount: true, count: 12345 },
    { hasCount: true, count: 0 }, { hasCount: false, count: null }, { hasCount: false, count: null }
  ]
  await expect.poll(() => counts(page)).toEqual(expected)
  const restarted = await app.relaunch()
  await expect.poll(() => counts(restarted.page)).toEqual(expected)
})

test('fullscreen save controls retain available view counts', async ({ app, page }) => {
  const watch = await openPlaylist(app, page)
  await page.evaluate(async () => {
    await window.$store.dispatch('addPlaylist', { _id: 'action-counts', playlistName: 'Action counts', videos: [] })
    await window.$store.dispatch('updateQuickBookmarkTargetPlaylistId', 'action-counts')
    await window.$store.dispatch('updateFullscreenActions', ['addToPlaylist', 'quickBookmark'])
  })
  await watch.evaluate(vm => { vm.videoViewCount = 12345 })
  await setPlayerFullscreen(page, true)
  const controls = page.locator('.fullscreenActions')
  const quickBookmark = controls.getByRole('button', { name: /Action counts/ })
  await quickBookmark.click()
  const savedCounts = () => page.evaluate(() => window.$store.getters.getPlaylist('action-counts').videos.map(video => video.viewCount))
  await expect.poll(savedCounts).toEqual([12345])
  await quickBookmark.click()
  await expect.poll(savedCounts).toEqual([])
  await controls.getByRole('button', { name: /^Add to playlist$/i }).click()
  await page.getByRole('option').filter({ hasText: 'Action counts' }).click()
  await expect.poll(savedCounts).toEqual([12345])
  await watch.dispose()
  const restarted = await app.relaunch()
  await expect.poll(() => restarted.page.evaluate(() => window.$store?.getters.getPlaylist('action-counts')?.videos.map(video => video.viewCount))).toEqual([12345])
})

test('landscape fullscreen playlist shows more videos and keeps controls outside the scroller', { tag: '@scale' }, async ({ app, page, attachScreenshot, uiScale }) => {
  // openPlaylist pauses the video, so the player keeps its controls shown.
  await openPlaylist(app, page)
  await setWindowSize(app, page, { width: 960, height: 440 })
  await page.setViewportSize({ width: Math.round(960 * uiScale / 100), height: Math.round(440 * uiScale / 100) })
  await setPlayerFullscreen(page, true)
  await clickFullscreenAction(page.locator('.ftVideoPlayer'), '.fullscreenPlaylistToggle')
  const dock = page.locator('.fullscreenPlaylistTarget')
  await expect(dock.locator('.playlistItemsWrapper')).toBeVisible()
  await expect(dock.locator('.playlistProgressBarContainer')).toBeHidden()
  await expect(dock.locator('.playlistIndex')).toBeHidden()
  const watchedThumbnail = dock.locator('.ft-list-item.watched .videoThumbnail').first()
  await expect(watchedThumbnail.locator('.videoWatched')).toBeVisible()
  await expect.poll(() => watchedThumbnail.evaluate(thumbnail => {
    const watched = thumbnail.querySelector('.videoWatched').getBoundingClientRect()
    const duration = thumbnail.querySelector('.videoDuration').getBoundingClientRect()
    const bounds = thumbnail.getBoundingClientRect()
    const index = thumbnail.querySelector('.playlistIndexBadge').getBoundingClientRect()
    return index.right <= watched.left && watched.bottom <= duration.top && watched.top >= bounds.top && duration.bottom <= bounds.bottom
  })).toBe(true)
  const originalBadges = await watchedThumbnail.evaluate(thumbnail => {
    const index = thumbnail.querySelector('.playlistIndexBadge')
    const watched = thumbnail.querySelector('.videoWatched')
    const original = { index: index.textContent, watched: watched.textContent }
    index.textContent = '123'
    watched.textContent = 'Angesehen'
    return original
  })
  await expect.poll(() => watchedThumbnail.evaluate(thumbnail => {
    const index = thumbnail.querySelector('.playlistIndexBadge').getBoundingClientRect()
    const watched = thumbnail.querySelector('.videoWatched').getBoundingClientRect()
    const bounds = thumbnail.getBoundingClientRect()
    return Math.abs(bounds.width - 80) < 0.1 && index.right <= watched.left && watched.right <= bounds.right && index.left >= bounds.left
  })).toBe(true)
  await watchedThumbnail.screenshot({ path: test.info().outputPath('compact-playlist-badges.png') })
  await watchedThumbnail.evaluate((thumbnail, original) => {
    thumbnail.querySelector('.playlistIndexBadge').textContent = original.index
    thumbnail.querySelector('.videoWatched').textContent = original.watched
  }, originalBadges)
  await expect.poll(() => watchedThumbnail.evaluate(thumbnail => thumbnail.getBoundingClientRect().height)).toBeLessThanOrEqual(45.1)
  const list = dock.locator('.playlistItemsWrapper')
  await expect.poll(() => list.locator('.playlistItem').evaluateAll(items => {
    const viewport = items[0].parentElement.getBoundingClientRect()
    return items.filter(item => {
      const rect = item.getBoundingClientRect()
      return rect.top >= viewport.top && rect.bottom <= viewport.bottom
    }).length
  })).toBeGreaterThanOrEqual(4)
  const headerBefore = await dock.locator('.playlistHeader').boundingBox()
  await list.evaluate(el => { el.scrollTop = el.scrollHeight })
  await expectValidScrollRange(list)
  const headerAfter = await dock.locator('.playlistHeader').boundingBox()
  expect(headerAfter.y).toBe(headerBefore.y)
  await dock.getByRole('button', { name: 'Reverse Playlist' }).click()
  await expect(dock.getByRole('button', { name: 'Reverse Playlist' })).toHaveAttribute('aria-pressed', 'true')
  await list.evaluate(el => { el.scrollTop = 0 })
  await expect(list.locator('.playlistItem').first()).toContainText('Playlist video 12')
  await attachScreenshot('landscape fullscreen playlist')
  await setPlayerFullscreen(page, false)
})

test.describe('long watch playlist', () => {
  const longVideos = Array.from({ length: 120 }, (_, index) => ({
    ...videos[index % videos.length],
    videoId: index === 0 ? 'jNQXAC9IVRw' : `longvideo${String(index).padStart(3, '0')}`,
    title: `Long playlist video ${index + 1}`,
    timeAdded: Date.now() + index,
    playlistItemId: `long-item-${index}`,
  }))

  test.use({
    seed: {
      settings: {
        animationSpeed: 0,
        shortenViewCounts: false,
        userPlaylistSortOrder: 'custom',
        videoPlaybackEngine: 'built-in',
        ytDlpPlaybackEngineDefaultMigration: true
      },
      playlists: [{
        _id: 'long-playlist',
        playlistName: 'Long test playlist',
        protected: false,
        description: '',
        videos: longVideos,
        createdAt: Date.now(),
        lastUpdatedAt: Date.now()
      }]
    }
  })

  test('closes a row menu when scrolling releases its row', { tag: '@scale' }, async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    await goTo(page, 'userplaylists')
    await page.getByText('Long test playlist', { exact: true }).click()
    await page.getByText('Long playlist video 1', { exact: true }).click()
    await (await waitForPlayback(page)).evaluate(element => element.pause())
    const list = page.locator('.watchVideoPlaylist .playlistItemsWrapper')
    const row = list.locator(':scope > .playlistItem').first()
    await row.locator('.playlistItemMenu button').click()
    await expect(page.getByRole('menuitem', { name: 'Remove from playlist', exact: true })).toBeVisible()
    await list.evaluate(element => { element.scrollTop = element.scrollHeight })
    await expect(row.locator('.ft-list-video')).toHaveCount(0)
    await expect(page.getByRole('menuitem', { name: 'Remove from playlist', exact: true })).toHaveCount(0)
  })

  test('jumps back to the current video after scrolling the playlist away from it', { tag: '@scale' }, async ({ app, page, attachScreenshot, uiScale }) => {
    // Tall enough to keep the playlist on screen at every UI scale.
    await setWindowSize(app, page, { width: 1400, height: 1000 })
    await page.setViewportSize({ width: Math.round(1400 * uiScale / 100), height: Math.round(1000 * uiScale / 100) })
    await mockPlayableWatchPage(app, page)
    await goTo(page, 'userplaylists')
    await page.getByText('Long test playlist', { exact: true }).click()
    await page.getByText('Long playlist video 1', { exact: true }).click()
    await (await waitForPlayback(page)).evaluate(element => element.pause())
    const list = page.locator('.watchVideoPlaylist .playlistItemsWrapper')
    const currentRow = list.locator(':scope > .playlistItem').first()
    const jump = page.getByRole('button', { name: 'Jump to current video', exact: true })
    await expect(currentRow).toBeInViewport()
    await expect(jump).toHaveCount(0)

    // Over the scrollbar track, where no thumbnail starts its hover preview.
    const box = await list.boundingBox()
    await page.mouse.move(box.x + box.width - 4, box.y + box.height / 2)
    await expect.poll(async () => {
      await page.mouse.wheel(0, 5000)
      return list.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)
    }).toBeLessThan(2)
    await expect(jump).toBeVisible()
    // The room for the button stays inside the list instead of growing the panel.
    expect((await list.boundingBox()).height).toBeCloseTo(box.height, 0)
    // The room kept below the last video lets it scroll clear of the button.
    await expect.poll(() => page.evaluate(() => {
      const rows = document.querySelectorAll('.watchVideoPlaylist .playlistItemsWrapper > .playlistItem')
      return document.querySelector('.watchPanelSync').getBoundingClientRect().top - rows[rows.length - 1].getBoundingClientRect().bottom
    })).toBeGreaterThanOrEqual(-1)
    await attachScreenshot('playlist-jump-to-current-video')

    await jump.click()
    await expect(jump).toHaveCount(0)
    await expect(currentRow).toBeInViewport()
    await expectValidScrollRange(list)
  })

  test('remeasures released rows when a height-only breakpoint restyles the fullscreen playlist', { tag: '@scale' }, async ({ app, page, uiScale }) => {
    await mockPlayableWatchPage(app, page)
    await goTo(page, 'userplaylists')
    await page.getByText('Long test playlist', { exact: true }).click()
    await page.getByText('Long playlist video 1', { exact: true }).click()
    // A slow run must not reach the end of the 30-second demo video. The
    // playlist would advance, and the next video's player leaves fullscreen
    // and closes the dock until it restores them. Paused, Shaka also keeps
    // its controls shown, so the action pill cannot stop taking clicks.
    await (await waitForPlayback(page)).evaluate(element => element.pause())

    // Landscape above the 600px height breakpoint, then only the height changes.
    await setWindowSize(app, page, { width: 1000, height: 700 })
    await page.setViewportSize({ width: Math.round(1000 * uiScale / 100), height: Math.round(700 * uiScale / 100) })
    await setPlayerFullscreen(page, true)
    await clickFullscreenAction(page.locator('.ftVideoPlayer'), '.fullscreenPlaylistToggle')
    const list = page.locator('.fullscreenPlaylistTarget .playlistItemsWrapper')
    await expect(list).toBeVisible()

    const shellHeights = () => list.evaluate(element => [...element.querySelectorAll(':scope > .playlistItem')]
      .filter(row => !row.querySelector('.ft-list-video') && row.style.blockSize)
      .map(row => Number.parseFloat(row.style.blockSize)))
    // NaN until a row mounts or while the list is hidden, which fails both
    // height comparisons below.
    const rowHeight = () => list.evaluate(element => element.querySelector(':scope > .playlistItem:has(.ft-list-video)')
      ?.getBoundingClientRect().height || Number.NaN)
    // The first row is a measured shell once the list has released the rows
    // that leave the viewport. Until then they are still mounted.
    const firstRowIsShell = () => list.evaluate(element => {
      const row = element.querySelector(':scope > .playlistItem')
      return !row.querySelector('.ft-list-video') && Number.parseFloat(row.style.blockSize) > 0
    })
    // Scroll to the end so rows near the top become measured shells. Opening
    // the dock centers the current first row a few frames later, which can undo
    // a scroll made right after the list appears, so scroll until the end holds.
    await expect.poll(async () => {
      await list.evaluate(element => { element.scrollTop = element.scrollHeight })
      return (await shellHeights()).length > 20 && await firstRowIsShell()
    }).toBe(true)
    // Rows near the end mount from an intersection observer after the scroll.
    let tallRow
    await expect.poll(async () => (tallRow = await rowHeight())).toBeGreaterThan(0)

    // setWindowSize waits for both dimensions to change, so resize the height alone directly.
    await app.electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ width: 1000, height: 440 }))
    await page.setViewportSize({ width: Math.round(1000 * uiScale / 100), height: Math.round(440 * uiScale / 100) })
    await expect.poll(rowHeight).toBeLessThan(tallRow - 1)
    // Distant shells are rebuilt two per frame. A loaded renderer can leave
    // more time between frames than between polls, so wait for the rebuilt
    // heights rather than for a stable range. Stale shells keep the tall height.
    await expect.poll(async () => (await shellHeights()).filter(height => height > tallRow - 1).length,
      { timeout: 30_000 }).toBe(0)
    await list.evaluate(element => { element.scrollTop = element.scrollHeight })
    // At fractional UI scales the offset snaps to device pixels and scrollHeight
    // rounds, so the end may sit up to about a pixel past the last row. Stale
    // shells or a retained overflow range leave far more empty space than that.
    await expect.poll(() => list.evaluate(element => {
      const rows = element.querySelectorAll(':scope > .playlistItem')
      const last = rows[rows.length - 1]
      return element.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom -
        (Number.parseFloat(getComputedStyle(last).marginBlockEnd) || 0)
    })).toBeLessThan(2)
    // Only the rows near the top mount again below, so wait until they are shells.
    await expect.poll(firstRowIsShell).toBe(true)

    // Stale shells would change height once the rows near the top mount again.
    // A slow renderer can scroll away before some top rows ever mount; those
    // keep the placeholder estimate and grow when they mount, so only compare
    // rows that were measured shells.
    const shells = await list.evaluate(element => [...element.querySelectorAll(':scope > .playlistItem')]
      .map((row, index) => ({ index, height: !row.querySelector('.ft-list-video') && Number.parseFloat(row.style.blockSize) }))
      .filter(shell => shell.height > 0))
    await list.evaluate(element => { element.scrollTop = 0 })
    await expect(list.locator(':scope > .playlistItem').first().locator('.ft-list-video')).toBeVisible()
    // Lists the rows whose shell height differs, so a failure shows whether
    // their shells kept the tall layout, an intermediate one or the new one.
    const shortRow = await rowHeight()
    await expect.poll(() => list.evaluate((element, { shells, tallRow, shortRow }) => {
      const rows = element.querySelectorAll(':scope > .playlistItem')
      const mounted = shells.filter(shell => rows[shell.index].querySelector('.ft-list-video'))
      if (mounted.length === 0) return 'no measured shell has mounted again'
      const mismatched = mounted
        .map(shell => ({ index: shell.index, shell: shell.height, mounted: rows[shell.index].getBoundingClientRect().height }))
        .filter(row => Math.abs(row.mounted - row.shell) > 1)
      return mismatched.length === 0 ? [] : { tallRow, shortRow, mismatched }
    }, { shells, tallRow, shortRow })).toEqual([])
    await setPlayerFullscreen(page, false)
  })
})
