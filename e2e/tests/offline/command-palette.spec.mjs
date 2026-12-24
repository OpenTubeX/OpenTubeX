import { answerNextMessageBox, choosePickerPaths, test, expect, goTo, setWindowSize } from '../../helpers/app.mjs'
import { openMockedVideo } from '../../helpers/player.mjs'
import { mockPlayableWatchPage, watchHistoryEntry } from '../../helpers/watch.mjs'
import { DEMO_MEDIA_PATH } from '../../helpers/media.mjs'
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import path from 'node:path'

const mainProfile = {
  _id: 'allChannels',
  name: 'All Channels',
  bgColor: '#d50000',
  textColor: '#FFFFFF',
  subscriptions: []
}

const secondProfile = {
  _id: 'e2eprofile',
  name: 'Second profile',
  bgColor: '#558B2F',
  textColor: '#FFFFFF',
  icon: {
    type: 'emoji',
    value: '🦊'
  },
  subscriptions: []
}

async function scrollResultsToBottom(page) {
  const results = page.locator('.commandPaletteResults')
  await results.evaluate(element => { element.scrollTop = element.scrollHeight })
  await expect.poll(() => results.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
}

async function expectValidResultsScroll(page) {
  const results = page.locator('.commandPaletteResults')
  await expect.poll(() => results.evaluate(element => {
    const content = element.querySelector('.commandPaletteResultsContent').getBoundingClientRect()
    const viewport = element.getBoundingClientRect()
    const overflow = element.scrollHeight > element.clientHeight + 1
    const scrollbar = element.querySelector(':scope > .os-scrollbar-vertical')
    return {
      validOffset: element.scrollTop >= 0 && element.scrollTop <= Math.max(0, element.scrollHeight - element.clientHeight) + 1,
      noEmptySpace: overflow ? content.bottom >= viewport.bottom - 1 : content.top >= viewport.top - 1 && content.bottom <= viewport.bottom + 1,
      matchingScrollbar: scrollbar.classList.contains('os-scrollbar-unusable') === !overflow,
    }
  })).toEqual({ validOffset: true, noEmptySpace: true, matchingScrollbar: true })
}

test('opens with the configured shortcut and supports accessible fuzzy keyboard search', async ({ page }) => {
  await page.keyboard.press('Control+k')

  const dialog = page.getByRole('dialog', { name: 'Command palette' })
  const input = page.getByRole('combobox', { name: 'Search commands' })
  await expect(dialog).toBeVisible()
  await expect(input).toBeFocused()
  await expect(input).toHaveAccessibleName('Search commands, settings, and local videos')
  await expect(page.getByRole('listbox')).toHaveAccessibleName('Results')
  await expect(input).toHaveAttribute('placeholder', 'Search commands, settings, and local videos…')
  await expect(dialog.locator('.textInputLabelText')).toHaveCount(0)
  await expect(dialog.locator('.commandPaletteTitle')).toHaveCount(0)
  // The palette slides in, so boxes measured one after another during its
  // animation come from different frames.
  await dialog.evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)))
  const [searchBounds, closeBounds] = await Promise.all([
    dialog.locator('.commandPaletteSearch').boundingBox(),
    dialog.getByRole('button', { name: 'Close' }).boundingBox()
  ])
  expect(searchBounds).not.toBeNull()
  expect(closeBounds).not.toBeNull()
  const searchCenterY = searchBounds.y + searchBounds.height / 2
  const closeCenterY = closeBounds.y + closeBounds.height / 2
  expect(Math.abs(searchCenterY - closeCenterY)).toBeLessThanOrEqual(1)
  expect(closeBounds.x).toBeGreaterThan(searchBounds.x + searchBounds.width)
  await expect(page.locator('.commandPaletteResults')).toHaveAttribute(
    'data-overlayscrollbars-viewport'
  )
  await expect(page.locator('.topNav')).toHaveAttribute('inert', '')

  await input.fill('tab')
  await expect(page.getByRole('option', { name: 'Create a new tab' }).locator('strong'))
    .toHaveText('tab')

  await input.fill('captions')
  const captions = page.getByRole('option', { name: /Toggle captions ON\/OFF/ })
  await expect(captions).toHaveAttribute('aria-disabled', 'true')
  await expect(captions).toContainText('Open a video first')
  await input.press('Enter')
  await expect(dialog).toBeVisible()

  await input.fill('trnding')
  await expect(page.getByRole('option', { name: 'Trending', exact: true })).toBeVisible()
  await input.press('Enter')
  await expect(dialog).toBeHidden()
  await expect(page).toHaveURL(/#\/trending/)
})

test('keeps the backdrop mounted through pointer release without activating the page', async ({ page }) => {
  await page.evaluate(() => {
    window.__backdropBackgroundClicks = 0
    const button = document.createElement('button')
    button.dataset.backdropBackgroundTarget = ''
    button.style.cssText = 'position:fixed;inset:0 auto auto 0;width:48px;height:48px;z-index:0'
    button.addEventListener('click', () => { window.__backdropBackgroundClicks++ })
    document.body.append(button)
  })
  await page.keyboard.press('Control+k')

  const backdrop = page.locator('.commandPaletteBackdrop')
  await expect(backdrop).toBeVisible()
  await expect.poll(() => page.evaluate(() => document.documentElement.style.overflow)).toBe('hidden')

  await page.mouse.move(12, 12)
  await page.mouse.down()
  await expect(backdrop).toBeVisible()
  await page.mouse.up()

  await expect(backdrop).toBeHidden()
  expect(await page.evaluate(() => window.__backdropBackgroundClicks)).toBe(0)
  await expect.poll(() => page.evaluate(() => document.documentElement.style.overflow)).toBe('')
})

test('clamps the results scroll position after filtering to a shorter list', async ({ page }) => {
  await page.keyboard.press('Control+k')

  const input = page.getByRole('combobox', { name: 'Search commands' })
  const results = page.locator('.commandPaletteResults')
  const scrollbar = results.locator(':scope > .os-scrollbar-vertical')

  await results.evaluate(element => { element.scrollTop = element.scrollHeight })
  await expect.poll(() => results.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
  await expect(scrollbar).not.toHaveClass(/os-scrollbar-unusable/)

  await input.fill('toggle captions on off')
  await expect(page.getByRole('option')).toHaveCount(1)
  await expect.poll(() => results.evaluate(element => {
    const content = element.querySelector('.commandPaletteResultsContent')
    const contentRect = content.getBoundingClientRect()
    const viewportRect = element.getBoundingClientRect()

    return {
      scrollTop: element.scrollTop,
      hasOverflow: element.scrollHeight > element.clientHeight + 1,
      contentStartsInViewport: contentRect.top >= viewportRect.top - 1,
      contentEndsInViewport: contentRect.bottom <= viewportRect.bottom + 1
    }
  })).toEqual({
    scrollTop: 0,
    hasOverflow: false,
    contentStartsInViewport: true,
    contentEndsInViewport: true
  })
  await expect(scrollbar).toHaveClass(/os-scrollbar-unusable/)
})

test('renders a window of broad matches that follows the scroll position and the keys @scale', async ({ page }) => {
  await page.keyboard.press('Control+k')
  const input = page.getByRole('combobox', { name: 'Search commands' })
  const options = page.getByRole('option')
  const results = page.locator('.commandPaletteResults')
  const resultCount = async () => Number((await page.locator('.commandPalette [aria-live="polite"]').textContent()).match(/\d+/)[0])
  // The result in the middle of the viewport, not a spacer
  const centerOption = () => results.evaluate(element => {
    const viewport = element.getBoundingClientRect()
    return document.elementFromPoint(viewport.left + viewport.width / 2, viewport.top + viewport.height / 2)?.closest('[role="option"]')?.id ?? null
  })

  await input.fill('e')
  expect(await resultCount()).toBeGreaterThan(300)
  await expect(options).toHaveCount(100)
  const first = await options.first().getAttribute('id')
  // Home and End alone move the cursor in the search field
  await input.press('Home')
  expect(await input.evaluate(element => element.selectionStart)).toBe(0)
  await expect(input).toHaveAttribute('aria-activedescendant', first)
  await input.press('End')
  expect(await input.evaluate(element => element.selectionStart)).toBe(1)
  await expect(input).toHaveAttribute('aria-activedescendant', first)
  // Page Down moves the selection by about a viewport, without wrapping
  await input.press('PageDown')
  const paged = page.locator('[role="option"][aria-selected="true"]')
  await expect(paged).toBeInViewport()
  expect(await options.evaluateAll((elements, id) => elements.findIndex(element => element.id === id), await paged.getAttribute('id'))).toBeGreaterThan(1)
  await input.press('PageUp')
  await expect(input).toHaveAttribute('aria-activedescendant', first)
  await input.press('PageUp')
  await expect(input).toHaveAttribute('aria-activedescendant', first)
  await input.press('ControlOrMeta+End')
  await expect(options.last()).toHaveAttribute('aria-selected', 'true')
  await expect(options.last()).toBeInViewport()
  await expect(options).toHaveCount(100)
  const last = await options.last().getAttribute('id')
  await expectValidResultsScroll(page)
  await input.press('ControlOrMeta+Home')
  await expect(page.locator(`#${first}`)).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator(`#${first}`)).toBeInViewport()

  // Dragging the scrollbar jumps into the spacers
  await results.evaluate(element => { element.scrollTop = element.scrollHeight / 2 })
  await expect.poll(centerOption).not.toBeNull()
  await expect(options).toHaveCount(100)
  await scrollResultsToBottom(page)
  await expect(page.locator(`#${last}`)).toBeInViewport()
  await expect(options).toHaveCount(100)
  await expectValidResultsScroll(page)
  // The first result is still selected, but scrolled away
  await input.press('ControlOrMeta+Home')
  await expect(page.locator(`#${first}`)).toBeInViewport()
  await expect(input).toHaveAttribute('aria-activedescendant', first)

  // A new query starts again from its first options
  await input.fill('a')
  await expect(options.first()).toHaveAttribute('aria-selected', 'true')
  await expect(options.first()).toBeInViewport()
  await expectValidResultsScroll(page)
})

test('uses arrow keys and opens a specific settings section', async ({ page }) => {
  await page.keyboard.press('Control+k')
  const input = page.getByRole('combobox', { name: 'Search commands' })
  await input.fill('appearance')

  const activeOptionId = await input.getAttribute('aria-activedescendant')
  await expect(page.locator(`#${activeOptionId}`)).toContainText('Appearance')
  await input.press('Enter')

  const settings = page.getByRole('dialog', { name: 'Settings' })
  await expect(settings).toBeVisible()
  await expect(settings.locator('.settingsMenu .active')).toContainText('Appearance')
})

test('finds and highlights an individual setting', async ({ page }) => {
  await page.keyboard.press('Control+k')
  const input = page.getByRole('combobox', { name: 'Search commands' })
  await input.fill('thumbnail preference')

  const setting = page.getByRole('option', { name: /Thumbnail preference/ })
  await expect(setting).toContainText('Appearance')
  // The highlight only lasts 2.2s, and rendering the Settings window for the
  // first time can keep the renderer too busy for polling to see it. Record it.
  await page.evaluate(() => {
    window.__settingsSearchTargets = []
    new MutationObserver(records => {
      for (const { target } of records) {
        if (target.classList.contains('settingsSearchTarget')) {
          window.__settingsSearchTargets.push(target.textContent)
        }
      }
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'] })
  })
  await input.press('Enter')

  const settings = page.getByRole('dialog', { name: 'Settings' })
  await expect(settings).toBeVisible()
  await expect(settings.locator('.settingsMenu .active')).toContainText('Appearance')
  await expect.poll(() => page.evaluate(() => window.__settingsSearchTargets))
    .toContainEqual(expect.stringContaining('Thumbnail preference'))
})

test('transfers focus to Find in Page', async ({ page }) => {
  const navigationSearch = page.locator('.topNav .searchInput input.ft-input')
  await navigationSearch.focus()
  await expect(navigationSearch).toBeFocused()

  await page.keyboard.press('Control+k')
  const input = page.getByRole('combobox', { name: 'Search commands' })
  await input.fill('find text on the current page')
  await input.press('Enter')

  await expect(page.locator('.findbarInput')).toBeFocused()
  await expect(page.locator('.findbarInput')).toHaveAttribute('placeholder', 'Find in page')
  await expect(page.locator('.findbar .textInputLabelText')).toHaveCount(0)
})

test('restores prior focus when dismissed', async ({ page }) => {
  const navigationSearch = page.locator('.topNav .searchInput input.ft-input')
  await navigationSearch.focus()
  await page.keyboard.press('Control+k')
  await page.getByRole('combobox', { name: 'Search commands' }).press('Escape')

  await expect(navigationSearch).toBeFocused()
})

test('consumes Escape inside the command palette once', async ({ page }) => {
  await page.evaluate(() => {
    window.__commandPaletteEscapes = 0
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') window.__commandPaletteEscapes++
    })
  })
  await page.keyboard.press('Control+k')

  await page.getByRole('combobox', { name: 'Search commands' }).press('Escape')

  await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeHidden()
  expect(await page.evaluate(() => window.__commandPaletteEscapes)).toBe(0)
})

test('hides pages that are unavailable without an Invidious instance', async ({ page }) => {
  await page.keyboard.press('Control+k')
  const input = page.getByRole('combobox', { name: 'Search commands' })

  await input.fill('most popular')
  await expect(page.getByRole('option', { name: 'Most Popular', exact: true })).toHaveCount(0, { timeout: 1000 })
})

test.describe('Invidious navigation commands', () => {
  test.use({
    seed: {
      settings: {
        backendPreference: 'invidious',
        defaultInvidiousInstance: 'https://invidious.test'
      }
    }
  })

  test('hides Trending without Local API fallback', async ({ page }) => {
    await page.keyboard.press('Control+k')
    const input = page.getByRole('combobox', { name: 'Search commands' })

    await input.fill('most popular')
    await expect(page.getByRole('option', { name: 'Most Popular', exact: true })).toBeVisible()
    await input.fill('trending')
    await expect(page.getByRole('option', { name: 'Trending', exact: true })).toHaveCount(0, { timeout: 1000 })
  })
})

test.describe('fallback navigation commands', () => {
  test.use({
    seed: {
      settings: {
        backendFallback: true,
        navigationItems: ['subscriptions', 'history']
      }
    }
  })

  test('ignores distraction-free visibility settings', async ({ page }) => {
    await page.keyboard.press('Control+k')
    const input = page.getByRole('combobox', { name: 'Search commands' })

    await input.fill('most popular')
    await expect(page.getByRole('option', { name: 'Most Popular', exact: true })).toBeVisible()
    await input.fill('trending')
    await expect(page.getByRole('option', { name: 'Trending', exact: true })).toBeVisible()
  })
})

test.describe('playlist commands', () => {
  test.use({
    seed: {
      playlists: [{
        _id: 'palette-playlist',
        playlistName: 'Palette playlist',
        protected: false,
        description: '',
        videos: [],
        createdAt: Date.now() - 86_400_000,
        lastUpdatedAt: Date.now()
      }]
    }
  })

  test('resolves the tab title after opening a local playlist', async ({ page }) => {
    await page.keyboard.press('Control+k')
    const input = page.getByRole('combobox', { name: 'Search commands' })
    await input.fill('open playlist palette playlist')
    await page.getByRole('option', { name: 'Open playlist: Palette playlist' }).click()

    await expect(page).toHaveURL(/#\/playlist\/palette-playlist/)
    await expect(page.locator('.playlistTitle')).toHaveText('Palette playlist')
    await expect(page.locator('.tabBar .tab.active')).toContainText('Palette playlist')
  })
})

test.describe('local video commands', () => {
  const video = { ...watchHistoryEntry, title: 'A journey through the mountains', author: 'North Channel' }
  const playlist = {
    _id: 'palette-local-videos',
    playlistName: 'Road trips',
    protected: false,
    description: '',
    createdAt: Date.now(),
    lastUpdatedAt: Date.now(),
    videos: [{ ...video, playlistItemId: 'journey-item' }]
  }
  test.use({
    seed: {
      settings: { enableDownloads: true, uiScale: 125, videoPlaybackEngine: 'built-in', ytDlpPlaybackEngineDefaultMigration: true },
      history: [video],
      playlists: [playlist],
      downloads: [{
        id: 42,
        title: video.title,
        status: 'completed',
        mode: 'video',
        destination: DEMO_MEDIA_PATH,
        destinations: [DEMO_MEDIA_PATH],
        files: [{ videoId: video.videoId, path: DEMO_MEDIA_PATH, title: video.title, author: video.author }]
      }]
    }
  })

  test.beforeEach(async ({ page }) => {
    await page.evaluate(video => {
      const store = window.$store
      store.commit('addVideoToWatchQueue', {
        video: { ...video, route: { path: `/watch/${video.videoId}`, query: { short: 'false' } } }
      })
    }, video)
    await page.keyboard.press('Control+k')
  })

  test('finds local titles, channels, and sources without submitting a YouTube search', async ({ page }) => {
    const input = page.getByRole('combobox', { name: 'Search commands' })
    const videos = page.getByRole('group', { name: 'Local videos', exact: true })
    await expect(videos).toHaveCount(0)
    await input.fill('jorney montains')
    await expect(videos.getByRole('option')).toHaveCount(4)
    await expect(videos.locator('small')).toHaveText([
      'History · North Channel', 'Playlists: Road trips · North Channel',
      'Downloads · North Channel', 'Queue · North Channel'
    ])
    await input.fill('north channel')
    await expect(videos.getByRole('option')).toHaveCount(4)
    await input.fill('journey road trips')
    await expect(videos.getByRole('option')).toHaveCount(1)
    await expect(videos.getByRole('option')).toContainText('Playlists: Road trips')
    await expect(page).not.toHaveURL(/#\/search/)

    // Removing metadata while the palette is open must update its results.
    await input.fill('journey')
    await page.evaluate(() => {
      const store = window.$store
      store.commit('setHistoryCacheSorted', [])
      store.commit('clearWatchQueue')
      store.commit('removeYtDlpDownload', 42)
    })
    await expect(videos.getByRole('option')).toHaveCount(1)
    await input.fill('zzzzzz')
    await expect(page.getByRole('option')).toHaveCount(0)
    await expect(page.getByText('No matching results', { exact: true })).toBeVisible()
  })

  for (const [source, query] of [
    ['History', {}],
    ['Playlists: Road trips', { playlistId: playlist._id, playlistType: 'user', playlistItemId: 'journey-item' }],
    ['Downloads', { downloadId: '42', downloadFilePath: DEMO_MEDIA_PATH }],
    ['Queue', { short: 'false' }],
  ]) {
    test(`opens the selected local video from ${source}`, async ({ app, page }) => {
      await mockPlayableWatchPage(app, page)
      const input = page.getByRole('combobox', { name: 'Search commands' })
      await input.fill('journey')
      const videos = page.getByRole('group', { name: 'Local videos', exact: true })
      const option = videos.getByRole('option').filter({ has: page.locator('small', { hasText: `${source} ·` }) })
      await expect(option).toBeVisible()
      const optionId = await option.getAttribute('id')
      for (let index = 0; index < 4; index++) {
        if (await input.getAttribute('aria-activedescendant') === optionId) break
        await input.press('ArrowDown')
      }
      await expect(input).toHaveAttribute('aria-activedescendant', optionId)
      await input.press('Enter')
      await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeHidden()
      await expect(page).toHaveURL(url => {
        const [path, search = ''] = url.hash.slice(1).split('?')
        const params = new URLSearchParams(search)
        return path === `/watch/${video.videoId}` &&
          params.size === Object.keys(query).length &&
          Object.entries(query).every(([key, value]) => params.get(key) === value)
      })
      if (source === 'Queue') {
        await expect.poll(() => page.evaluate(() => (
          window.$store.getters.getWatchQueueLength
        ))).toBe(0)
      }
      if (source === 'Downloads') {
        await expect.poll(() => page.locator('video').first().evaluate(element => element.currentTime)).toBeGreaterThan(0)
      }
    })
  }

  for (const source of ['History']) {
    test(`honors external-player viewing mode for ${source} results`, async ({ app, page }) => {
      await app.electronApp.evaluate(({ ipcMain }) => {
        globalThis.__paletteExternalLaunches = []
        ipcMain.removeHandler('open-in-external-player')
        ipcMain.handle('open-in-external-player', (event, payload) => {
          globalThis.__paletteExternalLaunches.push(payload)
          return { externalPlayer: 'mpv', unsupportedActions: [], isPlaylist: false, status: 'opened' }
        })
      })
      await page.evaluate(async video => {
        const store = window.$store
        store.commit('upsertToHistoryCache', { ...video, watchProgress: 12 })
        await store.dispatch('updateExternalPlayer', 'mpv')
        await store.dispatch('updateDefaultViewingMode', 'external_player')
        await store.dispatch('updateDefaultPlayback', 1.5)
        await store.dispatch('updateWatchedProgressSavingMode', 'auto')
      }, video)
      const previousUrl = page.url()
      const input = page.getByRole('combobox', { name: 'Search commands' })
      await input.fill('journey')
      const option = page.getByRole('group', { name: 'Local videos', exact: true }).getByRole('option')
        .filter({ has: page.locator('small', { hasText: `${source} ·` }) })
      await option.click()
      await expect.poll(() => app.electronApp.evaluate(() => globalThis.__paletteExternalLaunches))
        .toEqual([{ videoId: video.videoId, playlistId: null, startTime: 12, playbackRate: 1.5 }])
      await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeHidden()
      expect(page.url()).toBe(previousUrl)
      await expect.poll(() => page.evaluate(videoId => (
        window.$store.getters.getHistoryCacheById[videoId]?.isWatched
      ), video.videoId)).toBe(true)
    })
  }

  test('opens the selected history video externally when its saved playlist has no position', async ({ app, page }) => {
    await app.electronApp.evaluate(({ BrowserWindow }) => {
      // Other workers share the display; isolate the handler's focus precondition.
      BrowserWindow.getAllWindows()[0].webContents.isFocused = () => true
    })
    const executable = path.join(app.userDataDir, 'capture-player-arguments.mjs')
    const capturedArguments = path.join(app.userDataDir, 'player-arguments.json')
    await writeFile(executable, "import { writeFileSync } from 'node:fs'\nwriteFileSync(process.argv[2], JSON.stringify(process.argv.slice(3)))\n")
    await choosePickerPaths(app, page, { externalPlayerExecutable: process.execPath })
    await page.evaluate(async ({ video, executable, capturedArguments }) => {
      const store = window.$store
      store.commit('upsertToHistoryCache', {
        ...video,
        watchProgress: 12,
        lastViewedPlaylistId: 'PLsavedYouTubePlaylist',
        lastViewedPlaylistType: 'local',
      })
      store.commit('setSaveVideoHistoryWithLastViewedPlaylist', true)
      await store.dispatch('updateExternalPlayer', 'mpv')
      await store.dispatch('updateDefaultViewingMode', 'external_player')
      await store.dispatch('updateDefaultPlayback', 1.5)
      await store.dispatch('updateWatchedProgressSavingMode', 'auto')
      await store.dispatch('updateExternalPlayerCustomArgs', JSON.stringify([executable, capturedArguments]))
    }, { video, executable, capturedArguments })
    const previousUrl = page.url()
    await answerNextMessageBox(app, 1)
    await page.getByRole('combobox', { name: 'Search commands' }).fill('journey')
    await page.getByRole('group', { name: 'Local videos', exact: true }).getByRole('option')
      .filter({ has: page.locator('small', { hasText: 'History ·' }) }).click()
    await expect.poll(async () => {
      try {
        return JSON.parse(await readFile(capturedArguments, 'utf8'))
      } catch (error) {
        if (error.code === 'ENOENT') return null
        throw error
      }
    }).toEqual(['--start=12', '--speed=1.5', `https://www.youtube.com/watch?v=${video.videoId}`])
    expect(page.url()).toBe(previousUrl)
  })

  for (const enabled of [true, false]) {
    test(`history results respect saved playlist context when the setting is ${enabled}`, async ({ app, page }) => {
      await mockPlayableWatchPage(app, page)
      await page.evaluate(({ enabled, video, playlistId }) => {
        const store = window.$store
        store.commit('upsertToHistoryCache', {
          ...video, lastViewedPlaylistId: playlistId, lastViewedPlaylistType: 'user', lastViewedPlaylistItemId: 'journey-item',
        })
        store.commit('setSaveVideoHistoryWithLastViewedPlaylist', enabled)
      }, { enabled, video, playlistId: playlist._id })
      await page.getByRole('combobox', { name: 'Search commands' }).fill('journey')
      const videos = page.getByRole('group', { name: 'Local videos', exact: true })
      await videos.getByRole('option').filter({ has: page.locator('small', { hasText: 'History ·' }) }).click()
      await expect(page).toHaveURL(url => {
        const [path, query = ''] = url.hash.slice(1).split('?')
        const params = new URLSearchParams(query)
        return path === `/watch/${video.videoId}` &&
          params.get('playlistId') === (enabled ? playlist._id : null) &&
          params.get('playlistType') === (enabled ? 'user' : null) &&
          params.get('playlistItemId') === (enabled ? 'journey-item' : null)
      })
    })
  }

  test('restarts an already open queued video and removes only the selected duplicate', async ({ app, page }) => {
    await page.getByRole('combobox', { name: 'Search commands' }).press('Escape')
    await mockPlayableWatchPage(app, page)
    await openMockedVideo(page)
    const player = page.locator('video').first()
    await expect.poll(() => player.evaluate(element => element.readyState)).toBeGreaterThanOrEqual(2)
    await player.evaluate(element => { element.pause(); element.currentTime = 5 })
    await expect.poll(() => player.evaluate(element => element.paused && element.currentTime >= 4)).toBe(true)
    const firstId = await page.evaluate(video => {
      const store = window.$store
      store.commit('clearWatchQueue')
      const route = store.getters.getPresentedTab.route
      const queued = { ...video, title: 'Current queued journey', route: { path: route.path, query: { ...route.query } } }
      store.commit('addVideoToWatchQueue', { video: queued })
      store.commit('addVideoToWatchQueue', { video: queued })
      return store.getters.getWatchQueue[0].queueItemId
    }, video)
    await page.keyboard.press('Control+k')
    await page.getByRole('combobox', { name: 'Search commands' }).fill('current queued journey')
    const options = page.getByRole('group', { name: 'Local videos', exact: true }).getByRole('option')
    await expect(options).toHaveCount(2)
    // Under load, polling can miss the seconds before playback passes 3s again, so record the restart.
    await player.evaluate(element => {
      window.__queuedVideoRestarted = false
      element.addEventListener('seeking', () => {
        if (element.currentTime < 3) window.__queuedVideoRestarted = true
      })
    })
    await options.last().click()
    await expect.poll(() => player.evaluate(element => window.__queuedVideoRestarted && !element.paused)).toBe(true)
    await expect.poll(() => page.evaluate(() => (
      window.$store.getters.getWatchQueue.map(video => video.queueItemId)
    ))).toEqual([firstId])
  })

  test('keeps local video scrolling valid when resizing at fractional scale', async ({ app, page }) => {
    await page.evaluate(video => {
      const store = window.$store
      store.commit('setHistoryCacheSorted', Array.from({ length: 30 }, (_, index) => ({
        ...video, videoId: `resize${index}`, title: `${video.title} ${index}`,
      })))
    }, video)
    const input = page.getByRole('combobox', { name: 'Search commands' })
    await input.fill('journey')
    await expect(page.getByRole('group', { name: 'Local videos', exact: true }).getByRole('option')).toHaveCount(33)
    for (const size of [{ width: 520, height: 640 }, { width: 900, height: 520 }, { width: 1000, height: 900 }]) {
      await scrollResultsToBottom(page)
      await setWindowSize(app, page, size)
      const dialog = page.locator('.commandPalette')
      const [viewport, bounds] = await Promise.all([
        page.evaluate(() => ({ width: innerWidth, height: innerHeight })), dialog.boundingBox()
      ])
      expect(bounds).not.toBeNull()
      expect(bounds.x).toBeGreaterThanOrEqual(0)
      expect(bounds.y).toBeGreaterThanOrEqual(0)
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width)
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height)
      expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
      await expectValidResultsScroll(page)
    }
  })

  for (const mutation of ['removeMultipleFromHistoryCache', 'setHistoryCacheSorted']) {
    test(`clamps local results after ${mutation} shortens the list at fractional scale`, async ({ page }) => {
      await page.evaluate(video => {
        const store = window.$store
        store.commit('setHistoryCacheSorted', Array.from({ length: 30 }, (_, index) => ({
          ...video, videoId: `shorten${index}`,
        })))
      }, video)
      await page.getByRole('combobox', { name: 'Search commands' }).fill('journey')
      const videos = page.getByRole('group', { name: 'Local videos', exact: true })
      await expect(videos.getByRole('option')).toHaveCount(33)
      await scrollResultsToBottom(page)
      await page.evaluate(mutation => {
        const store = window.$store
        store.commit(mutation, mutation === 'setHistoryCacheSorted' ? [] : Array.from({ length: 30 }, (_, index) => `shorten${index}`))
        store.commit('clearWatchQueue')
        store.commit('removeYtDlpDownload', 42)
      }, mutation)
      await expect(videos.getByRole('option')).toHaveCount(1)
      await expectValidResultsScroll(page)
      await expect(page.locator('.commandPaletteResults')).toHaveJSProperty('scrollTop', 0)
    })
  }

  test('keeps the scroll position and selection when more local matches arrive', async ({ page }) => {
    await page.evaluate(video => {
      const store = window.$store
      store.commit('setHistoryCacheSorted', Array.from({ length: 30 }, (_, index) => ({
        ...video, videoId: `arrive${index}`, title: `${video.title} ${index}`,
      })))
    }, video)
    const input = page.getByRole('combobox', { name: 'Search commands' })
    await input.fill('journey')
    const videos = page.getByRole('group', { name: 'Local videos', exact: true })
    await expect(videos.getByRole('option')).toHaveCount(33)
    const results = page.locator('.commandPaletteResults')
    // A video whose ID changes when a new match with the same title and channel
    // takes its place
    const option = videos.getByRole('option').filter({ hasText: `${video.title} 0` })
    await option.hover()
    const selected = await option.getAttribute('id')
    await expect(input).toHaveAttribute('aria-activedescendant', selected)
    // Off the results, so scrolling them doesn't select another one
    await page.mouse.move(0, 0)
    const scrollTop = await results.evaluate(element => {
      element.scrollTop = element.scrollHeight / 3
      return element.scrollTop
    })
    expect(scrollTop).toBeGreaterThan(0)
    await page.evaluate(video => {
      window.$store.commit('upsertToHistoryCache', { ...video, videoId: 'arrive-late', title: `${video.title} 0` })
    }, video)
    await expect(videos.getByRole('option')).toHaveCount(34)
    await expect(page.getByRole('listbox')).toHaveAttribute('aria-busy', 'false')
    await expect.poll(() => results.evaluate(element => element.scrollTop)).toBeCloseTo(scrollTop, 0)
    await expectValidResultsScroll(page)
    await input.press('Enter')
    await expect(page).toHaveURL(url => url.hash.slice(1).split('?')[0] === '/watch/arrive0')
  })

  test('adds local download matches only after the download completes', async ({ page }) => {
    await page.evaluate(() => {
      const store = window.$store
      store.commit('upsertYtDlpDownload', { ...store.getters.getYtDlpDownloads[42], status: 'downloading' })
    })
    await page.getByRole('combobox', { name: 'Search commands' }).fill('journey')
    const videos = page.getByRole('group', { name: 'Local videos', exact: true })
    await expect(videos.getByRole('option')).toHaveCount(3)
    await page.evaluate(() => {
      const store = window.$store
      store.commit('upsertYtDlpDownload', { ...store.getters.getYtDlpDownloads[42], status: 'completed' })
    })
    await expect(videos.getByRole('option')).toHaveCount(4)
    await expect(videos.locator('small', { hasText: 'Downloads · North Channel' })).toBeVisible()
  })

  test('cancels stale local matches when typing in a large library', async ({ page }) => {
    await page.evaluate(video => {
      const store = window.$store
      store.commit('setHistoryCacheSorted', [
        ...Array.from({ length: 6000 }, (_, index) => ({ ...video, videoId: `video${index}`, title: `Mountain journey ${index}` })),
        { ...video, videoId: 'uniquevideo', title: 'Unique destination' },
      ])
    }, video)
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
    try {
      const input = page.getByRole('combobox', { name: 'Search commands' })
      const videos = page.getByRole('group', { name: 'Local videos', exact: true })
      await input.fill('journey')
      await expect(videos.getByRole('option')).toHaveCount(50)
      const results = page.locator('.commandPaletteResults')
      await results.evaluate(element => { element.scrollTop = element.scrollHeight })
      await expect.poll(() => results.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
      await input.fill('mountain')
      await input.fill('unique destination')
      await expect(videos.getByRole('option')).toHaveCount(1)
      await expect(videos.getByRole('option')).toContainText('Unique destination')
      await expect(page.getByRole('listbox')).toHaveAttribute('aria-busy', 'false')
      await expect.poll(() => results.evaluate(element => element.scrollTop)).toBe(0)
      await expect(results.locator(':scope > .os-scrollbar-vertical')).toHaveClass(/os-scrollbar-unusable/)
      await input.fill('')
      await expect(videos).toHaveCount(0)
      await expect(page.getByRole('listbox')).toHaveAttribute('aria-busy', 'false')
    } finally {
      await cdp.detach()
    }
  })

  test('refreshes in-place library edits without rebuilding for download progress', async ({ page }) => {
    const input = page.getByRole('combobox', { name: 'Search commands' })
    await input.fill('journey')
    const videos = page.getByRole('group', { name: 'Local videos', exact: true })
    await expect(videos.getByRole('option')).toHaveCount(4)
    await input.press('ControlOrMeta+End')
    const selected = await input.getAttribute('aria-activedescendant')
    await page.evaluate(async () => {
      const store = window.$store
      window.__paletteSearchRestarts = 0
      const list = document.querySelector('.commandPalette [role="listbox"]')
      const observer = new MutationObserver(records => {
        window.__paletteSearchRestarts += records.filter(record => record.attributeName === 'aria-busy').length
      })
      observer.observe(list, { attributes: true })
      for (let progress = 1; progress <= 10; progress++) {
        store.commit('upsertYtDlpDownload', { ...store.getters.getYtDlpDownloads[42], progress })
        store.commit('updateRecordWatchProgressInHistoryCache', { videoId: 'jNQXAC9IVRw', watchProgress: progress })
        await new Promise(resolve => setTimeout(resolve, 10))
      }
      observer.disconnect()
    })
    expect(await page.evaluate(() => window.__paletteSearchRestarts)).toBe(0)
    await expect(input).toHaveAttribute('aria-activedescendant', selected)
    await page.evaluate(() => {
      const store = window.$store
      store.commit('upsertToHistoryCache', {
        ...store.getters.getHistoryCacheById.jNQXAC9IVRw, title: 'Renamed expedition', author: 'Other Channel',
      })
      store.commit('upsertPlaylistToList', { _id: 'palette-local-videos', playlistName: 'Renamed travels' })
    })
    await expect(videos.getByRole('option')).toHaveCount(3)
    await expect(videos.locator('small', { hasText: 'Playlists: Renamed travels' })).toBeVisible()
    await input.fill('renamed expedition')
    await expect(videos.getByRole('option')).toHaveCount(1)
    await expect(videos.getByRole('option')).toContainText('Other Channel')
  })
})

test.describe('download availability recheck', () => {
  const filePath = path.join(tmpdir(), `opentubex-palette-${randomUUID()}.webm`)
  test.use({
    seed: {
      settings: { enableDownloads: true },
      downloads: [{
        id: 42,
        videoId: 'vanish00001',
        title: 'Vanishing palette download',
        status: 'completed',
        mode: 'video',
        destination: filePath,
        destinations: [filePath],
        files: [{ videoId: 'vanish00001', title: 'Vanishing palette download', path: filePath, extension: 'webm' }],
      }],
    }
  })
  test.beforeAll(() => copyFile(DEMO_MEDIA_PATH, filePath))
  test.afterAll(() => rm(filePath, { force: true }))

  test('rechecks a selected download after its file is deleted externally', async ({ page }) => {
    await page.keyboard.press('Control+k')
    const input = page.getByRole('combobox', { name: 'Search commands' })
    await input.fill('vanishing palette download')
    const videos = page.getByRole('group', { name: 'Local videos', exact: true })
    await expect(videos.getByRole('option')).toHaveCount(1)
    await rm(filePath)
    await videos.getByRole('option').click()
    await expect(page.getByText('The downloaded file could not be found.', { exact: true })).toBeVisible()
    await expect(page).not.toHaveURL(/#\/watch\/vanish00001/)
    await expect.poll(() => page.evaluate(() => (
      window.$store.getters.getYtDlpDownloads[42].files[0].available
    ))).toBe(false)
    await page.keyboard.press('Control+k')
    await input.fill('vanishing palette download')
    await expect(videos).toHaveCount(0)
  })
})

test.describe('download files sharing a video ID', () => {
  const folder = path.join(tmpdir(), `opentubex-palette-files-${randomUUID()}`)
  const firstPath = path.join(folder, 'First local take.webm')
  const laterPath = path.join(folder, 'Later local take #2.webm')
  const laterFixture = path.join(path.dirname(DEMO_MEDIA_PATH), 'aspect-ratio-demo.webm')
  const digest = async file => createHash('sha256').update(await readFile(file)).digest('hex')
  test.use({
    seed: {
      settings: { enableDownloads: true, autoplayVideos: false },
      downloads: [{
        id: 43,
        title: 'Repeated playlist video',
        status: 'completed',
        mode: 'video',
        destination: firstPath,
        destinations: [firstPath, laterPath],
        files: [
          { videoId: 'dupevideo01', title: 'First local take', path: firstPath, extension: 'webm' },
          { videoId: 'dupevideo01', title: 'Later local take', path: laterPath, extension: 'webm' },
        ],
      }],
    }
  })
  test.beforeAll(async () => {
    await mkdir(folder, { recursive: true })
    await copyFile(DEMO_MEDIA_PATH, firstPath)
    await copyFile(laterFixture, laterPath)
  })
  test.afterAll(() => rm(folder, { recursive: true, force: true }))

  test.beforeEach(async ({ page }) => {
    await page.context().route(/^https?:/, route => route.abort('internetdisconnected'))
    const disconnect = () => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false })
      window.dispatchEvent(new Event('offline'))
    }
    await page.context().addInitScript(disconnect)
    await page.evaluate(disconnect)
  })

  async function verifyFile(page, expectedPath) {
    const video = page.locator('video').first()
    await expect.poll(() => video.evaluate(element => element.readyState)).toBeGreaterThanOrEqual(2)
    const expectedDigest = await digest(expectedPath)
    await expect.poll(() => video.evaluate(async element => {
      if (!element.currentSrc) return null
      const bytes = await (await fetch(element.currentSrc)).arrayBuffer()
      const hash = await crypto.subtle.digest('SHA-256', bytes)
      return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')
    })).toBe(expectedDigest)
  }

  test('plays the selected file, switches between duplicates, and preserves selection on reload', async ({ page }) => {
    async function select(title) {
      await page.keyboard.press('Control+k')
      await page.getByRole('combobox', { name: 'Search commands' }).fill(title)
      const results = page.getByRole('group', { name: 'Local videos', exact: true }).getByRole('option')
        .filter({ has: page.locator('small', { hasText: /^Downloads/ }) })
      await expect(results).toHaveCount(1)
      await results.click()
      await expect(page.locator('.commandPalette')).toBeHidden()
      await verifyFile(page, title === 'Later local take' ? laterPath : firstPath)
      await expect(page.locator('.videoTitle')).toHaveText(title)
    }
    await select('Later local take')
    await select('First local take')
    await select('Later local take')
    await page.reload()
    await verifyFile(page, laterPath)
  })

  test('a queued duplicate retains its file identity when selected in the palette', async ({ page }) => {
    await goTo(page, 'downloads')
    const row = page.locator('.downloadRow').filter({ has: page.getByRole('heading', { name: 'Repeated playlist video', exact: true }) })
    await row.getByRole('button', { name: 'Add to Queue', exact: true }).click()
    await page.getByRole('dialog', { name: 'Downloads', exact: true }).getByRole('button', { name: 'Close', exact: true }).click()
    await page.keyboard.press('Control+k')
    await page.getByRole('combobox', { name: 'Search commands' }).fill('Later local take')
    const queued = page.getByRole('group', { name: 'Local videos', exact: true }).getByRole('option')
      .filter({ has: page.locator('small', { hasText: /^Queue/ }) })
    await expect(queued).toHaveCount(1)
    await queued.click()
    await verifyFile(page, laterPath)
    await expect.poll(() => page.evaluate(() => window.$store.getters.getWatchQueue.map(video => video.route.query.downloadFilePath))).toEqual([firstPath])
  })
})

test.describe('profile commands', () => {
  test.use({ seed: { profiles: [mainProfile, secondProfile] } })

  test('moves through filtered options in their visual order', async ({ page }) => {
    await page.keyboard.press('Control+k')
    const input = page.getByRole('combobox', { name: 'Search commands' })
    await input.fill('profile')

    const optionIds = await page.getByRole('option').evaluateAll(options => (
      options.map(option => option.id)
    ))

    for (const optionId of optionIds) {
      await expect(input).toHaveAttribute('aria-activedescendant', optionId)
      await input.press('ArrowDown')
    }
    await expect(input).toHaveAttribute('aria-activedescendant', optionIds[0])
  })

  test('uses the profile switcher action and shows its toast', async ({ page }) => {
    await page.keyboard.press('Control+k')
    const input = page.getByRole('combobox', { name: 'Search commands' })
    await input.fill('second profile')
    await page.getByRole('option', { name: /Second profile/ }).click()

    await expect(page.locator('.toast', { hasText: 'Second profile' })).toBeVisible()
  })
})

test.describe('custom command palette shortcut', () => {
  test.use({
    seed: {
      settings: {
        keyboardShortcuts: JSON.stringify({
          APP: { GENERAL: { OPEN_COMMAND_PALETTE: 'ctrl+shift+p' } }
        })
      }
    }
  })

  test('opens only with the saved binding', async ({ page }) => {
    await page.keyboard.press('Control+k')
    await expect(page.getByRole('dialog', { name: 'Command palette' })).toHaveCount(0)

    await page.keyboard.press('Control+Shift+p')
    await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible()
  })
})

test.describe('contextual playback commands', () => {
  test.use({
    seed: {
      settings: {
        videoPlaybackEngine: 'built-in',
        ytDlpPlaybackEngineDefaultMigration: true
      }
    }
  })

  test('runs the existing player action on a watch page', async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    const video = await openMockedVideo(page)
    await expect.poll(() => video.evaluate(element => element.paused)).toBe(false)

    await page.keyboard.press('Control+k')
    const input = page.getByRole('combobox', { name: 'Search commands' })
    await input.fill('toggle play pause')
    await input.press('Enter')

    await expect.poll(() => video.evaluate(element => element.paused)).toBe(true)
  })
})

test.describe('responsive command palette', () => {
  test.use({
    seed: {
      settings: {
        reducedMotion: 'on',
        uiScale: 125
      }
    }
  })

  test('fits a compact window at fractional UI scale and removes motion', async ({ app, page }) => {
    await setWindowSize(app, page, { width: 520, height: 640 })
    await page.keyboard.press('Control+k')

    const backdrop = page.locator('.commandPaletteBackdrop')
    const dialog = page.locator('.commandPalette')
    await expect(backdrop).toHaveCSS('animation-name', 'none')
    await expect(dialog).toHaveCSS('animation-name', 'none')

    const [viewport, bounds] = await Promise.all([
      page.evaluate(() => ({ width: innerWidth, height: innerHeight })),
      dialog.boundingBox()
    ])
    expect(bounds).not.toBeNull()
    expect(bounds.x).toBeGreaterThanOrEqual(0)
    expect(bounds.y).toBeGreaterThanOrEqual(0)
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width)
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height)
    await expect(page.locator('.commandPaletteFooter')).toBeHidden()
  })
})
