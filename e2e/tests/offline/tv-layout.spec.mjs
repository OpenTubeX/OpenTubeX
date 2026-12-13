import { expect, getViewport, goTo, setWindowSize, test } from '../../helpers/app.mjs'
import { activeTab, expectDockedToBottomRight, findWatchComponent, waitForPlayback } from '../../helpers/player.mjs'
import { fulfillVisualFixture } from '../../helpers/visual-fixtures.mjs'
import { mockPlayableWatchPage, watchHistoryEntry } from '../../helpers/watch.mjs'

const now = Date.now()
const history = [
  // The helper's entry was created when another test file first imported it.
  { ...watchHistoryEntry, timeWatched: now },
  ...Array.from({ length: 7 }, (_, index) => ({
    ...watchHistoryEntry,
    _id: `tvlayout00${index}`,
    videoId: `tvlayout00${index}`,
    title: `Continued video ${index + 1}`,
    timeWatched: now - (index + 1) * 60_000,
  })),
]

test.use({
  seed: {
    settings: {
      tvLayout: true,
      videoPlaybackEngine: 'built-in',
      ytDlpPlaybackEngineDefaultMigration: true,
    },
    history,
    searchHistory: [
      { _id: 'recent search', lastUpdatedAt: now - 1000 },
      { _id: 'older search', lastUpdatedAt: now - 2000 },
    ],
  },
})

test.beforeEach(async ({ app, page }) => {
  await page.route('https://i.ytimg.com/**', route => fulfillVisualFixture(route, 'video-thumbnail'))
  // The canvas of Android TV and Google TV
  await setWindowSize(app, page, { width: 960, height: 540 })
})

/**
 * @param {import('@playwright/test').Page} page
 * @param {string} key
 * @param {import('@playwright/test').Locator} target One of its elements
 */
async function pressUntilFocused(page, key, target) {
  await expect.poll(async () => {
    if (await target.evaluateAll(elements => elements.includes(document.activeElement))) return true
    await page.keyboard.press(key)
    return false
  }, { intervals: [100], timeout: 10_000 }).toBe(true)
}

test('a remote moves through Home\'s rows and into the rail beside them', async ({ page }) => {
  await goTo(page, 'home')
  // The rail also opens under the pointer.
  await page.mouse.move(900, 500)
  const rail = page.locator('.tvNavRail')
  const cards = page.locator(`${activeTab} [data-home-section="continueWatching"] .mediaGrid a`)
  await expect(cards).toHaveCount(history.length)

  // From the rail, the page has the focus again.
  await page.keyboard.press('ArrowRight')
  await expect(page.locator(`${activeTab} .homePage :focus`)).toHaveCount(1)
  await pressUntilFocused(page, 'ArrowDown', cards)
  await pressUntilFocused(page, 'ArrowLeft', cards.first())

  // Along the row, which scrolls with the focus.
  const shelf = page.locator(`${activeTab} [data-home-section="continueWatching"] .shelfViewport`)
  for (let index = 1; index < history.length; index++) {
    await page.keyboard.press('ArrowRight')
    await expect(cards.nth(index)).toBeFocused()
  }
  await expect.poll(() => shelf.evaluate(element => element.scrollLeft)).toBeGreaterThan(0)
  await expect.poll(() => cards.last().evaluate(card => {
    const shelfRect = card.closest('.shelfViewport').getBoundingClientRect()
    const rect = card.getBoundingClientRect()
    return rect.left >= shelfRect.left && rect.right <= shelfRect.right
  })).toBe(true)

  // Down and up stay in the page. Only left from its start enters the rail.
  for (let index = history.length - 2; index >= 0; index--) {
    await page.keyboard.press('ArrowLeft')
    await expect(cards.nth(index)).toBeFocused()
  }
  // The rail starts at the page that shows, and opens with its labels.
  const collapsedWidth = await rail.evaluate(element => element.getBoundingClientRect().width)
  await page.keyboard.press('ArrowLeft')
  await expect(rail.getByRole('link', { name: 'Home', exact: true })).toBeFocused()
  await expect.poll(() => rail.evaluate(element => element.getBoundingClientRect().width)).toBeGreaterThan(collapsedWidth + 100)
  await page.keyboard.press('ArrowRight')
  await expect(cards.first()).toBeFocused()

  // The rail's search opens the search field over the page, and Back returns to the rail.
  await page.keyboard.press('ArrowLeft')
  const search = rail.getByRole('button', { name: 'Search', exact: true })
  await pressUntilFocused(page, 'ArrowUp', search)
  await page.keyboard.press('Enter')
  const searchInput = page.locator('.topNav .searchInput input')
  await expect(searchInput).toBeFocused()
  // Text gets a clear button that the remote reaches, unlike the field's own.
  await page.keyboard.type('query')
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('.topNav').getByRole('button', { name: 'Clear Input' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(searchInput).toHaveValue('')
  await expect(searchInput).toBeFocused()
  // The remote leaves the field for the buttons over its end and for the
  // recent searches, as its center would open the keyboard in the field.
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('.topNav .navFilterButton')).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(searchInput).toBeFocused()
  const recentSearches = page.locator('.topNav .searchInput .list li')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect(recentSearches.nth(1).locator('.removeButton')).toBeFocused()
  // Removing the last one keeps the focus in the list.
  await page.keyboard.press('Enter')
  await expect(recentSearches).toHaveCount(1)
  await expect(recentSearches.first().locator('.removeButton')).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  await expect(recentSearches.first().locator('.optionWrapper')).toBeFocused()
  // Without one left, the focus returns to the field.
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  await expect(recentSearches).toHaveCount(0)
  await expect(searchInput).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.locator('.topNav')).toBeHidden()
  await expect(search).toBeFocused()
})

test('a video plays on the whole screen, where Back shows what plays next and then returns to the page', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await goTo(page, 'home')
  const card = page.locator(`${activeTab} [data-home-section="continueWatching"] .mediaGrid a`).first()
  await page.keyboard.press('ArrowRight')
  await pressUntilFocused(page, 'ArrowDown', page.locator(`${activeTab} [data-home-section="continueWatching"] .mediaGrid a`))
  await pressUntilFocused(page, 'ArrowLeft', card)
  await page.keyboard.press('Enter')

  await expect(page).toHaveURL(new RegExp(`#/watch/${watchHistoryEntry.videoId}`))
  const player = page.locator(`${activeTab} .ftVideoPlayer`)
  await expect(player).toHaveClass(/\bfullWindow\b/)
  await waitForPlayback(page)
  await expect(player).toBeFocused()

  const watch = await page.evaluateHandle(findWatchComponent)
  try {
    await watch.evaluate(component => {
      component.proxy.recommendedVideos = Array.from({ length: 3 }, (_, index) => ({
        videoId: `tvupnext00${index}`, title: `Recommendation ${index + 1}`, author: 'Channel', type: 'video',
      }))
      // The queue plays first, so it leads the row.
      component.proxy.$store.commit('addVideoToWatchQueue', {
        video: { videoId: 'tvqueued000', title: 'Queued video', author: 'Channel' },
      })
    })
  } finally {
    await watch.dispose()
  }

  // Back first shows the controls, with what plays next below them.
  await expect(player).toHaveAttribute('data-shaka-controls-shown', 'false', { timeout: 15_000 })
  await page.keyboard.press('Escape')
  await expect(player).toHaveAttribute('data-shaka-controls-shown', 'true')
  const upNext = player.locator('.tvUpNext')
  await expect(upNext).toHaveClass(/\btvUpNextVisible\b/)
  await expect(player).toHaveClass(/\bfullWindow\b/)
  // They stay until the video is used again, so the next Back doesn't show them a second time.
  await expect(player.locator('.shaka-controls-container')).toHaveClass(/\bshaka-keyboard-navigation\b/)

  // Back closes a panel beside the video before it leaves the video.
  // Up from the video reaches the actions beside it.
  await page.keyboard.press('ArrowUp')
  await expect(player.locator('.fullscreenActions :focus')).toHaveCount(1)
  await pressUntilFocused(page, 'ArrowRight', player.locator('.fullscreenCommentsToggle'))
  await page.keyboard.press('Enter')
  const comments = player.locator('.fullscreenCommentsOverlay')
  await expect(comments).toHaveClass(/\bopen\b/)
  await expect(upNext).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(comments).not.toHaveClass(/\bopen\b/)
  await expect(page).toHaveURL(new RegExp(`#/watch/${watchHistoryEntry.videoId}`))
  await expect(player).toHaveClass(/\bfullWindow\b/)

  // Down moves from the video through its controls to the row.
  const recommendations = upNext.locator('.ft-list-video .title')
  await expect(recommendations).toHaveText(['Queued video', 'Recommendation 1', 'Recommendation 2', 'Recommendation 3'])
  await pressUntilFocused(page, 'ArrowDown', recommendations)
  await pressUntilFocused(page, 'ArrowLeft', recommendations.first())
  await page.keyboard.press('ArrowRight')
  await expect(recommendations.nth(1)).toBeFocused()

  // Back again leaves the video for the page it came from, with the focus where it was.
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(/#\/home/)
  await expect(page.locator('.ftVideoPlayer')).toHaveCount(0)
  await expect(card).toBeFocused()
})

test('the mini player docks in the corner after the video leaves the whole screen', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await goTo(page, 'home')
  // The rail opened under the pointer covers the row, so the remote opens the video.
  await page.locator(`${activeTab} [data-home-section="continueWatching"] .mediaGrid a`).first().focus()
  await page.keyboard.press('Enter')
  const player = page.locator(`${activeTab} .ftVideoPlayer`)
  await expect(player).toHaveClass(/\bfullWindow\b/)
  await waitForPlayback(page)

  await player.focus()
  await page.keyboard.press('s')
  await expect(player).not.toHaveClass(/\bfullWindow\b/)
  await page.mouse.move(480, 400)
  await page.mouse.wheel(0, 1500)
  await expect(player).toHaveClass(/\bscrollMiniPlayer\b/)
  await expectDockedToBottomRight(player, await getViewport(page))
})

test('a held remote key stops moving the focus once it is released, also after a slow press', async ({ page }) => {
  await goTo(page, 'home')
  const cards = page.locator(`${activeTab} [data-home-section="continueWatching"] .mediaGrid a`)
  await page.keyboard.press('ArrowRight')
  await pressUntilFocused(page, 'ArrowDown', cards)
  await pressUntilFocused(page, 'ArrowLeft', cards.first())

  // A slow TV box is still busy with the press when the held key repeats,
  // so the repeats wait until the press is done.
  await page.evaluate(() => window.addEventListener('keydown', () => {
    const end = performance.now() + 500
    while (performance.now() < end);
  }, { capture: true, once: true }))
  const session = await page.context().newCDPSession(page)
  const key = { key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, nativeVirtualKeyCode: 39 }
  await Promise.all([
    session.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...key }),
    ...Array.from({ length: 5 }, () => session.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', autoRepeat: true, ...key })),
    session.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key }),
  ])
  await expect(cards.nth(1)).toBeFocused()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await expect(cards.nth(1)).toBeFocused()

  // The next press moves on as usual.
  await page.keyboard.press('ArrowRight')
  await expect(cards.nth(2)).toBeFocused()
})

test.describe('with a long row', () => {
  const longHistory = Array.from({ length: 40 }, (_, index) => ({
    ...watchHistoryEntry,
    _id: `tvlongrow${String(index).padStart(2, '0')}`,
    videoId: `tvlongrow${String(index).padStart(2, '0')}`,
    title: `Long row video ${index + 1}`,
    timeWatched: now - index * 60_000,
  }))

  test.use({
    seed: {
      settings: { tvLayout: true },
      history: longHistory,
    },
  })

  test('a remote reaches every item of a row that renders only its start at first', async ({ page }) => {
    await goTo(page, 'home')
    const cards = page.locator(`${activeTab} [data-home-section="continueWatching"] .mediaGrid a`)
    await expect(cards.first()).toBeVisible()
    expect(await cards.count()).toBeLessThan(longHistory.length)

    await page.keyboard.press('ArrowRight')
    await pressUntilFocused(page, 'ArrowDown', cards)
    await pressUntilFocused(page, 'ArrowLeft', cards.first())
    for (let index = 1; index < longHistory.length; index++) {
      await page.keyboard.press('ArrowRight')
      await expect(cards.nth(index)).toBeFocused()
    }
    await expect(cards).toHaveCount(longHistory.length)
  })
})
