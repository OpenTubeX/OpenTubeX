import path from 'node:path'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, unlink } from 'node:fs/promises'
import { test, expect, goTo, goToSettingsSection, repoRoot } from '../../helpers/app.mjs'
import { SWIPE_VIDEO, verifyThumbnailSwipes, verifyPlaylistSwipeRemoval, verifyCopySwipe, verifySwipeDownloadAvailability, verifyReverseSwipes, swipeAction } from '../../helpers/thumbnail-swipe.mjs'
import { sendTouch } from '../../helpers/touch.mjs'

test.use({ seed: { history: [SWIPE_VIDEO] } })

test('download swipe settings stay readable when downloads are disabled', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await goToSettingsSection(page, 'content-appearance')
  await verifySwipeDownloadAvailability(page)
})

test.describe('thumbnail swipe gestures', () => {
  test.use({ seed: { history: [SWIPE_VIDEO], settings: { currentLocale: 'en-US', iconPack: 'material', baseTheme: 'openTubeXDark' } } })
  test('touch shortcuts preserve navigation, scrolling, and long press menus', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await goTo(page, 'history')
    const session = await page.context().newCDPSession(page)
    await session.send('Emulation.setTouchEmulationEnabled', { enabled: true })
    await verifyThumbnailSwipes(page, session)
    await page.setViewportSize({ width: 812, height: 375 })
    await page.evaluate(() => window.$store.commit('setListType', 'list'))
    await page.evaluate(() => window.$store.dispatch('updateReducedMotion', 'on'))
    await expect(page.locator('html')).toHaveAttribute('data-reduced-motion', 'reduce')
    await verifyThumbnailSwipes(page, session)
    await page.setViewportSize({ width: 375, height: 812 })
    await page.evaluate(() => window.$store.dispatch('updateUiScale', 125))
    await verifyThumbnailSwipes(page, session)
    await page.evaluate(() => window.$store.dispatch('updateUiScale', 100))
    await goToSettingsSection(page, 'content-appearance')
    const left = page.getByRole('combobox', { name: 'Swipe left on thumbnails', exact: true })
    const right = page.getByRole('combobox', { name: 'Swipe right on thumbnails', exact: true })
    await expect(left).toBeVisible()
    await expect(right).toBeVisible()
    await left.click()
    await page.getByRole('option', { name: 'Mark As Watched', exact: true }).click()
    await right.click()
    await page.getByRole('option', { name: 'Disabled', exact: true }).click()
    await page.locator('.settingsWindow').getByRole('button', { name: 'Close', exact: true }).click()
    await expect(page.locator('.settingsWindow')).toHaveCount(0)
    const thumbnail = page.locator('.ft-list-video .videoThumbnail').first()
    const title = page.locator('.ft-list-video .title').first()
    await title.scrollIntoViewIfNeeded()
    const rect = await title.boundingBox()
    const point = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
    await sendTouch(session, 'touchStart', point)
    await sendTouch(session, 'touchMove', { ...point, x: point.x - 40 })
    const feedback = page.locator('.thumbnailSwipeFeedback')
    await expect(feedback).toBeVisible()
    await sendTouch(session, 'touchMove', { ...point, x: point.x - 100 })
    await expect(feedback).toHaveClass(/thumbnailSwipeReady/)
    await sendTouch(session, 'touchEnd')
    await expect(thumbnail.locator('.videoWatched')).toBeVisible()
    await expect(page).toHaveURL(/#\/history/)
    await goTo(page, 'settings')
    await expect(left).toHaveAttribute('data-value', 'history')
    await expect(right).toHaveAttribute('data-value', 'disabled')
    await page.locator('.settingsWindow').getByRole('button', { name: 'Close', exact: true }).click()
    await expect(page.locator('.settingsWindow')).toHaveCount(0)
    await verifyPlaylistSwipeRemoval(page, session)
  })
})

for (const context of ['Invidious sharing', 'public playlist']) {
  test.describe(`copy swipe with ${context}`, () => {
    const publicPlaylist = context === 'public playlist'
    test.use({
      seed: {
        settings: { currentLocale: 'en-US', backendFallback: !publicPlaylist, saveVideoHistoryWithLastViewedPlaylist: true },
        history: [{ ...SWIPE_VIDEO, ...(publicPlaylist ? { lastViewedPlaylistId: 'PLswipe-test', lastViewedPlaylistType: 'youtube' } : {}) }],
      }
    })
    test('copies the mapped submenu action without opening the menu or navigating', async ({ page, app }) => {
      await page.setViewportSize({ width: 375, height: 812 })
      await goTo(page, 'history')
      const session = await page.context().newCDPSession(page)
      await session.send('Emulation.setTouchEmulationEnabled', { enabled: true })
      await verifyCopySwipe(page, session, () => app.electronApp.evaluate(({ clipboard }) => clipboard.readText()),
        `https://youtu.be/${SWIPE_VIDEO.videoId}${publicPlaylist ? '?list=PLswipe-test' : ''}`)
      await expect(page.locator('.mobileLinkActions')).toHaveCount(0)
    })
  })
}

for (const surface of ['history', 'downloads']) {
  test.describe(`reverse swipe on ${surface}`, () => {
    const destination = path.join(repoRoot, 'e2e/fixtures/media/demo.webm')
    test.use({
      seed: {
        settings: { enableDownloads: true },
        history: [SWIPE_VIDEO],
        downloads: [{
          id: 2242,
          videoId: SWIPE_VIDEO.videoId,
          title: SWIPE_VIDEO.title,
          status: 'completed',
          mode: 'video',
          destination,
          destinations: [destination],
          files: [{ videoId: SWIPE_VIDEO.videoId, path: destination, duration: 60, extension: 'webm' }],
        }],
      }
    })
    test('toggles queue and watched actions and offers download removal', async ({ page }) => {
      await page.setViewportSize({ width: 480, height: 900 })
      await goTo(page, surface)
      const session = await page.context().newCDPSession(page)
      await session.send('Emulation.setTouchEmulationEnabled', { enabled: true })
      const target = page.locator(surface === 'history' ? '.ft-list-video .title' : '.downloadRow h3').first()
      await page.evaluate(() => window.$store.commit('setThumbnailLeftSwipeAction', 'download'))
      await swipeAction(page, session, target, 'Remove File')
      await expect(page.getByRole('dialog', { name: 'Remove downloaded file?', exact: true })).toBeVisible()
      await page.getByRole('button', { name: 'Cancel', exact: true }).click()
      await verifyReverseSwipes(page, session, target)
    })
    if (surface === 'downloads') {
      test('saves a downloaded video in playlists and copies its link', async ({ page, app }) => {
        await page.setViewportSize({ width: 480, height: 900 })
        await goTo(page, surface)
        const session = await page.context().newCDPSession(page)
        await session.send('Emulation.setTouchEmulationEnabled', { enabled: true })
        const target = page.locator('.downloadRow h3').first()
        const configure = action => page.evaluate(action => window.$store.commit('setThumbnailLeftSwipeAction', action), action)
        const isBookmarked = () => page.evaluate(id => window.$store.getters.getQuickBookmarkVideoIds.has(id), SWIPE_VIDEO.videoId)
        await configure('quickBookmark')
        await swipeAction(page, session, target, /^Add to /)
        await expect.poll(isBookmarked).toBe(true)
        await swipeAction(page, session, target, /^Remove from /)
        await expect.poll(isBookmarked).toBe(false)
        await configure('copyYoutube')
        await swipeAction(page, session, target, 'Copy YouTube Link')
        await expect.poll(() => app.electronApp.evaluate(({ clipboard }) => clipboard.readText())).toBe(`https://youtu.be/${SWIPE_VIDEO.videoId}`)
        await configure('addToPlaylist')
        await swipeAction(page, session, target, 'Add to playlist')
        // The picker opens above the window that lists the downloads
        const playlist = page.locator('.phonePlaylistPicker').getByText('Favorites', { exact: true })
        await playlist.click()
        await expect.poll(() => page.evaluate(id => window.$store.getters.getPlaylistVideoCounts.has(id), SWIPE_VIDEO.videoId)).toBe(true)
      })
    }
  })
}

test.describe('swipe download removal', () => {
  test.use({
    // eslint-disable-next-line no-empty-pattern -- Playwright fixture signature
    seed: async ({}, use, testInfo) => {
      const destination = testInfo.outputPath('download.webm')
      await mkdir(path.dirname(destination), { recursive: true })
      await copyFile(path.join(repoRoot, 'e2e/fixtures/media/demo.webm'), destination)
      await use({
        settings: { enableDownloads: true },
        history: [SWIPE_VIDEO],
        downloads: [{
          id: 2242,
          videoId: SWIPE_VIDEO.videoId,
          title: SWIPE_VIDEO.title,
          status: 'completed',
          mode: 'video',
          destination,
          destinations: [destination],
          files: [{ videoId: SWIPE_VIDEO.videoId, path: destination, duration: 60, extension: 'webm' }],
        }],
      })
    },
  })
  test('refreshes a missing file after removal fails and offers downloading again', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 480, height: 900 })
    await goTo(page, 'history')
    await page.evaluate(() => window.$store.commit('setThumbnailLeftSwipeAction', 'download'))
    await expect.poll(() => page.evaluate(() => window.$store.getters.getYtDlpDownloads[2242]?.availability)).toBe('available')
    await unlink(testInfo.outputPath('download.webm'))
    const session = await page.context().newCDPSession(page)
    await session.send('Emulation.setTouchEmulationEnabled', { enabled: true })
    const target = page.locator('.ft-list-video .title').first()
    await swipeAction(page, session, target, 'Remove File')
    await page.getByRole('button', { name: 'Move to Trash', exact: true }).click()
    await expect.poll(() => page.evaluate(() => window.$store.getters.getYtDlpDownloads[2242]?.availability)).toBe('missing')
    await swipeAction(page, session, target, 'Download')
    await expect(page.getByRole('dialog', { name: SWIPE_VIDEO.title, exact: true })).toBeVisible()
  })

  test('deletes a download permanently without the trash', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 480, height: 900 })
    await goTo(page, 'history')
    await page.evaluate(() => window.$store.commit('setThumbnailLeftSwipeAction', 'download'))
    await expect.poll(() => page.evaluate(() => window.$store.getters.getYtDlpDownloads[2242]?.availability)).toBe('available')
    const session = await page.context().newCDPSession(page)
    await session.send('Emulation.setTouchEmulationEnabled', { enabled: true })
    await swipeAction(page, session, page.locator('.ft-list-video .title').first(), 'Remove File')
    await page.getByRole('button', { name: 'Delete Permanently', exact: true }).click()
    await expect.poll(() => page.evaluate(() => window.$store.getters.getYtDlpDownloads[2242])).toBeUndefined()
    expect(existsSync(testInfo.outputPath('download.webm'))).toBe(false)
  })
})
