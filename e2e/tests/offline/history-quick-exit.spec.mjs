import { test, expect, sel, readDatastore } from '../../helpers/app.mjs'
import { findWatchComponent, openMockedVideo, playWhenLoaded, seekAsViewer } from '../../helpers/player.mjs'
import { DASH_DEMO_FIRST_CLUSTER, DEMO_MEDIA_URL, dashDemoManifest, fulfillDashDemoRange, requestedDashDemoRange } from '../../helpers/media.mjs'
import { mockPlayableWatchPage, watchHistoryEntry, watchViewHandle } from '../../helpers/watch.mjs'

const SETTINGS = {
  videoPlaybackEngine: 'built-in',
  ytDlpPlaybackEngineDefaultMigration: true,
  defaultVideoFormat: 'legacy',
  rememberHistory: true,
  keepPlayingOnNavigation: false,
  watchedProgressSavingMode: 'auto',
  useSponsorBlock: false,
}

test.use({
  seed: {
    settings: SETTINGS,
    history: [{ ...watchHistoryEntry, watchProgress: 10, lengthSeconds: 19 }],
  },
})

function savedRecord(app) {
  const contents = readDatastore(app.userDataDir, 'history')
  return contents.trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
    .filter(record => record.videoId === 'jNQXAC9IVRw').at(-1)
}

async function savedProgress(app) {
  return savedRecord(app)?.watchProgress
}

function collectManifestWarnings(page) {
  const warnings = []
  page.on('console', message => {
    if (message.text().includes('internal Manifest structure')) warnings.push(message.text())
  })
  return warnings
}

for (const phase of ['metadata pending', 'media pending', 'first loaded data']) {
  test(`preserves the resume position when leaving with ${phase}`, async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    await page.locator(sel.sideNavRouteLink('history')).first().evaluate(element => element.click())
    await expect(page).toHaveURL(/#\/history/)
    let release
    const pending = new Promise(resolve => { release = resolve })
    let reached
    const requested = new Promise(resolve => { reached = resolve })
    if (phase !== 'first loaded data') {
      await page.route(phase === 'metadata pending' ? '**/youtubei/v1/player**' : /googlevideo\.com\/videoplayback/, async route => {
        reached()
        await pending
        await route.fallback()
      })
    } else {
      await page.evaluate(backSelector => {
        document.addEventListener('loadeddata', () => {
          document.querySelector(backSelector).click()
        }, { capture: true, once: true })
      }, sel.backButton)
    }

    try {
      await page.locator(sel.searchInput).fill('https://www.youtube.com/watch?v=jNQXAC9IVRw')
      await page.locator(sel.searchInput).press('Enter')
      if (phase !== 'first loaded data') {
        await requested
        await page.locator(sel.backButton).click()
        release()
      }
      await expect(page).toHaveURL(/#\/history/)
      release()
      expect(await savedProgress(app)).toBeGreaterThanOrEqual(10)
      await page.reload()
      await expect(page.getByRole('heading', { name: 'History', exact: true })).toBeVisible()
      expect(await savedProgress(app)).toBeGreaterThanOrEqual(10)
    } finally {
      release()
    }
  })
}

for (const position of [0, 12]) {
  test(`saves a deliberate seek to ${position} seconds after resuming`, async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    await page.locator(sel.sideNavRouteLink('history')).first().evaluate(element => element.click())
    await expect(page).toHaveURL(/#\/history/)
    const video = await openMockedVideo(page)
    await expect.poll(() => video.evaluate(element => element.currentTime)).toBeGreaterThanOrEqual(10)
    await video.evaluate(element => element.pause())
    await video.evaluate(seekAsViewer, position)
    await page.locator(sel.backButton).click()
    await expect(page).toHaveURL(/#\/history/)
    await expect.poll(() => savedProgress(app)).toBe(position)
  })
}

test.describe('with a 0% watched threshold', () => {
  test.use({ seed: { settings: { ...SETTINGS, watchedPercentageThreshold: 0 } } })

  test('marks a video watched when a seek during a pause adds it to the history', async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    const video = await openMockedVideo(page)
    await video.evaluate(element => element.pause())
    await video.evaluate(seekAsViewer, 12)
    await page.locator(sel.backButton).click()
    await expect.poll(() => savedRecord(app)?.watchProgress).toBe(12)
    expect(savedRecord(app).isWatched).toBe(true)
  })
})

test('keeps the paused position when the media session stops', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await page.evaluate(() => {
    const register = navigator.mediaSession.setActionHandler.bind(navigator.mediaSession)
    navigator.mediaSession.setActionHandler = (name, handler) => {
      if (name === 'stop') window.mediaSessionStop = handler
      register(name, handler)
    }
  })
  const video = await openMockedVideo(page)
  await video.evaluate(seekAsViewer, 3)
  // The history only saves pauses once the video played for a few seconds.
  await expect.poll(() => video.evaluate(element => element.currentTime)).toBeGreaterThanOrEqual(9)
  await video.evaluate(element => element.pause())
  const position = await video.evaluate(element => element.currentTime)
  await expect.poll(() => savedProgress(app)).toBe(position)
  // Android stops the session when the paused notification is dismissed.
  await page.evaluate(() => window.mediaSessionStop())
  await expect.poll(() => page.evaluate(() => navigator.mediaSession.playbackState)).toBe('none')
  expect(await video.evaluate(element => element.currentTime)).toBe(position)
  await page.locator(sel.backButton).click()
  await expect(page).not.toHaveURL(/#\/watch/)
  expect(await savedProgress(app)).toBe(position)
})

test('saves the position of a playing video when the app goes to the background', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  const video = await openMockedVideo(page)
  await video.evaluate(seekAsViewer, 3)
  // Stops the saves every 2 seconds during playback, so that only hiding the app saves the position
  await page.evaluate(() => {
    const now = Date.now()
    Date.now = () => now
  })
  await expect.poll(() => video.evaluate(element => !element.paused && element.currentTime >= 5.5)).toBe(true)
  const position = await video.evaluate(element => element.currentTime)
  // Android can close a background app without notice, so this is the last chance to save.
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect.poll(() => savedProgress(app)).toBeGreaterThanOrEqual(position)
  expect(await video.evaluate(element => element.paused)).toBe(false)
})

for (const exit of ['navigate', 'close tab']) {
  test(`retains successive seeks after reopening with ${exit}`, async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    for (const position of [12, 15]) {
      if (exit === 'close tab') {
        await page.keyboard.press('Control+t')
        // The new tab activates asynchronously, and a video opened before it
        // does replaces the previous tab's page.
        await expect(page.locator(sel.tabs)).toHaveCount(2)
        await expect(page.locator(sel.tabs).nth(1)).toHaveClass(/active/)
      }
      const video = await openMockedVideo(page)
      await video.evaluate(element => element.pause())
      await video.evaluate(seekAsViewer, position)
      if (exit === 'navigate') {
        await page.locator(sel.sideNavRouteLink('history')).first().evaluate(element => element.click())
        await expect(page).toHaveURL(/#\/history/)
      } else {
        await page.keyboard.press('Control+w')
        await expect(video).toHaveCount(0)
      }
      await expect.poll(() => savedProgress(app)).toBe(position)
    }
    const reopened = await openMockedVideo(page)
    await expect.poll(() => reopened.evaluate(element => element.currentTime)).toBeGreaterThanOrEqual(15)
  })
}

test('persists the latest seek when quitting the desktop app', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  const video = await openMockedVideo(page)
  await video.evaluate(element => element.pause())
  await video.evaluate(seekAsViewer, 15)
  await app.electronApp.close()
  expect(await savedProgress(app)).toBe(15)
})

test('saves the progress while the video keeps playing', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  const video = await openMockedVideo(page)
  // Below the resumed position, so only a save made during playback moves past it
  await video.evaluate(seekAsViewer, 1)
  await expect.poll(async () => {
    const progress = await savedProgress(app)
    return progress > 1 && progress < 10
  }).toBe(true)
  expect(await video.evaluate(element => !element.paused && !element.ended)).toBe(true)
})

test('opening a video leaves its history unchanged until it plays for a few seconds', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await page.evaluate(() => window.$store.dispatch('updateAutoplayVideos', false))
  const seeded = savedRecord(app)
  await page.locator(sel.searchInput).fill('https://www.youtube.com/watch?v=jNQXAC9IVRw')
  await page.locator(sel.searchInput).press('Enter')
  await expect.poll(() => page.locator('.ftVideoPlayer video').evaluate(element => element.readyState).catch(() => 0))
    .toBeGreaterThanOrEqual(2)
  const watch = await watchViewHandle(page)
  await expect.poll(() => watch.evaluate(view => view.videoPlayerLoaded)).toBe(true)
  await page.locator(sel.backButton).click()
  await expect(page).not.toHaveURL(/#\/watch/)
  expect(savedRecord(app)).toEqual(seeded)

  // At this speed, playback moves more than two seconds between time updates.
  await page.evaluate(async () => {
    await window.$store.dispatch('updateMaxVideoPlaybackRate', 10)
    await window.$store.dispatch('updateDefaultPlayback', 10)
  })
  const video = await openMockedVideo(page, 'jNQXAC9IVRw', { waitForPlayback: false })
  await playWhenLoaded(video)
  // Stop before the end, which would count as watching on its own.
  await expect.poll(() => video.evaluate(element => element.currentTime), { intervals: [50] })
    .toBeGreaterThanOrEqual(seeded.watchProgress + 8)
  await video.evaluate(element => element.pause())
  expect(await video.evaluate(element => element.ended)).toBe(false)
  await expect.poll(() => savedRecord(app).timeWatched).toBeGreaterThan(seeded.timeWatched)
})

for (const existing of [true, false]) {
  for (const position of [0, 5]) {
    test(`starts at the latest seek to ${position} before the first media data loads with ${existing ? 'existing' : 'new'} history`, async ({ app, page }) => {
      await mockPlayableWatchPage(app, page)
      if (!existing) {
        await page.evaluate(() => window.$store.dispatch('removeAllHistory'))
      }
      await page.evaluate(seconds => {
        document.addEventListener('loadedmetadata', event => {
          const video = event.target
          window.firstPlaybackPosition = null
          video.addEventListener('playing', () => {
            window.firstPlaybackPosition = video.currentTime
          }, { once: true })
          video.currentTime = 20
          video.currentTime = seconds
        }, { capture: true, once: true })
      }, position)
      await openMockedVideo(page)
      await expect.poll(() => page.evaluate(() => window.firstPlaybackPosition)).not.toBeNull()
      const firstPosition = await page.evaluate(() => window.firstPlaybackPosition)
      expect(firstPosition).toBeGreaterThanOrEqual(position)
      expect(firstPosition).toBeLessThan(position + 1)
    })
  }

  test(`saves a seek before the first media data loads with ${existing ? 'existing' : 'new'} history`, async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    if (!existing) {
      await page.evaluate(() => window.$store.dispatch('removeAllHistory'))
    }
    await page.locator(sel.sideNavRouteLink('history')).first().evaluate(element => element.click())
    await expect(page).toHaveURL(/#\/history/)
    const seek = await page.evaluateHandle(`(${seekAsViewer})`)
    await page.evaluate(([backSelector, seekVideo]) => {
      document.addEventListener('loadedmetadata', event => {
        const video = event.target
        video.addEventListener('seeking', () => {
          // Let the player's seeking listener establish the position before
          // leaving, without waiting for seeked or any media data.
          queueMicrotask(() => document.querySelector(backSelector).click())
        }, { once: true })
        seekVideo(video, 15)
      }, { capture: true, once: true })
    }, [sel.backButton, seek])
    await page.locator(sel.searchInput).fill('https://www.youtube.com/watch?v=jNQXAC9IVRw')
    await page.locator(sel.searchInput).press('Enter')
    await expect.poll(() => savedProgress(app)).toBe(15)
    const entry = await page.evaluate(() => window.$store.getters.getHistoryCacheById.jNQXAC9IVRw)
    expect(entry.title).toBeTruthy()
    expect(entry.lengthSeconds).toBeGreaterThan(0)
    await expect(page).toHaveURL(/#\/history/)
  })
}

for (const position of [0, 5]) {
  test(`starts at a chapter seek to ${position} made before metadata is available`, async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    let release
    const pending = new Promise(resolve => { release = resolve })
    let reached
    const requested = new Promise(resolve => { reached = resolve })
    await page.route(/googlevideo\.com\/videoplayback/, async route => {
      reached()
      await pending
      await route.fallback()
    })
    try {
      await page.locator(sel.searchInput).fill('https://www.youtube.com/watch?v=jNQXAC9IVRw')
      await page.locator(sel.searchInput).press('Enter')
      await requested
      const watch = await page.evaluateHandle(findWatchComponent)
      await watch.evaluate((component, seconds) => {
        const player = component.refs.player
        const video = component.proxy.$el.querySelector('video')
        window.firstPlaybackPosition = null
        video.addEventListener('playing', () => {
          window.firstPlaybackPosition = video.currentTime
        }, { once: true })
        player.setCurrentTime(20)
        player.setCurrentTime(seconds)
      }, position)
      release()
      await expect.poll(() => page.evaluate(() => window.firstPlaybackPosition)).not.toBeNull()
      const firstPosition = await page.evaluate(() => window.firstPlaybackPosition)
      expect(firstPosition).toBeGreaterThanOrEqual(position)
      expect(firstPosition).toBeLessThan(position + 1)
    } finally {
      release()
    }
  })
}

for (const action of ['chapter', 'timeline', 'first timeline', 'mouse timeline', 'first mouse timeline before data', 'paused mouse timeline before data', 'blurred mouse timeline before data']) {
  const title = action.startsWith('blurred')
    ? 'autoplays when the window loses focus during a startup seek'
    : action.endsWith('before data')
      ? action.startsWith('paused')
        ? 'preserves a Media Session pause before seeking during startup'
        : 'autoplays at a timeline seek made before the first frame'
      : action === 'first timeline'
        ? 'a first timeline seek during buffering takes precedence over saved progress'
        : `a newer ${action} seek during buffering replaces a chapter seek before metadata`
  test(title, async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    if (action.startsWith('paused')) {
      await page.evaluate(() => {
        const register = navigator.mediaSession.setActionHandler.bind(navigator.mediaSession)
        navigator.mediaSession.setActionHandler = (name, handler) => {
          if (name === 'pause' && handler) window.startupMediaPause = handler
          register(name, handler)
        }
      })
    }
    let release
    const pending = new Promise(resolve => { release = resolve })
    let reached
    const requested = new Promise(resolve => { reached = resolve })
    await page.route(/googlevideo\.com\/videoplayback/, async route => {
      reached()
      await pending
      await route.fallback()
    })
    try {
      await page.locator(sel.searchInput).fill('https://www.youtube.com/watch?v=jNQXAC9IVRw')
      await page.locator(sel.searchInput).press('Enter')
      await requested
      const watch = await page.evaluateHandle(findWatchComponent)
      await watch.evaluate((component, action) => {
        const video = component.proxy.$el.querySelector('video')
        window.firstPlaybackPosition = null
        window.mouseTimelineTarget = null
        // A seek bar value set without a pointer pauses the video briefly, and
        // a 'playing' event queued before that pause still fires while paused.
        const recordPlayback = () => {
          if (video.paused) return
          window.firstPlaybackPosition = video.currentTime
          video.removeEventListener('playing', recordPlayback)
        }
        video.addEventListener('playing', recordPlayback)
        video.addEventListener(action.endsWith('before data') ? 'loadedmetadata' : 'loadeddata', () => {
          if (action.startsWith('paused')) window.startupMediaPause()
          if (action === 'chapter') {
            component.refs.player.setCurrentTime(5)
          } else {
            const range = component.proxy.$el.querySelector('.shaka-seek-bar')
            range.disabled = false
            range.min = '0'
            range.max = '30'
            range.value = '5'
            if (action.includes('mouse timeline')) {
              const rect = range.getBoundingClientRect()
              const point = seconds => rect.left + 6 + (rect.width - 12) * seconds / 30
              const mouse = { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse' }
              range.dispatchEvent(new PointerEvent('pointerdown', { ...mouse, clientX: point(15) }))
              if (action.startsWith('blurred')) {
                // Window focus loss need not blur its focused range input.
                window.dispatchEvent(new Event('blur'))
              } else {
                range.dispatchEvent(new PointerEvent('pointerup', { ...mouse, clientX: point(5) }))
              }
              window.mouseTimelineTarget = Number(range.value)
            } else {
              range.dispatchEvent(new Event('input', { bubbles: true }))
            }
          }
        }, { once: true })
        if (!action.startsWith('first ') && !action.startsWith('paused') && !action.startsWith('blurred')) component.refs.player.setCurrentTime(15)
      }, action)
      release()
      if (action.startsWith('paused')) {
        const video = page.locator('.ftVideoPlayer video')
        await expect.poll(() => page.evaluate(() => window.mouseTimelineTarget)).not.toBeNull()
        await expect.poll(() => video.evaluate(element => element.readyState)).toBeGreaterThanOrEqual(3)
        await expect.poll(() => video.evaluate(element => element.currentTime)).toBeCloseTo(5, 0)
        await page.waitForTimeout(200)
        expect(await video.evaluate(element => element.paused)).toBe(true)
        expect(await page.evaluate(() => window.firstPlaybackPosition)).toBeNull()
        return
      }
      await expect.poll(() => page.evaluate(() => window.firstPlaybackPosition)).not.toBeNull()
      const firstPosition = await page.evaluate(() => window.firstPlaybackPosition)
      const target = action.includes('mouse timeline') ? await page.evaluate(() => window.mouseTimelineTarget) : 5
      expect(target).toBeCloseTo(action.startsWith('blurred') ? 15 : 5, 0)
      // Media timestamps can round a fractional pointer target down slightly.
      expect(firstPosition).toBeGreaterThanOrEqual(target - 0.001)
      expect(firstPosition).toBeLessThan(target + 1)
    } finally {
      release()
    }
  })
}

test('native audio loading preserves a seek made during buffering', async ({ app, page }) => {
  const manifestWarnings = collectManifestWarnings(page)
  await mockPlayableWatchPage(app, page)
  const video = await openMockedVideo(page)
  // A restored position can be positive before the initial source plays.
  // Switch from playing playback so the audio source is expected to resume.
  await expect.poll(() => video.evaluate(element => !element.paused && !element.seeking && element.readyState >= 3)).toBe(true)
  const watch = await page.evaluateHandle(findWatchComponent)
  await watch.evaluate((component, url) => {
    const video = component.proxy.$el.querySelector('video')
    window.firstPlaybackPosition = null
    video.addEventListener('loadedmetadata', () => {
      video.addEventListener('playing', () => { window.firstPlaybackPosition = video.currentTime }, { once: true })
      component.refs.player.setCurrentTime(5)
    }, { once: true })
    component.proxy.manifestSrc = url
    component.proxy.manifestMimeType = 'video/webm'
    component.proxy.activeFormat = 'audio'
  }, DEMO_MEDIA_URL)
  await expect.poll(() => page.evaluate(() => window.firstPlaybackPosition)).not.toBeNull()
  const firstPosition = await page.evaluate(() => window.firstPlaybackPosition)
  expect(firstPosition).toBeGreaterThanOrEqual(5)
  expect(firstPosition).toBeLessThan(6)
  expect(manifestWarnings).toEqual([])
})

const DASH_MEDIA_URL = 'https://media.test/seek-while-loading.webm'

for (const action of ['chapter', 'timeline']) {
  test(`starts DASH at a ${action} seek made while loading`, async ({ app, page }) => {
    const manifestWarnings = collectManifestWarnings(page)
    await mockPlayableWatchPage(app, page)
    const video = await openMockedVideo(page)
    // Inside the shorter DASH stream, and playing, so the new source starts playing
    await video.evaluate(element => { element.currentTime = 1 })
    let release
    const pending = new Promise(resolve => { release = resolve })
    let reached
    const requested = new Promise(resolve => { reached = resolve })
    await page.route(DASH_MEDIA_URL, async route => {
      const range = requestedDashDemoRange(route)
      // Hold the media, after the initialization segment and index have loaded
      if (range[0] >= DASH_DEMO_FIRST_CLUSTER) {
        reached()
        await pending
      }
      await fulfillDashDemoRange(route, range)
    })
    try {
      const watch = await page.evaluateHandle(findWatchComponent)
      await watch.evaluate((component, manifest) => {
        const view = component.proxy
        view.manifestMimeType = 'application/dash+xml'
        view.manifestSrc = `data:application/dash+xml,${encodeURIComponent(manifest)}`
        view.activeFormat = 'dash'
      }, dashDemoManifest(DASH_MEDIA_URL))
      await requested
      await expect.poll(() => page.locator('.ftVideoPlayer').evaluate(element => element.ui?.getControls().getPlayer().getManifestType() != null)).toBe(true)
      await watch.evaluate((component, action) => {
        const video = component.proxy.$el.querySelector('video')
        window.firstPlaybackPosition = null
        video.addEventListener('playing', () => {
          window.firstPlaybackPosition = video.currentTime
        }, { once: true })
        if (action === 'chapter') {
          component.refs.player.setCurrentTime(4)
        } else {
          const seek = () => {
            const range = component.proxy.$el.querySelector('.shaka-seek-bar')
            range.disabled = false
            range.min = '0'
            range.max = '6'
            range.value = '4'
            range.dispatchEvent(new Event('input', { bubbles: true }))
          }
          // The initialization segment can load before the held media
          if (video.readyState >= HTMLMediaElement.HAVE_METADATA) seek()
          else video.addEventListener('loadedmetadata', seek, { once: true })
        }
      }, action)
      release()
      await expect.poll(() => page.evaluate(() => window.firstPlaybackPosition)).not.toBeNull()
      const firstPosition = await page.evaluate(() => window.firstPlaybackPosition)
      expect(firstPosition).toBeGreaterThanOrEqual(4)
      expect(firstPosition).toBeLessThan(5)
      expect(await watch.evaluate(component => component.proxy.activeFormat)).toBe('dash')
      expect(manifestWarnings).toEqual([])
    } finally {
      release()
    }
  })
}
