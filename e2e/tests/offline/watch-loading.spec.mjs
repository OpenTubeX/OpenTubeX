import { readFileSync } from 'node:fs'
import path from 'node:path'

import { test, expect, goTo, sel, repoRoot, setWindowSize } from '../../helpers/app.mjs'
import { activeTab, openCaptionLanguages, openMockedVideo, openPlayerOptions, waitForPlayback } from '../../helpers/player.mjs'
import { DEMO_MEDIA_MIME_TYPE, DEMO_MEDIA_URL, POST_LIVE_AUDIO_URL, POST_LIVE_VIDEO_URL, demoPlayerResponse, routePostLiveMedia, routeWatchPageHtml } from '../../helpers/media.mjs'
import { mockPlayableWatchPage, watchHistoryEntry, watchViewHandle } from '../../helpers/watch.mjs'

const videoId = 'jNQXAC9IVRw'
const instance = 'https://invidious.test'

for (const backend of ['local', 'invidious']) {
  test.describe(`${backend} watch loading`, () => {
    test.use({
      seed: {
        settings: {
          backendPreference: backend,
          defaultInvidiousInstance: instance,
          videoPlaybackEngine: 'built-in',
          ytDlpPlaybackEngineDefaultMigration: true,
          defaultVideoFormat: 'legacy',
          useSponsorBlock: true,
          hideChapters: false,
        }
      }
    })

    if (backend === 'local') {
      test('starts playback when the storyboard specification has no boards', async ({ app, page }) => {
        await mockPlayableWatchPage(app, page)
        await page.route('**/youtubei/v1/player**', route => route.fulfill({
          json: demoPlayerResponse(videoId, {
            storyboards: { playerStoryboardSpecRenderer: { spec: '' } },
          }),
        }))
        await openMockedVideo(page)
        await expect(page.locator('.errorMessage')).not.toBeVisible()
      })
    }

    test('starts playback while community chapters are pending', async ({ app, page }, testInfo) => {
      await mockPlayableWatchPage(app, page)
      if (backend === 'local') {
        // The recorded /next page has automatic chapters. Use a page without
        // chapters so the real loader requests the community fallback.
        await page.route('**/youtubei/v1/next**', route => route.fulfill({ json: {} }))
        await page.route('**/youtubei/v1/player**', route => {
          const response = demoPlayerResponse(videoId)
          Object.assign(response.videoDetails, {
            title: 'Chapter loading test', author: 'Test Channel', channelId: 'UC-test-channel-id'
          })
          return route.fulfill({ json: response })
        })
      }
      if (backend === 'invidious') {
        await page.route(`${instance}/api/v1/videos/**`, route => route.fulfill({
          json: {
            title: 'Chapter loading test',
            author: 'Test Channel',
            authorId: 'UC-test-channel-id',
            authorThumbnails: [],
            videoThumbnails: [{ url: '/vi/jNQXAC9IVRw/hqdefault.jpg' }],
            description: '',
            descriptionHtml: '',
            viewCount: 1,
            likeCount: 1,
            dislikeCount: 0,
            subCountText: '1',
            published: 1700000000,
            recommendedVideos: [],
            captions: [],
            liveNow: false,
            isListed: true,
            isFamilyFriendly: true,
            lengthSeconds: 30,
            formatStreams: [{
              itag: 43,
              type: DEMO_MEDIA_MIME_TYPE,
              url: DEMO_MEDIA_URL,
              size: '640x360',
              qualityLabel: '360p',
              fps: 30,
              bitrate: '200000'
            }],
            adaptiveFormats: [{
              itag: 140,
              url: `${DEMO_MEDIA_URL}&dur=30`,
              type: 'audio/mp4; codecs="mp4a.40.2"',
              bitrate: '128000',
              init: '0-700',
              index: '701-800',
              audioQuality: 'AUDIO_QUALITY_MEDIUM',
              audioSampleRate: '48000',
              audioChannels: 2
            }]
          }
        }))
      }

      // The player finishes loading only after the storyboard request settles.
      // Hold it until the chapters have arrived, as on a slow instance.
      let finishStoryboard = () => {}
      if (backend === 'invidious') {
        const storyboardResponse = new Promise(resolve => { finishStoryboard = resolve })
        await page.route(`${instance}/api/v1/storyboards/**`, async route => {
          await storyboardResponse
          await route.fulfill({ status: 404 })
        })
      }

      let finishChapters
      const chapterResponse = new Promise(resolve => { finishChapters = resolve })
      let chapterRequestPending = false
      await page.route('**/api/skipSegments/**', async route => {
        const actions = JSON.parse(new URL(route.request().url()).searchParams.get('actionTypes') ?? '[]')
        if (!actions.includes('chapter')) return route.fulfill({ json: [] })
        chapterRequestPending = true
        await chapterResponse
        await route.fulfill({
          json: [{
            videoID: videoId,
            segments: [{
              UUID: 'community-chapter',
              category: 'chapter',
              actionType: 'chapter',
              description: 'Late community chapter',
              segment: [0, 30],
              videoDuration: 30,
              votes: 1
            }]
          }]
        })
      })

      try {
        const startedAt = performance.now()
        const video = await openMockedVideo(page)
        await expect.poll(() => chapterRequestPending).toBe(true)
        const watch = await watchViewHandle(page)
        expect(await watch.evaluate(vm => vm.isLoading)).toBe(false)
        expect(await watch.evaluate(vm => vm.videoChapters)).toEqual([])
        await expect(page.locator('.infoSkeleton, .videoPlayerPlaceholder')).toHaveCount(0)
        await expect(page.locator('.videoTitle')).toBeVisible()
        await video.evaluate(element => element.pause())
        await testInfo.attach('playback-before-chapters', {
          body: JSON.stringify({ backend, playbackMs: performance.now() - startedAt, chapterRequestPending }),
          contentType: 'application/json'
        })
        await page.screenshot({ path: testInfo.outputPath('playback-before-chapters.png') })
        // Model an already-loaded storyboard so late chapters must also receive
        // their thumbnails, rather than depending on the initial player load.
        await video.evaluate(element => {
          const player = element.ui.getControls().getPlayer()
          player.getImageTracks = () => [{}]
          player.getThumbnails = async () => ({
            uris: ['https://images.test/chapter.jpg'],
            width: 160,
            height: 90,
            imageWidth: 160,
            imageHeight: 90,
            positionX: 0,
            positionY: 0,
            sprite: false
          })
        })
        finishChapters()
        await expect.poll(() => watch.evaluate(vm => vm.videoChapters.map(chapter => chapter.title)))
          .toEqual(['Late community chapter'])
        await expect(page.locator('.chapterMarker')).toHaveCount(1)
        if (backend === 'invidious') {
          const storyboardFailed = page.waitForEvent('console', message => message.text().includes('addThumbnailsTrack'))
          finishStoryboard()
          await storyboardFailed
          await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)))
          await expect(page.locator('.chapterMarker')).toHaveCount(1)
        }
        const chaptersButton = page.locator('.ft-chapters-button').first()
        await expect(chaptersButton).toBeVisible()
        // Chapter thumbnails download storyboard sheets, so they wait for a chapter list to open.
        expect(await watch.evaluate(vm => vm.videoChapterThumbnails.filter(thumbnail => thumbnail?.url))).toEqual([])
        await chaptersButton.click()
        await expect.poll(() => watch.evaluate(vm => vm.videoChapterThumbnails.map(thumbnail => thumbnail?.url)))
          .toEqual(['https://images.test/chapter.jpg'])
        await watch.dispose()
      } finally {
        finishChapters()
        finishStoryboard()
      }
    })
  })
}

test.describe('local player request concurrency', () => {
  test.use({
    seed: {
      settings: {
        videoPlaybackEngine: 'built-in',
        ytDlpPlaybackEngineDefaultMigration: true,
        useSponsorBlock: false,
        hidePaidPromotion: false,
      }
    }
  })

  test('starts playback before promotion details and displays the late disclosure', async ({ app, page }, testInfo) => {
    await mockPlayableWatchPage(app, page)
    let finishPromotion
    const promotionResponse = new Promise(resolve => { finishPromotion = resolve })
    let promotionPending = false
    await page.route('**/youtubei/v1/player**', async route => {
      const client = route.request().postDataJSON().context.client.clientName
      if (client !== 'ANDROID') return route.fallback()
      promotionPending = true
      await promotionResponse
      return route.fulfill({
        json: demoPlayerResponse(videoId, {
          paidContentOverlay: { paidContentOverlayRenderer: { durationMs: '60000' } }
        })
      })
    })
    try {
      const startedAt = performance.now()
      const video = await openMockedVideo(page)
      await expect.poll(() => promotionPending).toBe(true)
      const watch = await watchViewHandle(page)
      expect(await watch.evaluate(vm => vm.isLoading)).toBe(false)
      expect(await watch.evaluate(vm => vm.hasPaidPromotion)).toBe(false)
      await expect(page.locator('.infoSkeleton, .videoPlayerPlaceholder')).toHaveCount(0)
      await testInfo.attach('playback-before-promotion', {
        body: JSON.stringify({ playbackMs: performance.now() - startedAt, promotionPending }),
        contentType: 'application/json'
      })
      await video.evaluate(element => element.pause())
      await page.screenshot({ path: testInfo.outputPath('playback-before-promotion.png') })
      finishPromotion()
      await expect.poll(() => watch.evaluate(vm => vm.hasPaidPromotion)).toBe(true)
      await expect(page.locator('.paidPromotionBadge')).toBeVisible()
      expect(await watch.evaluate(vm => vm.paidPromotionDurationMs)).toBe(60000)
      await page.screenshot({ path: testInfo.outputPath('late-promotion-disclosure.png') })
      await watch.dispose()
    } finally {
      finishPromotion()
    }
  })

  /**
   * Lets the mocked attestation mint tokens, so loads skip the watch page.
   * @param {import('@playwright/test').ElectronApplication} electronApp
   */
  function stubAttestation(electronApp) {
    return electronApp.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('mint-po-token')
      globalThis.mintedTokenVideoIds = []
      ipcMain.handle('mint-po-token', (_event, videoId) => {
        globalThis.mintedTokenVideoIds.push(videoId)
        return 'minted-po-token'
      })
    })
  }

  /** Counts loaded watch pages, and returns the /player of the locally generated sessions */
  async function routeDirectPlayer(page, directResponse) {
    const watchPages = []
    page.on('request', request => {
      if (request.url().startsWith('https://www.youtube.com/watch?')) watchPages.push(request.url())
    })
    await page.route('**/youtubei/v1/player**', route => {
      const { videoId, context } = route.request().postDataJSON()
      // The watch page's session has the visitor data of its ytcfg
      if (context.client.clientName !== 'WEB' || context.client.visitorData === 'e2e-visitor-data') return route.fallback()
      return route.fulfill({ json: directResponse(videoId) })
    })
    return watchPages
  }

  for (const changeVideo of [false, true]) {
    test(changeVideo
      ? 'late /next data of a previous video cannot replace the current one'
      : 'plays a warm video before its /next data arrives and fills it in afterwards', async ({ app, page }, testInfo) => {
      const nextVideoId = 'dQw4w9WgXc'
      await mockPlayableWatchPage(app, page)
      await stubAttestation(app.electronApp)
      const watchPages = await routeDirectPlayer(page, id => {
        const response = demoPlayerResponse(id)
        response.streamingData.serverAbrStreamingUrl = 'https://rr1---sn-test.googlevideo.com/videoplayback?expire=4102444800'
        Object.assign(response.videoDetails, {
          title: `Player title ${id}`,
          author: 'Test Channel',
          channelId: 'UC-test-channel-id',
          // More chapters than the recorded /next data, whose chapters replace these
          shortDescription: Array.from({ length: 6 }, (_, index) => `0:0${index} Description chapter ${index + 1}`).join('\n')
        })
        return response
      })
      let finishNext
      const nextResponse = new Promise(resolve => { finishNext = resolve })
      let nextPending = false
      await page.route('**/youtubei/v1/next**', async route => {
        const body = route.request().postDataJSON()
        if (body.continuation) return route.fallback()
        if (body.videoId === nextVideoId) return route.fulfill({ json: {} })
        nextPending = true
        await nextResponse
        return route.fallback()
      })
      try {
        const video = await openMockedVideo(page)
        expect(nextPending).toBe(true)
        const watch = await watchViewHandle(page)
        expect(await watch.evaluate(vm => [vm.isLoading, vm.watchNextPending, vm.recommendedVideos.length])).toEqual([false, true, 0])
        await expect(page.locator('.videoTitle')).toHaveText(`Player title ${videoId}`)
        await expect(page.locator('.infoSkeleton, .videoPlayerPlaceholder')).toHaveCount(0)

        if (changeVideo) {
          await openMockedVideo(page, nextVideoId)
          await expect(page.locator('.videoTitle')).toHaveText(`Player title ${nextVideoId}`)
          finishNext()
          await expect.poll(() => watch.evaluate(vm => vm.watchNextPending)).toBe(false)
          // Let the previous video's response settle before checking that it changed nothing
          await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 500)))
          expect(await watch.evaluate(vm => [vm.videoId, vm.recommendedVideos.length])).toEqual([nextVideoId, 0])
          await expect(page.locator('.videoTitle')).toHaveText(`Player title ${nextVideoId}`)
        } else {
          await page.screenshot({ path: testInfo.outputPath('playback-before-next.png') })
          const historyTitle = () => page.evaluate(id => window.$store.getters.getHistoryCacheById[id]?.title, videoId)
          await expect.poll(historyTitle).toBe(`Player title ${videoId}`)
          // The last description chapter is current when the shorter /next list replaces them
          await video.evaluate(element => { element.currentTime = 6 })
          await expect.poll(() => watch.evaluate(vm => [vm.videoChapters.length, vm.videoCurrentChapterIndex])).toEqual([6, 5])
          finishNext()
          await expect.poll(() => watch.evaluate(vm => vm.watchNextPending)).toBe(false)
          await expect.poll(() => watch.evaluate(vm => {
            const chapter = vm.videoChapters[vm.videoCurrentChapterIndex]
            return [vm.videoChapters.length, chapter?.startSeconds <= vm.currentTime && vm.currentTime < chapter?.endSeconds]
          })).toEqual([3, true])
          // Playback saved the /player title, which the /next data replaces
          const nextTitle = await watch.evaluate(vm => vm.videoTitle)
          expect(nextTitle).not.toBe(`Player title ${videoId}`)
          await expect.poll(historyTitle).toBe(nextTitle)
          expect(await watch.evaluate(vm => vm.recommendedVideos.length)).toBeGreaterThan(0)
          expect(await watch.evaluate(vm => vm.channelThumbnail)).not.toBe('')
          await expect(page.locator(`${activeTab} video`)).toHaveJSProperty('paused', false)
          await page.screenshot({ path: testInfo.outputPath('late-next-filled-in.png') })
        }
        expect(watchPages).toEqual([])
        expect(await app.electronApp.evaluate(() => globalThis.mintedTokenVideoIds))
          .toEqual(changeVideo ? [videoId, nextVideoId] : [videoId])
        await watch.dispose()
      } finally {
        finishNext()
      }
    })
  }

  test('waits for late /next data before loading comments so turned-off comments do not error', async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    await stubAttestation(app.electronApp)
    await routeDirectPlayer(page, id => {
      const response = demoPlayerResponse(id)
      response.streamingData.serverAbrStreamingUrl = 'https://rr1---sn-test.googlevideo.com/videoplayback?expire=4102444800'
      Object.assign(response.videoDetails, {
        title: `Player title ${id}`,
        author: 'Test Channel',
        channelId: 'UC-test-channel-id',
      })
      return response
    })

    let finishNext
    const nextResponse = new Promise(resolve => { finishNext = resolve })
    let nextPending = false
    let commentRequests = 0
    await page.route('**/youtubei/v1/next**', async route => {
      const body = route.request().postDataJSON()
      if (body.continuation) {
        commentRequests++
        // YouTube omits onResponseReceivedEndpoints when comments are turned off.
        return route.fulfill({ json: { responseContext: {}, trackingParams: '' } })
      }
      nextPending = true
      await nextResponse
      return route.fulfill({
        json: {
          contents: {
            twoColumnWatchNextResults: {
              results: {
                results: {
                  contents: [
                    {
                      itemSectionRenderer: {
                        targetId: 'comment-item-section',
                        contents: [
                          { messageRenderer: { text: { simpleText: 'Comments are turned off.' } } }
                        ]
                      }
                    }
                  ]
                }
              }
            }
          }
        }
      })
    })

    try {
      await page.evaluate(() => window.$store.commit('setAutoLoadComments', true))
      await openMockedVideo(page)
      expect(nextPending).toBe(true)
      const watch = await watchViewHandle(page)
      expect(await watch.evaluate(vm => [vm.isLoading, vm.watchNextPending])).toEqual([false, true])
      await expect(page.locator('.commentsSkeleton')).toBeVisible()
      expect(commentRequests).toBe(0)

      finishNext()
      await expect.poll(() => watch.evaluate(vm => vm.watchNextPending)).toBe(false)
      await expect(page.locator('.commentsArea .noCommentMsg')).toHaveText('Comments are turned off')
      expect(commentRequests).toBe(0)
      await expect(page.locator('.toast', { hasText: 'Local API Error' })).toHaveCount(0)
      await watch.dispose()
    } finally {
      finishNext()
    }
  })

  test('loads the watch page instead when YouTube refuses the direct requests of two videos', async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    await stubAttestation(app.electronApp)
    const watchPages = await routeDirectPlayer(page, () => ({
      playabilityStatus: { status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm you’re not a bot' }
    }))
    await openMockedVideo(page)
    await expect(page.locator('.errorMessage')).not.toBeVisible()
    expect(watchPages).toHaveLength(1)
    // YouTube can refuse a single video, so the next one still tries the direct request
    await openMockedVideo(page, 'dQw4w9WgXc')
    expect(watchPages).toHaveLength(2)
    await openMockedVideo(page, 'aqz-KE-bpKQ')
    expect(watchPages).toHaveLength(3)
    // After the second refusal, the third video doesn't try it
    expect(await app.electronApp.evaluate(() => globalThis.mintedTokenVideoIds)).toEqual(['jNQXAC9IVRw', 'dQw4w9WgXc'])
  })

  /**
   * Answers the visionOS /player requests with direct streams.
   * @param {import('@playwright/test').Page} page
   * @param {(videoId: string, request: number) => { streamingData: object, captions?: object }} response
   */
  async function routeVisionOsPlayer(page, response) {
    await page.route('**/youtubei/v1/visitor_id**', route => route.fulfill({
      json: { responseContext: { visitorData: 'e2e-visionos-visitor-data' } }
    }))
    const visionOsRequests = []
    await page.route('**/youtubei/v1/player**', route => {
      const { videoId, context } = route.request().postDataJSON()
      if (context.client.clientName !== 'VISIONOS') return route.fallback()
      visionOsRequests.push(videoId)
      return route.fulfill({
        json: {
          playabilityStatus: { status: 'OK' },
          videoDetails: { videoId, lengthSeconds: '30' },
          ...response(videoId, visionOsRequests.length - 1)
        }
      })
    })
    return visionOsRequests
  }

  test('plays the WEB streams for a while when googlevideo refuses the visionOS streams of two videos', async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    const visionOsRequests = await routeVisionOsPlayer(page, videoId => {
      const url = itag => `https://rr1---sn-opentubex-visionos.googlevideo.com/videoplayback?id=${videoId}&itag=${itag}&c=VISIONOS`
      const format = { lastModified: '1700000000000000', approxDurationMs: '30000', contentLength: '100000' }
      return {
        streamingData: {
          expiresInSeconds: '21540',
          adaptiveFormats: [{
            ...format,
            itag: 247,
            url: url(247),
            mimeType: 'video/webm; codecs="vp9"',
            bitrate: 500_000,
            width: 1280,
            height: 720,
            fps: 30,
            quality: 'hd720',
            qualityLabel: '720p',
            initRange: { start: '0', end: '219' },
            indexRange: { start: '220', end: '860' },
          }, {
            ...format,
            itag: 251,
            url: url(251),
            mimeType: 'audio/webm; codecs="opus"',
            bitrate: 128_000,
            audioQuality: 'AUDIO_QUALITY_MEDIUM',
            audioSampleRate: '48000',
            audioChannels: 2,
            initRange: { start: '0', end: '258' },
            indexRange: { start: '259', end: '629' },
          }]
        }
      }
    })
    let refusedStreams = 0
    await page.route(/^https:\/\/rr1---sn-opentubex-visionos\.googlevideo\.com\//, route => {
      refusedStreams++
      return route.fulfill({ status: 403, body: '' })
    })

    // The reload after the refusal plays the watch page's demo stream
    await openMockedVideo(page)
    expect(refusedStreams).toBeGreaterThan(0)
    // Fresh streams were refused too before the WEB streams took over
    expect(visionOsRequests).toEqual(['jNQXAC9IVRw', 'jNQXAC9IVRw'])
    // googlevideo can refuse the streams of a single video, so the next one still tries them
    await openMockedVideo(page, 'dQw4w9WgXc')
    expect(visionOsRequests).toEqual(['jNQXAC9IVRw', 'jNQXAC9IVRw', 'dQw4w9WgXc', 'dQw4w9WgXc'])
    // After the second refused video, the third doesn't try them
    await openMockedVideo(page, 'aqz-KE-bpKQ')
    expect(visionOsRequests).toHaveLength(4)
  })

  /**
   * Serves the DASH demo files as the streams of visionOS /player responses.
   * @param {import('@playwright/test').Page} page
   * @param {(videoId: string, request: number) => { expiresInSeconds?: string, captions?: object }} [response]
   */
  async function routePlayableVisionOsStreams(page, response = () => ({})) {
    const media = {
      video: readFileSync(path.join(repoRoot, 'e2e', 'fixtures', 'media', 'dash-demo-video.webm')),
      audio: readFileSync(path.join(repoRoot, 'e2e', 'fixtures', 'media', 'dash-demo-audio.webm')),
    }
    // WebM keeps its Cues right before the first Cluster
    const ranges = body => {
      const firstCluster = body.indexOf(Buffer.from([0x1F, 0x43, 0xB6, 0x75]))
      const cues = body.lastIndexOf(Buffer.from([0x1C, 0x53, 0xBB, 0x6B]), firstCluster)
      return {
        initRange: { start: '0', end: String(cues - 1) },
        indexRange: { start: String(cues), end: String(firstCluster - 1) },
        contentLength: String(body.length),
      }
    }
    const visionOsRequests = await routeVisionOsPlayer(page, (videoId, request) => {
      const { expiresInSeconds = '21540', ...rest } = response(videoId, request)
      const expire = Math.floor(Date.now() / 1000) + Number(expiresInSeconds)
      const url = (itag, kind) => `https://rr1---sn-opentubex-visionos.googlevideo.com/videoplayback?id=${videoId}&itag=${itag}&kind=${kind}&c=VISIONOS&expire=${expire}&request=${request}`
      const format = { lastModified: '1700000000000000', approxDurationMs: '6000' }
      // Both video qualities serve the same file
      const video = (itag, width, height) => ({
        ...format,
        ...ranges(media.video),
        itag,
        url: url(itag, 'video'),
        mimeType: 'video/webm; codecs="vp9"',
        bitrate: height * 1000,
        width,
        height,
        fps: 30,
        quality: 'medium',
        qualityLabel: `${height}p`,
      })
      return {
        streamingData: {
          expiresInSeconds,
          adaptiveFormats: [video(247, 1280, 720), video(243, 640, 360), {
            ...format,
            ...ranges(media.audio),
            itag: 251,
            url: url(251, 'audio'),
            mimeType: 'audio/webm; codecs="opus"',
            bitrate: 64_000,
            audioQuality: 'AUDIO_QUALITY_MEDIUM',
            audioSampleRate: '48000',
            audioChannels: 2,
          }]
        },
        ...rest,
      }
    })
    await page.route(/^https:\/\/rr1---sn-opentubex-visionos\.googlevideo\.com\//, route => {
      const url = new URL(route.request().url())
      if (url.pathname === '/generate_204') return route.fulfill({ status: 204 })
      const body = media[url.searchParams.get('kind')]
      const range = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range ?? '') ??
        /^(\d+)-(\d*)$/.exec(url.searchParams.get('range') ?? '')
      const start = range ? Number(range[1]) : 0
      const end = range?.[2] ? Math.min(Number(range[2]), body.length - 1) : body.length - 1
      return route.fulfill({
        status: range ? 206 : 200,
        contentType: 'video/webm',
        headers: range ? { 'content-range': `bytes ${start}-${end}/${body.length}` } : {},
        body: body.subarray(start, end + 1),
      })
    })
    return visionOsRequests
  }

  test('loads the WEB legacy formats when they are picked while visionOS streams play', async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    await routePlayableVisionOsStreams(page)
    const legacyRequests = []
    page.on('request', request => {
      if (request.url().startsWith(DEMO_MEDIA_URL)) legacyRequests.push(request.url())
    })

    // Playback has started. The demo streams are short, and a slow machine must
    // not play them to their end before the switch.
    const video = await openMockedVideo(page)
    await video.evaluate(element => element.pause())
    await page.getByRole('button', { name: 'Change Media Formats' }).click()
    await page.getByRole('dialog', { name: 'Change Media Formats' })
      .getByRole('button', { name: /Use Legacy Formats/ }).click()

    await expect.poll(() => legacyRequests.length).toBeGreaterThan(0)
    // The WEB stream needs the token that the visionOS streams skipped
    expect(new URL(legacyRequests[0]).searchParams.get('pot')).toBe('test-po-token')
    await expect.poll(() => video.evaluate(element => element.paused && element.readyState >= 2)).toBe(true)
  })

  test('requests streams for the loaded player script instead of using those of a watch page with another variant of it', async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    // Some sessions get a variant of the player script, whose stream URLs only its own transforms fit
    const pageMediaHost = 'rr1---sn-opentubex-variant.googlevideo.com'
    const pagePlayerResponse = demoPlayerResponse('jNQXAC9IVRw')
    pagePlayerResponse.streamingData.formats[0].url = `https://${pageMediaHost}/videoplayback?itag=43&n=variant`
    await routeWatchPageHtml(page, { signatureTimestamp: 1, playerResponse: pagePlayerResponse })
    const requests = []
    page.on('request', request => {
      if (request.url().includes('/youtubei/v1/player')) requests.push(request.postDataJSON().context.client.clientName)
      else if (new URL(request.url()).hostname === pageMediaHost) requests.push('page streams')
    })

    await openMockedVideo(page)
    expect(requests).toContain('WEB')
    expect(requests).not.toContain('page streams')
  })

  test('requests the WEB legacy formats for the loaded player script when the watch page uses another variant of it', async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    await routePlayableVisionOsStreams(page)
    const pageMediaHost = 'rr1---sn-opentubex-variant.googlevideo.com'
    const pagePlayerResponse = demoPlayerResponse('jNQXAC9IVRw')
    pagePlayerResponse.streamingData.formats[0].url = `https://${pageMediaHost}/videoplayback?itag=43&n=variant`
    await routeWatchPageHtml(page, { signatureTimestamp: 1, playerResponse: pagePlayerResponse })
    const legacyRequests = []
    page.on('request', request => {
      const url = new URL(request.url())
      if (request.url().startsWith(DEMO_MEDIA_URL)) legacyRequests.push('fresh')
      else if (url.hostname === pageMediaHost) legacyRequests.push('page')
    })

    // Playback has started. The short demo streams must not end before the switch.
    const video = await openMockedVideo(page)
    await video.evaluate(element => element.pause())
    await page.getByRole('button', { name: 'Change Media Formats' }).click()
    await page.getByRole('dialog', { name: 'Change Media Formats' })
      .getByRole('button', { name: /Use Legacy Formats/ }).click()

    await expect.poll(() => legacyRequests.length).toBeGreaterThan(0)
    expect(legacyRequests).not.toContain('page')
  })

  test('keeps the visionOS streams when fresh ones play after googlevideo refused a stream', async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    const visionOsRequests = await routePlayableVisionOsStreams(page)
    const mediaRequests = []
    page.on('request', request => {
      const url = new URL(request.url())
      if (url.hostname === 'rr1---sn-opentubex-visionos.googlevideo.com') mediaRequests.push(url.searchParams.get('request'))
    })

    const video = await openMockedVideo(page)
    await expect.poll(() => video.evaluate(element => !element.paused && element.readyState >= 2)).toBe(true)
    const watch = await watchViewHandle(page)
    // The WEB legacy formats come with the late metadata
    await expect.poll(() => watch.evaluate(view => view.legacyFormatAvailable)).toBe(true)
    // That metadata waits until playback starts, and the demo streams are short,
    // so the refusal must not come when they have already played to their end
    await video.evaluate(element => {
      element.currentTime = 0
      return element.play()
    })
    // A single refusal, such as around a network or VPN change
    await watch.evaluate(view => view.handlePlayerError({
      code: 1001,
      data: [new URL(decodeURIComponent(view.manifestSrc).match(/<BaseURL>([^<]+)</)[1].replaceAll('&amp;', '&')).toString(), 403],
    }))

    // The player streams from the fresh URLs
    await expect.poll(() => mediaRequests.includes('1')).toBe(true)
    await expect.poll(() => video.evaluate(element => !element.paused && element.readyState >= 2)).toBe(true)
    expect(visionOsRequests).toEqual(['jNQXAC9IVRw', 'jNQXAC9IVRw'])
    expect(await watch.evaluate(view => view.playbackRecovery.streamErrorReload.available)).toBe(true)
    // Unlike after expired streams, the WEB legacy formats are still valid
    expect(await watch.evaluate(view => view.legacyFormatAvailable)).toBe(true)
    // Later videos keep using the visionOS streams
    expect(await page.evaluate(() => sessionStorage.getItem('visionOsStreamsFallback'))).toBeNull()
  })

  test('refreshes visionOS DASH streams instead of falling back to legacy after a reachable timeout', async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    const visionOsRequests = await routePlayableVisionOsStreams(page)
    const mediaRequests = []
    page.on('request', request => {
      const url = new URL(request.url())
      if (url.hostname === 'rr1---sn-opentubex-visionos.googlevideo.com' && url.pathname === '/videoplayback') {
        mediaRequests.push(url.searchParams.get('request'))
      }
    })

    const video = await openMockedVideo(page)
    await expect.poll(() => video.evaluate(element => !element.paused && element.readyState >= 2)).toBe(true)
    // The demo streams are short, and the player must not reach their end before the refresh
    await video.evaluate(element => element.pause())
    const watch = await watchViewHandle(page)
    await expect.poll(() => watch.evaluate(view => view.legacyFormatAvailable)).toBe(true)

    // A stuck segment request times out while /generate_204 answers right away
    await watch.evaluate(view => view.handlePlayerError({
      code: 1003,
      data: [new URL(decodeURIComponent(view.manifestSrc).match(/<BaseURL>([^<]+)</)[1].replaceAll('&amp;', '&')).toString(), 1],
    }))

    await expect.poll(() => mediaRequests.includes('1')).toBe(true)
    await expect.poll(() => video.evaluate(element => element.paused && element.readyState >= 2)).toBe(true)
    expect(visionOsRequests).toEqual(['jNQXAC9IVRw', 'jNQXAC9IVRw'])
    expect(await watch.evaluate(view => view.activeFormat)).toBe('dash')
    expect(await watch.evaluate(view => view.playbackRecovery.streamErrorReload.available)).toBe(true)
    expect(await watch.evaluate(view => view.legacyFormatAvailable)).toBe(true)
    expect(await page.evaluate(() => sessionStorage.getItem('visionOsStreamsFallback'))).toBeNull()
  })

  test('reloads with the WEB streams when fresh visionOS streams are unavailable after a reachable timeout', async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    const visionOsRequests = await routePlayableVisionOsStreams(page, (videoId, request) =>
      request === 0 ? {} : { playabilityStatus: { status: 'UNPLAYABLE', reason: 'Unavailable' } })

    const video = await openMockedVideo(page)
    await expect.poll(() => video.evaluate(element => !element.paused && element.readyState >= 2)).toBe(true)
    const watch = await watchViewHandle(page)

    await watch.evaluate(view => view.handlePlayerError({
      code: 1003,
      data: [new URL(decodeURIComponent(view.manifestSrc).match(/<BaseURL>([^<]+)</)[1].replaceAll('&amp;', '&')).toString(), 1],
    }))

    // The page reload asks again instead of starting with the cached streams that failed,
    // and plays the WEB streams, whose mock only has the progressive format
    await expect.poll(() => visionOsRequests.length).toBe(3)
    await expect.poll(() => watch.evaluate(view => !view.isLoading && view.refreshVisionOsStreams === null)).toBe(true)
    expect(await watch.evaluate(view => view.playbackRecovery.streamErrorReload.available)).toBe(false)
    await expect.poll(() => video.evaluate(element => !element.paused && element.readyState >= 2)).toBe(true)
  })

  test('plays the visionOS streams before the watch page arrives and fills in its metadata afterwards', async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    await routePlayableVisionOsStreams(page)
    let finishWatchPage
    const watchPage = new Promise(resolve => { finishWatchPage = resolve })
    let watchPagePending = false
    await page.route('https://www.youtube.com/watch?**', async route => {
      watchPagePending = true
      await watchPage
      return route.fallback()
    })
    try {
      const video = await openMockedVideo(page)
      // The watch page waits until playback has started, so it can't slow that down
      await expect.poll(() => watchPagePending).toBe(true)
      const watch = await watchViewHandle(page)
      expect(await watch.evaluate(vm => [vm.watchNextPending, vm.channelId])).toEqual([true, ''])
      await expect.poll(() => video.evaluate(element => element.currentTime > 0)).toBe(true)
      const manifestSrc = await watch.evaluate(vm => vm.manifestSrc)
      expect(decodeURIComponent(manifestSrc)).toContain('c=VISIONOS')
      const player = page.locator(`${activeTab} .ftVideoPlayer`)
      const playerElement = await player.elementHandle()
      // Keep the controls shown, they can fade out on slow machines
      await player.hover()
      await player.locator('.shaka-controls-container').evaluate(element => element.setAttribute('casting', 'true'))
      await openPlayerOptions(player)
      const menu = await player.locator('.shaka-overflow-menu').elementHandle()

      finishWatchPage()
      await expect.poll(() => watch.evaluate(vm => vm.watchNextPending)).toBe(false)
      expect(await watch.evaluate(vm => vm.channelId)).not.toBe('')
      // The late metadata leaves the player, the streams it plays and an open menu alone
      expect(await watch.evaluate(vm => vm.manifestSrc)).toBe(manifestSrc)
      expect(await playerElement.evaluate(element => element.isConnected)).toBe(true)
      expect(await menu.evaluate(element => element.isConnected && !element.classList.contains('shaka-hidden'))).toBe(true)
      await menu.dispose()
      await playerElement.dispose()
      await watch.dispose()
    } finally {
      finishWatchPage()
    }
  })

  for (const hasCollaborators of [false, true]) {
    test(
      hasCollaborators
        ? 'does not grow the details card while late collaborator metadata loads'
        : 'keeps the details card steady while late channel metadata loads',
      async ({ app, page }) => {
        const avatarSvg = color => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="32" fill="${color}"/></svg>`)}`
        await mockPlayableWatchPage(app, page)
        await routePlayableVisionOsStreams(page, () => ({
          videoDetails: {
            videoId,
            title: 'Sample Video Title',
            author: 'Channel Alpha',
            channelId: 'UC-channel-alpha',
            viewCount: '123456',
            shortDescription: 'Sample video description line one.\nSample video description line two.',
            lengthSeconds: '30',
          }
        }))
        let finishWatchPage
        const watchPage = new Promise(resolve => { finishWatchPage = resolve })
        await page.route('https://www.youtube.com/watch?**', async route => {
          await watchPage
          return route.fallback()
        })
        if (hasCollaborators) {
          await page.route('**/youtubei/v1/player**', route => {
            const { context } = route.request().postDataJSON()
            if (context.client.clientName !== 'WEB') return route.fallback()
            const response = demoPlayerResponse(videoId)
            Object.assign(response.videoDetails, {
              title: 'Sample Video Title',
              author: 'Channel Alpha Engineering Workshop HQ',
              channelId: 'UC-channel-alpha',
              viewCount: '123456',
              shortDescription: 'Sample video description line one.\nSample video description line two.',
            })
            return route.fulfill({ json: response })
          })
          await page.route('**/youtubei/v1/next**', route => {
            const body = route.request().postDataJSON()
            if (body.continuation) return route.fallback()
            return route.fulfill({
              json: {
                contents: {
                  twoColumnWatchNextResults: {
                    results: {
                      results: {
                        contents: [
                          {
                            videoPrimaryInfoRenderer: {
                              title: { runs: [{ text: 'Sample Video Title' }] },
                              viewCount: { videoViewCountRenderer: { viewCount: { simpleText: '123,456 views' } } },
                              dateText: { simpleText: 'Nov 1, 2026' },
                              videoActions: {
                                menuRenderer: {
                                  topLevelButtons: [{
                                    segmentedLikeDislikeButtonViewModel: {
                                      likeButtonViewModel: {
                                        likeButtonViewModel: {
                                          toggleButtonViewModel: {
                                            toggleButtonViewModel: {
                                              defaultButtonViewModel: {
                                                buttonViewModel: { title: '4.2K' }
                                              }
                                            }
                                          }
                                        }
                                      }
                                    }
                                  }]
                                }
                              }
                            }
                          },
                          {
                            videoSecondaryInfoRenderer: {
                              attributedDescription: { content: 'Sample video description line one.\nSample video description line two.' },
                              owner: {
                                videoOwnerRenderer: {
                                  navigationEndpoint: {
                                    showDialogCommand: {
                                      panelLoadingStrategy: {
                                        inlineContent: {
                                          dialogViewModel: {
                                            customContent: {
                                              listViewModel: {
                                                listItems: [
                                                  {
                                                    listItemViewModel: {
                                                      title: { content: 'Channel Alpha Engineering Workshop HQ' },
                                                      subtitle: { content: '@channelalpha • 10K subscribers' },
                                                      leadingAccessory: {
                                                        avatarViewModel: {
                                                          image: { sources: [{ url: avatarSvg('#e05a47') }] }
                                                        }
                                                      },
                                                      rendererContext: {
                                                        commandContext: {
                                                          onTap: { innertubeCommand: { browseEndpoint: { browseId: 'UC-channel-alpha' } } }
                                                        }
                                                      }
                                                    }
                                                  },
                                                  {
                                                    listItemViewModel: {
                                                      title: { content: 'Channel Beta Experiments Studio TV' },
                                                      subtitle: { content: '@channelbeta • 25K subscribers' },
                                                      leadingAccessory: {
                                                        avatarViewModel: {
                                                          image: { sources: [{ url: avatarSvg('#4a90d9') }] }
                                                        }
                                                      },
                                                      rendererContext: {
                                                        commandContext: {
                                                          onTap: { innertubeCommand: { browseEndpoint: { browseId: 'UC-channel-beta' } } }
                                                        }
                                                      }
                                                    }
                                                  }
                                                ]
                                              }
                                            }
                                          }
                                        }
                                      }
                                    }
                                  }
                                }
                              }
                            }
                          }
                        ]
                      }
                    }
                  }
                }
              }
            })
          })
        }
        try {
          await openMockedVideo(page)
          const watch = await watchViewHandle(page)
          const infoCard = page.locator(`${activeTab} .watchVideoInfo`)
          // The card right below the details. On phones that is the Comments
          // button, which grows on its own once its preview comments load.
          const cardBelow = page.locator(`${activeTab} :is(.phoneCommentsButton, .videoDescription, .phoneDescriptionPreview):visible`).first()
          await expect(infoCard.locator('.profileRowSkeleton')).toBeVisible()
          await expect(infoCard.locator('.metadataLineSkeleton')).toBeVisible()
          await expect(infoCard.locator('.likesSkeleton')).toBeVisible()
          await expect(infoCard.locator('.ftSubscribeButton')).toHaveCount(0)
          await expect(infoCard.locator('.collaboratorSummary')).toHaveCount(0)
          await expect(infoCard.locator('[data-icon="circle-user"]')).toHaveCount(0)
          await expect(cardBelow).toBeVisible()

          let currentSize = null
          const measureAtSize = async ([width, height]) => {
            if (!currentSize || currentSize[0] !== width || currentSize[1] !== height) {
              await setWindowSize(app, page, { width, height })
              currentSize = [width, height]
            }
            const [infoBox, belowBox] = await Promise.all([
              infoCard.boundingBox(),
              cardBelow.boundingBox(),
            ])
            return { infoHeight: infoBox.height, belowY: belowBox.y }
          }
          // Vary height alongside width so setWindowSize sees both dimensions change.
          const sizes = hasCollaborators
            ? [[1280, 820], [700, 840], [481, 860], [400, 880], [390, 900]]
            : [[1280, 820], [400, 860], [390, 880]]
          const beforeByWidth = new Map()
          for (const size of sizes) beforeByWidth.set(size[0], await measureAtSize(size))

          finishWatchPage()
          await expect.poll(() => watch.evaluate(vm => vm.watchNextPending)).toBe(false)
          await expect(infoCard.locator('.profileRowSkeleton')).toHaveCount(0)
          if (hasCollaborators) {
            await expect(infoCard.locator('.collaboratorSummaryName')).toHaveText('Channel Alpha Engineering Workshop HQ and Channel Beta Experiments Studio TV')
            await expect(infoCard.locator('.collaboratorSummary')).toBeVisible()
            // Phones show the views and how long ago on the Description card
            const phoneStats = page.locator(`${activeTab} .phoneDescriptionPreview`)
            await expect(phoneStats.locator('.publishedTimeAgo')).toBeVisible()
            await expect(phoneStats.locator('.videoViews')).toBeVisible()
            await expect(infoCard.locator('.ftSubscribeButton')).toHaveCount(0)
          } else {
            await expect(infoCard.locator('.ftSubscribeButton')).toBeVisible()
          }
          for (const size of [...sizes].reverse()) {
            const before = beforeByWidth.get(size[0])
            const after = await measureAtSize(size)
            if (hasCollaborators) {
              // Collaborator rows have no Subscribe button, so they may shrink
              // below the reserved single-channel height, but never grow past it.
              expect(after.infoHeight - before.infoHeight, `info height at ${size[0]}px`).toBeLessThanOrEqual(1)
              expect(after.belowY - before.belowY, `below card Y at ${size[0]}px`).toBeLessThanOrEqual(1)
            } else {
              expect(Math.abs(after.infoHeight - before.infoHeight), `info height at ${size[0]}px`).toBeLessThanOrEqual(1)
              expect(Math.abs(after.belowY - before.belowY), `below card Y at ${size[0]}px`).toBeLessThanOrEqual(1)
            }
          }
          if (hasCollaborators) {
            // The widest size, which keeps them in the details card
            for (const stat of ['.publishedDate', '.publishedTimeAgo', '.videoViews', '.videoCategory']) {
              await expect(infoCard.locator(stat)).toBeVisible()
            }
          }
          await watch.dispose()
        } finally {
          finishWatchPage()
        }
      }
    )
  }

  test.describe('opened from a list', () => {
    test.use({
      seed: {
        settings: {
          videoPlaybackEngine: 'built-in',
          ytDlpPlaybackEngineDefaultMigration: true,
          useSponsorBlock: false,
        },
        history: [{ ...watchHistoryEntry, watchProgress: 0 }],
      }
    })

    test('requests the streams of a pressed video once, before the click opens it', async ({ app, page }) => {
      await mockPlayableWatchPage(app, page)
      const visionOsRequests = await routePlayableVisionOsStreams(page)
      await goTo(page, 'history')
      await page.getByText(watchHistoryEntry.title, { exact: true }).hover()
      await page.mouse.down()
      await expect.poll(() => visionOsRequests).toEqual([videoId])
      await page.mouse.up()
      await expect(page).toHaveURL(new RegExp(`#\\/watch\\/${videoId}`))
      await waitForPlayback(page)
      expect(visionOsRequests).toEqual([videoId])
    })
  })

  test('plays the videos of an audio only playlist with audio formats', async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    await routePlayableVisionOsStreams(page)
    await openMockedVideo(page)

    const watch = await watchViewHandle(page)
    await watch.evaluate(async view => {
      await view.$store.dispatch('addPlaylist', {
        _id: 'ft-playlist--audio-only',
        playlistName: 'Audio only',
        audioOnly: true,
        videos: [
          { videoId: 'jNQXAC9IVRw', playlistItemId: 'first', title: 'First' },
          { videoId: 'dQw4w9WgXc', playlistItemId: 'second', title: 'Second' },
        ]
      })
      // The short demo streams would otherwise end and play the next video before the checks
      view.autoplayNextPlaylistVideo = false
    })
    const openVideo = (videoId, playlistItemId) => watch.evaluate((view, [videoId, playlistItemId]) => view.tabRouter.push({
      path: `/watch/${videoId}`,
      query: playlistItemId ? { playlistId: 'ft-playlist--audio-only', playlistType: 'user', playlistItemId } : {}
    }), [videoId, playlistItemId])
    const playback = async () => {
      await waitForPlayback(page)
      return watch.evaluate(view => ({ videoId: view.videoId, watchingPlaylist: view.watchingPlaylist, activeFormat: view.activeFormat }))
    }

    await openVideo('jNQXAC9IVRw', 'first')
    await expect.poll(playback).toEqual({ videoId: 'jNQXAC9IVRw', watchingPlaylist: true, activeFormat: 'audio' })
    await expect(page.locator(`${activeTab} .ftVideoPlayer .musicAudioSurface`)).toBeVisible()

    // Video formats picked for one video do not carry over to the next one
    await watch.evaluate(view => view.handleFormatChange('dash'))
    await expect.poll(() => watch.evaluate(view => view.activeFormat)).toBe('dash')
    await openVideo('dQw4w9WgXc', 'second')
    await expect.poll(playback).toEqual({ videoId: 'dQw4w9WgXc', watchingPlaylist: true, activeFormat: 'audio' })

    // Outside the playlist, videos use the default format again
    await openVideo('jNQXAC9IVRw')
    await expect.poll(playback).toEqual({ videoId: 'jNQXAC9IVRw', watchingPlaylist: false, activeFormat: 'dash' })

    // A profile switch reloads the playlists, a video opened meanwhile plays audio only once they arrive
    const playlists = await watch.evaluate(view => {
      const playlists = JSON.parse(JSON.stringify(view.$store.getters.getAllPlaylists))
      view.$store.commit('setAllPlaylists', [])
      view.$store.commit('setPlaylistsReady', false)
      return playlists
    })
    await openVideo('dQw4w9WgXc', 'second')
    await expect.poll(() => watch.evaluate(view => [view.videoId, view.watchingPlaylist])).toEqual(['dQw4w9WgXc', false])
    await watch.evaluate((view, playlists) => {
      view.$store.commit('setAllPlaylists', playlists)
      view.$store.commit('setPlaylistsReady', true)
    }, playlists)
    await expect.poll(playback).toEqual({ videoId: 'dQw4w9WgXc', watchingPlaylist: true, activeFormat: 'audio' })
    await watch.dispose()
  })

  test.describe('with a fixed quality and subtitles', () => {
    test.use({
      seed: {
        settings: {
          videoPlaybackEngine: 'built-in',
          ytDlpPlaybackEngineDefaultMigration: true,
          useSponsorBlock: false,
          defaultQuality: '360',
          enableSubtitlesByDefault: true,
        }
      }
    })

    test('starts in the chosen quality instead of switching to it once streaming started', async ({ app, page }) => {
      await mockPlayableWatchPage(app, page)
      await routePlayableVisionOsStreams(page)
      const videoItags = []
      page.on('request', request => {
        const url = new URL(request.url())
        if (url.hostname === 'rr1---sn-opentubex-visionos.googlevideo.com' && url.searchParams.get('kind') === 'video') {
          videoItags.push(url.searchParams.get('itag'))
        }
      })
      const video = await openMockedVideo(page)
      await expect.poll(() => video.evaluate(element => element.videoHeight)).toBe(360)
      expect(new Set(videoItags)).toEqual(new Set(['243']))
    })

    test('replaces expired visionOS streams without reloading the page', async ({ app, page }) => {
      await mockPlayableWatchPage(app, page, { captionTranslations: true })
      const visionOsRequests = await routePlayableVisionOsStreams(page, (videoId, request) => ({
        // The first streams stand in for a page left open overnight
        expiresInSeconds: request === 0 ? '0' : '21540',
        captions: {
          playerCaptionsTracklistRenderer: {
            captionTracks: [{
              baseUrl: `https://www.youtube.com/api/timedtext?v=${videoId}&lang=en&request=${request}`,
              name: { simpleText: 'English' },
              vssId: '.en',
              languageCode: 'en',
              isTranslatable: true,
            }],
            translationLanguages: [{ languageCode: 'de', languageName: { simpleText: 'German' } }],
          }
        },
      }))
      const captionRequests = []
      page.on('request', request => {
        const url = new URL(request.url())
        // Only the German translation, which is made from the original track, requests SRT
        if (url.pathname === '/api/timedtext') captionRequests.push(`${url.searchParams.get('request')} ${url.searchParams.get('fmt')}`)
      })

      const video = await openMockedVideo(page)
      const player = page.locator(`${activeTab} .ftVideoPlayer`)
      const playbackState = () => player.evaluate(element => {
        const shaka = element.ui.getControls().getPlayer()
        return {
          height: shaka.getVariantTracks().find(track => track.active)?.height,
          subtitles: shaka.getTextTracks().find(track => track.active)?.language,
        }
      })
      await expect.poll(playbackState).toEqual({ height: 360, subtitles: 'en' })
      // An auto-translation picked in the menu isn't part of the video's captions
      await player.hover()
      // Keep the controls shown, they can fade out before the click on slow machines
      const controls = player.locator('.shaka-controls-container')
      await controls.evaluate(element => element.setAttribute('casting', 'true'))
      await openPlayerOptions(player)
      await openCaptionLanguages(player)
      await player.locator('.shaka-text-languages').getByRole('button', { name: 'Auto-translate' }).click()
      await player.locator('.ft-caption-translation-options').getByRole('menuitemradio', { name: 'German' }).click()
      await expect.poll(playbackState).toEqual({ height: 360, subtitles: 'de' })
      await page.keyboard.press('Escape')
      await controls.evaluate(element => element.removeAttribute('casting'))
      // The demo file can end while the menu opens
      await video.evaluate(element => { element.currentTime = 0; return element.play() })

      // Once the buffered part has played, the next segment request gets this
      // error. The demo file is buffered whole, so it is reported directly.
      const watch = await watchViewHandle(page)
      // The WEB legacy formats expire with the first streams. They come with the
      // late metadata, which waits until playback starts.
      await expect.poll(() => watch.evaluate(view => view.legacyFormatAvailable)).toBe(true)
      expect(await watch.evaluate(view => view.prepareLegacyFormats())).toBe(true)
      await watch.evaluate(view => view.handlePlayerError({
        code: 1001,
        data: [new URL(decodeURIComponent(view.manifestSrc).match(/<BaseURL>([^<]+)</)[1].replaceAll('&amp;', '&')).toString(), 403],
      }))

      await expect.poll(() => watch.evaluate(view => decodeURIComponent(view.manifestSrc).includes('request=1'))).toBe(true)
      await expect.poll(() => video.evaluate(element => !element.paused && element.readyState >= 2)).toBe(true)
      await expect.poll(playbackState).toEqual({ height: 360, subtitles: 'de' })
      expect(visionOsRequests).toEqual(['jNQXAC9IVRw', 'jNQXAC9IVRw'])
      // The new source loads the captions again, from their fresh URL
      await expect.poll(() => captionRequests.at(-1)).toBe('1 srt')
      expect(await watch.evaluate(view => view.playbackRecovery.streamErrorReload.available)).toBe(true)
      expect(await watch.evaluate(view => view.legacyFormatAvailable)).toBe(false)
    })
  })

  for (const changeVideo of [false, true]) {
    test(changeVideo ? 'only requests a token for the current video after navigation during player-script setup' : 'fetches watch metadata while the player script is pending', async ({ app, page }, testInfo) => {
      const currentVideoId = 'dQw4w9WgXc'
      await mockPlayableWatchPage(app, page)
      await app.electronApp.evaluate(({ ipcMain }) => {
        ipcMain.removeHandler('generate-po-token')
        globalThis.loadingTestTokenVideoIds = []
        ipcMain.handle('generate-po-token', (_event, videoId) => {
          globalThis.loadingTestTokenVideoIds.push(videoId)
          return 'test-po-token'
        })
      })
      let finishScript
      const scriptResponse = new Promise(resolve => { finishScript = resolve })
      let scriptPending = false
      let metadataRequested = false
      await page.route('**/s/player/**', async route => {
        scriptPending = true
        await scriptResponse
        await route.fallback()
      })
      await page.route('**/youtubei/v1/next**', route => {
        metadataRequested = true
        if (route.request().postDataJSON().videoId === currentVideoId) return route.fulfill({ json: {} })
        return route.fallback()
      })
      try {
        const startedAt = performance.now()
        await page.locator(sel.searchInput).fill(`https://www.youtube.com/watch?v=${videoId}`)
        await page.locator(sel.searchInput).press('Enter')
        await expect.poll(() => scriptPending).toBe(true)
        await expect.poll(() => metadataRequested).toBe(true)
        expect(await app.electronApp.evaluate(() => globalThis.loadingTestTokenVideoIds)).toEqual([])
        await expect(page.locator('.infoSkeleton')).toBeVisible()
        if (changeVideo) {
          const currentMetadataRequest = page.waitForRequest(request => request.url().includes('/youtubei/v1/next') &&
            request.postDataJSON().videoId === currentVideoId)
          await page.locator(sel.searchInput).fill(`https://www.youtube.com/watch?v=${currentVideoId}`)
          await page.locator(sel.searchInput).press('Enter')
          await expect(page).toHaveURL(new RegExp(`#/watch/${currentVideoId}`))
          await currentMetadataRequest
          const promotionRequest = page.waitForRequest(request => request.url().includes('/youtubei/v1/player') &&
            request.postDataJSON().context.client.clientName === 'ANDROID')
          finishScript()
          await promotionRequest
          await waitForPlayback(page)
          expect(await app.electronApp.evaluate(() => globalThis.loadingTestTokenVideoIds)).toEqual([currentVideoId])
          return
        }
        finishScript()
        await waitForPlayback(page)
        expect(await app.electronApp.evaluate(() => globalThis.loadingTestTokenVideoIds)).toEqual([videoId])
        await expect(page.locator('.infoSkeleton, .videoPlayerPlaceholder')).toHaveCount(0)
        await testInfo.attach('playback-with-concurrent-startup', {
          body: JSON.stringify({ playbackMs: performance.now() - startedAt }),
          contentType: 'application/json'
        })
        await page.screenshot({ path: testInfo.outputPath('playback-with-concurrent-startup.png') })
      } finally {
        finishScript()
      }
    })
  }
})

test.describe('audio only playlists with yt-dlp', () => {
  test.use({
    seed: {
      settings: {
        videoPlaybackEngine: 'yt-dlp',
        ytDlpPlaybackEngineDefaultMigration: true,
        defaultVideoFormat: 'dash',
        useSponsorBlock: false,
      }
    }
  })

  test('plays audio formats when the playlists reload while yt-dlp extracts the streams', async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    await routePostLiveMedia(page)
    await page.route('https://audio-only-playlist.test/*.m3u8', route => {
      const filename = new URL(route.request().url()).pathname
      const media = filename === '/video.m3u8' ? POST_LIVE_VIDEO_URL : POST_LIVE_AUDIO_URL
      return route.fulfill({
        contentType: 'application/x-mpegurl',
        body: filename === '/master.m3u8'
          ? `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="en",NAME="English",DEFAULT=YES,AUTOSELECT=YES,URI="audio.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=84000,CODECS="avc1.42c00d,mp4a.40.2",RESOLUTION=320x180,AUDIO="audio"
video.m3u8
`
          : `#EXTM3U
#EXT-X-TARGETDURATION:2
#EXT-X-VERSION:7
#EXT-X-MEDIA-SEQUENCE:0
#EXT-X-PLAYLIST-TYPE:VOD
#EXT-X-MAP:URI="${media}"
#EXTINF:2,
${media}
#EXT-X-ENDLIST
`
      })
    })
    // Holds the extraction of the streams while the gate is set
    await app.electronApp.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('yt-dlp-get-playback-info')
      ipcMain.handle('yt-dlp-get-playback-info', async () => {
        await globalThis.__ytDlpGate
        return {
          isLive: false,
          liveStatus: 'not_live',
          hlsManifestUrl: 'https://audio-only-playlist.test/master.m3u8',
          formats: [],
          duration: 2,
          storyboardVtt: null,
          title: 'Audio only playlist test',
          captions: [],
          captionTranslations: [],
          version: 'test'
        }
      })
    })
    await openMockedVideo(page)

    const watch = await watchViewHandle(page)
    await watch.evaluate(view => {
      // The short streams would otherwise end and play the next video before the checks
      view.autoplayNextPlaylistVideo = false
      view.autoplayNextRecommendedVideo = false
    })
    // A profile switch reloads the playlists while the video opened meanwhile extracts its streams
    const reloadPlaylistsWhileExtracting = async (videoId, playlistItemId) => {
      const playlists = await watch.evaluate(view => {
        const playlists = JSON.parse(JSON.stringify(view.$store.getters.getAllPlaylists))
        view.$store.commit('setAllPlaylists', [])
        view.$store.commit('setPlaylistsReady', false)
        return playlists
      })
      await app.electronApp.evaluate(() => {
        globalThis.__ytDlpGate = new Promise((resolve, reject) => {
          globalThis.__releaseYtDlp = resolve
          globalThis.__failYtDlp = reject
        })
      })
      await watch.evaluate((view, [videoId, playlistItemId]) => view.tabRouter.push({
        path: `/watch/${videoId}`,
        query: { playlistId: 'ft-playlist--audio-only', playlistType: 'user', playlistItemId }
      }), [videoId, playlistItemId])
      // The metadata loaded, only the streams are still pending
      await expect.poll(() => watch.evaluate(view => [view.videoId, view.isLoading, view.ytDlpStreamsPending]))
        .toEqual([videoId, false, true])
      await watch.evaluate((view, playlists) => {
        view.$store.commit('setAllPlaylists', playlists)
        view.$store.commit('setPlaylistsReady', true)
      }, playlists)
    }

    await watch.evaluate(view => view.$store.dispatch('addPlaylist', {
      _id: 'ft-playlist--audio-only',
      playlistName: 'Audio only',
      audioOnly: true,
      videos: [
        { videoId: 'jNQXAC9IVRw', playlistItemId: 'first', title: 'First' },
        { videoId: 'dQw4w9WgXc', playlistItemId: 'second', title: 'Second' },
      ]
    }))
    await reloadPlaylistsWhileExtracting('dQw4w9WgXc', 'second')
    await app.electronApp.evaluate(() => globalThis.__releaseYtDlp())

    await expect.poll(async () => {
      await waitForPlayback(page)
      return watch.evaluate(view => ({ videoId: view.videoId, watchingPlaylist: view.watchingPlaylist, activeFormat: view.activeFormat }))
    }).toEqual({ videoId: 'dQw4w9WgXc', watchingPlaylist: true, activeFormat: 'audio' })

    // When yt-dlp then fails, the built-in legacy formats play instead of the missing audio formats
    await reloadPlaylistsWhileExtracting('jNQXAC9IVRw', 'first')
    await app.electronApp.evaluate(() => globalThis.__failYtDlp(new Error('Extraction failed')))
    await expect.poll(() => watch.evaluate(view => [view.videoId, view.watchingPlaylist, view.playerStreamsPending, view.activeFormat]))
      .toEqual(['jNQXAC9IVRw', true, false, 'legacy'])
    await watch.dispose()
  })
})
