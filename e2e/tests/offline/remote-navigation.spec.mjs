import { expect, goTo, goToSettingsSection, setWindowSize, test } from '../../helpers/app.mjs'
import { activeTab, openMockedVideo } from '../../helpers/player.mjs'
import { mockPlayableWatchPage } from '../../helpers/watch.mjs'

test.use({
  seed: {
    settings: {
      baseTheme: 'dark',
      videoPlaybackEngine: 'built-in',
      ytDlpPlaybackEngineDefaultMigration: true
    }
  }
})

/**
 * Switches to the interface of TVs, whose remotes send their D-pad as arrow
 * keys and Enter, as MainActivity.java does once a TV box's remote is used.
 * @param {import('@playwright/test').Page} page
 */
async function useTelevision(page) {
  await page.evaluate(() => window.dispatchEvent(new Event('opentubex:remote-used')))
  await expect(page.locator('html')).toHaveClass(/\bappTelevision\b/)
}

test('a TV remote plays and seeks from the video and moves the focus around it', async ({ app, attachScreenshot, page }) => {
  await mockPlayableWatchPage(app, page)
  await useTelevision(page)
  const video = await openMockedVideo(page)
  const container = page.locator(`${activeTab} .shaka-video-container`)
  const seekBar = container.locator('.shaka-seek-bar')
  const time = () => video.evaluate(element => element.currentTime)
  const volume = await video.evaluate(element => element.volume)

  await container.focus()
  await page.keyboard.press('Enter')
  await expect.poll(() => video.evaluate(element => element.paused)).toBe(true)
  await attachScreenshot('focused video on a TV')

  let start = await time()
  await page.keyboard.press('ArrowRight')
  await expect.poll(time).toBeGreaterThan(start + 1)
  await expect(container).toBeFocused()

  // Down reveals the controls and moves into them, where the seek bar still seeks.
  await page.keyboard.press('ArrowDown')
  await expect(seekBar).toBeFocused()
  start = await time()
  await page.keyboard.press('ArrowLeft')
  await expect.poll(time).toBeLessThan(start - 1)

  // Up from the seek bar returns to the video.
  await page.keyboard.press('ArrowUp')
  await expect(container).toBeFocused()

  // Below the player, the D-pad moves through the page instead of seeking or changing the volume.
  await page.keyboard.press('ArrowDown')
  await expect(seekBar).toBeFocused()
  start = await time()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(page.locator(`${activeTab} .ftVideoPlayer :focus`)).toHaveCount(0)
  await expect(page.locator(`${activeTab} :focus`)).toHaveCount(1)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowLeft')
  expect(await time()).toBe(start)
  expect(await video.evaluate(element => element.volume)).toBe(volume)

  await page.keyboard.press('ArrowUp')
  await expect(page.locator(`${activeTab} .ftVideoPlayer :focus`)).toHaveCount(1)
  expect(await video.evaluate(element => element.volume)).toBe(volume)
})

test('a TV remote plays the mini player that follows to another tab', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await useTelevision(page)
  await openMockedVideo(page)
  const player = page.locator('.ftVideoPlayer').first()
  // Not the active tab's video once the new tab opens.
  const paused = () => player.locator('video').evaluate(element => element.paused)
  await expect.poll(paused).toBe(false)

  await page.locator('.tabBar .newTabButton').click()
  await expect(player).toHaveClass(/scrollMiniPlayer/)
  await player.focus()
  await page.keyboard.press('Enter')
  await expect.poll(paused).toBe(true)
})

test('a TV remote changes settings only once they are selected', async ({ page }) => {
  await useTelevision(page)
  const playbackSettings = await goToSettingsSection(page, 'playback')

  // Moving past a closed select keeps its value.
  const select = playbackSettings.locator('.select-text').first()
  const selectedValue = await select.locator('.selectedValue').textContent()
  await select.focus()
  await page.keyboard.press('ArrowDown')
  await expect(select).not.toBeFocused()
  await expect(select.locator('.selectedValue')).toHaveText(selectedValue)

  const toggle = playbackSettings.locator('input.switch-input:enabled').first()
  const checked = await toggle.isChecked()
  await toggle.focus()
  await page.keyboard.press('Enter')
  await expect(toggle).toBeChecked({ checked: !checked })

  const slider = playbackSettings.locator('input[type="range"]:enabled').first()
  const value = await slider.inputValue()
  await slider.focus()
  await page.keyboard.press('Enter')
  await expect(slider).toHaveAttribute('data-gamepad-active', 'true')
  await page.keyboard.press('ArrowRight')
  await expect(slider).not.toHaveValue(value)
  await page.keyboard.press('Enter')
  await expect(slider).not.toHaveAttribute('data-gamepad-active')

  const adjustedValue = await slider.inputValue()
  await page.keyboard.press('ArrowDown')
  await expect(slider).not.toBeFocused()
  await expect(slider).toHaveValue(adjustedValue)
})

test('a TV remote moves through a sheet that opens over the page', async ({ app, page }) => {
  // TVs lay out 960 × 540 CSS pixels, where menus open as sheets.
  await setWindowSize(app, page, { width: 960, height: 540 })
  await useTelevision(page)
  await page.locator('.profileTrigger').focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('.quickSettingsMenu.phoneQuickSettings')).toBeVisible()
  const sheet = page.getByRole('dialog', { name: 'Quick settings' })

  await page.keyboard.press('ArrowDown')
  const focused = sheet.locator(':focus')
  await expect(focused).toHaveCount(1)
  const first = await focused.evaluate(element => element.outerHTML)
  await page.keyboard.press('ArrowDown')
  await expect(focused).toHaveCount(1)
  expect(await focused.evaluate(element => element.outerHTML)).not.toBe(first)
})

test.describe('with a watched video', () => {
  test.use({
    seed: {
      history: [{
        _id: 'jNQXAC9IVRw',
        videoId: 'jNQXAC9IVRw',
        title: 'Remote control test video',
        author: 'Test Channel',
        authorId: 'UC0000000000000000000000',
        published: 1700000000000,
        timeWatched: 1700000000000,
        description: '',
        viewCount: 1234,
        lengthSeconds: 60,
        watchProgress: 10,
        isWatched: false,
        isLive: false,
        type: 'video'
      }]
    }
  })

  test('holding a TV remote\'s center opens a video\'s menu, and a press opens the video', async ({ page }) => {
    await goTo(page, 'history')
    await useTelevision(page)
    const title = page.locator('.ft-list-video .title').first()
    const url = page.url()

    await title.focus()
    // Remotes repeat the key while it is held.
    await page.keyboard.down('Enter')
    await page.keyboard.down('Enter')
    await page.keyboard.up('Enter')
    const menu = page.locator('.mobileLinkActions')
    await expect(menu).toBeVisible()
    await expect(menu.locator('strong')).toHaveText('Remote control test video')
    expect(page.url()).toBe(url)
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)

    await title.focus()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/#\/watch\/jNQXAC9IVRw/)
  })
})

test.describe('with a quick bookmark playlist', () => {
  test.use({
    seed: {
      history: [{
        _id: 'jNQXAC9IVRw',
        videoId: 'jNQXAC9IVRw',
        title: 'Remote control test video',
        author: 'Test Channel',
        authorId: 'UC0000000000000000000000',
        published: 1700000000000,
        timeWatched: 1700000000000,
        description: '',
        viewCount: 1234,
        lengthSeconds: 60,
        watchProgress: 10,
        isWatched: false,
        isLive: false,
        type: 'video'
      }]
    }
  })

  const watchLaterIds = page => page.evaluate(() => window.$store.getters.getPlaylist('watchLater').videos.map(video => video.videoId))

  test('a held TV remote\'s center and one more press save a video to the quick bookmark playlist, and the same remove it', async ({ page, attachScreenshot }) => {
    await goTo(page, 'history')
    await page.evaluate(() => window.$store.dispatch('updateActiveQuickBookmarkTarget', 'watchLater'))
    await useTelevision(page)
    const title = page.locator('.ft-list-video .title').first()
    const menu = page.locator('.mobileLinkActions')
    const quickBookmark = menu.locator('.mobileThumbnailActionRow button[data-television-focus]')

    for (const saved of [true, false]) {
      await title.focus()
      await page.keyboard.down('Enter')
      await page.keyboard.down('Enter')
      await page.keyboard.up('Enter')
      await expect(menu).toBeVisible()
      await expect(quickBookmark).toBeFocused()
      await expect(quickBookmark).toHaveText('Watch Later')
      await expect(quickBookmark).toHaveAttribute('aria-checked', String(!saved))
      if (saved) await attachScreenshot('held video menu on a TV, the quick bookmark focused')
      await page.keyboard.press('Enter')
      await expect(menu).toHaveCount(0)
      await expect.poll(() => watchLaterIds(page)).toEqual(saved ? ['jNQXAC9IVRw'] : [])
    }
  })

  test('the playlist pickers on a TV start on the first playlist instead of the search', async ({ page }) => {
    await goTo(page, 'history')
    await useTelevision(page)

    // Save in a held video's menu
    await page.locator('.ft-list-video .title').first().focus()
    await page.keyboard.down('Enter')
    await page.keyboard.down('Enter')
    await page.keyboard.up('Enter')
    await page.locator('.mobileLinkActions').getByRole('menuitem', { name: 'Save, Add to Playlist' }).focus()
    await page.keyboard.press('Enter')
    const row = page.locator('.addToPlaylistDropdown').getByRole('option').first()
    await expect(row).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(row).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('Escape')
    await expect(page.locator('.addToPlaylistDropdown')).toHaveCount(0)

    // The prompt for several videos, also after creating a playlist from it
    await page.evaluate(() => window.$store.dispatch('showAddToPlaylistPromptForManyVideos', {
      videos: ['aaaaaaaaaaa', 'bbbbbbbbbbb'].map(videoId => ({ videoId, title: videoId, author: 'Test Channel', lengthSeconds: 60 }))
    }))
    const first = page.locator('.playlists-container .ft-playlist-selector').first()
    await expect(first).toBeFocused()
    await page.getByRole('button', { name: 'Create New Playlist' }).focus()
    await page.keyboard.press('Enter')
    await page.locator('.playlistNameInput input').fill('Created on a TV')
    await page.getByRole('button', { name: 'Create', exact: true }).focus()
    await page.keyboard.press('Enter')
    await expect(first).toContainText('Created on a TV')
    await expect(first).toBeFocused()
  })
})
