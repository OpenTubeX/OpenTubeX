import { test, expect, goTo, latestSettings, readDatastore, sel, setWindowSize } from '../../helpers/app.mjs'
import { openMockedVideo } from '../../helpers/player.mjs'
import { mockPlayableWatchPage } from '../../helpers/watch.mjs'

test.use({
  seed: {
    settings: {
      animationSpeed: 0,
      vimNavigation: true,
      videoPlaybackEngine: 'built-in',
      ytDlpPlaybackEngineDefaultMigration: true,
    }
  }
})

/**
 * Types the hint that the link hints show over the element.
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').Locator} target
 */
async function typeHintOf(page, target) {
  await expect(page.locator('.linkHints .linkHint').first()).toBeVisible()
  const label = await target.evaluate((element) => {
    const rect = element.getClientRects()[0]
    const hint = Array.from(document.querySelectorAll('.linkHint')).find((candidate) => {
      const hintRect = candidate.getBoundingClientRect()
      return Math.abs(hintRect.left - Math.max(rect.left, 0)) < 1 && Math.abs(hintRect.top - Math.max(rect.top, 0)) < 1
    })
    return hint?.textContent
  })
  expect(label).toMatch(/^[a-z]+$/)
  await page.keyboard.type(label)
  await expect(page.locator('.linkHints')).toHaveCount(0)
}

test('Vim-style keys scroll and open links, and a focused player keeps its shortcuts', async ({ app, page }) => {
  await setWindowSize(app, page, { width: 1200, height: 600 })
  await mockPlayableWatchPage(app, page)
  const video = await openMockedVideo(page)
  const scrollTop = () => page.evaluate(() => document.scrollingElement.scrollTop)

  // Off the player, its letter shortcuts go to the page.
  await page.locator(sel.searchInput).blur()
  await page.keyboard.press('j')
  await expect.poll(scrollTop).toBeGreaterThan(0)
  await page.keyboard.press('g')
  await page.keyboard.press('g')
  await expect.poll(scrollTop).toBe(0)
  await page.keyboard.press('k')
  expect(await video.evaluate(element => element.paused)).toBe(false)

  // The focused player keeps them.
  await page.locator('.ftVideoPlayer.shaka-video-container').focus()
  await page.keyboard.press('k')
  await expect.poll(() => video.evaluate(element => element.paused)).toBe(true)

  await page.locator('.ftVideoPlayer.shaka-video-container').blur()
  await page.keyboard.press('f')
  await typeHintOf(page, page.locator('.topNav .logo'))
  await expect(page).not.toHaveURL(/#\/watch\//)
  await page.keyboard.press('Shift+H')
  await expect(page).toHaveURL(/#\/watch\//)
})

test('Vim-style shortcuts take key sequences and may share keys with the player', async ({ app, page }) => {
  await goTo(page, 'settings')
  await page.getByRole('button', { name: 'Show Keyboard Shortcuts' }).click()
  await expect(page.locator('.shortcutSection h3').filter({ hasText: 'App: Vim-style navigation' })).toBeVisible()

  const scrollToTop = page.locator('[data-shortcut-path="APP.VIM.SCROLL_TO_TOP"]')
  await scrollToTop.click()
  await scrollToTop.press('g')
  await expect(scrollToTop).toHaveText('g …')
  await scrollToTop.press('i')
  await expect(scrollToTop).toHaveText('g i')

  // A key that starts another shortcut's sequence would never reach that sequence.
  const scrollDown = page.locator('[data-shortcut-path="APP.VIM.SCROLL_DOWN"]')
  await scrollDown.click()
  await scrollDown.press('g')
  await expect(page.getByText('g is already assigned to Scroll to the top. Do you want to reassign it?')).toBeVisible()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()

  // The player's Large Fast Forward keeps L, which a focused player takes first.
  await scrollDown.click()
  await scrollDown.press('l')
  await scrollDown.press('Enter')
  await expect(scrollDown).toHaveText('l')
  await expect(page.locator('[data-shortcut-path="VIDEO_PLAYER.PLAYBACK.LARGE_FAST_FORWARD"]')).toHaveText('l')

  await expect.poll(() => JSON.parse(latestSettings(readDatastore(app.userDataDir, 'settings')).keyboardShortcuts ?? '{}'))
    .toEqual({ APP: { VIM: { SCROLL_TO_TOP: 'g i', SCROLL_DOWN: 'l' } } })
})
