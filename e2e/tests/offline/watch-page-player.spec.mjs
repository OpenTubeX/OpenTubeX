import {
  abortUnmockedRequest,
  sel,
  setPlayerFullscreen,
  setWindowSize,
  test,
  expect
} from '../../helpers/app.mjs'
import { activeTab, findWatchComponent, openMockedVideo, seekAsViewer, waitForPlayback, openPlayerOptions } from '../../helpers/player.mjs'
import { mockCapacitorPhoneLayout } from '../../helpers/mobile.mjs'
import { clickVideoAction, mockPlayableWatchPage, watchViewHandle } from '../../helpers/watch.mjs'
import { POST_LIVE_AUDIO_URL, routePostLiveMedia } from '../../helpers/media.mjs'
import { WATCH_PAGE_SEED, mockMusicMediaType } from '../../helpers/watch-page.mjs'

test.use({ seed: { settings: WATCH_PAGE_SEED } })

async function scrollPlayerMenuToBottom(menu) {
  await menu.evaluate((element) => {
    element.style.blockSize = '180px'
    element.style.maxBlockSize = '180px'
    element.style.gridTemplateColumns = '1fr'
    element.scrollTop = element.scrollHeight
  })
  await expect.poll(() => menu.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
}

async function expectPlayerMenuScrollState(menu, atEnd = true) {
  await expect.poll(() => menu.evaluate((element, expectAtEnd) => {
    const visibleButtons = [...element.children].filter(child => (
      child instanceof HTMLButtonElement && !child.classList.contains('shaka-hidden')
    ))
    const contentEnd = visibleButtons.at(-1)
    const viewportBounds = element.getBoundingClientRect()
    const contentEndBounds = contentEnd.getBoundingClientRect()
    const maximumScrollTop = Math.max(
      0,
      element.scrollTop + contentEndBounds.bottom - viewportBounds.bottom +
        Number.parseFloat(getComputedStyle(contentEnd).marginBlockEnd) +
        Number.parseFloat(getComputedStyle(element).paddingBottom)
    )
    const hasVerticalOverflow = maximumScrollTop > 1
    const scrollbar = element.querySelector(':scope > .os-scrollbar-vertical')
    return {
      scrollPositionValid: expectAtEnd
        ? Math.abs(element.scrollTop - maximumScrollTop) <= 1
        : element.scrollTop <= maximumScrollTop + 1,
      scrollbarMatchesOverflow:
        scrollbar?.classList.contains('os-scrollbar-visible') === hasVerticalOverflow,
    }
  }, atEnd)).toEqual({ scrollPositionValid: true, scrollbarMatchesOverflow: true })
}

test.describe('progressive video', () => {
  test.use({ seed: { settings: { ...WATCH_PAGE_SEED, defaultVideoFormat: 'legacy' } } })

  test('finishes loading when the connection takes over 30 seconds to answer', async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    let answer
    const answered = new Promise(resolve => { answer = resolve })
    let requested
    const mediaRequested = new Promise(resolve => { requested = resolve })
    await page.route(/googlevideo\.com\/videoplayback/, async route => {
      requested()
      await answered
      await route.fallback()
    })
    await page.clock.install()
    await openMockedVideo(page, undefined, { waitForPlayback: false })
    await mediaRequested
    await page.clock.fastForward(31_000)
    answer()

    await waitForPlayback(page)
    const view = await watchViewHandle(page)
    await expect.poll(() => view.evaluate(view => view.$refs.player.hasLoaded)).toBe(true)
  })
})

test('connection loss keeps the previous page covered while Watch is scrolled', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await openMockedVideo(page)
  const tab = page.locator('.tabContent[aria-hidden="false"]')
  const previousPage = tab.locator('.browsingBehindWatch')
  await expect(previousPage).toHaveCount(1)

  await page.evaluate(() => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
    window.dispatchEvent(new Event('offline'))
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' })
  })

  await expect(page.locator('.connectionStatus')).toBeVisible()
  await expect(page.locator('.watchPreviewHost')).toBeVisible()
  // Its content isn't rendered, and its own box paints nothing.
  await expect(previousPage.locator(':scope > *').first()).toBeHidden({ timeout: 2000 })
  expect(await previousPage.evaluate(element => element.checkVisibility({ opacityProperty: true, visibilityProperty: true }))).toBe(false)
  await expect(page).toHaveURL(/#\/watch\/jNQXAC9IVRw/)
})

for (const mode of ['combined', 'merged', 'fallback', 'late-failure', 'pending-extraction']) {
  const pendingExtraction = mode === 'pending-extraction'
  const merged = mode !== 'combined' && !pendingExtraction
  const fallback = mode === 'fallback'
  const lateFailure = mode === 'late-failure'
  test(`casts ${lateFailure ? 'a complete MP4 after a merged stream fails' : fallback ? 'a complete MP4 when FFmpeg is unavailable' : pendingExtraction ? 'a complete MP4 while higher-resolution extraction is pending' : merged ? 'separate high-resolution tracks' : 'a complete MP4 stream'} to a discovered DLNA device and returns to local playback`, async ({ app, page }) => {
    await app.electronApp.evaluate(({ ipcMain }, { merged, fallback, pendingExtraction }) => {
      globalThis.__dlnaCalls = []
      globalThis.__dlnaExtractionCalls = 0
      ipcMain.removeHandler('yt-dlp-get-playback-info')
      ipcMain.handle('yt-dlp-get-playback-info', () => {
        globalThis.__dlnaExtractionCalls++
        if (pendingExtraction) return new Promise(() => {})
        return {
          isLive: false,
          duration: 600,
          formats: merged
            ? [
                { url: 'https://example.test/video-1080.mp4', protocol: 'https', ext: 'mp4', vcodec: 'avc1.640028', acodec: 'none', height: 1080 },
                { url: 'https://example.test/audio.m4a', protocol: 'https', ext: 'm4a', vcodec: 'none', acodec: 'mp4a.40.2', formatId: '140' }
              ]
            : []
        }
      })
      ipcMain.removeHandler('dlna-discover')
      ipcMain.removeHandler('dlna-start')
      ipcMain.removeHandler('dlna-stop')
      ipcMain.removeHandler('dlna-recover')
      ipcMain.handle('dlna-recover', (_event, castId, payload) => {
        globalThis.__dlnaCalls.push({ action: 'stop', castId }, { action: 'start', payload })
        // Recovery stops the failed cast, which clears its failure.
        if (castId === globalThis.__dlnaFailedCastId) globalThis.__dlnaFailedCastId = null
        return { castId: 'recovered-cast', deviceName: 'Living room TV' }
      })
      ipcMain.removeHandler('dlna-has-failed')
      // Like the main process, report a failure only for the cast that failed.
      ipcMain.handle('dlna-has-failed', (_event, castId) => castId === globalThis.__dlnaFailedCastId)
      ipcMain.handle('dlna-discover', () => [{ id: 'living-room', name: 'Living room TV' }])
      ipcMain.handle('dlna-start', async (_event, payload) => {
        globalThis.__dlnaCalls.push({ action: 'start', payload })
        if (fallback && payload.audioUrl) {
          // Slow FFmpeg validation outlasts Chromium's transient user activation.
          await new Promise(resolve => setTimeout(resolve, 6000))
          // The main-process start now owns the authorized complete-MP4 retry.
          globalThis.__dlnaCalls.push({
            action: 'start',
            payload: {
              deviceId: payload.deviceId,
              mediaUrl: payload.fallbackMediaUrl,
              title: payload.title,
              startSeconds: payload.startSeconds
            }
          })
          return { castId: 'test-cast', deviceName: 'Living room TV', usedFallback: true }
        }
        return { castId: 'test-cast', deviceName: 'Living room TV' }
      })
      ipcMain.handle('dlna-stop', (_event, castId) => {
        globalThis.__dlnaCalls.push({ action: 'stop', castId })
        return true
      })
    }, { merged, fallback, pendingExtraction })
    await mockPlayableWatchPage(app, page)
    const video = await openMockedVideo(page)
    const view = await watchViewHandle(page)
    await view.evaluate(view => {
      view.legacyFormats = [{
        url: 'https://example.test/video.mp4',
        mimeType: 'video/mp4',
        qualityLabel: '360p',
        height: 360
      }]
    })

    const castButton = page.getByRole('button', { name: 'Cast to a DLNA device' })
    await expect(castButton).toHaveCount(0)
    await page.evaluate(() => window.$store.dispatch('updateCastProtocols', ['dlna']))
    await expect(castButton).toBeVisible()
    await expect(page.locator('.videoOptions .dlnaCastControl')).toBeVisible()
    await expect(page.locator('.ftVideoPlayer .dlnaCastControl')).toHaveCount(0)
    await expect(castButton.locator('[data-icon="cast"]')).toBeVisible()
    const playerBottom = await page.locator('.ftVideoPlayer').evaluate(element => element.getBoundingClientRect().bottom)
    const castTop = await castButton.evaluate(element => element.getBoundingClientRect().top)
    expect(castTop).toBeGreaterThan(playerBottom)
    await page.evaluate(() => window.$store.dispatch('updateUiScale', 125))
    await expect.poll(async () => {
      const videoBottom = await page.locator('.ftVideoPlayer').evaluate(element => element.getBoundingClientRect().bottom)
      const buttonTop = await castButton.evaluate(element => element.getBoundingClientRect().top)
      return buttonTop > videoBottom
    }).toBe(true)
    await castButton.click()
    if (pendingExtraction) {
      await expect(page.locator('.castMenu').getByRole('button', { name: 'Living room TV' })).toBeVisible({ timeout: 3000 })
      await castButton.click()
      await castButton.click()
      await expect(page.locator('.castMenu').getByRole('button', { name: 'Living room TV' })).toBeVisible()
      expect(await app.electronApp.evaluate(() => globalThis.__dlnaExtractionCalls)).toBe(1)
      await page.screenshot({ path: test.info().outputPath('dlna-devices-while-extracting.png') })
    }
    await page.locator('.castMenu').getByRole('button', { name: 'Living room TV' }).click()
    if (fallback) {
      // Renderer evaluate() calls grant a fresh user gesture in Playwright.
      // Observe the main process while waiting for the authorized fallback.
      await expect.poll(() => app.electronApp.evaluate(() => globalThis.__dlnaCalls.filter(call => call.action === 'start').length)).toBe(2)
    }
    await expect.poll(() => video.evaluate(element => element.paused)).toBe(true)
    if (pendingExtraction) {
      expect(await app.electronApp.evaluate(() => globalThis.__dlnaExtractionCalls)).toBe(1)
    }
    if (lateFailure) {
      await app.electronApp.evaluate(() => { globalThis.__dlnaFailedCastId = 'test-cast' })
      await expect.poll(() => app.electronApp.evaluate(() => globalThis.__dlnaCalls.filter(call => call.action === 'start').length)).toBe(2)
    }
    const calls = await app.electronApp.evaluate(() => globalThis.__dlnaCalls)
    expect(calls[0].action).toBe('start')
    expect(calls[0].payload.mediaUrl).toBe(merged ? 'https://example.test/video-1080.mp4' : 'https://example.test/video.mp4')
    expect(calls[0].payload.audioUrl).toBe(merged ? 'https://example.test/audio.m4a' : undefined)
    // A merged stream has no length of its own for the renderer to show.
    expect(calls[0].payload.durationSeconds).toBe(merged ? 600 : undefined)
    if (fallback || lateFailure) {
      const retry = calls.filter(call => call.action === 'start')[1]
      expect(retry.payload.mediaUrl).toBe('https://example.test/video.mp4')
      expect(retry.payload.audioUrl).toBeUndefined()
    }

    await castButton.click()
    await page.locator('.castMenu').getByRole('button', { name: 'Stop casting' }).click()
    await expect.poll(() => video.evaluate(element => element.paused)).toBe(false)
    expect(await app.electronApp.evaluate(() => globalThis.__dlnaCalls.at(-1))).toEqual({
      action: 'stop', castId: lateFailure ? 'recovered-cast' : 'test-cast'
    })

    await video.evaluate(element => element.pause())
    await castButton.click()
    await page.locator('.castMenu').getByRole('button', { name: 'Living room TV' }).click()
    if (fallback) {
      await expect.poll(() => app.electronApp.evaluate(() => globalThis.__dlnaCalls.filter(call => call.action === 'start').length)).toBe(4)
    }
    await expect(castButton).toHaveAttribute('aria-pressed', 'true')
    await castButton.click()
    await page.locator('.castMenu').getByRole('button', { name: 'Stop casting' }).click()
    await expect.poll(() => video.evaluate(element => element.paused)).toBe(true)
  })
}

test('hides the DLNA action while the playback source is pending', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await openMockedVideo(page)
  const view = await watchViewHandle(page)
  await page.evaluate(() => window.$store.dispatch('updateCastProtocols', ['dlna']))
  const castButton = page.getByRole('button', { name: 'Cast to a DLNA device' })
  await expect(castButton).toBeVisible()

  await view.evaluate(async view => {
    view.ytDlpStreamsPending = true
    await view.$nextTick()
  })
  await expect(page.locator('.ftVideoPlayer')).toHaveCount(0)
  await expect(castButton).toHaveCount(0)

  await view.evaluate(view => { view.ytDlpStreamsPending = false })
  await expect(castButton).toBeVisible()
})

test('iOS inline player fits the picture within its height limit', { tag: '@scale' }, async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  const video = await openMockedVideo(page)
  await video.evaluate(element => element.pause())
  await page.addStyleTag({ path: 'src/renderer/helpers/iosSafeArea.css' })
  await page.locator('.app').evaluate(element => element.classList.add('capacitorTabs'))
  const player = page.locator(`${activeTab} .ftVideoPlayer`)

  for (const size of [{ width: 1080, height: 810 }, { width: 810, height: 1080 }, { width: 450, height: 850 }]) {
    await setWindowSize(app, page, size)
    await expect.poll(() => video.evaluate(element => {
      const bounds = element.getBoundingClientRect()
      const frame = element.parentElement.getBoundingClientRect()
      const ratio = element.videoWidth / element.videoHeight
      const pictureWidth = Math.min(bounds.width, bounds.height * ratio)
      return {
        frameFitsPicture: Math.abs(frame.width - pictureWidth) <= 1,
        contained: frame.left >= -1 && frame.right <= innerWidth + 1,
        withinHeightLimit: frame.height <= parseFloat(getComputedStyle(element.parentElement).maxBlockSize) + 1,
        uncropped: getComputedStyle(element).objectFit === 'contain'
      }
    })).toEqual({ frameFitsPicture: true, contained: true, withinHeightLimit: true, uncropped: true })
  }

  await setWindowSize(app, page, { width: 1080, height: 810 })
  for (const [width, height] of [[210, 90], [160, 90]]) {
    await video.evaluate(async (element, { width, height }) => {
      element.srcObject?.getTracks().forEach(track => track.stop())
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      canvas.getContext('2d').fillRect(0, 0, width, height)
      element.srcObject = canvas.captureStream(10)
      await element.play()
    }, { width, height })
    await expect.poll(() => video.evaluate(element => [element.videoWidth, element.videoHeight]))
      .toEqual([width, height])
    await expect.poll(() => video.evaluate(element => {
      const bounds = element.getBoundingClientRect()
      return Math.abs(bounds.width - bounds.height * element.videoWidth / element.videoHeight)
    })).toBeLessThanOrEqual(1)
  }
  await setPlayerFullscreen(page, true)
  await expect.poll(() => player.evaluate(element => {
    const bounds = element.getBoundingClientRect()
    return Math.abs(bounds.width - innerWidth) <= 1 && Math.abs(bounds.height - innerHeight) <= 1
  })).toBe(true)
  await setPlayerFullscreen(page, false)
  await expect.poll(() => video.evaluate(element => {
    const bounds = element.getBoundingClientRect()
    return Math.abs(bounds.width - bounds.height * element.videoWidth / element.videoHeight)
  })).toBeLessThanOrEqual(1)
  await video.evaluate(element => element.srcObject.getTracks().forEach(track => track.stop()))
})

async function countDistinctVisualizerFrames(canvas) {
  return canvas.evaluate(async (element) => {
    const signatures = new Set()
    for (let sample = 0; sample < 5; sample++) {
      await new Promise(resolve => setTimeout(resolve, 80))
      const data = element.getContext('2d').getImageData(0, 0, element.width, element.height).data
      let signature = 0
      for (let index = 3; index < data.length; index += 4) {
        signature = (signature + data[index] * index) >>> 0
      }
      signatures.add(signature)
    }
    return signatures.size
  })
}

test('shows the audio-track player and custom visualizer for YouTube Music tracks', async ({ app, page, attachScreenshot }) => {
  await mockMusicMediaType(app, page, 'MUSIC_VIDEO_TYPE_ATV')
  await page.evaluate(async () => {
    const NativeAudioContext = window.AudioContext
    window.__musicVisualizerTestAudioContexts = []
    window.__musicVisualizerTestCapturedStreams = []
    window.AudioContext = new Proxy(NativeAudioContext, {
      construct(Target, args) {
        const context = Reflect.construct(Target, args)
        const createAnalyser = context.createAnalyser.bind(context)
        context.createAnalyser = (...analyserArgs) => {
          const analyser = createAnalyser(...analyserArgs)
          const readFrequencyData = analyser.getByteFrequencyData.bind(analyser)
          let frame = 0
          analyser.getByteFrequencyData = (data) => {
            readFrequencyData(data)
            if (context.state === 'running') {
              data.fill(32 + (frame++ * 37) % 192)
            }
          }
          return analyser
        }
        window.__musicVisualizerTestAudioContexts.push(context)
        return context
      }
    })

    const captureStream = HTMLMediaElement.prototype.captureStream
    HTMLMediaElement.prototype.captureStream = function (...args) {
      const sourceStream = captureStream.apply(this, args)
      let capturedStream = sourceStream
      if (window.__musicVisualizerTestCapturedStreams.length === 0) {
        window.__musicVisualizerTestReplacementTrack = sourceStream.getAudioTracks()[0].clone()
      } else {
        capturedStream = new MediaStream(sourceStream.getVideoTracks())
        setTimeout(() => {
          const track = window.__musicVisualizerTestReplacementTrack
          capturedStream.addTrack(track)
          capturedStream.dispatchEvent(new MediaStreamTrackEvent('addtrack', { track }))
        }, 100)
      }
      window.__musicVisualizerTestCapturedStreams.push(capturedStream)
      return capturedStream
    }

    const store = window.$store
    await Promise.all([
      store.dispatch('updateReducedMotion', 'off'),
      store.dispatch('updateUiScale', 125),
    ])
  })

  const video = await openMockedVideo(page)
  const player = page.locator(`${activeTab} .ftVideoPlayer`)
  const surface = player.locator('.musicAudioSurface')
  const canvas = surface.locator('.musicVisualizerCanvas')
  const artwork = surface.locator('img.musicAudioArtwork:not(.retryImagePlaceholder)')

  await expect(player).toHaveClass(/musicAudioPlayer/)
  await expect(surface).toBeVisible()
  await expect(artwork).toBeVisible()
  await expect(surface.locator('.musicAudioTitle')).toHaveText(/\S/)
  await expect(surface.locator('.musicAudioArtist')).toHaveText(/\S/)
  await expect(surface.locator('.musicAudioAvatar')).toBeVisible()
  await expect(video).toHaveCSS('opacity', '0')
  await expect(canvas).toBeVisible()

  const artworkSrc = await artwork.getAttribute('src')
  // A failed thumbnail falls back to the next smaller resolution. Hold that
  // request so the fixture cannot load it before the hidden state is checked.
  const fallbackRequests = []
  const fallbackPattern = /\/vi\/[^/]+\/sddefault\.jpg/
  await page.route(fallbackPattern, route => { fallbackRequests.push(route) })
  await artwork.dispatchEvent('error')
  await expect(artwork).toHaveAttribute('src', fallbackPattern)
  await expect(artwork).toBeHidden()
  await artwork.evaluate((element) => {
    element.src = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/%3E'
  })
  await expect(artwork).toBeVisible()
  await page.unroute(fallbackPattern)
  await Promise.all(fallbackRequests.map(route => route.abort().catch(() => {})))
  await artwork.evaluate((element, src) => { element.src = src }, artworkSrc)
  await expect.poll(() => artwork.evaluate(element => element.naturalWidth)).toBeGreaterThan(0)

  await player.hover()
  await player.getByRole('button', { name: 'More settings' }).click({ force: true })
  const visualizerToggle = player.getByRole('menuitemcheckbox', { name: 'Music visualizer', exact: true })
  await expect(visualizerToggle).toBeVisible()
  await expect(visualizerToggle).toHaveAttribute('aria-checked', 'true')
  await visualizerToggle.click()
  await expect(visualizerToggle).toHaveAttribute('aria-checked', 'false')
  await expect(canvas).toBeHidden()
  await visualizerToggle.click()
  await expect(visualizerToggle).toHaveAttribute('aria-checked', 'true')
  await expect(canvas).toBeVisible()
  await page.keyboard.press('Escape')

  const seekBar = player.locator('.shaka-seek-bar-container')
  await player.hover()
  await seekBar.hover({ position: { x: 120, y: 4 } })
  await expect(player.locator('.shaka-player-ui-thumbnail-image-container')).toBeHidden()
  await expect(player.locator('.shaka-player-ui-thumbnail-time-container')).toBeVisible()

  await expect.poll(() => canvas.evaluate((element) => {
    const context = element.getContext('2d')
    return context && context.getImageData(0, 0, element.width, element.height)
      .data.some((channel, index) => index % 4 === 3 && channel > 0)
  }), { timeout: 10_000 }).toBe(true)
  await expect.poll(() => countDistinctVisualizerFrames(canvas)).toBeGreaterThan(1)

  const playbackTimeBeforeSuspension = await video.evaluate(element => element.currentTime)
  await page.evaluate(async () => {
    await window.__musicVisualizerTestAudioContexts.at(-1).suspend()
  })
  await expect.poll(() => page.evaluate(() => (
    window.__musicVisualizerTestAudioContexts.at(-1).state
  )), {
    timeout: 5_000,
    message: 'visualizer should recover when its audio context is suspended while media keeps playing'
  }).toBe('running')
  await expect.poll(() => video.evaluate(element => element.currentTime))
    .toBeGreaterThan(playbackTimeBeforeSuspension)
  await expect.poll(() => countDistinctVisualizerFrames(canvas)).toBeGreaterThan(1)

  const audioContextCount = await page.evaluate(() => (
    window.__musicVisualizerTestAudioContexts.length
  ))
  const capturedStreamCount = await page.evaluate(() => (
    window.__musicVisualizerTestCapturedStreams.length
  ))
  await expect.poll(() => page.evaluate(() => (
    window.__musicVisualizerTestCapturedStreams.at(-1).getAudioTracks().length
  ))).toBeGreaterThan(0)
  await page.evaluate(() => {
    const track = window.__musicVisualizerTestCapturedStreams.at(-1).getAudioTracks()[0]
    track.stop()
    track.dispatchEvent(new Event('ended'))
  })
  await expect.poll(() => page.evaluate(() => (
    window.__musicVisualizerTestCapturedStreams.length
  )), {
    message: 'visualizer should capture the media element again after its audio track ends'
  }).toBeGreaterThan(capturedStreamCount)
  await expect.poll(() => page.evaluate(() => (
    window.__musicVisualizerTestAudioContexts.length
  )), {
    message: 'visualizer should rebuild after its captured audio track ends'
  }).toBeGreaterThan(audioContextCount)
  await expect.poll(() => countDistinctVisualizerFrames(canvas)).toBeGreaterThan(1)

  await attachScreenshot('YouTube Music audio-track player')

  const [playerBounds, artworkBounds] = await Promise.all([
    player.boundingBox(),
    artwork.boundingBox(),
  ])
  expect(playerBounds).not.toBeNull()
  expect(artworkBounds).not.toBeNull()
  expect(artworkBounds.x).toBeGreaterThanOrEqual(playerBounds.x)
  expect(artworkBounds.y).toBeGreaterThanOrEqual(playerBounds.y)
  expect(artworkBounds.x + artworkBounds.width)
    .toBeLessThanOrEqual(playerBounds.x + playerBounds.width)
  expect(artworkBounds.y + artworkBounds.height)
    .toBeLessThanOrEqual(playerBounds.y + playerBounds.height)

  await video.evaluate(element => element.pause())
  await expect.poll(() => canvas.evaluate((element) => {
    const context = element.getContext('2d')
    return context && context.getImageData(0, 0, element.width, element.height)
      .data.some((channel, index) => index % 4 === 3 && channel > 0)
  })).toBe(false)

  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateReducedMotion', 'on')
  })
  await video.evaluate(element => element.play())
  await expect(canvas).toBeHidden()
})

for (const { label, musicVideoType } of [
  { label: 'official music videos', musicVideoType: 'MUSIC_VIDEO_TYPE_OMV' },
  { label: 'Music category videos without a YouTube Music type', musicVideoType: undefined },
]) {
  test(`keeps ${label} in the video player`, async ({ app, page }) => {
    await mockMusicMediaType(app, page, musicVideoType)
    const video = await openMockedVideo(page)
    const player = page.locator(`${activeTab} .ftVideoPlayer`)

    await expect(player).not.toHaveClass(/musicAudioPlayer/)
    await expect(player.locator('.musicAudioSurface')).toHaveCount(0)
    await expect(video).toHaveCSS('opacity', '1')
  })
}

test('detects Invidious audio tracks from artist topic channels', async ({ page }) => {
  const instanceUrl = 'https://invidious.test'
  await page.route(/^https?:\/\//, abortUnmockedRequest)
  await routePostLiveMedia(page)
  await page.route(`${instanceUrl}/api/v1/videos/**`, route => route.fulfill({
    json: {
      title: 'Invidious audio track',
      viewCount: 1,
      paid: false,
      subCountText: '1',
      likeCount: 1,
      dislikeCount: 0,
      genre: 'Music',
      keywords: [],
      author: 'Example Artist - Topic',
      authorId: 'UC-example-artist-topic',
      authorThumbnails: [],
      description: '',
      descriptionHtml: '',
      published: 1_700_000_000,
      recommendedVideos: [],
      liveNow: false,
      premiereTimestamp: 0,
      isFamilyFriendly: true,
      isPostLiveDvr: false,
      isListed: true,
      captions: [],
      lengthSeconds: 1,
      formatStreams: [],
      adaptiveFormats: [{
        itag: 140,
        url: `${POST_LIVE_AUDIO_URL}&dur=1`,
        type: 'audio/mp4; codecs="mp4a.40.2"',
        bitrate: '128000',
        init: '0-700',
        index: '701-800',
        audioQuality: 'AUDIO_QUALITY_MEDIUM',
        audioSampleRate: '48000',
        audioChannels: 2,
      }],
      videoThumbnails: [{ url: '/vi/jNQXAC9IVRw/hqdefault.jpg', width: 480, height: 360 }],
    }
  }))
  await page.evaluate(async (url) => {
    const store = window.$store
    await Promise.all([
      store.dispatch('updateBackendPreference', 'invidious'),
      store.dispatch('updateDefaultInvidiousInstance', url),
      store.dispatch('updateHideChapters', true),
    ])
  }, instanceUrl)

  await page.locator(sel.searchInput).fill('https://www.youtube.com/watch?v=jNQXAC9IVRw')
  await page.locator(sel.searchInput).press('Enter')
  await expect(page).toHaveURL(/#\/watch\/jNQXAC9IVRw/)
  await expect(page.locator('.infoArea .videoTitle')).toHaveText('Invidious audio track')
  const watchView = await watchViewHandle(page)
  await expect.poll(() => watchView.evaluate(view => view.musicMediaType)).toBe('audioTrack')
  await watchView.dispose()
})

test('shows when an upcoming video starts with Invidious', async ({ page }) => {
  const instanceUrl = 'https://invidious.test'
  await page.route(/^https?:\/\//, abortUnmockedRequest)
  await page.route(`${instanceUrl}/api/v1/videos/**`, route => route.fulfill({
    json: {
      title: 'Upcoming Invidious stream',
      viewCount: 0,
      paid: false,
      subCountText: '1',
      likeCount: 0,
      dislikeCount: 0,
      genre: 'Gaming',
      keywords: [],
      author: 'Example Channel',
      authorId: 'UC-example-channel',
      authorThumbnails: [],
      description: '',
      descriptionHtml: '',
      published: 1_900_000_000,
      recommendedVideos: [],
      liveNow: false,
      isUpcoming: true,
      // Halfway between hours, so the rounded time left stays the same while the test runs
      premiereTimestamp: Math.floor(Date.now() / 1000) + 3.5 * 60 * 60,
      isFamilyFriendly: true,
      isPostLiveDvr: false,
      isListed: true,
      captions: [],
      lengthSeconds: 0,
      formatStreams: [],
      adaptiveFormats: [],
      videoThumbnails: [{ url: '/vi/jNQXAC9IVRw/hqdefault.jpg', width: 480, height: 360 }],
    }
  }))
  await page.evaluate(async (url) => {
    const store = window.$store
    await Promise.all([
      store.dispatch('updateBackendPreference', 'invidious'),
      store.dispatch('updateDefaultInvidiousInstance', url),
      store.dispatch('updateBackendFallback', false),
      store.dispatch('updateHideChapters', true),
    ])
  }, instanceUrl)

  await page.locator(sel.searchInput).fill('https://www.youtube.com/watch?v=jNQXAC9IVRw')
  await page.locator(sel.searchInput).press('Enter')
  await expect(page).toHaveURL(/#\/watch\/jNQXAC9IVRw/)
  await expect(page.locator(`${activeTab} .premiereTextTimeLeft`)).toContainText('3 hours')
  await expect(page.locator(`${activeTab} .videoPlayerError`)).toHaveCount(0)
})

test('says that only the trailer of a paid video plays and keeps it out of the history', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page, { paidTrailerVideoIds: ['jNQXAC9IVRw'] })
  const video = await openMockedVideo(page)
  await expect(page.locator(`${activeTab} [role="note"]`))
    .toHaveText(/You're watching the trailer\s*This video requires payment to watch\./)
  // yt-dlp can't download the paid video either
  await expect(page.locator(`${activeTab} .videoOptions`).getByRole('button', { name: 'Download', exact: true })).toHaveCount(0)
  // Nor can yt-dlp play it, so the format prompt doesn't offer it in place of the trailer
  await clickVideoAction(page, 'Change Media Formats')
  const formatPrompt = page.getByRole('dialog', { name: 'Change Media Formats' })
  await expect(formatPrompt).toBeVisible()
  await expect(formatPrompt.getByRole('group', { name: 'Stream extraction method' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(formatPrompt).toHaveCount(0)

  // Choosing a position starts the history of other videos right away
  await video.evaluate(seekAsViewer, 5)
  const watchView = await watchViewHandle(page)
  expect(await watchView.evaluate(view => view.playbackHistoryStarted)).toBe(false)
  await watchView.dispose()
  await page.locator(sel.backButton).click()
  await expect(page).not.toHaveURL(/#\/watch\//)
  expect(await page.evaluate(() => window.$store.getters.getHistoryCacheById.jNQXAC9IVRw)).toBeUndefined()
})

test('toggles the quick bookmark and opens the playlist prompt with keyboard shortcuts', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await openMockedVideo(page)

  const isBookmarked = () => page.evaluate(() => window.$store.getters.getQuickBookmarkVideoIds.has('jNQXAC9IVRw'))
  expect(await isBookmarked()).toBe(false)
  await page.keyboard.press('b')
  await expect.poll(isBookmarked).toBe(true)
  await page.keyboard.press('b')
  await expect.poll(isBookmarked).toBe(false)

  const prompt = page.getByRole('dialog', { name: 'Select a playlist to add your video to', exact: true })
  await page.keyboard.press('Shift+S')
  await expect(prompt).toBeVisible()
  await expect(prompt.getByText('Favorites', { exact: true })).toBeVisible()
  // The prompt blocks player shortcuts, so pressing B again leaves the bookmark untouched.
  await prompt.getByRole('button', { name: 'Cancel', exact: true }).focus()
  await page.keyboard.press('b')
  await page.keyboard.press('Escape')
  await expect(prompt).toHaveCount(0)
  expect(await isBookmarked()).toBe(false)
})

test('navigation keys follow a click outside the player to the page only when enabled', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  // Short enough for the page to scroll
  await setWindowSize(app, page, { width: 1100, height: 520 })
  const video = await openMockedVideo(page)
  const volume = () => video.evaluate(element => element.volume)
  const scrollY = () => page.evaluate(() => window.scrollY)
  const title = page.locator('.videoTitle:visible')
  // Keyboard scrolling is smooth, so wait for it to end
  const pressToScroll = async (key) => {
    const ended = page.evaluate(() => new Promise(resolve => window.addEventListener('scrollend', resolve, { once: true })))
    await page.keyboard.press(key)
    await ended
  }

  // Off by default, so the player keeps the keys
  await title.click()
  let before = await volume()
  let scrolled = await scrollY()
  await page.keyboard.press('ArrowDown')
  await expect.poll(volume).toBeLessThan(before)
  expect(await scrollY()).toBe(scrolled)

  await page.evaluate(() => window.$store.dispatch('updateNavigationKeysFollowFocus', true))
  await title.click()
  before = await volume()
  scrolled = await scrollY()
  await pressToScroll('PageDown')
  expect(await scrollY()).toBeGreaterThan(scrolled)
  scrolled = await scrollY()
  await pressToScroll('ArrowUp')
  expect(await scrollY()).toBeLessThan(scrolled)
  await pressToScroll('Home')
  expect(await scrollY()).toBe(0)
  expect(await volume()).toBe(before)
  await video.evaluate((element) => {
    element.dataset.seeks = '0'
    element.addEventListener('seeking', () => { element.dataset.seeks = String(Number(element.dataset.seeks) + 1) })
  })
  await page.keyboard.press('ArrowRight')
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await expect(video).toHaveAttribute('data-seeks', '0')

  // Clicking the player gives them back
  await page.locator(`${activeTab} .ftVideoPlayer`).click({ position: { x: 20, y: 20 } })
  scrolled = await scrollY()
  await page.keyboard.press('ArrowDown')
  await expect.poll(volume).toBeLessThan(before)
  expect(await scrollY()).toBe(scrolled)

  // Dismissing a dialog by its backdrop leaves them there, even when closing
  // it returns the focus to no element that would choose the player again
  await page.evaluate(() => /** @type {HTMLElement} */ (document.activeElement)?.blur())
  await page.keyboard.press('Control+k')
  const backdrop = page.locator('.commandPaletteBackdrop')
  await backdrop.click({ position: { x: 12, y: 12 } })
  await expect(backdrop).toBeHidden()
  before = await volume()
  await page.keyboard.press('ArrowDown')
  await expect.poll(volume).toBeLessThan(before)
  expect(await scrollY()).toBe(scrolled)
})

test('repeats an A-B range and manages it from the player menu', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  const video = await openMockedVideo(page)
  const player = page.locator('.ftVideoPlayer')

  await page.evaluate(() => window.ftElectron.setZoomFactor(1.25))
  await video.evaluate((element) => {
    element.pause()
    element.currentTime = 5.25
  })

  await player.hover()
  await player.getByRole('button', { name: 'More settings' }).click({ force: true })
  await player.getByRole('menuitem', { name: /^Set repeat start/ }).click()

  await expect(player.locator('.abRepeatRange')).toHaveCount(0)
  const abRepeatPopup = player.locator('.valueChangePopup')
  await expect(abRepeatPopup.locator('.valueChangeCustomIcon')).toBeVisible()
  await expect.poll(() => abRepeatPopup.locator(':scope > span:last-child').evaluate((element) => {
    const range = document.createRange()
    range.selectNodeContents(element)
    return [...range.getClientRects()].filter(rect => rect.width > 0).length
  })).toBe(1)
  await expect(player.locator('.abRepeatMarkerA')).toHaveAttribute(
    'aria-label',
    'Adjust point A, currently 0:05.25'
  )

  await player.hover()
  await player.getByRole('button', { name: 'More settings' }).click({ force: true })
  const pendingRangeClearAction = player.getByRole('menuitem', { name: /^Clear A-B repeat range/ })
  await expect(pendingRangeClearAction).toBeVisible()
  await pendingRangeClearAction.click()
  await expect(player.locator('.shaka-overflow-menu:not(.shaka-hidden)')).toBeVisible()
  await expect(player.locator('.abRepeatMarker')).toHaveCount(0)
  await player.getByRole('menuitem', { name: /^Set repeat start/ }).click()

  await video.evaluate((element) => { element.currentTime = 4 })
  await page.keyboard.press('Shift+B')
  await expect(player.locator('.valueChangePopup')).toContainText('Point B must be after point A.')
  await expect(player.locator('.abRepeatMarker')).toHaveCount(1)
  await expect(player.locator('.abRepeatMarkerB')).toHaveCount(0)

  await video.evaluate((element) => { element.currentTime = 6.25 })
  await player.hover()
  await player.getByRole('button', { name: 'More settings' }).click({ force: true })
  await expect(player.getByRole('menuitem', { name: /^Clear A-B repeat range/ })).toBeVisible()
  await expect(player.locator('.ab-repeat-button .shaka-current-selection-span'))
    .toHaveText('A 0:05.25')
  await expect(player.getByRole('menuitem', { name: /^Set repeat end/ })).toBeVisible()
  const overflowMenu = player.locator('.shaka-overflow-menu:not(.shaka-hidden)')
  const loopAction = overflowMenu.locator('.loop-button')
  const abRepeatAction = overflowMenu.locator('.ab-repeat-button')
  await expect(loopAction).toBeVisible()
  await scrollPlayerMenuToBottom(overflowMenu)
  await page.keyboard.press('Shift+B')
  await expect(overflowMenu).toBeVisible()
  await expect(loopAction).not.toBeVisible()
  await expectPlayerMenuScrollState(overflowMenu)

  const [loopIconPath, abRepeatIconPath, clearIconPath, sponsorBlockClearIconPath] = await Promise.all([
    loopAction.locator(':scope > .shaka-ui-icon path').getAttribute('d'),
    abRepeatAction.locator('svg path').getAttribute('d'),
    overflowMenu.locator('.ab-repeat-clear-button svg path').getAttribute('d'),
    player.locator('.sponsorblock-clear-button svg path').getAttribute('d'),
  ])
  expect(abRepeatIconPath).not.toBe(loopIconPath)
  expect(clearIconPath).not.toBe(sponsorBlockClearIconPath)

  await overflowMenu.evaluate((element) => {
    element.style.blockSize = ''
    element.style.maxBlockSize = ''
    element.style.gridTemplateColumns = ''
    element.scrollTop = 0
  })

  await abRepeatAction.click()
  await expect(overflowMenu).toBeVisible()
  await expect(abRepeatAction).toHaveAttribute('aria-checked', 'false')
  await expect(abRepeatAction).toHaveAccessibleName('Resume A-B repeat')
  await expect(loopAction).not.toBeVisible()

  await abRepeatAction.click()
  await expect(overflowMenu).toBeVisible()
  await expect(abRepeatAction).toHaveAttribute('aria-checked', 'true')
  await expect(abRepeatAction).toHaveAccessibleName('Pause A-B repeat')
  await expect(loopAction).not.toBeVisible()
  await page.keyboard.press('Escape')

  const markers = player.locator('.abRepeatMarker')
  await expect(markers).toHaveCount(2)
  await expect(player.locator('.abRepeatRange')).toHaveCount(1)
  const seekBar = player.locator('.shaka-seek-bar-container')
  const markerPositions = await markers.evaluateAll((elements) => elements.map(element => {
    const bounds = element.getBoundingClientRect()
    const seekBounds = element.closest('.shaka-seek-bar-container').getBoundingClientRect()
    return (bounds.left + bounds.width / 2 - seekBounds.left) / seekBounds.width
  }))
  expect(markerPositions[0]).toBeCloseTo(5.25 / 30, 2)
  expect(markerPositions[1]).toBeCloseTo(6.25 / 30, 2)
  await expect(seekBar).toBeVisible()

  const endHandle = player.locator('.abRepeatMarkerB')
  const [seekBounds, endHandleBounds] = await Promise.all([
    seekBar.boundingBox(),
    endHandle.boundingBox(),
  ])
  await page.mouse.move(
    endHandleBounds.x + endHandleBounds.width / 2,
    endHandleBounds.y + endHandleBounds.height / 2
  )
  await page.mouse.down()
  const expectedBoundaryTime = 6.5
  await page.mouse.move(
    seekBounds.x + seekBounds.width * (expectedBoundaryTime / 30),
    seekBounds.y + seekBounds.height / 2
  )
  await page.mouse.up()
  await expect(endHandle).toHaveAttribute('aria-label', /Adjust point B, currently 0:06\.5/)

  await video.evaluate((element) => { element.currentTime = 8 })
  await expect.poll(() => video.evaluate(element => element.currentTime)).toBeCloseTo(5.25, 2)

  await video.evaluate(async (element) => {
    const currentTime = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime')
    Object.defineProperty(element, 'currentTime', {
      configurable: true,
      get: currentTime.get,
      set(value) {
        if (Math.abs(value - 5.25) < 0.001 && currentTime.get.call(this) > 5.25) {
          window.__abRepeatBoundaryTime = currentTime.get.call(this)
        }
        currentTime.set.call(this, value)
      }
    })
    element.currentTime = 5.75
    element.playbackRate = 2
    await element.play()
  })

  await expect.poll(() => page.evaluate(() => window.__abRepeatBoundaryTime ?? null)).not.toBeNull()
  const boundaryTolerance = 0.015
  expect(await page.evaluate(() => window.__abRepeatBoundaryTime)).toBeGreaterThan(expectedBoundaryTime - boundaryTolerance)

  // A busy renderer can stall real playback checks past point B. Step a fake
  // playback clock instead, so the check sees exactly when B is reached.
  // Blocking timeupdate leaves the boundary scheduler as the only checker.
  const boundarySeeks = await video.evaluate(async (element) => {
    let currentTime = 6.45
    const seeks = []
    const blockTimeupdate = event => event.stopImmediatePropagation()
    element.addEventListener('timeupdate', blockTimeupdate, { capture: true })
    Object.defineProperty(element, 'currentTime', {
      configurable: true,
      get: () => currentTime,
      set: value => { seeks.push(value) }
    })
    await new Promise(resolve => setTimeout(resolve, 200))
    const early = [...seeks]
    currentTime = 6.49
    const deadline = performance.now() + 5000
    while (seeks.length === early.length && performance.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 4))
    }
    delete element.currentTime
    element.removeEventListener('timeupdate', blockTimeupdate, { capture: true })
    return { early, seek: seeks[early.length] ?? null }
  })
  expect(boundarySeeks).toEqual({ early: [], seek: 5.25 })

  await video.evaluate(element => element.pause())
  await player.hover()
  await player.getByRole('button', { name: 'More settings' }).click({ force: true })
  const clearAction = player.getByRole('menuitem', { name: /^Clear A-B repeat range/ })
  await expect(clearAction).toBeVisible()
  const clearMenu = player.locator('.shaka-overflow-menu:not(.shaka-hidden)')
  await scrollPlayerMenuToBottom(clearMenu)
  await page.keyboard.press('Shift+X')
  await expect(player.locator('.shaka-overflow-menu:not(.shaka-hidden)')).toBeVisible()
  await expect(clearAction).not.toBeVisible()
  await expect(player.getByRole('menuitem', { name: /^Set repeat start/ })).toBeVisible()
  await expect(clearMenu.locator('.loop-button')).toBeVisible()
  await expect(player.locator('.abRepeatMarker')).toHaveCount(0)
  await expect(player.locator('.abRepeatRange')).toHaveCount(0)
  await expectPlayerMenuScrollState(clearMenu, false)

  await player.getByRole('menuitem', { name: /^Set repeat start/ }).click()
  await expect(player.locator('.abRepeatMarker')).toHaveCount(1)
  await openMockedVideo(page, 'aqz-KE-bpKQ')
  await expect(player.locator('.abRepeatMarker')).toHaveCount(0)
  await player.hover()
  await player.getByRole('button', { name: 'More settings' }).click({ force: true })
  await expect(player.getByRole('menuitem', { name: /^Set repeat start/ })).toBeVisible()
  await expect(player.getByRole('menuitem', { name: /^Clear A-B repeat range/ })).not.toBeVisible()
})

test('keeps the loop menu entry for an A-B range while the A-B repeat entry is hidden', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await page.evaluate(() => window.$store.dispatch('updateHiddenPlayerMenuControls', ['abRepeat']))
  const video = await openMockedVideo(page)
  const player = page.locator('.ftVideoPlayer')
  await video.evaluate((element) => {
    element.pause()
    element.currentTime = 2
  })

  await player.hover()
  await page.keyboard.press('Shift+A')
  await video.evaluate((element) => { element.currentTime = 4 })
  await page.keyboard.press('Shift+B')
  await expect(player.locator('.abRepeatRange')).toHaveCount(1)

  await player.hover()
  await player.getByRole('button', { name: 'More settings' }).click({ force: true })
  const overflowMenu = player.locator('.shaka-overflow-menu:not(.shaka-hidden)')
  await expect(overflowMenu.locator('.ab-repeat-button')).toHaveCount(0)
  const loopAction = overflowMenu.locator('.loop-button')
  await expect(loopAction).toBeVisible()
  await expect(loopAction).toHaveAttribute('aria-checked', 'true')
  await loopAction.click()
  await expect(loopAction).toHaveAttribute('aria-checked', 'false')
})

test('loops a chapter from the chapters panel with A-B repeat', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  const video = await openMockedVideo(page)
  const player = page.locator('.ftVideoPlayer')
  await video.evaluate((element) => {
    element.pause()
    element.currentTime = 5
  })
  const view = await watchViewHandle(page)
  await view.evaluate(async (view) => {
    view.videoChapters = [
      { title: 'Intro', timestamp: '0:00', startSeconds: 0, endSeconds: 10 },
      { title: 'Middle', timestamp: '0:10', startSeconds: 10, endSeconds: 20 },
      // The listed video length can exceed the media duration.
      { title: 'Outro', timestamp: '0:20', startSeconds: 20, endSeconds: 31 },
    ]
    view.showSidebarChapters = true
    await view.$nextTick()
  })
  await view.dispose()

  const panel = page.locator('.watchVideoChaptersPanel')
  const loopMiddle = panel.getByRole('button', { name: 'Loop chapter: Middle' })
  const loopOutro = panel.getByRole('button', { name: 'Loop chapter: Outro' })
  await expect(loopMiddle).toHaveAttribute('aria-pressed', 'false')

  await loopMiddle.click()
  await expect(loopMiddle).toHaveAttribute('aria-pressed', 'true')
  await expect(player.locator('.valueChangePopup')).toContainText('Looping chapter: Middle')
  await expect.poll(() => video.evaluate(element => element.currentTime)).toBe(10)
  await expect(player.locator('.abRepeatMarkerA')).toHaveAttribute('aria-label', 'Adjust point A, currently 0:10')
  await expect(player.locator('.abRepeatMarkerB')).toHaveAttribute('aria-label', 'Adjust point B, currently 0:20')
  await video.evaluate((element) => { element.currentTime = 25 })
  await expect.poll(() => video.evaluate(element => element.currentTime)).toBe(10)

  await loopOutro.click()
  await expect(loopOutro).toHaveAttribute('aria-pressed', 'true')
  await expect(loopMiddle).toHaveAttribute('aria-pressed', 'false')
  const duration = await video.evaluate(element => element.duration)
  expect(duration).toBeLessThan(31)
  await expect.poll(() => video.evaluate(element => element.currentTime)).toBe(20)

  // The current chapter only takes a tint, so its active loop keeps the accent
  // color that sets it apart from the row's text.
  await expect.poll(() => loopOutro.evaluate(button => {
    const row = button.closest('.chapter')
    return row.classList.contains('current') && getComputedStyle(button).color !== getComputedStyle(row).color
  })).toBe(true)

  // Moving a point turns the range into a custom one.
  const endMarker = player.locator('.abRepeatMarkerB')
  await endMarker.focus()
  await endMarker.press('ArrowLeft')
  await expect(loopOutro).toHaveAttribute('aria-pressed', 'false')
  await expect(player.locator('.abRepeatMarker')).toHaveCount(2)

  await loopOutro.click()
  await expect(loopOutro).toHaveAttribute('aria-pressed', 'true')
  await loopOutro.click()
  await expect(loopOutro).toHaveAttribute('aria-pressed', 'false')
  await expect(player.locator('.valueChangePopup')).toContainText('Stopped looping chapter')
  await expect(player.locator('.abRepeatMarker')).toHaveCount(0)

  await page.evaluate(() => window.$store.dispatch('updateDisableAbRepeat', true))
  await expect(panel.locator('.loopChapter')).toHaveCount(0)
  await page.evaluate(() => window.$store.dispatch('updateDisableAbRepeat', false))
  await expect(panel.locator('.loopChapter')).toHaveCount(3)
  await loopOutro.click()
  await expect(loopOutro).toHaveAttribute('aria-pressed', 'true')
  await expect(endMarker).toHaveAttribute('aria-label', /^Adjust point B, currently 0:30(\.\d+)?$/)
  await loopOutro.click()

  // Until the media duration is known, a chapter end can't be clamped to it.
  const setDurationKnown = known => video.evaluate((element, known) => {
    if (known) {
      delete element.duration
    } else {
      Object.defineProperty(element, 'duration', { configurable: true, get: () => Number.NaN })
    }
    element.dispatchEvent(new Event('durationchange'))
  }, known)
  await setDurationKnown(false)
  await loopOutro.click()
  await expect(loopOutro).toHaveAttribute('aria-pressed', 'false')
  await expect(player.locator('.abRepeatMarker')).toHaveCount(0)
  await setDurationKnown(true)
  await loopOutro.click()
  await expect(loopOutro).toHaveAttribute('aria-pressed', 'true')
})

test('keeps the B repeat marker visible and interactive at the end', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  const video = await openMockedVideo(page)
  const player = page.locator('.ftVideoPlayer')

  await video.evaluate((element) => {
    element.pause()
    element.currentTime = 5
    // Media duration can extend past the last seekable sample.
    Object.defineProperty(element, 'seekable', {
      configurable: true,
      get: () => ({ length: 1, start: () => 0, end: () => element.duration - 0.001 })
    })
  })
  await player.hover()
  await openPlayerOptions(player)
  await player.getByRole('menuitem', { name: /^Set repeat start/ }).click()
  await video.evaluate(async (element) => {
    element.currentTime = element.duration - 0.1
    await element.play()
  })
  await expect.poll(() => video.evaluate(element => element.ended)).toBe(true)
  await player.hover()
  await openPlayerOptions(player)
  await player.getByRole('menuitem', { name: /^Set repeat end/ }).click()

  for (const zoom of [1, 1.25]) {
    await page.evaluate(zoom => window.ftElectron.setZoomFactor(zoom), zoom)
    await player.hover()
    const marker = player.locator('.abRepeatMarkerB')
    await expect(marker).toBeVisible()
    await expect.poll(() => marker.evaluate((element) => {
      const bounds = element.getBoundingClientRect()
      const label = getComputedStyle(element, '::after')
      const left = bounds.left + Number.parseFloat(label.left)
      const top = bounds.top + Number.parseFloat(label.top)
      const width = Number.parseFloat(label.width)
      const height = Number.parseFloat(label.height)
      return [left + 1, left + width - 1].every(x => (
        document.elementFromPoint(x, top + height / 2) === element
      ))
    })).toBe(true)
    await marker.click({ trial: true })
  }
})

test('a finger moves an A-B repeat marker', async ({ app, page }) => {
  const touch = await page.context().newCDPSession(page)
  await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
  await mockPlayableWatchPage(app, page)
  const video = await openMockedVideo(page)
  const player = page.locator('.ftVideoPlayer')
  await video.evaluate(element => {
    element.pause()
    element.currentTime = 5
  })
  await page.keyboard.press('Shift+A')
  const marker = player.locator('.abRepeatMarkerA')
  await expect(marker).toBeVisible()
  const label = await marker.getAttribute('aria-label')
  const bounds = await marker.boundingBox()
  const point = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
  await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...point, x: point.x + 60 }] })
  await expect(player).toHaveClass(/abRepeatDragging/)
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await expect(player).not.toHaveClass(/abRepeatDragging/)
  await expect(marker).not.toHaveAttribute('aria-label', label)
})

test('repeats an A-B range when point B is at the end of the video', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  const video = await openMockedVideo(page)
  const player = page.locator('.ftVideoPlayer')

  await video.evaluate((element) => {
    element.pause()
    element.currentTime = 5
  })
  await page.keyboard.press('Shift+A')
  await video.evaluate((element) => { element.currentTime = element.duration })
  await page.keyboard.press('Shift+B')
  await expect(player.locator('.abRepeatMarker')).toHaveCount(2)

  const watchComponent = await page.evaluateHandle(findWatchComponent)
  await watchComponent.evaluate((component) => {
    const findPlayer = (vnode) => {
      if (vnode?.component?.type?.__name === 'FtShakaVideoPlayer') return vnode.component
      if (vnode?.component?.subTree) {
        const match = findPlayer(vnode.component.subTree)
        if (match) return match
      }
      if (Array.isArray(vnode?.children)) {
        for (const child of vnode.children) {
          const match = findPlayer(child)
          if (match) return match
        }
      }
      return null
    }
    const playerComponent = findPlayer(component.subTree)
    const onEnded = playerComponent.vnode.props.onEnded
    window.__abRepeatEndedEvents = 0
    playerComponent.vnode.props.onEnded = (...args) => {
      window.__abRepeatEndedEvents++
      return onEnded(...args)
    }
  })
  await video.evaluate((element) => {
    const currentTime = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime')
    const play = element.play.bind(element)
    window.__abRepeatRestartTime = null
    window.__abRepeatPlayCalls = 0
    Object.defineProperty(element, 'currentTime', {
      configurable: true,
      get: currentTime.get,
      set(value) {
        if (Math.abs(value - 5) < 0.001) {
          window.__abRepeatRestartTime = value
        }
        currentTime.set.call(this, value)
      }
    })
    element.play = () => {
      window.__abRepeatPlayCalls++
      return play()
    }
    element.currentTime = element.duration
    element.dispatchEvent(new Event('ended'))
  })

  await expect.poll(() => page.evaluate(() => window.__abRepeatRestartTime)).toBeCloseTo(5, 2)
  await expect.poll(() => page.evaluate(() => window.__abRepeatPlayCalls)).toBe(1)
  expect(await page.evaluate(() => window.__abRepeatEndedEvents)).toBe(0)
  await expect(page).toHaveURL(/#\/watch\/jNQXAC9IVRw/)
})

test('keeps no seek history until it is turned on and forgets it when turned off', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  const video = await openMockedVideo(page)
  const player = page.locator(`${activeTab} .ftVideoPlayer`)
  const currentTime = () => video.evaluate(element => element.currentTime)
  const seekHistoryButton = player.locator('.shaka-overflow-menu .seek-history-button')
  const setSeekHistoryEnabled = enabled => page.evaluate(value => window.$store.dispatch('updateEnableSeekHistory', value), enabled)
  const jump = async () => {
    await video.evaluate((element) => {
      element.pause()
      element.currentTime = 1
    })
    await page.evaluate(() => document.activeElement?.blur())
    await page.keyboard.press('9')
    await expect.poll(currentTime).toBeCloseTo(27, 1)
  }
  const openOverflowMenu = async () => {
    await player.hover()
    await player.getByRole('button', { name: 'More settings' }).click({ force: true })
    await expect(player.locator('.shaka-overflow-menu:not(.shaka-hidden)')).toBeVisible()
  }

  await jump()
  await page.keyboard.press('Control+z')
  await openOverflowMenu()
  await expect(seekHistoryButton).toHaveCount(0)
  expect(await currentTime()).toBeCloseTo(27, 1)
  await page.keyboard.press('Escape')

  await setSeekHistoryEnabled(true)
  await expect(seekHistoryButton).toHaveCount(1)
  await jump()
  await openOverflowMenu()
  await expect(seekHistoryButton.locator('.shaka-current-selection-span')).toHaveText('1 position')
  await page.keyboard.press('Escape')

  await setSeekHistoryEnabled(false)
  await expect(seekHistoryButton).toHaveCount(0)
  await setSeekHistoryEnabled(true)
  await expect(seekHistoryButton).toHaveCount(1)
  await openOverflowMenu()
  await expect(seekHistoryButton).toBeHidden()
})

test.describe('with seek history enabled', () => {
  test.use({
    seed: {
      settings: {
        ...WATCH_PAGE_SEED,
        enableSeekHistory: true
      }
    }
  })

  test('returns to the positions left by seeking through the seek history', async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    const video = await openMockedVideo(page)
    const player = page.locator(`${activeTab} .ftVideoPlayer`)
    const currentTime = () => video.evaluate(element => element.currentTime)
    const popup = player.locator('.valueChangePopup')
    const seekHistoryButton = player.locator('.shaka-overflow-menu .seek-history-button')
    const entries = player.locator('.seek-history-menu .seek-history-entry')
    const entryLabels = entries.locator(':scope > span:first-child')
    const openOverflowMenu = async () => {
      await player.hover()
      await player.getByRole('button', { name: 'More settings' }).click({ force: true })
    }

    const watchComponent = await page.evaluateHandle(findWatchComponent)
    await watchComponent.evaluate(async (component) => {
      component.proxy.videoChapters = [
        { title: 'Opening', startSeconds: 0, endSeconds: 15 },
        { title: 'Ending', startSeconds: 15, endSeconds: 30 },
      ]
      await component.proxy.$nextTick()
    })
    await watchComponent.dispose()

    // Seeks the user didn't make, such as resuming playback, aren't jumps.
    await video.evaluate((element) => {
      element.pause()
      element.currentTime = 1
    })
    await openOverflowMenu()
    await expect(player.locator('.shaka-overflow-menu:not(.shaka-hidden)')).toBeVisible()
    await expect(seekHistoryButton).toBeHidden()
    await page.keyboard.press('Escape')

    await page.keyboard.press('9')
    await expect.poll(currentTime).toBeCloseTo(27, 1)

    await player.hover()
    const seekBarBounds = await player.locator('.shaka-seek-bar').boundingBox()
    await page.mouse.click(seekBarBounds.x + seekBarBounds.width * 0.1, seekBarBounds.y + seekBarBounds.height / 2)
    await expect.poll(currentTime).toBeLessThan(6)
    const clickedTime = await currentTime()
    const clickedTimestamp = `0:0${Math.floor(clickedTime)}`

    await openOverflowMenu()
    await expect(seekHistoryButton).toBeVisible()
    await expect(seekHistoryButton).toHaveAccessibleName('Seek history')
    // The icon follows the selected icon pack.
    const seekHistoryIcon = seekHistoryButton.locator(':scope > svg')
    await expect(seekHistoryIcon.locator('path')).not.toHaveCount(0)
    const materialIcon = await seekHistoryIcon.innerHTML()
    await page.evaluate(() => window.$store.dispatch('updateIconPack', 'remix'))
    await expect.poll(() => seekHistoryIcon.innerHTML()).not.toBe(materialIcon)
    await expect(seekHistoryIcon.locator('path')).not.toHaveCount(0)
    await expect(seekHistoryButton.locator('.shaka-current-selection-span')).toHaveText('2 positions')
    await seekHistoryButton.click()
    await expect(entryLabels).toHaveText(['0:27 · Ending', '0:01 · Opening'])
    await expect(entries.locator('.seek-history-left-at')).toHaveText(['moments ago', 'moments ago'])
    await entries.first().click()
    await expect.poll(currentTime).toBeCloseTo(27, 1)
    await page.keyboard.press('Escape')

    // Leaving the clicked position replaces the nearby 0:01 entry.
    await openOverflowMenu()
    await seekHistoryButton.click()
    await expect(entryLabels).toHaveText([`${clickedTimestamp} · Opening`, '0:27 · Ending'])
    await page.keyboard.press('Escape')

    // Returning to an entry is undone like any other jump.
    // The popup closes after two seconds, so check it before polling the time.
    await page.keyboard.press('Control+z')
    await expect(popup).toContainText(clickedTimestamp)
    await expect.poll(currentTime).toBeCloseTo(clickedTime, 1)
    await page.keyboard.press('Control+z')
    await expect(popup).toContainText('Nothing to undo')
    await expect.poll(currentTime).toBeCloseTo(clickedTime, 1)

    await page.keyboard.press('Control+Shift+z')
    await expect(popup).toContainText('0:27')
    await expect.poll(currentTime).toBeCloseTo(27, 1)
    await page.keyboard.press('Control+Shift+z')
    await expect(popup).toContainText('Nothing to redo')
    await expect.poll(currentTime).toBeCloseTo(27, 1)

    await openOverflowMenu()
    await seekHistoryButton.click()
    await expect(entryLabels).toHaveText(['0:27 · Ending', `${clickedTimestamp} · Opening`])
    await expect(entries.first()).toHaveAttribute('aria-checked', 'true')
    await page.keyboard.press('Escape')

    // Reopening the menu updates how long ago each place was left.
    await page.evaluate(() => {
      const now = Date.now
      Date.now = () => now() + 330_000
    })
    await openOverflowMenu()
    await seekHistoryButton.click()
    await expect(entries.locator('.seek-history-left-at')).toHaveText(['5 minutes ago', '5 minutes ago'])
  })

  test('keeps a seek history for each video until the app closes', async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    const video = await openMockedVideo(page)
    const player = page.locator(`${activeTab} .ftVideoPlayer`)
    const seekHistoryButton = player.locator('.shaka-overflow-menu .seek-history-button')
    const openOverflowMenu = async () => {
      await player.hover()
      await player.getByRole('button', { name: 'More settings' }).click({ force: true })
      await expect(player.locator('.shaka-overflow-menu:not(.shaka-hidden)')).toBeVisible()
    }

    await video.evaluate((element) => {
      element.pause()
      element.currentTime = 1
    })
    await page.evaluate(() => document.activeElement?.blur())
    await page.keyboard.press('9')
    await expect.poll(() => video.evaluate(element => element.currentTime)).toBeCloseTo(27, 1)

    await openMockedVideo(page, 'aqz-KE-bpKQ')
    await openOverflowMenu()
    await expect(seekHistoryButton).toBeHidden()
    await page.keyboard.press('Escape')

    await openMockedVideo(page)
    await openOverflowMenu()
    await expect(seekHistoryButton.locator('.shaka-current-selection-span')).toHaveText('1 position')
  })

  test('hides playing controls after closing a hovered seek history submenu', async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    const video = await openMockedVideo(page)
    const player = page.locator(`${activeTab} .ftVideoPlayer`)
    const controls = player.locator('.shaka-controls-container')
    const seekHistoryButton = player.locator('.shaka-overflow-menu .seek-history-button')
    const entries = player.locator('.seek-history-menu .seek-history-entry')

    await page.evaluate(() => window.$store.dispatch('updatePlayingInterfaceHideDelay', 1))
    await video.evaluate((element) => {
      element.pause()
      element.currentTime = 1
    })
    await page.evaluate(() => document.activeElement?.blur())
    await page.keyboard.press('9')
    await expect.poll(() => video.evaluate(element => element.currentTime)).toBeCloseTo(27, 1)
    await page.keyboard.press('1')
    await expect.poll(() => video.evaluate(element => element.currentTime)).toBeCloseTo(3, 1)
    await video.evaluate(element => element.play())

    await player.hover()
    await player.getByRole('button', { name: 'More settings' }).click({ force: true })
    await expect(seekHistoryButton).toBeVisible()
    await seekHistoryButton.click()
    await expect(entries.first()).toBeVisible()

    // Click the 0:01 entry (which rebuilds the list under the pointer and
    // leaves plenty of playback remaining) and close the menu without moving
    // the pointer away from where the submenu was.
    await entries.last().click()
    await page.keyboard.press('Escape')
    await expect(player.locator('.seek-history-menu')).toHaveClass(/shaka-hidden/)

    await expect(controls).not.toHaveAttribute('shown', 'true', { timeout: 5000 })
    await expect(player).toHaveClass(/no-cursor/)
    expect(await video.evaluate(element => ({ paused: element.paused, ended: element.ended }))).toEqual({
      paused: false,
      ended: false,
    })

    // Resting the pointer on a visible control bar still keeps the controls shown.
    // The hidden bar ignores the pointer, so a hover on it would wait for the
    // video to end. Moving onto its spot shows the controls first.
    const buttonPanel = player.locator('.shaka-controls-button-panel')
    const panelBox = await buttonPanel.boundingBox()
    await page.mouse.move(panelBox.x + panelBox.width / 2, panelBox.y + panelBox.height / 2)
    await expect(controls).toHaveAttribute('shown', 'true')
    await buttonPanel.hover()
    await video.evaluate(element => element.ui.getControls().hideUI())
    await expect(controls).toHaveAttribute('shown', 'true')
    await expect(player).not.toHaveClass(/no-cursor/)
    expect(await video.evaluate(element => ({ paused: element.paused, ended: element.ended }))).toEqual({
      paused: false,
      ended: false,
    })
  })
})

test('mobile skip buttons switch videos when tapped', async ({ app, page }) => {
  // Shaka only listens for touches on touch screens, and its controls
  // container cancels the click of a tap that reaches it.
  const session = await page.context().newCDPSession(page)
  await session.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  await mockPlayableWatchPage(app, page)
  await openMockedVideo(page)
  await setWindowSize(app, page, { width: 450, height: 850 })
  await mockCapacitorPhoneLayout(page)

  const view = await watchViewHandle(page)
  await view.evaluate(async component => {
    component.$store.commit('addPlaylist', {
      _id: 'ft-playlist--mobile-skip-tap-test',
      playlistName: 'Mobile skip tap test',
      videos: [
        { videoId: 'dQw4w9WgXcQ', playlistItemId: 'first', title: 'First' },
        { videoId: 'jNQXAC9IVRw', playlistItemId: 'middle', title: 'Middle' },
        { videoId: '9bZkp7q19f0', playlistItemId: 'last', title: 'Last' },
      ]
    })
    await component.$store.dispatch('updateUserPlaylistSortOrder', 'custom')
    await component.tabRouter.push({
      path: '/watch/jNQXAC9IVRw',
      query: { playlistId: 'ft-playlist--mobile-skip-tap-test', playlistType: 'user', playlistItemId: 'middle' }
    })
  })

  const player = page.locator(`${activeTab} .ftVideoPlayer`)
  const controls = player.locator('.shaka-controls-container')
  const tap = async (button) => {
    // A paused video keeps the controls, and with them the buttons, tappable.
    await player.locator('video').evaluate(video => video.pause())
    await expect(controls).toHaveAttribute('shown', 'true')
    const bounds = await button.boundingBox()
    const point = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2, id: 0 }
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }

  await expect.poll(() => view.evaluate(component => component.canSkipToPreviousVideo && component.canSkipToNextVideo)).toBe(true)
  await waitForPlayback(page)
  await tap(player.locator('.shaka-big-buttons-container > .skip-next-button'))
  await expect(page).toHaveURL(/#\/watch\/9bZkp7q19f0\?.*playlistItemId=last/)

  await expect.poll(() => view.evaluate(component => component.canSkipToPreviousVideo)).toBe(true)
  await tap(player.locator('.shaka-big-buttons-container > .skip-previous-button'))
  await expect(page).toHaveURL(/#\/watch\/jNQXAC9IVRw\?.*playlistItemId=middle/)

  await view.dispose()
  await session.detach()
})

test('mobile center play button pauses when tapped as the controls start to fade out', async ({ app, page }) => {
  const session = await page.context().newCDPSession(page)
  await session.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  await mockPlayableWatchPage(app, page)
  await openMockedVideo(page)
  await setWindowSize(app, page, { width: 450, height: 850 })
  await mockCapacitorPhoneLayout(page)

  // Shaka builds the center buttons only for the phone layout.
  const player = page.locator(`${activeTab} .ftVideoPlayer`)
  const previousPlayer = await player.elementHandle()
  const view = await watchViewHandle(page)
  await view.evaluate(component => component.tabRouter.push({ path: '/watch/9bZkp7q19f0' }))
  await view.dispose()
  await expect(page).toHaveURL(/#\/watch\/9bZkp7q19f0/)
  await expect.poll(() => previousPlayer.evaluate(element => element.isConnected)).toBe(false)
  await previousPlayer.dispose()

  const video = player.locator('video')
  const button = player.locator('.shaka-big-buttons-container > .shaka-play-button')
  await waitForPlayback(page)
  await video.evaluate(video => video.pause())
  await expect(player.locator('.shaka-controls-container')).toHaveAttribute('shown', 'true')

  // Resuming hides the controls. Freeze their fade-out where it starts, so the
  // tap lands while the button still looks fully visible.
  await button.evaluate(button => {
    const controls = button.closest('.shaka-controls-container')
    new MutationObserver((_, observer) => {
      if (controls.getAttribute('shown') === 'true') return
      observer.disconnect()
      // Reading the style starts the fade before it is paused.
      getComputedStyle(button).getPropertyValue('opacity')
      for (const animation of button.getAnimations()) animation.pause()
      button.dataset.fadeFrozen = ''
    }).observe(controls, { attributes: true, attributeFilter: ['shown'] })
  })
  await video.evaluate(video => video.play())
  await expect(button).toHaveAttribute('data-fade-frozen')

  const bounds = await button.boundingBox()
  const point = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2, id: 0 }
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await expect.poll(() => video.evaluate(video => video.paused)).toBe(true)

  await session.detach()
})

test('skip controls follow recommended videos outside a playlist while autoplay is on', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await page.evaluate(() => {
    window.mediaActions = {}
    const register = navigator.mediaSession.setActionHandler.bind(navigator.mediaSession)
    navigator.mediaSession.setActionHandler = (name, handler) => {
      window.mediaActions[name] = handler
      register(name, handler)
    }
  })
  const video = await openMockedVideo(page)
  const view = await watchViewHandle(page)
  await view.evaluate(component => {
    component.recommendedVideos = [{ videoId: '9bZkp7q19f0', title: 'Recommended', type: 'video' }]
  })
  const player = page.locator(`${activeTab} .ftVideoPlayer`)
  const skipButtons = player.locator('.shaka-controls-button-panel > .ft-shaka-skip-button:not(.shaka-hidden)')
  const mediaActions = () => page.evaluate(() => ({
    next: typeof window.mediaActions.nexttrack === 'function',
    previous: typeof window.mediaActions.previoustrack === 'function'
  }))

  // Autoplay is off by default, so neither the player nor the media controls offer a skip.
  await expect.poll(mediaActions).toEqual({ next: false, previous: false })
  await expect(skipButtons).toHaveCount(0)

  // The click must not reach the player surface and pause playback. The skip
  // button only shows, since rebuilding the controls would reset them to their
  // initial state, such as a 0:00 time, for a moment.
  await player.hover()
  const timeDisplay = await player.locator('.shaka-current-time:not(.ft-playback-adjusted-time)').elementHandle()
  await player.locator('.shaka-controls-button-panel > .autoplay-toggle').click()
  await expect.poll(mediaActions).toEqual({ next: true, previous: false })
  await expect(skipButtons).toHaveCount(1)
  expect(await video.evaluate(element => element.paused)).toBe(false)
  expect(await timeDisplay.evaluate(element => element.isConnected)).toBe(true)
  await timeDisplay.dispose()

  await page.evaluate(() => window.mediaActions.nexttrack({ action: 'nexttrack' }))
  await expect(page).toHaveURL(/#\/watch\/9bZkp7q19f0$/)
  await expect.poll(mediaActions).toEqual({ next: true, previous: true })

  await page.evaluate(() => window.mediaActions.previoustrack({ action: 'previoustrack' }))
  await expect(page).toHaveURL(/#\/watch\/jNQXAC9IVRw$/)
  // The URL changes before the returned video's player replaces the previous one.
  await expect.poll(() => view.evaluate(component =>
    component.videoId === 'jNQXAC9IVRw' && !component.isLoading && !!component.$refs.player
  )).toBe(true)

  // Behind a browsing page, the entry before it is the video that keeps playing.
  await view.evaluate(async component => {
    await component.$store.dispatch('updateKeepPlayingOnNavigation', true)
    await component.$refs.player.play()
    await component.tabRouter.push('/subscriptions')
  })
  await expect(page).toHaveURL(/#\/subscriptions$/)
  await expect.poll(mediaActions).toEqual({ next: true, previous: false })

  await view.dispose()
})

test('desktop skip buttons flank the centered play button', { tag: '@scale' }, async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await page.evaluate(() => window.$store.dispatch('updateDisplayVideoPlayButton', true))
  await openMockedVideo(page)

  const view = await watchViewHandle(page)
  const openEntry = (videoId, playlistItemId) => view.evaluate(async (component, { videoId, playlistItemId }) => {
    await component.tabRouter.push({
      path: `/watch/${videoId}`,
      query: { playlistId: 'ft-playlist--desktop-skip-test', playlistType: 'user', playlistItemId }
    })
  }, { videoId, playlistItemId })
  await view.evaluate(async component => {
    component.$store.commit('addPlaylist', {
      _id: 'ft-playlist--desktop-skip-test',
      playlistName: 'Desktop skip test',
      videos: [
        { videoId: 'dQw4w9WgXcQ', playlistItemId: 'first', title: 'First' },
        { videoId: 'jNQXAC9IVRw', playlistItemId: 'middle', title: 'Middle' },
        { videoId: '9bZkp7q19f0', playlistItemId: 'last', title: 'Last' },
      ]
    })
    await component.$store.dispatch('updateUserPlaylistSortOrder', 'custom')
  })
  await openEntry('jNQXAC9IVRw', 'middle')
  await expect.poll(() => view.evaluate(component => component.canSkipToPreviousVideo && component.canSkipToNextVideo)).toBe(true)

  const player = page.locator(`${activeTab} .ftVideoPlayer`)
  const buttons = player.locator('.shaka-big-buttons-container > button:not(.shaka-hidden)')
  const centerOf = (locator) => locator.evaluate(element => {
    const bounds = element.getBoundingClientRect()
    return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }
  })
  await player.locator('video').evaluate(video => video.pause())
  await player.hover()

  await expect(buttons).toHaveCount(3)
  await expect(buttons.nth(0)).toHaveClass(/skip-previous-button/)
  await expect(buttons.nth(1)).toHaveClass(/shaka-play-button/)
  await expect(buttons.nth(2)).toHaveClass(/skip-next-button/)
  // The control bar keeps its own skip buttons on desktop.
  await expect(player.locator('.shaka-controls-button-panel > .ft-shaka-skip-button:not(.shaka-hidden)')).toHaveCount(2)

  const bounds = await buttons.evaluateAll(elements => elements.map(element => {
    const { x, y, width, height } = element.getBoundingClientRect()
    return { x, y, width, height }
  }))
  const playerCenter = await centerOf(player.locator('.shaka-big-buttons-container'))
  expect(bounds[0].x + bounds[0].width).toBeLessThan(bounds[1].x)
  expect(bounds[1].x + bounds[1].width).toBeLessThan(bounds[2].x)
  expect(bounds[0].width).toBeLessThan(bounds[1].width)
  expect(bounds[0].width).toBeCloseTo(bounds[2].width, 1)
  expect(bounds[1].x + bounds[1].width / 2).toBeCloseTo(playerCenter.x, 0)
  for (const { y, height } of [bounds[0], bounds[2]]) {
    expect(Math.abs(y + height / 2 - (bounds[1].y + bounds[1].height / 2))).toBeLessThan(1)
  }

  // Only the neighbors that exist get a button, and play/pause stays centered.
  await buttons.nth(2).click()
  await expect(page).toHaveURL(/#\/watch\/9bZkp7q19f0\?.*playlistItemId=last/)
  await expect.poll(() => view.evaluate(component => component.canSkipToPreviousVideo && !component.canSkipToNextVideo)).toBe(true)
  await player.locator('video').evaluate(video => video.pause())
  await player.hover()
  await expect(buttons).toHaveCount(2)
  await expect(buttons.nth(0)).toHaveClass(/skip-previous-button/)
  expect((await centerOf(player.locator('.shaka-big-buttons-container > .shaka-play-button'))).x).toBeCloseTo(playerCenter.x, 0)

  await buttons.nth(0).click()
  await expect(page).toHaveURL(/#\/watch\/jNQXAC9IVRw\?.*playlistItemId=middle/)

  await openEntry('dQw4w9WgXcQ', 'first')
  await expect.poll(() => view.evaluate(component => !component.canSkipToPreviousVideo && component.canSkipToNextVideo)).toBe(true)
  await expect(buttons).toHaveCount(2)
  await expect(buttons.nth(1)).toHaveClass(/skip-next-button/)

  // Hiding the center play button hides the whole center group.
  await page.evaluate(() => window.$store.dispatch('updateDisplayVideoPlayButton', false))
  await expect(buttons).toHaveCount(0)

  await view.dispose()
})

test('the keyboard reaches only what shows while the player covers the page', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await openMockedVideo(page)
  const player = page.locator(`${activeTab} .ftVideoPlayer`)
  await page.locator('.topNav').getByRole('button', { name: 'Settings', exact: true }).focus()
  await page.keyboard.press('s')
  await expect(player).toHaveClass(/\bfullWindow\b/)
  // Enter would press the hidden button.
  await expect(player).toBeFocused()

  // The toast above the player takes its turn, unlike the page and its header.
  await page.evaluate(() => window.ftElectron.showToastOnAllTabs('Above the player', 60_000))
  await expect(page.locator('.toast-holder .toast')).toBeVisible()
  const focusedPart = () => page.evaluate(() => document.activeElement.closest('.ftVideoPlayer, .toast-holder')?.classList[0] ?? 'page')
  for (const key of ['Tab', 'Shift+Tab']) {
    const parts = []
    for (let press = 0; press < 40 && !(parts.includes('toast-holder') && parts.at(-1) === 'ftVideoPlayer'); press++) {
      await page.keyboard.press(key)
      parts.push(await focusedPart())
    }
    expect(new Set(parts)).toEqual(new Set(['ftVideoPlayer', 'toast-holder']))
    expect(parts.at(-1)).toBe('ftVideoPlayer')
  }
  expect(await page.evaluate(() => window.scrollY)).toBe(0)

  // The search lies in the header, so it leaves full window.
  await page.keyboard.press('/')
  await expect(player).not.toHaveClass(/\bfullWindow\b/)
  await expect(page.locator(sel.searchInput)).toBeFocused()

  // So does the settings window, also when it is already open behind the player.
  await page.locator('.topNav').getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.locator('.settingsWindow')).toBeVisible()
  await player.focus()
  await page.keyboard.press('s')
  await expect(player).toHaveClass(/\bfullWindow\b/)
  await page.keyboard.press('Shift+?')
  await expect(player).not.toHaveClass(/\bfullWindow\b/)
  await expect(page.locator('.settingsWindow')).toBeVisible()
})
