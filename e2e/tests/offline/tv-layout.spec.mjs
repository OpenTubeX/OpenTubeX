import { expect, getViewport, goTo, goToSettingsSection, setWindowSize, test, mainProfile } from '../../helpers/app.mjs'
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
  // Some TVs report insets at every edge of the screen. The page keeps clear of the top one once.
  await page.evaluate(() => document.documentElement.style.setProperty('--safe-area-inset-top', '27px'))
  await expect.poll(() => page.locator('.app > .routerView').evaluate(element => element.getBoundingClientRect().top)).toBe(43)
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
  // The video never shows inside the page first: its loading placeholder and
  // then its player fill the window on every frame.
  await page.evaluate(selector => {
    window.inlinePlayerFrames = 0
    const countInlineFrame = () => {
      const rect = document.querySelector(selector)?.getBoundingClientRect()
      if (rect && (rect.width < window.innerWidth || rect.height < window.innerHeight)) window.inlinePlayerFrames++
      window.inlinePlayerFrameRequest = requestAnimationFrame(countInlineFrame)
    }
    countInlineFrame()
  }, `${activeTab} :is(.ftVideoPlayer, .videoPlayerPlaceholder)`)
  await page.keyboard.press('Enter')

  await expect(page).toHaveURL(new RegExp(`#/watch/${watchHistoryEntry.videoId}`))
  const player = page.locator(`${activeTab} .ftVideoPlayer`)
  await expect(player).toHaveClass(/\bfullWindow\b/)
  await waitForPlayback(page)
  expect(await page.evaluate(() => {
    cancelAnimationFrame(window.inlinePlayerFrameRequest)
    return window.inlinePlayerFrames
  })).toBe(0)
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
  await comments.getByRole('button', { name: 'Hide Comments' }).focus()
  await page.keyboard.press('Backspace')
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

test('Backspace goes back for remotes that work as a keyboard, except in text fields', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await goTo(page, 'history')
  await goTo(page, 'home')
  const card = page.locator(`${activeTab} [data-home-section="continueWatching"] .mediaGrid a`).first()
  await card.focus()
  await page.keyboard.press('Enter')
  const player = page.locator(`${activeTab} .ftVideoPlayer`)
  await waitForPlayback(page)
  await expect(player).toBeFocused()

  // Back only closes the find bar over the video, from its buttons and from the video.
  const findBar = page.locator('.findbar')
  const upNext = player.locator('.tvUpNext')
  for (const target of [findBar.getByRole('button', { name: 'Next match' }), player]) {
    await page.keyboard.press('ControlOrMeta+f')
    await expect(findBar.locator('input')).toBeFocused()
    await target.focus()
    await expect(player).toHaveAttribute('data-shaka-controls-shown', 'false', { timeout: 15_000 })
    await page.keyboard.press('Backspace')
    await expect(findBar).toBeHidden()
    await expect(upNext).not.toHaveClass(/\btvUpNextVisible\b/)
  }

  // The first press shows the controls and the second one leaves the video.
  await player.focus()
  await expect(player).toHaveAttribute('data-shaka-controls-shown', 'false', { timeout: 15_000 })
  await page.keyboard.press('Backspace')
  await expect(upNext).toHaveClass(/\btvUpNextVisible\b/)
  await expect(page).toHaveURL(new RegExp(`#/watch/${watchHistoryEntry.videoId}`))
  await page.keyboard.press('Backspace')
  await expect(page).toHaveURL(/#\/home/)
  await expect(card).toBeFocused()

  // The search keeps the key for its text, and closes from its buttons.
  const search = page.locator('.tvNavRail').getByRole('button', { name: 'Search', exact: true })
  await search.focus()
  await page.keyboard.press('Enter')
  const searchInput = page.locator('.topNav .searchInput input')
  await expect(searchInput).toBeFocused()
  await page.keyboard.type('ab')
  for (const value of ['a', '', '']) {
    await page.keyboard.press('Backspace')
    await expect(searchInput).toHaveValue(value)
    await expect(searchInput).toBeFocused()
  }
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('.topNav .navFilterButton')).toBeFocused()
  await page.keyboard.press('Backspace')
  await expect(page.locator('.topNav')).toBeHidden()
  await expect(search).toBeFocused()
  await expect(page).toHaveURL(/#\/home/)

  // The find bar keeps other keys to itself, but Back closes it before it leaves the page.
  await card.focus()
  await page.keyboard.press('ControlOrMeta+f')
  await expect(findBar.locator('input')).toBeFocused()
  await findBar.getByRole('button', { name: 'Next match' }).focus()
  await page.keyboard.press('Backspace')
  await expect(findBar).toBeHidden()
  await expect(page).toHaveURL(/#\/home/)
  await expect(card).toBeFocused()

  // Holding the key goes back once.
  await goTo(page, 'subscriptions')
  await page.keyboard.down('Backspace')
  await page.keyboard.down('Backspace')
  await page.keyboard.up('Backspace')
  await expect(page).toHaveURL(/#\/home/)
  await page.keyboard.press('Backspace')
  await expect(page).toHaveURL(/#\/history/)
})

test('a dialog shows above a video that loads on the whole screen, and Back leaves both', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  // The video keeps loading.
  await page.route(/\/youtubei\/v1\/player(?:\?|$)/, () => {})
  await goTo(page, 'home')
  await page.locator(`${activeTab} [data-home-section="continueWatching"] .mediaGrid a`).first().focus()
  await page.keyboard.press('Enter')
  await expect(page.locator(`${activeTab} .fullWindowCover`)).toBeVisible()

  await page.evaluate(() => window.$store.dispatch('showCreatePlaylistPrompt', { title: 'Playlist' }))
  // Playwright only clicks what nothing covers.
  await page.locator('.prompt').getByRole('button', { name: 'Create' }).click({ trial: true })
  await page.keyboard.press('Escape')
  await expect(page.locator('.prompt')).toHaveCount(0)
  await expect(page).toHaveURL(new RegExp(`#/watch/${watchHistoryEntry.videoId}`))

  // The placeholder hides the rail, so the remote needs Back to leave.
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(/#\/home/)
  await expect(page.locator('.tvNavRail')).toBeVisible()
})

test('a Short plays in the full-window player, whose seek bar the remote reaches', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await page.locator('.tvNavRail').getByRole('button', { name: 'Search', exact: true }).click()
  const searchInput = page.locator('.topNav .searchInput input')
  await searchInput.fill(`https://www.youtube.com/shorts/${watchHistoryEntry.videoId}`)
  await searchInput.press('Enter')
  await expect(page).toHaveURL(new RegExp(`#/watch/${watchHistoryEntry.videoId}\\?short=true`))

  const player = page.locator(`${activeTab} .ftVideoPlayer`)
  await expect(player).toHaveClass(/\bfullWindow\b/)
  await expect(player).not.toHaveClass(/\bshortsPlayer\b/)
  await waitForPlayback(page)
  await expect(player).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(player.locator('.shaka-seek-bar')).toBeFocused()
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

/**
 * Turns on the TV remote's handling of the D-pad's center, as MainActivity.java
 * does once a TV box's remote is used.
 * @param {import('@playwright/test').Page} page
 */
async function useRemote(page) {
  await page.evaluate(() => window.dispatchEvent(new Event('opentubex:remote-used')))
  await expect(page.locator('html')).toHaveClass(/\bappTelevision\b/)
}

test('a remote reaches the buttons of a toast over the page and over settings', async ({ page }) => {
  await goTo(page, 'home')
  await useRemote(page)
  const prompt = page.locator('.toast', { hasText: 'An update is available for yt-dlp.' })
  const cancel = prompt.getByRole('button', { name: 'Cancel' })
  const update = prompt.getByRole('button', { name: 'Update' })
  const showPrompt = async () => {
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('opentubex:preview-managed-tools-update', {
      detail: ['yt-dlp']
    })))
    await expect(prompt).toBeVisible()
  }

  await showPrompt()
  await page.keyboard.press('ArrowRight')
  await pressUntilFocused(page, 'ArrowDown', prompt.getByRole('button'))
  await pressUntilFocused(page, 'ArrowRight', update)
  await page.keyboard.press('ArrowLeft')
  await expect(cancel).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(prompt).toHaveCount(0)

  // Settings open beside the toasts, which stay within reach.
  await goToSettingsSection(page, 'general')
  await showPrompt()
  // The prompt lies beside the end of the section list.
  await page.locator('.settingsMenu .title.active').focus()
  await pressUntilFocused(page, 'ArrowDown', page.locator('.settingsMenu .title').last())
  await page.keyboard.press('ArrowRight')
  await expect(prompt.locator('button:focus')).toHaveCount(1)
  await cancel.focus()
  await page.keyboard.press('Enter')
  await expect(prompt).toHaveCount(0)
})

test('a remote reaches the close button and the header of the player\'s settings', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page, { captionTranslations: true })
  await goTo(page, 'home')
  await useRemote(page)
  await page.locator(`${activeTab} [data-home-section="continueWatching"] .mediaGrid a`).first().focus()
  await page.keyboard.press('Enter')
  const player = page.locator(`${activeTab} .ftVideoPlayer`)
  await expect(player).toHaveClass(/\bfullWindow\b/)
  await waitForPlayback(page)
  const sheet = player.locator('.phonePlayerOptions[open]')
  const close = sheet.locator('.phonePlayerOptionsClose')
  const captions = sheet.locator('.shaka-overflow-menu > .shaka-caption-button')
  const moreSettings = player.locator('.shaka-overflow-menu-button')
  // Loading the captions builds the controls again, like changing this setting does.
  const rebuildControls = () => player.locator('.shaka-controls-button-panel').evaluate(async panel => {
    await window.$store.dispatch('updateHideFullscreenVideoTitle', !window.$store.getters.getHideFullscreenVideoTitle)
    while (panel.isConnected) {
      await new Promise(resolve => requestAnimationFrame(resolve))
    }
    await new Promise(resolve => requestAnimationFrame(resolve))
  })
  // Down from the video shows the controls and reaches the seek bar, then the buttons below it.
  await player.focus()
  await page.keyboard.press('ArrowDown')
  await pressUntilFocused(page, 'ArrowDown', player.locator('.shaka-controls-button-panel button'))
  await pressUntilFocused(page, 'ArrowRight', moreSettings)
  await rebuildControls()
  await expect(moreSettings).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(captions).toBeVisible()

  // The close button lies above the menu's first row.
  await captions.focus()
  await rebuildControls()
  await expect(captions).toBeFocused()
  await pressUntilFocused(page, 'ArrowUp', close)

  // A submenu's back button and its action lie in the sheet's header, above the submenu.
  await captions.focus()
  await page.keyboard.press('Enter')
  const options = sheet.locator('.ft-caption-options-button')
  await expect(options).toBeVisible()
  await expect(sheet).toHaveAttribute('data-header-action')
  const back = sheet.locator(':scope > .shaka-back-to-overflow-button')
  await pressUntilFocused(page, 'ArrowUp', back.or(options))
  await pressUntilFocused(page, 'ArrowLeft', back)
  await page.keyboard.press('ArrowRight')
  await expect(options).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(close).toBeFocused()
  await pressUntilFocused(page, 'ArrowLeft', back)
  await page.keyboard.press('Enter')
  await expect(options).toBeHidden()
  await expect(captions).toBeVisible()

  await close.focus()
  await page.keyboard.press('Enter')
  await expect(sheet).toHaveCount(0)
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

test.describe('with a blocked video in the feed', () => {
  const channelId = 'UCaaaaaaaaaaaaaaaaaaaaaa'
  const timestamp = new Date(now).toISOString()
  const video = (videoId, title, age) => ({
    videoId,
    title,
    author: 'Channel A',
    authorId: channelId,
    published: now - age,
    viewCount: 1000,
    lengthSeconds: 120,
    liveNow: false,
    isUpcoming: false,
    type: 'video',
  })

  test.use({
    seed: {
      settings: {
        tvLayout: true,
        fetchSubscriptionsAutomatically: false,
        showNewSubscriptionFeed: false,
        useRssFeeds: false,
        forbiddenTitles: JSON.stringify(['Blocked']),
        blockedItemsMode: 'blur',
      },
      profiles: [mainProfile([{ id: channelId, name: 'Channel A', thumbnail: '' }])],
      subscriptionCache: [{
        _id: channelId,
        videos: [video('tvcover0001', 'First video', 1000), video('tvcover0002', 'Blocked video', 2000), video('tvcover0003', 'Third video', 3000)],
        videosTimestamp: timestamp,
        shorts: [],
        shortsTimestamp: timestamp,
        liveStreams: [],
        liveStreamsTimestamp: timestamp,
        communityPosts: [],
        communityPostsTimestamp: timestamp,
      }],
    },
  })

  test('a remote stops at the reveal button of a covered card in a row', async ({ page }) => {
    await goTo(page, 'subscriptions')
    const first = page.locator(`${activeTab} .ft-list-item .title[href]`, { hasText: 'First video' })
    const reveal = page.locator(activeTab).getByRole('button', { name: 'Show blocked item' })
    await expect(first).toBeVisible()
    await first.focus()

    await page.keyboard.press('ArrowRight')
    await expect(reveal).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await expect(page.locator(`${activeTab} .ft-list-item .title[href]`, { hasText: 'Third video' })).toBeFocused()
  })
})
