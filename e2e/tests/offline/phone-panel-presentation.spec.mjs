import { test, expect, setPlayerFullscreen, setWindowSize, waitForBottomSheet } from '../../helpers/app.mjs'
import { openMockedVideo } from '../../helpers/player.mjs'
import { mockPlayableWatchPage, watchViewHandle } from '../../helpers/watch.mjs'

/** Opens SponsorBlock info from the toolbar's More menu, where phones keep it */
async function openSponsorBlockInfo(page) {
  await page.locator('.videoOptions .moreActions > button').click()
  // The sheet's actions move while it slides in
  await waitForBottomSheet(page)
  await page.locator('.moreActionsList').getByRole('button', { name: 'Open SponsorBlock info', exact: true }).click()
}

test.use({ seed: { settings: { animationSpeed: 0, videoPlaybackEngine: 'built-in', ytDlpPlaybackEngineDefaultMigration: true } } })

test('phone sheet header controls preserve taps and allow touch drags', { tag: '@scale' }, async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await openMockedVideo(page)
  await setWindowSize(app, page, { width: 480, height: 800 })
  const watch = await watchViewHandle(page)
  const sheet = page.locator('.dockedSheet[open]')
  const hide = sheet.locator('.mobileSheetHeader').getByRole('button', { name: 'Hide Comments', exact: true })
  const session = await page.context().newCDPSession(page)
  await session.send('Emulation.setTouchEmulationEnabled', { enabled: true })
  async function gesture(target, distance = 0) {
    await expect(sheet).toHaveCSS('transform', 'none')
    const bounds = await target.boundingBox()
    const point = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
    if (distance) {
      for (let step = 1; step <= 5; step++) {
        await page.waitForTimeout(50)
        await session.send('Input.dispatchTouchEvent', {
          type: 'touchMove', touchPoints: [{ ...point, y: point.y + distance * step / 5 }]
        })
      }
    }
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  await watch.evaluate(vm => vm.openPhonePanel('comments'))
  await expect(sheet.locator('.comment').first()).toBeVisible()
  await gesture(hide, 2)
  await expect(sheet.getByText('Click to View Comments', { exact: true })).toBeVisible()
  await gesture(sheet.getByText('Click to View Comments', { exact: true }))
  await expect(sheet.locator('.comment').first()).toBeVisible()

  const top = (await sheet.boundingBox()).y
  await gesture(hide, 30)
  await expect(sheet.locator('.comment').first()).toBeVisible()
  await expect.poll(async () => (await sheet.boundingBox()).y).toBeCloseTo(top, 0)

  for (const target of [sheet.locator('.mobileSheetHeader h3'), hide, sheet.locator('.mobileSheetHeader > button').last()]) {
    await gesture(target, 110)
    await expect(sheet).toHaveCount(0)
    await watch.evaluate(vm => vm.openPhonePanel('comments'))
    await expect(sheet.locator('.comment').first()).toBeVisible()
  }
  await gesture(sheet.locator('.mobileSheetHeader > button').last())
  await expect(sheet).toHaveCount(0)
  await session.detach()
})

test('portrait Shorts actions open phone sheets instead of side panels', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page, { captionVideoIds: ['jNQXAC9IVRw'] })
  await openMockedVideo(page)
  await setWindowSize(app, page, { width: 480, height: 800 })
  const watch = await watchViewHandle(page)
  await watch.evaluate(async vm => {
    vm.useCustomShortsPlayerForCurrentVideo = true
    vm.updateShortsPlayerState(30, [{ width: 360, height: 640 }])
    await vm.$nextTick()
  })
  await expect(page.locator('.ftVideoPlayer')).toHaveClass(/shortsPlayer/)
  expect(await watch.evaluate(vm => ({
    phoneLayout: vm.phoneLayout,
    portraitLayout: vm.portraitLayout,
    shortsPhonePanelsEnabled: vm.shortsPhonePanelsEnabled
  }))).toEqual({ phoneLayout: true, portraitLayout: true, shortsPhonePanelsEnabled: true })
  const video = page.locator('.ftVideoPlayer video')
  await expect(video).toHaveJSProperty('paused', false)

  for (const [action, title] of [
    ['.shortsExternalTitleButton', 'Video information'],
    ['.shortsCommentsAction button', 'Comments'],
    ['.shortsComponentAction button[title="Show transcript"]', 'Transcript']
  ]) {
    // Electron keeps its desktop side navigation over the title at this width.
    await page.locator(action).evaluate(button => button.click())
    const sheet = page.locator('.dockedSheet[open]')
    await expect(sheet).toBeVisible()
    await expect(video).toHaveJSProperty('paused', false)
    if (title === 'Video information') {
      await expect(sheet.locator('.shortsAuxPanelTarget')).toHaveCSS('overflow-y', 'visible')
    }
    await expect.poll(async () => {
      const { top, height } = await sheet.evaluate(el => el.getBoundingClientRect())
      return height / (top + height)
    }).toBeGreaterThan(0.68)
    await expect.poll(async () => {
      const { top, height } = await sheet.evaluate(el => el.getBoundingClientRect())
      return height / (top + height)
    }).toBeLessThan(0.72)
    await expect(sheet.locator('.mobileSheetHeader').getByRole('heading', { name: title })).toBeVisible()
    await expect(page.locator('.shortsAuxPanelOpen, .shortsCommentsPanelOpen')).toHaveCount(0)
    await sheet.locator('.mobileSheetHeader').getByRole('button', { name: 'Close' }).click()
    await expect(sheet).toHaveCount(0)
  }

  await watch.evaluate(vm => vm.$store.dispatch('updateUseSponsorBlock', true))
  const sponsorAction = page.locator('.shortsComponentAction button[title="Open SponsorBlock info"]')
  await expect(sponsorAction).toHaveCount(1)
  await sponsorAction.evaluate(button => button.click())
  await expect(page.locator('.dockedSheet[open]')).toBeVisible()
  await expect(video).toHaveJSProperty('paused', false)
  await expect(page.locator('.dockedSheet[open] .mobileSheetHeader .sponsorBlockHeader')).toHaveCount(1)
  await expect(page.locator('.shortsAuxPanelOpen')).toHaveCount(0)
  await page.locator('.dockedSheet[open] .mobileSheetHeader').getByRole('button', { name: 'Close' }).click()
  await expect(page.locator('.dockedSheet[open]')).toHaveCount(0)
  await sponsorAction.evaluate(button => button.click())
  await expect(page.locator('.dockedSheet[open]')).toBeVisible()
  await watch.evaluate(vm => vm.$store.dispatch('updateUseSponsorBlock', false))
  await expect(page.locator('.dockedSheet[open]')).toHaveCount(0)
  expect(await watch.evaluate(vm => vm.mobilePanel)).toBeNull()

  await watch.evaluate(vm => {
    vm.videoChapters = [{ title: 'Chapter one', timestamp: '0:00', startSeconds: 0 }]
    vm.openShortsPhonePanel('chapters')
  })
  const chaptersSheet = page.locator('.dockedSheet[open]')
  await expect(chaptersSheet).toBeVisible()
  await expect(chaptersSheet).toContainText('Chapter one')
  await expect(video).toHaveJSProperty('paused', false)
  await chaptersSheet.locator('.mobileSheetHeader').getByRole('button', { name: 'Close' }).click()
  await expect(chaptersSheet).toHaveCount(0)
  expect(await watch.evaluate(vm => vm.showSidebarChapters)).toBe(false)

  await setPlayerFullscreen(page, true)
  // Without a window manager the fullscreen window briefly takes the landscape
  // screen size before it returns to its phone bounds.
  await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(480)
  await expect.poll(() => watch.evaluate(vm => vm.shortsPhonePanelsEnabled)).toBe(true)
  await page.locator('.playerFullscreenTitleOverlay').evaluate(title => title.click())
  await expect.poll(() => page.locator('.ftVideoPlayer').evaluate(player => document.fullscreenElement === player)).toBe(false)
  await expect(page.locator('.dockedSheet[open]')).toBeVisible()
  await expect(page.locator('.fullscreenMetadataOverlay.open')).toHaveCount(0)
})

test('phone SponsorBlock info opens in a phone sheet instead of below the description', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await openMockedVideo(page)
  await setWindowSize(app, page, { width: 480, height: 800 })
  const watch = await watchViewHandle(page)
  await watch.evaluate(vm => vm.$store.dispatch('updateUseSponsorBlock', true))
  const sheet = page.locator('.dockedSheet[open]')
  await openSponsorBlockInfo(page)
  await expect(sheet).toBeVisible()
  await expect(sheet.locator('.mobileSheetHeader .sponsorBlockHeader')).toHaveCount(1)
  await expect(page.locator('.watchVideoSponsorBlock:visible')).toHaveCount(1)
  await expect(sheet.locator('.watchVideoSponsorBlock')).toBeVisible()

  const sponsorSheet = page.getByRole('dialog', { name: 'SponsorBlock' })
  await watch.evaluate(vm => vm.openPhonePanel('description'))
  await expect(page.getByRole('dialog', { name: 'Description' })).toBeVisible()
  await expect(sponsorSheet).toHaveCount(0)
  await expect(page.locator('.watchVideoSponsorBlock:visible')).toHaveCount(0)
  await watch.evaluate(vm => vm.toggleSponsorBlockInfo())
  await expect(sponsorSheet).toBeVisible()
  await expect(sheet).toHaveCount(1)
  await watch.evaluate(vm => vm.toggleSponsorBlockInfo())
  await expect(sheet).toHaveCount(0)
  expect(await watch.evaluate(vm => vm.showSidebarSponsorBlock)).toBe(false)
  await openSponsorBlockInfo(page)
  await expect(sponsorSheet).toBeVisible()

  await sheet.locator('.mobileSheetHeader').getByRole('button', { name: 'Close' }).click()
  await expect(sheet).toHaveCount(0)
  expect(await watch.evaluate(vm => ({ open: vm.showSidebarSponsorBlock, panel: vm.mobilePanel })))
    .toEqual({ open: false, panel: null })
  await expect(page.locator('.watchVideoSponsorBlock:visible')).toHaveCount(0)
})

test('phone fullscreen SponsorBlock action moves the open sheet into the fullscreen dock', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await (await openMockedVideo(page)).evaluate(video => video.pause())
  await setWindowSize(app, page, { width: 480, height: 800 })
  await page.setViewportSize({ width: 480, height: 800 })
  const watch = await watchViewHandle(page)
  await watch.evaluate(vm => vm.$store.dispatch('updateUseSponsorBlock', true))
  await openSponsorBlockInfo(page)
  const sheet = page.locator('.dockedSheet[open]')
  await expect(sheet).toBeVisible()
  const player = page.locator('.ftVideoPlayer')
  await player.evaluate(element => element.requestFullscreen())
  await expect(sheet).toHaveCount(0)
  await player.locator('.fullscreenSponsorBlockToggle').click({ force: true })
  const overlay = page.locator('.fullscreenSponsorBlockOverlay.open')
  await expect(overlay.locator('.watchVideoSponsorBlock')).toBeVisible()
  await page.waitForTimeout(500)
  await expect(overlay.locator('.watchVideoSponsorBlock')).toBeVisible()
  expect(await watch.evaluate(vm => vm.showSidebarSponsorBlock)).toBe(true)
})

for (const mode of ['browser', 'pip']) {
  test(`phone panel survives ${mode} and clamps shorter content`, { tag: '@scale' }, async ({ app, page, uiScale }) => {
    await mockPlayableWatchPage(app, page)
    await openMockedVideo(page)
    await setWindowSize(app, page, { width: 480, height: 800 })
    if (mode === 'browser') await page.setViewportSize({ width: Math.round(480 * 100 / uiScale), height: Math.round(800 * 100 / uiScale) })
    const watch = await watchViewHandle(page)
    await watch.evaluate(vm => {
      vm.videoDescription = 'Description line\n'.repeat(100)
      vm.videoDescriptionHtml = ''
      vm.openPhonePanel('description')
    })
    const sheet = page.locator('.dockedSheet[open]')
    await expect(sheet).toBeVisible()
    await expect(sheet).toHaveCSS('transform', 'none')
    const description = await sheet.locator('.description').elementHandle()
    await description.evaluate(el => { el.textContent = 'Description line\n'.repeat(100) })
    const viewport = sheet.locator('.phonePanelScroller')
    await expect.poll(() => viewport.evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThan(100)
    await viewport.evaluate(el => { el.scrollTop = el.scrollHeight })
    const position = await viewport.evaluate(el => el.scrollTop)
    const player = page.locator('.ftVideoPlayer')
    for (const shorten of [false, true]) {
      await player.evaluate((el, mode) => {
        if (mode === 'browser') return el.requestFullscreen()
        else document.body.classList.add('androidPictureInPicture')
      }, mode)
      await expect(sheet).toHaveCount(0)
      if (mode === 'pip') await setWindowSize(app, page, { width: 450, height: 270 })
      // The views and date above the description take half the panel at 125%
      // UI scale, so hide them too for the content to fit.
      if (shorten) {
        await description.evaluate(el => {
          el.textContent = 'Short description'
          el.parentElement.querySelector('.descriptionStats').style.display = 'none'
        })
      }
      if (mode === 'pip') await setWindowSize(app, page, { width: 480, height: 800 })
      await player.evaluate((el, mode) => {
        if (mode === 'browser') return document.exitFullscreen()
        else document.body.classList.remove('androidPictureInPicture')
      }, mode)
      await expect(sheet).toBeVisible()
      await expect.poll(async () => {
        const panel = await sheet.boundingBox()
        const video = await player.boundingBox()
        return Math.abs(panel.y - video.y - video.height)
      }).toBeLessThan(2)
      if (!shorten) {
        // At fractional zoom the restored boundary can round by one device pixel.
        await expect.poll(() => viewport.evaluate((el, position) => (
          Math.abs(el.scrollTop - position) * devicePixelRatio
        ), position)).toBeLessThanOrEqual(1.01)
        await expect(viewport.locator('.os-scrollbar-vertical')).not.toHaveClass(/os-scrollbar-unusable/)
      } else {
        await expect.poll(() => viewport.evaluate(el => el.scrollTop)).toBe(0)
        await expect(viewport.locator('.os-scrollbar-vertical')).toHaveClass(/os-scrollbar-unusable/)
        await expect.poll(() => viewport.evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1)
      }
    }
  })
}

test('comments retain their inner scroll position through fullscreen rotation and clamp on PiP return', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await openMockedVideo(page)
  await setWindowSize(app, page, { width: 480, height: 800 })
  await page.setViewportSize({ width: 480, height: 800 })
  await page.locator('.phoneCommentsButton').click()
  const sheet = page.locator('.dockedSheet[open]')
  const viewport = sheet.locator('.commentsContentWrapper')
  await expect(sheet.locator('.comment').first()).toBeVisible()
  await expect.poll(() => viewport.evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThan(800)
  await viewport.evaluate(el => { el.scrollTop = 800 })
  const player = page.locator('.ftVideoPlayer')
  await player.evaluate(el => el.requestFullscreen())
  await expect(sheet).toHaveCount(0)
  await page.setViewportSize({ width: 800, height: 480 })
  await page.evaluate(() => document.exitFullscreen())
  await page.setViewportSize({ width: 480, height: 800 })
  await expect(sheet).toBeVisible()
  await expect.poll(() => viewport.evaluate(el => el.scrollTop)).toBeCloseTo(800, 0)
  await viewport.evaluate(el => { el.scrollTop = el.scrollHeight })
  const comments = await sheet.locator('.comment').first().locator('..').elementHandle()
  await page.evaluate(() => document.body.classList.add('androidPictureInPicture'))
  await expect(sheet).toHaveCount(0)
  await comments.evaluate(el => { el.textContent = 'Only remaining comment' })
  await page.evaluate(() => document.body.classList.remove('androidPictureInPicture'))
  await expect(sheet).toBeVisible()
  await expect.poll(() => viewport.evaluate(el => el.scrollTop)).toBe(0)
  await expect(viewport.locator('.os-scrollbar-vertical')).toHaveClass(/os-scrollbar-unusable/)
})

test('fullscreen playlist action opens above a suspended phone panel', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await openMockedVideo(page)
  await setWindowSize(app, page, { width: 480, height: 800 })
  await page.setViewportSize({ width: 480, height: 800 })
  const watch = await watchViewHandle(page)
  await watch.evaluate(vm => vm.openPhonePanel('description'))
  const panel = page.locator('.dockedSheet[open]')
  await expect(panel).toBeVisible()
  const player = page.locator('.ftVideoPlayer')
  await player.evaluate(el => el.requestFullscreen())
  await expect(panel).toHaveCount(0)
  await player.locator('.fullscreenPlaylistAction > button').click({ force: true })
  const picker = page.locator('.mobileSheet[open]')
  await expect(picker.locator('.playlistSearch')).toBeVisible()
  await expect(picker.locator('.playlistSearch input')).toHaveAttribute('placeholder', 'Search in playlists')
  await expect(picker.locator('.textInputLabelText')).toHaveCount(0)
  await expect(picker.locator('.playlistSearch input')).toHaveAccessibleName('Search in playlists')
  expect(await picker.evaluate(el => el.matches(':modal'))).toBe(true)
  await picker.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(picker).toHaveCount(0)
  await page.evaluate(() => document.exitFullscreen())
  await expect(panel).toBeVisible()
  await expect(panel).toContainText('Description')
  await expect(page.locator('.playlistSearch')).toHaveCount(0)
})
