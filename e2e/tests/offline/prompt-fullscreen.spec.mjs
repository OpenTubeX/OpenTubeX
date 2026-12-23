import { clickInFullscreen, setPlayerFullscreen, setWindowSize, test, expect } from '../../helpers/app.mjs'
import { openMockedVideo } from '../../helpers/player.mjs'
import { mockPlayableWatchPage } from '../../helpers/watch.mjs'

test.use({
  seed: {
    settings: {
      videoPlaybackEngine: 'built-in',
      ytDlpPlaybackEngineDefaultMigration: true
    }
  }
})

/**
 * Chromium exits fullscreen on Escape before the page sees the key, but
 * Playwright's key presses skip that browser-side handling.
 */
async function pressBrowserEscape(app, page) {
  await app.electronApp.evaluate(({ webContents }, url) => {
    const contents = webContents.getAllWebContents().find(contents => contents.getURL() === url)
    contents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
    contents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
  }, page.url())
}

const zooVideo = { videoId: 'jNQXAC9IVRw', title: 'Me at the zoo', author: 'jawed', lengthSeconds: 19 }
const showAddToPlaylistPrompt = (page, videos = [zooVideo]) => page.evaluate(videos =>
  window.$store.dispatch('showAddToPlaylistPromptForManyVideos', { videos }), videos)

test('closes a prompt opened in player fullscreen when Escape exits fullscreen', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await openMockedVideo(page)
  await setPlayerFullscreen(page, true)

  await showAddToPlaylistPrompt(page)
  await expect(page.locator(':fullscreen .prompt')).toBeVisible()

  await pressBrowserEscape(app, page)

  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull()
  await expect(page.locator('.prompt')).toHaveCount(0)
  await expect(page.locator('.app')).not.toHaveAttribute('inert')
})

test('keeps the prompt behind a nested prompt open when Escape exits player fullscreen', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await openMockedVideo(page)
  await setPlayerFullscreen(page, true)

  await showAddToPlaylistPrompt(page)
  const addPrompt = page.getByRole('dialog', { name: 'Select a playlist to add your video to', exact: true })
  await clickInFullscreen(addPrompt.getByRole('button', { name: 'Create new Playlist', exact: true }))
  await expect(page.locator(':fullscreen .prompt')).toHaveCount(2)

  await pressBrowserEscape(app, page)

  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull()
  await expect(page.locator('.prompt')).toHaveCount(1)
  await expect(page.locator('.app > .prompt:not([inert])')).toHaveCount(1)
  await expect(addPrompt).toBeVisible()
  await addPrompt.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(addPrompt).toHaveCount(0)
})

test('moves a busy prompt out of player fullscreen when Escape exits it', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await openMockedVideo(page)
  await setPlayerFullscreen(page, true)

  await page.evaluate(() => window.dispatchEvent(new Event('opentubex:open-tab-organizer')))
  await clickInFullscreen(page.locator(':fullscreen .tabOrganizerBackdrop').getByRole('button', { name: 'Create Group', exact: true }))
  const groupPrompt = page.getByRole('dialog', { name: 'Create Group', exact: true })
  // The textbox is in player fullscreen, see clickInFullscreen.
  await groupPrompt.getByRole('textbox').fill('Research', { force: true })
  // Hold group creation open so the prompt stays busy.
  await app.electronApp.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('tabs-create-group')
    ipcMain.handle('tabs-create-group', () => new Promise(resolve => { globalThis.__e2eFinishCreateGroup = resolve }))
  })
  await clickInFullscreen(groupPrompt.getByRole('button', { name: 'Create Group', exact: true }))
  await expect(page.locator(':fullscreen .prompt .promptCard[inert]')).toHaveCount(1)

  await pressBrowserEscape(app, page)

  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull()
  await expect(page.locator('.app > .prompt')).toHaveCount(1)
  await expect(groupPrompt).toBeVisible()
  await app.electronApp.evaluate(() => globalThis.__e2eFinishCreateGroup(null))
})

// Entering fullscreen can blur the focused button before fullscreenchange.
test('moves an open prompt into player fullscreen after its focus was lost', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await openMockedVideo(page)

  await showAddToPlaylistPrompt(page)
  const addPrompt = page.getByRole('dialog', { name: 'Select a playlist to add your video to', exact: true })
  const cancel = addPrompt.getByRole('button', { name: 'Cancel', exact: true })
  await cancel.focus()
  await cancel.blur()
  await page.keyboard.press('f')

  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.matches('.ftVideoPlayer'))).toBe(true)
  await expect(page.locator(':fullscreen .prompt')).toHaveCount(1)
  await expect(addPrompt).toBeVisible()
  await expect(cancel).toBeFocused()
})

test('keeps a prompt open behind a modal sheet when Escape exits player fullscreen', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await openMockedVideo(page)
  await setWindowSize(app, page, { width: 480, height: 800 })
  await setPlayerFullscreen(page, true)

  // Phones show a single video in the playlist sheet, so open the prompt for two
  await showAddToPlaylistPrompt(page, [zooVideo, { ...zooVideo, videoId: 'aaaaaaaaaaa' }])
  const addPrompt = page.getByRole('dialog', { name: 'Select a playlist to add your 2 videos to', exact: true })
  await clickInFullscreen(addPrompt.getByRole('button', { name: 'Search filters', exact: true }))
  await clickInFullscreen(addPrompt.locator('.sortSelect').getByRole('combobox'))
  await expect(page.locator(':fullscreen dialog:modal')).toHaveCount(1)

  await pressBrowserEscape(app, page)

  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull()
  await expect(page.locator('.app > .prompt')).toHaveCount(1)
  await expect(addPrompt).toBeVisible()
})

test('shows prompts and action sheets above Android rotation fullscreen and keeps them usable', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await openMockedVideo(page)
  // Android's rotation fullscreen shows the watch layout as a popover instead
  // of making it the fullscreen element.
  const layout = page.locator('.tabContent[aria-hidden="false"] .videoLayout')
  await layout.evaluate(element => {
    element.setAttribute('popover', 'manual')
    element.showPopover()
  })

  await page.evaluate(() => window.dispatchEvent(new CustomEvent('opentubex:mobile-context-menu', {
    detail: { title: 'Held video', actions: [{ label: 'Held action', run: () => { window.heldActionRan = true } }] }
  })))
  await layout.locator('.mobileLinkActions').getByRole('menuitem', { name: 'Held action', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.heldActionRan)).toBe(true)
  await expect(page.locator('.mobileLinkActions')).toHaveCount(0)

  await showAddToPlaylistPrompt(page)
  const addPrompt = page.getByRole('dialog', { name: 'Select a playlist to add your video to', exact: true })
  const search = addPrompt.getByRole('searchbox', { name: 'Search in playlists', exact: true })
  await expect(layout.locator('.prompt')).toHaveCount(1)
  await search.click()
  await page.keyboard.type('Music')
  await expect(search).toHaveValue('Music')

  // Turning the phone back to portrait ends it without Escape.
  await layout.evaluate(element => {
    element.hidePopover()
    element.removeAttribute('popover')
  })
  await expect(page.locator('.app > .prompt')).toHaveCount(1)
  await addPrompt.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(page.locator('.prompt')).toHaveCount(0)
})
