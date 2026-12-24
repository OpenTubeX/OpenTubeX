import { fileURLToPath } from 'node:url'
import { test, expect, sel, setWindowSize, setPlayerFullscreen } from '../../helpers/app.mjs'
import { findWatchComponent, openMockedVideo, waitForPlayback } from '../../helpers/player.mjs'
import { DEMO_MEDIA_URL } from '../../helpers/media.mjs'
import { mockCapacitorPhoneLayout } from '../../helpers/mobile.mjs'
import { mockPlayableWatchPage } from '../../helpers/watch.mjs'

const shortcutModifier = process.platform === 'darwin' ? 'Meta' : 'Control'

test.use({
  seed: {
    settings: {
      videoPlaybackEngine: 'built-in',
      ytDlpPlaybackEngineDefaultMigration: true,
      playNextVideo: false,
      hideRecommendedVideos: true,
      hideEndScreenAnnotations: false,
    }
  }
})

async function endVideo(video) {
  await video.evaluate(element => {
    element.currentTime = element.duration - 0.1
    return element.play()
  })
  await expect.poll(() => video.evaluate(element => element.ended)).toBe(true)
}

async function openVideo({ app, page }) {
  await mockPlayableWatchPage(app, page)
  await page.route('https://i.ytimg.com/**', route => route.fulfill({
    path: fileURLToPath(new URL('../../fixtures/media/video-thumbnail.svg', import.meta.url)),
    contentType: 'image/svg+xml'
  }))
  const video = await openMockedVideo(page)
  const watch = await page.evaluateHandle(findWatchComponent)
  await watch.evaluate(component => {
    component.proxy.videoAnnotations = [{
      id: 'end-video',
      type: 'VIDEO',
      title: 'Annotated video',
      startTime: 0,
      endTime: 1000,
      left: 0.6,
      top: 0.2,
      width: 0.3,
      aspectRatio: 16 / 9,
      route: '/watch/aqz-KE-bpKQ',
      thumbnail: component.proxy.thumbnail,
    }]
  })
  return { video, watch }
}

async function seekTimelineToEnd(page) {
  await page.locator('.ftVideoPlayer').hover()
  await expect(page.locator('.shaka-seek-bar')).toBeEnabled()
  await page.locator('.shaka-seek-bar').evaluate(input => {
    const rect = input.getBoundingClientRect()
    const mouse = { bubbles: true, pointerId: 1, pointerType: 'mouse', clientX: rect.right, clientY: rect.top + rect.height / 2 }
    input.dispatchEvent(new PointerEvent('pointerdown', mouse))
    input.dispatchEvent(new PointerEvent('pointerup', mouse))
  })
}

for (const method of ['End with backoff', 'timeline with backoff']) {
  test(`shows the end screen after a paused seek to the end using ${method}`, async ({ app, page, attachScreenshot }) => {
    const { video, watch } = await openVideo({ app, page })
    await watch.evaluate(component => { component.proxy.autoplayNextRecommendedVideo = true })
    await video.evaluate(element => element.pause())
    if (method.endsWith('with backoff')) {
      await video.evaluate(element => {
        // Reproduce Shaka's MSE duration clamp using the real media element.
        element.ui.getControls().getPlayer().configure('streaming.durationBackoff', 0.5)
        element.addEventListener('seeking', () => {
          if (element.currentTime > element.duration - 0.5) element.currentTime = element.duration - 0.5
        })
      })
    }
    if (method.startsWith('End')) {
      await page.locator('body').press('End')
    } else if (method.startsWith('timeline')) {
      await seekTimelineToEnd(page)
      await page.locator('.shaka-seek-bar').evaluate(input => input.blur())
    } else {
      await video.evaluate(element => { element.currentTime = element.duration })
    }
    await expect.poll(() => video.evaluate(element => element.seeking)).toBe(false)
    const poster = page.locator('.endedPoster')
    await expect(poster).toBeVisible()
    await expect(poster.locator('img:not(.retryImagePlaceholder)')).toHaveCSS('opacity', '0.35')
    await expect(page.locator('.autoplayCountdownOverlay')).toHaveCount(0)
    await expect(page.locator('.videoAnnotations')).toHaveCount(0)
    await attachScreenshot(`paused seek to end using ${method}`)
    await page.locator('body').press('k')
    await expect(poster).toHaveCount(0)
    await expect.poll(() => video.evaluate(element => !element.paused && element.currentTime < element.duration / 2)).toBe(true)
    await video.evaluate(element => element.pause())
    await page.locator('body').press('End')
    await expect(poster).toBeVisible()
    await video.evaluate(element => { element.currentTime = 1 })
    await expect(poster).toHaveCount(0)
    await expect.poll(() => video.evaluate(element => element.paused)).toBe(true)
  })
}

test('a timeline seek to the end while playing still completes playback', async ({ app, page }) => {
  const { video } = await openVideo({ app, page })
  await seekTimelineToEnd(page)
  await expect.poll(() => video.evaluate(element => element.ended)).toBe(true)
  await expect(page.locator('.endedPoster')).toBeVisible()
})

test('audio-only playback keeps end cards off its artwork, also after it ends', async ({ app, page }) => {
  const { video, watch } = await openVideo({ app, page })
  await expect(page.locator('.videoAnnotations')).toBeVisible()
  // Like an audio download, which shows the audio surface instead of a picture.
  await watch.evaluate((component, url) => {
    component.proxy.manifestSrc = url
    component.proxy.manifestMimeType = 'video/webm'
    component.proxy.activeFormat = 'audio'
  }, DEMO_MEDIA_URL)
  await expect(page.locator('.musicAudioSurface')).toBeVisible()
  await expect.poll(() => watch.evaluate(component => component.proxy.$refs.player.hasLoaded)).toBe(true)
  await expect(page.locator('.videoAnnotations')).toHaveCount(0)
  await endVideo(video)
  await expect(page.locator('.videoAnnotations')).toHaveCount(0)
})

for (const dataSaver of [false, true]) {
  test(`reuses the startup poster and its resolution fallback with data saver ${dataSaver}`, async ({ app, page }) => {
    await page.evaluate(async dataSaver => {
      const store = window.$store
      await store.dispatch('updateAutoplayVideos', false)
      await store.dispatch('updateThumbnailDataSaverMode', dataSaver ? 'always' : 'off')
    }, dataSaver)
    await mockPlayableWatchPage(app, page)
    const requests = []
    await page.route('https://i.ytimg.com/**', route => {
      requests.push(route.request().url())
      if (/\/(?:maxres|sd)default.jpg$/.test(route.request().url())) {
        return route.fulfill({
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="90"/>'
        })
      }
      return route.fulfill({
        path: fileURLToPath(new URL('../../fixtures/media/video-thumbnail.svg', import.meta.url)),
        contentType: 'image/svg+xml'
      })
    })
    await page.evaluate(() => window.ftElectron.tabs.create({ route: '/watch/jNQXAC9IVRw' }))
    const video = page.locator('.ftVideoPlayer video')
    const startup = page.locator('.countdownPoster img:not(.retryImagePlaceholder)')
    // The poster waits for a cold watch page load, so allow as long as waitForPlayback does.
    await expect(startup).toBeVisible({ timeout: 60_000 })
    await expect(startup).toHaveAttribute('src', new RegExp(`/${dataSaver ? 'mq' : 'hq'}default.jpg$`))
    await expect(video).not.toHaveAttribute('poster', /.+/)
    if (dataSaver) {
      expect(requests).toEqual(['https://i.ytimg.com/vi/jNQXAC9IVRw/mqdefault.jpg'])
    }
    const poster = await startup.elementHandle()
    const startupPoster = await startup.getAttribute('src')
    await expect.poll(() => video.evaluate(element => element.duration)).toBeGreaterThan(1)
    await startup.evaluate(image => {
      window.__posterReloads = 0
      image.addEventListener('load', () => { window.__posterReloads++ })
    })
    for (let repeat = 0; repeat < 2; repeat++) {
      await endVideo(video)
      const ended = page.locator('.endedPoster img:not(.retryImagePlaceholder)')
      await expect(ended).toHaveAttribute('src', startupPoster)
      expect(await ended.evaluate((image, original) => image === original, poster)).toBe(true)
      await expect(page.locator('.endedPoster .retryImagePlaceholder')).toHaveCount(0)
      expect(await page.evaluate(() => window.__posterReloads)).toBe(0)
      await video.evaluate(element => { element.currentTime = 1 })
      await expect(page.locator('.endedPoster')).toHaveCount(0)
    }
  })
}

test('shows recommended thumbnails over a darkened poster with working keyboard navigation', async ({ app, page, attachScreenshot }) => {
  // Two cold video loads plus fullscreen and window size changes.
  test.slow()
  const { video, watch } = await openVideo({ app, page })
  await watch.evaluate(async component => {
    await component.proxy.$store.dispatch('updateHideRecommendedVideos', false)
    component.proxy.recommendedVideos = Array.from({ length: 8 }, (_, index) => ({
      videoId: `video00000${index}`,
      title: `Recommended video ${index + 1}`,
      author: 'Example channel',
      authorId: 'example-channel',
      type: 'video',
      lengthSeconds: 120,
    }))
  })
  const titleStyle = element => {
    const style = getComputedStyle(element)
    return Object.fromEntries([
      'paddingTop', 'paddingBottom', 'paddingLeft', 'paddingRight',
      'backgroundImage', 'fontSize', 'fontWeight', 'lineHeight', 'textShadow'
    ].map(property => [property, /^[\d.]+px$/.test(style[property])
      ? Math.round(parseFloat(style[property]) * 10) / 10
      : style[property]]))
  }
  const annotationTitleStyle = await page.locator('.annotationTitle').evaluate(titleStyle)
  await endVideo(video)
  const cards = page.locator('.endedRecommendation')
  await expect(cards).toHaveCount(6)
  await expect.poll(() => cards.first().locator('.endedRecommendationTitle').evaluate(titleStyle)).toEqual(annotationTitleStyle)
  await expect(cards.first().locator('.endedRecommendationTitleText')).toBeVisible()
  await expect(cards.first().locator('.endedRecommendationTitleText')).toHaveText('Recommended video 1')
  await expect(page.locator('.endedPoster img:not(.retryImagePlaceholder)')).toHaveCSS('opacity', '0.35')
  await expect(cards.first()).toHaveAttribute('href', '#/watch/video000000')
  await expect(cards.first().locator('img:not(.retryImagePlaceholder)')).toHaveAttribute('src', /\/vi\/video000000\/maxresdefault.jpg$/)
  await watch.evaluate(component => component.proxy.$store.dispatch('updateThumbnailDataSaverMode', 'always'))
  await expect(cards.first().locator('img:not(.retryImagePlaceholder)')).toHaveAttribute('src', /\/vi\/video000000\/mqdefault.jpg$/)
  await watch.evaluate(component => component.proxy.$store.dispatch('updateThumbnailDataSaverMode', 'off'))
  await expect(cards.first().locator('img:not(.retryImagePlaceholder)')).toHaveAttribute('src', /\/vi\/video000000\/maxresdefault.jpg$/)
  await expect.poll(() => cards.first().locator('img:not(.retryImagePlaceholder)').evaluate(image => image.naturalWidth)).toBeGreaterThan(0)
  await cards.first().click({ trial: true })
  await attachScreenshot('video ended with recommendations')
  await setPlayerFullscreen(page, true)
  await expect(cards.first()).toBeVisible()
  await cards.first().click({ trial: true })
  await setPlayerFullscreen(page, false)
  await page.evaluate(() => window.ftElectron.setZoomFactor(0.95))
  await setWindowSize(app, page, { width: 480, height: 800 })
  const grid = page.locator('.endedRecommendations')
  await expect.poll(() => grid.evaluate(element => element.scrollHeight <= element.clientHeight + 1)).toBe(true)
  await expect(cards.first()).toBeVisible()
  await expect(cards.nth(4)).toBeHidden()
  await expect(cards.first().locator('.endedRecommendationTitleText')).toBeVisible()
  await attachScreenshot('video ended in a narrow player')
  await watch.evaluate(component => component.proxy.$store.dispatch('updateBlurThumbnails', true))
  await expect(cards.first().locator('img:not(.retryImagePlaceholder)')).toHaveCSS('filter', 'blur(20px)')
  await expect(cards.first().locator('.endedRecommendationTitle')).toHaveCSS('filter', 'none')
  await watch.evaluate(component => component.proxy.$store.dispatch('updateBlurThumbnails', false))
  await expect(cards.first().locator('img:not(.retryImagePlaceholder)')).toHaveCSS('filter', 'none')
  await watch.evaluate(async component => {
    await component.proxy.$store.dispatch('updateThumbnailPreference', 'hidden')
  })
  await expect(cards.first().locator('img:not(.retryImagePlaceholder)')).toHaveAttribute('src', /thumbnail_placeholder/)
  await watch.evaluate(async component => {
    await component.proxy.$store.dispatch('updateHideRecommendedVideos', true)
  })
  await expect(grid).toHaveCount(0)
  await expect(page.locator('.endedPoster img:not(.retryImagePlaceholder)')).toHaveCSS('opacity', '0.35')
  await watch.evaluate(async component => {
    await component.proxy.$store.dispatch('updateHideRecommendedVideos', false)
  })
  const [newWindow] = await Promise.all([
    app.electronApp.waitForEvent('window', { timeout: 5000 }),
    cards.nth(1).click({ modifiers: [shortcutModifier, 'Shift'] })
  ])
  await expect(newWindow).toHaveURL(/#\/watch\/video000001$/)
  await expect(page.locator(sel.tabs)).toHaveCount(1)
  await cards.first().focus()
  await cards.first().press('Enter')
  await expect(page).toHaveURL(/#\/watch\/video000000$/)
  await expect(page.locator('.endedPoster')).toHaveCount(0)
  await waitForPlayback(page)
})

// Returns the end screen controls that a visible player control or card text covers.
function findEndScreenOverlaps() {
  const isShown = element => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden'
  const player = document.querySelector('.ftVideoPlayer')
  const targets = [...player.querySelectorAll('.endedRecommendation, .endedReplayButton')].filter(isShown)
  const obstacles = [...player.querySelectorAll(
    '.shaka-bottom-controls, .shaka-big-buttons-container > button, .playerFullscreenTitleOverlay, .fullscreenActions'
  )].filter(isShown)
  const cardText = [...player.querySelectorAll('.endedRecommendationTitle, .endedRecommendationAuthor')].filter(isShown)
  return targets.flatMap(target => {
    const a = target.getBoundingClientRect()
    return [...obstacles, ...(target.matches('.endedReplayButton') ? cardText : [])].filter(obstacle => {
      const b = obstacle.getBoundingClientRect()
      return a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1
    }).map(obstacle => `${target.className} under ${obstacle.className}`)
  })
}

test('keeps phone end screen recommendations and replay clear of the controls', async ({ app, page, attachScreenshot }) => {
  test.slow()
  // The player picks its controls from the layout when it is created.
  await mockCapacitorPhoneLayout(page)
  const { video, watch } = await openVideo({ app, page })
  await setWindowSize(app, page, { width: 412, height: 860 })
  await watch.evaluate(async component => {
    await component.proxy.$store.dispatch('updateHideRecommendedVideos', false)
    component.proxy.recommendedVideos = Array.from({ length: 6 }, (_, index) => ({
      videoId: `video00000${index}`,
      title: `Recommended video ${index + 1} with a title long enough to wrap`,
      author: 'Example channel',
      type: 'video',
      lengthSeconds: 754,
    }))
  })
  await endVideo(video)
  const cards = page.locator('.endedRecommendation')
  const replay = page.locator('.endedReplayButton')
  await expect(cards.first()).toBeVisible()
  await expect(cards.nth(1)).toBeHidden()
  await expect(cards.first().locator('.endedRecommendationAuthor')).toBeVisible()
  await expect(replay).toBeVisible()
  await expect.poll(() => page.evaluate(findEndScreenOverlaps)).toEqual([])
  await attachScreenshot('phone portrait end screen')
  // The narrowest phones leave the least room above the controls.
  await setWindowSize(app, page, { width: 320, height: 700 })
  await expect.poll(() => page.evaluate(findEndScreenOverlaps)).toEqual([])
  // A 2.39:1 video makes the player shorter still.
  const player = page.locator('.ftVideoPlayer')
  await player.evaluate(element => { element.style.height = '134px' })
  await expect(replay).toBeVisible()
  await expect.poll(() => page.evaluate(findEndScreenOverlaps)).toEqual([])
  await player.evaluate(element => element.style.removeProperty('height'))

  await setWindowSize(app, page, { width: 900, height: 412 })
  await setPlayerFullscreen(page, true)
  await expect(cards.nth(2)).toBeVisible()
  await expect(replay).toBeVisible()
  await expect.poll(() => page.evaluate(findEndScreenOverlaps)).toEqual([])
  await attachScreenshot('phone landscape fullscreen end screen')
  await setPlayerFullscreen(page, false)
  // Ultrawide videos on tablets make wide players too short for a row of cards.
  await setWindowSize(app, page, { width: 800, height: 1200 })
  await player.evaluate(element => { element.style.height = '220px' })
  await expect(cards.nth(1)).toBeHidden()
  await expect(replay).toBeVisible()
  await expect.poll(() => page.evaluate(findEndScreenOverlaps)).toEqual([])
  await player.evaluate(element => element.style.removeProperty('height'))

  await replay.click()
  await expect(page.locator('.endedPoster')).toHaveCount(0)
  await expect.poll(() => video.evaluate(element => !element.paused && element.currentTime < element.duration / 2)).toBe(true)
})

test('shows the poster and recommendations after canceling autoplay or when autoplay has nothing to open, and starts a fresh countdown on replay', async ({ app, page }) => {
  const { video, watch } = await openVideo({ app, page })
  await watch.evaluate(async component => {
    await component.proxy.$store.dispatch('updateHideRecommendedVideos', false)
    component.proxy.autoplayNextRecommendedVideo = true
    component.proxy.recommendedVideos = [{ videoId: 'video000000', title: 'Next video', type: 'video' }]
  })
  await endVideo(video)
  await expect(page.locator('.autoplayCountdownOverlay')).toBeVisible()
  await expect(page.locator('.endedPoster')).toHaveCount(0)
  await expect(page.locator('.endedRecommendations')).toHaveCount(0)
  await page.locator('.autoplayCountdownOverlay').getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(page.locator('.autoplayCountdownOverlay')).toHaveCount(0)
  await expect(page.locator('.endedPoster')).toBeVisible()
  await expect(page.locator('.endedRecommendation')).toBeVisible()
  await expect(page.locator('.endedRecommendation')).toHaveAttribute('aria-label', 'Next video')
  expect(await watch.evaluate(component => component.proxy.autoplayEnabled)).toBe(true)
  expect(await watch.evaluate(component => component.proxy.playNextTimeout)).toBeNull()
  await video.evaluate(element => { element.currentTime = 1 })
  await expect(page.locator('.endedPoster')).toHaveCount(0)
  await expect(page.locator('.endedRecommendations')).toHaveCount(0)
  await endVideo(video)
  await expect(page.locator('.autoplayCountdownOverlay')).toBeVisible()
  await expect(page.locator('.endedPoster')).toHaveCount(0)
  await expect(page.locator('.endedRecommendations')).toHaveCount(0)
  // Offline, autoplay cannot open the recommendation, so the end screen replaces
  // the countdown and also follows the next ending.
  await watch.evaluate(component => {
    component.proxy.handleDownloadConnectionChange({ detail: 'offline' })
  })
  await expect(page.locator('.autoplayCountdownOverlay')).toHaveCount(0)
  await expect(page.locator('.endedRecommendation')).toBeVisible()
  await video.evaluate(element => { element.currentTime = 1 })
  await expect(page.locator('.endedRecommendations')).toHaveCount(0)
  await endVideo(video)
  await expect(page.locator('.endedRecommendation')).toBeVisible()
  await expect(page.locator('.autoplayCountdownOverlay')).toHaveCount(0)
})

for (const continuationState of ['pending', 'failed', 'delayed', 'delayed-loop', 'boundary-empty', 'boundary-failed']) {
  test(`YouTube playlist autoplay advances with a ${continuationState} continuation request`, async ({ app, page }) => {
    const { watch } = await openVideo({ app, page })
    const endsAtBoundary = continuationState.startsWith('boundary-')
    const atBoundary = continuationState.startsWith('delayed') || endsAtBoundary
    let requested = false
    let releaseContinuation
    const continuationGate = new Promise(resolve => { releaseContinuation = resolve })
    await page.route('**/youtubei/v1/browse**', async route => {
      if (route.request().postDataJSON()?.continuation !== 'autoplay-continuation') return route.fallback()
      requested = true
      if (continuationState !== 'failed') await continuationGate
      if (continuationState === 'boundary-failed') return route.fulfill({ status: 500, body: 'Continuation failed' })
      if (atBoundary) {
        await route.fulfill({
          json: {
            onResponseReceivedActions: [{
              appendContinuationItemsAction: {
                continuationItems: continuationState === 'boundary-empty'
                  ? []
                  : [{
                      playlistVideoRenderer: {
                        videoId: 'video000000',
                        title: { simpleText: 'Second video', accessibility: { accessibilityData: { label: 'Second video' } } },
                        index: { simpleText: '2' },
                        shortBylineText: { runs: [{ text: 'Test', navigationEndpoint: { browseEndpoint: { browseId: 'UCtest' } } }] },
                        thumbnail: { thumbnails: [] },
                        isPlayable: true,
                        lengthSeconds: '10',
                        lengthText: { simpleText: '0:10' },
                        navigationEndpoint: { watchEndpoint: { videoId: 'video000000' } }
                      }
                    }]
              }
            }]
          }
        })
      } else {
        await route.fulfill({ status: 500, body: 'Continuation failed' })
      }
    })
    try {
      await watch.evaluate(async (component, atBoundary) => {
        const view = component.proxy
        await view.$store.dispatch('updateDefaultInterval', 3)
        view.$store.commit('setCachedPlaylist', {
          tabId: view.tabId,
          value: {
            id: 'youtube-autoplay',
            title: 'YouTube autoplay regression',
            totalVideoCount: 100,
            channelName: 'Test',
            channelId: '',
            items: [{ videoId: 'jNQXAC9IVRw', title: 'First video', lengthSeconds: 10 }, ...(atBoundary ? [] : [{ videoId: 'video000000', title: 'Second video', lengthSeconds: 10 }])],
            continuationData: JSON.stringify({
              context: { client: { clientName: 'WEB', clientVersion: '2.20261006.00.00' }, user: {}, request: {} },
              path: '/browse',
              payload: { continuation: 'autoplay-continuation' }
            })
          }
        })
        await view.tabRouter.push({ path: '/watch/jNQXAC9IVRw', query: { playlistId: 'youtube-autoplay' } })
      }, atBoundary)
      await expect.poll(() => requested).toBe(true)
      const video = await waitForPlayback(page)
      await watch.evaluate(component => { component.proxy.autoplayNextPlaylistVideo = true })
      if (continuationState === 'delayed-loop') await page.getByRole('button', { name: 'Loop Playlist', exact: true }).click()
      await expect(page.locator('.watchVideoPlaylist p').filter({ hasText: 'unavailable' })).toHaveCount(0)
      await endVideo(video)
      if (atBoundary) {
        await expect.poll(() => watch.evaluate(component => component.proxy.waitingForPlaylistContinuation)).toBe(true)
        await expect(page.locator('.autoplayCountdownOverlay')).toHaveCount(0)
        await expect(page).toHaveURL(/#\/watch\/jNQXAC9IVRw\?playlistId=youtube-autoplay/)
        releaseContinuation()
      }
      if (endsAtBoundary) {
        await expect.poll(() => watch.evaluate(component => component.proxy.waitingForPlaylistContinuation)).toBe(false)
        await expect(page.getByText(/The playlist has ended\.\s+Enable loop to continue playing/)).toBeVisible()
        await expect(page.locator('.autoplayCountdownOverlay')).toHaveCount(0)
        await expect(page).toHaveURL(/#\/watch\/jNQXAC9IVRw\?playlistId=youtube-autoplay/)
        return
      }
      await expect(page.locator('.autoplayCountdownOverlay')).toBeVisible()
      await expect(page.locator('.autoplayTitle')).toHaveText('Second video')
      await expect(page).toHaveURL(/#\/watch\/video000000\?playlistId=youtube-autoplay/)
      await waitForPlayback(page)
    } finally {
      releaseContinuation()
    }
  })
}

test('filters hidden and current videos and keeps the poster darkened when none remain', async ({ app, page }) => {
  const { video, watch } = await openVideo({ app, page })
  await watch.evaluate(async component => {
    const store = component.proxy.$store
    await store.dispatch('updateHideRecommendedVideos', false)
    await store.dispatch('updateForbiddenTitles', JSON.stringify(['blocked']))
    await store.dispatch('updateChannelsHidden', JSON.stringify([{ name: 'hidden-channel' }]))
    await store.dispatch('updateVideosHidden', JSON.stringify([{ videoId: 'video000004', title: 'Hidden video' }]))
    await store.dispatch('updateHideSubscribedInUpNext', true)
    await store.dispatch('updateHideSavedInUpNext', 'favoritesAndWatchLater')
    await store.dispatch('addVideo', { _id: 'watchLater', videoData: { videoId: 'video000006', title: 'Saved video', author: 'Saved', authorId: 'saved-channel', lengthSeconds: 60, type: 'video' } })
    const profile = store.getters.getActiveProfile
    await store.dispatch('updateProfile', { ...profile, subscriptions: [{ id: 'subscribed-channel', name: 'Subscribed', thumbnail: '' }] })
    component.proxy.recommendedVideos = [
      { videoId: component.proxy.videoId, title: 'Current video' },
      { videoId: 'video000001', title: 'Blocked title' },
      { videoId: 'video000002', title: 'Hidden channel video', authorId: 'hidden-channel' },
      { videoId: 'video000004', title: 'Hidden video' },
      { videoId: 'video000005', title: 'Subscribed channel video', authorId: 'subscribed-channel' },
      { videoId: 'video000006', title: 'Saved video', authorId: 'saved-channel' },
      { videoId: 'video000003', title: 'Visible video' },
    ]
  })
  await endVideo(video)
  await expect(page.locator('.endedRecommendation')).toHaveCount(1)
  await expect(page.locator('.endedRecommendation')).toHaveAttribute('aria-label', 'Visible video')
  await watch.evaluate(component => { component.proxy.recommendedVideos = [] })
  await expect(page.locator('.endedRecommendations')).toHaveCount(0)
  await expect(page.locator('.endedPoster')).toBeVisible()
  await expect(page.locator('.endedPoster img:not(.retryImagePlaceholder)')).toHaveCSS('opacity', '0.35')
})

test('keeps Up Next and its filter menu when the filters hide every recommendation', async ({ app, page }) => {
  const { watch } = await openVideo({ app, page })
  await watch.evaluate(async component => {
    const store = component.proxy.$store
    await store.dispatch('updateHideRecommendedVideos', false)
    await store.dispatch('updateHideSavedInUpNext', 'allPlaylists')
    await store.dispatch('updateForbiddenTitles', JSON.stringify(['blocked']))
    await store.dispatch('addVideo', { _id: 'favorites', videoData: { videoId: 'video000006', title: 'Saved video', author: 'Saved', authorId: 'saved-channel', lengthSeconds: 60, type: 'video' } })
    // The blocked title leaves the card even without the Up Next filters.
    component.proxy.recommendedVideos = [
      { videoId: 'video000006', title: 'Saved video', author: 'Saved', authorId: 'saved-channel', type: 'video' },
      { videoId: 'video000007', title: 'Blocked title', type: 'video' },
    ]
  })
  const upNext = page.locator('.watchVideoRecommendations').filter({ has: page.getByRole('heading', { name: 'Up Next', exact: true }) })
  await expect(upNext.getByText('Your filters hide every recommended video.')).toBeVisible()
  await expect(upNext.getByText('Saved video', { exact: true })).toHaveCount(0)
  await upNext.getByRole('button', { name: 'Up Next: More Options' }).click()
  await page.locator('.recommendationOptionsPopover').getByRole('radio', { name: 'Off' }).check()
  await expect(upNext.getByText('Saved video', { exact: true })).toBeVisible()
  await expect(upNext.getByText('Your filters hide every recommended video.')).toHaveCount(0)
  await expect.poll(() => watch.evaluate(component => component.proxy.$store.getters.getHideSavedInUpNext)).toBe('off')
})

test('counts down to the next allowed video when the Up Next filters change during the countdown', async ({ app, page }) => {
  const { video, watch } = await openVideo({ app, page })
  await watch.evaluate(async component => {
    const store = component.proxy.$store
    await store.dispatch('updateHideRecommendedVideos', false)
    // Long enough that the countdown cannot end while the filters change
    await store.dispatch('updateDefaultInterval', 60)
    await store.dispatch('updateHideSavedInUpNext', 'favoritesAndWatchLater')
    await store.dispatch('addVideo', { _id: 'watchLater', videoData: { videoId: 'video000006', title: 'Saved video', author: 'Saved', authorId: 'saved-channel', lengthSeconds: 60, type: 'video' } })
    await store.dispatch('updateProfile', { ...store.getters.getActiveProfile, subscriptions: [{ id: 'subscribed-channel', name: 'Subscribed', thumbnail: '' }] })
    component.proxy.autoplayNextRecommendedVideo = true
    component.proxy.recommendedVideos = [
      { videoId: 'video000006', title: 'Saved video', authorId: 'saved-channel', type: 'video' },
      { videoId: 'video000007', title: 'Subscribed channel video', authorId: 'subscribed-channel', type: 'video' },
      { videoId: 'video000008', title: 'Blocked title', authorId: 'other-channel', type: 'video' },
    ]
  })
  await endVideo(video)
  const countdownVideoId = () => watch.evaluate(component => component.proxy.autoplayCountdown?.video.videoId ?? null)
  await expect.poll(countdownVideoId).toBe('video000007')
  const dispatch = (type, value) => watch.evaluate((component, [type, value]) => component.proxy.$store.dispatch(type, value), [type, value])
  // A video allowed again ahead of the countdown video leaves the countdown alone.
  await dispatch('updateHideSavedInUpNext', 'off')
  expect(await countdownVideoId()).toBe('video000007')
  // The countdown follows its own video, not only the first recommendation.
  await dispatch('updateHideSubscribedInUpNext', true)
  await expect.poll(countdownVideoId).toBe('video000006')
  await dispatch('updateHideSavedInUpNext', 'allPlaylists')
  await expect.poll(countdownVideoId).toBe('video000008')
  await dispatch('updateForbiddenTitles', JSON.stringify(['blocked']))
  await expect.poll(countdownVideoId).toBeNull()
  await expect(page.locator('.autoplayCountdownOverlay')).toHaveCount(0)
  expect(await watch.evaluate(component => component.proxy.playNextTimeout)).toBeNull()
})

test('uses original recommendation titles only for the entire-app preference and handles late replies', async ({ app, page }) => {
  const { video, watch } = await openVideo({ app, page })
  const requests = []
  let releaseTitle
  const titleReady = new Promise(resolve => { releaseTitle = resolve })
  await page.route('https://www.youtube.com/oembed**', async route => {
    requests.push(route.request().url())
    await titleReady
    if (route.request().url().includes('video000010')) {
      await route.fulfill({ status: 404, json: {} })
      return
    }
    const title = route.request().url().includes('video000009') ? 'Another original title' : 'Original recommendation title'
    await route.fulfill({ json: { title } })
  })
  await watch.evaluate(async component => {
    await component.proxy.$store.dispatch('updateHideRecommendedVideos', false)
    component.proxy.recommendedVideos = [{ videoId: 'video000008', title: 'Translated recommendation title', type: 'video' }]
  })
  await endVideo(video)
  const card = page.locator('.endedRecommendation')
  await expect(card).toHaveAttribute('title', 'Translated recommendation title')
  await watch.evaluate(component => component.proxy.$store.dispatch('updateAvoidTranslation', 'watch_only'))
  await expect(card).toHaveAttribute('title', 'Translated recommendation title')
  expect(requests).toHaveLength(0)
  await watch.evaluate(component => component.proxy.$store.dispatch('updateAvoidTranslation', 'entire_app'))
  await expect.poll(() => requests.length).toBe(1)
  await watch.evaluate(component => component.proxy.$store.dispatch('updateAvoidTranslation', 'disabled'))
  const originalResponse = page.waitForResponse('https://www.youtube.com/oembed**')
  releaseTitle()
  await (await originalResponse).finished()
  await expect(card).toHaveAttribute('title', 'Translated recommendation title')
  await watch.evaluate(component => component.proxy.$store.dispatch('updateAvoidTranslation', 'entire_app'))
  await expect(card).toHaveAttribute('title', 'Original recommendation title')
  await expect(card).toHaveAttribute('aria-label', 'Original recommendation title')
  await expect(card.locator('.endedRecommendationTitleText')).toHaveText('Original recommendation title')
  expect(requests).toHaveLength(1)
  await watch.evaluate(component => {
    component.proxy.recommendedVideos = [{ videoId: 'video000009', title: 'Another translated title', type: 'video' }]
  })
  await expect.poll(() => requests.length).toBe(2)
  await expect(card).toHaveAttribute('title', 'Another original title')
  // A failed title can be requested by both sidebar and end-screen cards.
  const missingTitleResponse = page.waitForResponse('https://www.youtube.com/oembed**video000010**')
  await watch.evaluate(component => {
    component.proxy.recommendedVideos = [{ videoId: 'video000010', title: 'Fallback title', type: 'video' }]
  })
  await (await missingTitleResponse).finished()
  await expect(card).toHaveAttribute('title', 'Fallback title')
})
