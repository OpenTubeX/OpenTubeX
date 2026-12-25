import { chmod, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { test, expect, abortUnmockedRequest, choosePickerPaths, goTo, repoRoot, setWindowSize, waitForAppReady } from '../../helpers/app.mjs'
import { mockPlayableWatchPage, watchViewHandle } from '../../helpers/watch.mjs'
import { DEMO_MEDIA_DURATION_SECONDS, DEMO_MEDIA_URL, routeDemoMedia } from '../../helpers/media.mjs'
import { IpcChannels } from '../../../src/constants.js'
import { activeTab, openMockedVideo, openPlayerOptions, playWhenLoaded, revealScrollMiniControls, seekAsViewer } from '../../helpers/player.mjs'

const downloadSource = (id, videoId, filePath) => `downloadmedia://file/${id}/${videoId}?path=${encodeURIComponent(filePath)}`
const mediaPath = path.join(repoRoot, 'e2e/fixtures/media/demo.webm')
test.use({
  seed: {
    settings: { landingPage: 'history', enableDownloads: true },
    downloads: [{
      id: 1,
      videoId: 'offline0001',
      title: 'Offline download',
      status: 'completed',
      mode: 'video',
      percent: 100,
      destination: mediaPath,
      destinations: [mediaPath],
      files: [{ videoId: 'offline0001', path: mediaPath, extension: 'webm' }],
    }],
  },
})

for (const restart of [false, true]) {
  test(`plays downloads offline ${restart ? 'after restarting the renderer' : 'after losing connectivity'}`, async ({ page }) => {
    await page.context().route(/^https?:/, route => route.abort('internetdisconnected'))
    const disconnect = () => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false })
      window.dispatchEvent(new Event('offline'))
    }
    await page.context().addInitScript(disconnect)
    await page.evaluate(disconnect)
    if (restart) {
      await page.reload()
      await waitForAppReady(page)
    }
    await expect(page.locator('.connectionStatus')).toHaveText('Offline')
    await goTo(page, 'downloads')
    await expect(page.locator('.downloadRow')).toContainText('Offline download')
    await page.getByRole('button', { name: 'Play download', exact: true }).click()
    const video = page.locator('video').first()
    await expect(video).toBeVisible()
    await expect.poll(() => video.evaluate(element => element.readyState)).toBeGreaterThanOrEqual(2)
    await video.evaluate(element => element.play())
    await expect.poll(() => video.evaluate(element => element.currentTime)).toBeGreaterThan(0)
    await expect(page.locator('.videoPlayerPlaceholder.ft-shimmer')).toHaveCount(0)

    // The frame rate of a file is unknown, which must not step to its end
    await video.evaluate(element => { element.pause(); element.currentTime = 1 })
    await expect.poll(() => video.evaluate(element => element.seeking)).toBe(false)
    await page.evaluate(() => document.activeElement?.blur())
    await page.keyboard.press('.')
    await expect.poll(() => video.evaluate(element => element.currentTime)).toBeGreaterThan(1)
    expect(await video.evaluate(element => element.currentTime)).toBeLessThan(1.1)
  })
}

test.describe('download with unreachable YouTube', () => {
  test.use({
    seed: {
      settings: { landingPage: 'history', enableDownloads: true, enableSubtitlesByDefault: true },
      downloads: [{
        id: 1,
        videoId: 'jNQXAC9IVRw',
        title: 'Offline download',
        status: 'completed',
        mode: 'video',
        destination: mediaPath,
        destinations: [mediaPath],
        files: [{ videoId: 'jNQXAC9IVRw', path: mediaPath, extension: 'webm' }],
      }],
    },
  })

  test('plays the file while the metadata request keeps retrying', async ({ app, page }) => {
    // The internet check succeeds, so only network recovery retries YouTube.
    await page.route(/^https?:\/\//, abortUnmockedRequest)
    await goTo(page, 'downloads')
    await page.getByRole('button', { name: 'Play download', exact: true }).click()
    const video = page.locator('video').first()
    await expect(video).toHaveJSProperty('currentSrc', downloadSource(1, 'jNQXAC9IVRw', mediaPath))
    await expect.poll(() => video.evaluate(element => element.readyState)).toBeGreaterThanOrEqual(2)
    await video.evaluate(element => element.play())
    await expect.poll(() => video.evaluate(element => element.currentTime)).toBeGreaterThan(0)
    await expect(page.locator('.videoTitle:visible')).toHaveText('Offline download')
    await expect(page.locator('.connectionStatus')).toBeHidden()
    const textTrackCount = () => video.evaluate(element => element.ui?.getControls()?.getPlayer()?.getTextTracks().length ?? 0)
    expect(await textTrackCount()).toBe(0)

    // The retried request fills in the metadata without reloading the file.
    const watchView = await watchViewHandle(page)
    const sourceKey = await watchView.evaluate(view => view.playbackSourceKey)
    await mockPlayableWatchPage(app, page, { captionVideoIds: ['jNQXAC9IVRw'] })
    // Network recovery retries at once on a network change, not after its backoff.
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect(page.locator('.videoTitle:visible')).toHaveText('Me at the zoo')
    expect(await watchView.evaluate(view => view.playbackSourceKey)).toBe(sourceKey)
    await expect(video).toHaveJSProperty('currentSrc', downloadSource(1, 'jNQXAC9IVRw', mediaPath))
    // The late metadata also brings the captions to the playing file, and
    // turns them on as the default subtitles setting asks.
    await expect.poll(textTrackCount).toBeGreaterThan(0)
    await expect.poll(() => video.evaluate(element => element.ui.getControls().getPlayer().getTextTracks().some(track => track.active))).toBe(true)
  })
})

test.describe('download of a video opened without it', () => {
  test.use({
    seed: {
      settings: { enableDownloads: true, videoPlaybackEngine: 'built-in', ytDlpPlaybackEngineDefaultMigration: true },
      downloads: [{
        id: 1,
        videoId: 'jNQXAC9IVRw',
        title: 'Offline download',
        status: 'completed',
        mode: 'video',
        destination: mediaPath,
        destinations: [mediaPath],
        files: [{ videoId: 'jNQXAC9IVRw', path: mediaPath, extension: 'webm' }],
      }],
    },
  })

  test('plays the download until the online video is chosen', async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    // Links and tabs synced from other devices open the video without its download.
    const video = await openMockedVideo(page)
    await expect(page).not.toHaveURL(/downloadId=/)
    await expect(video).toHaveJSProperty('currentSrc', 'downloadmedia://file/1/jNQXAC9IVRw')

    await page.getByRole('button', { name: 'Change Media Formats' }).click()
    const formatPrompt = page.getByRole('dialog', { name: 'Change Media Formats' })
    await expect(formatPrompt.getByRole('button', { name: /Local video file/ })).toHaveAttribute('aria-pressed', 'true')
    await formatPrompt.getByRole('button', { name: /Online video/ }).click()
    await expect.poll(() => video.evaluate(element => element.currentSrc)).not.toMatch(/^downloadmedia:/)
    const onlineStart = await video.evaluate(element => element.currentTime)
    await expect.poll(() => video.evaluate(element => element.currentTime)).toBeGreaterThan(onlineStart)
  })

  test('plays the recording of an ongoing livestream as a seekable file', async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    const video = await openMockedVideo(page)
    await expect(video).toHaveJSProperty('currentSrc', 'downloadmedia://file/1/jNQXAC9IVRw')
    // YouTube still reports the stream as live after its recording was stopped.
    const watchView = await watchViewHandle(page)
    await watchView.evaluate(view => { view.isLive = true })
    const player = page.locator(`${activeTab} .ftVideoPlayer`)
    await video.evaluate(element => element.pause())
    await player.locator('.shaka-controls-container').evaluate(element => element.setAttribute('shown', 'true'))
    await expect(player.locator('.shaka-seek-bar')).toBeVisible()
    await openPlayerOptions(player)
    await expect(player.locator('.shaka-playbackrate-button')).toBeVisible()
  })
})

test.describe('download of a section of a video', () => {
  const sectionPath = path.join(repoRoot, 'e2e/fixtures/media/short-demo.webm')
  test.use({
    seed: {
      settings: { enableDownloads: true, videoPlaybackEngine: 'built-in', ytDlpPlaybackEngineDefaultMigration: true },
      downloads: [{
        id: 1,
        videoId: 'jNQXAC9IVRw',
        title: 'Offline download',
        status: 'completed',
        mode: 'video',
        destination: sectionPath,
        destinations: [sectionPath],
        files: [{ videoId: 'jNQXAC9IVRw', path: sectionPath, extension: 'webm', duration: 4 }],
        retryPayload: { videoId: 'jNQXAC9IVRw', endTime: '0:04' },
      }],
    },
  })

  test('plays from Downloads to its end without marking the video watched', async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    await page.evaluate(() => {
      window.historyWrites = []
      window.$store.subscribeAction(({ type }) => {
        if (['updateHistory', 'updateWatchProgress', 'updatePlaybackWatchProgress'].includes(type)) window.historyWrites.push(type)
      })
    })
    await goTo(page, 'downloads')
    await page.locator('.downloadRow').filter({ hasText: 'Offline download' }).getByRole('button', { name: 'Play download', exact: true }).click()
    const video = page.locator(`${activeTab} video`)
    await expect.poll(() => video.evaluate(element => element.currentSrc)).toMatch(/^downloadmedia:\/\/file\/1\//)
    await playWhenLoaded(video)
    await video.evaluate(element => { element.currentTime = element.duration - 0.2 })
    await expect.poll(() => video.evaluate(element => element.ended)).toBe(true)
    // Leaving the page saves its progress
    await page.getByRole('link', { name: 'Go to Subscriptions' }).click()
    await expect(page).toHaveURL(/#\/subscriptions/)
    expect(await page.evaluate(() => window.historyWrites)).toEqual([])
    expect(await page.evaluate(() => window.$store.getters.getHistoryCacheById.jNQXAC9IVRw?.isWatched ?? false)).toBe(false)
  })

  test('adds the video to the history once the online video plays after the section', async ({ app, page }) => {
    await mockPlayableWatchPage(app, page)
    await goTo(page, 'downloads')
    await page.locator('.downloadRow').filter({ hasText: 'Offline download' }).getByRole('button', { name: 'Play download', exact: true }).click()
    const video = page.locator(`${activeTab} video`)
    await expect.poll(() => video.evaluate(element => element.currentSrc)).toMatch(/^downloadmedia:\/\/file\/1\//)
    await playWhenLoaded(video)
    await video.evaluate(element => { element.currentTime = element.duration - 0.2 })
    await expect.poll(() => video.evaluate(element => element.ended)).toBe(true)
    expect(await page.evaluate(() => window.$store.getters.getHistoryCacheById.jNQXAC9IVRw)).toBeUndefined()

    await page.getByRole('button', { name: 'Change Media Formats' }).click()
    await page.getByRole('dialog', { name: 'Change Media Formats' }).getByRole('button', { name: /Online video/ }).click()
    await expect.poll(() => video.evaluate(element => element.currentSrc)).toMatch(/^(?!downloadmedia:)./)
    // The section had ended, so the online video waits paused
    await playWhenLoaded(video)
    const onlineStart = await video.evaluate(element => element.currentTime)
    await expect.poll(() => video.evaluate(element => element.currentTime)).toBeGreaterThan(onlineStart)
    // Once the online video played long enough for the history, with its length, not the section's
    await expect.poll(() => page.evaluate(() => window.$store.getters.getHistoryCacheById.jNQXAC9IVRw?.lengthSeconds), { timeout: 20_000 })
      .toBe(DEMO_MEDIA_DURATION_SECONDS)
  })
})

test.describe('download of a video removed after watching', () => {
  test.use({
    seed: {
      settings: {
        enableDownloads: true,
        videoPlaybackEngine: 'built-in',
        ytDlpPlaybackEngineDefaultMigration: true,
        deleteWatchedVideoDownloads: true,
        // Leaving the page closes the video, which a mini player would otherwise keep open
        keepPlayingOnNavigation: false,
      },
      downloads: [{
        id: 1,
        videoId: 'jNQXAC9IVRw',
        title: 'Offline download',
        status: 'completed',
        mode: 'video',
        destination: mediaPath,
        destinations: [mediaPath],
        files: [{ videoId: 'jNQXAC9IVRw', path: mediaPath, extension: 'webm' }],
      }],
    },
  })

  test('removes the download once the video that played it to the end is left', async ({ app, page }) => {
    // Records the downloads that the cleanup removes, instead of removing them
    await app.electronApp.evaluate(({ ipcMain }, channel) => {
      globalThis.removedDownloads = []
      ipcMain.removeHandler(channel)
      ipcMain.handle(channel, (_event, id, permanent) => {
        globalThis.removedDownloads.push([id, permanent])
        return true
      })
    }, IpcChannels.YT_DLP_REMOVE_DOWNLOAD)
    const removed = () => app.electronApp.evaluate(() => globalThis.removedDownloads)
    await mockPlayableWatchPage(app, page)
    await goTo(page, 'downloads')
    await page.locator('.downloadRow').filter({ hasText: 'Offline download' }).getByRole('button', { name: 'Play download', exact: true }).click()
    const video = page.locator(`${activeTab} video`)
    await expect.poll(() => video.evaluate(element => element.currentSrc)).toMatch(/^downloadmedia:\/\/file\/1\//)
    await playWhenLoaded(video)
    await video.evaluate(element => { element.currentTime = element.duration - 0.2 })
    await expect.poll(() => page.evaluate(() => window.$store.getters.getHistoryCacheById.jNQXAC9IVRw?.isWatched)).toBe(true)
    // The file stays while its page is open
    expect(await video.evaluate(element => element.currentSrc)).toMatch(/^downloadmedia:\/\/file\/1\//)
    expect(await removed()).toEqual([])

    await page.getByRole('link', { name: 'Go to Subscriptions' }).click()
    await expect.poll(removed).toEqual([[1, false]])
    await expect.poll(() => page.evaluate(() => window.$store.getters.getYtDlpDownloads[1])).toBeUndefined()
  })
})

for (const mobile of [false, true]) {
  test.describe(`download watch queue at ${mobile ? 'phone' : 'desktop'} width`, () => {
    const audioPath = path.join(repoRoot, 'e2e/fixtures/media/demo-audio.mp3')
    const missingPath = path.join(repoRoot, 'e2e/fixtures/media/missing.webm')
    const download = (id, videoId, title, mode, filePath, files) => ({
      id,
      videoId,
      title,
      mode,
      status: 'completed',
      destination: filePath,
      destinations: files.map(file => file.path),
      files,
    })
    test.use({
      seed: {
        settings: { landingPage: 'history', enableDownloads: true, autoplayVideos: false, uiScale: mobile ? 95 : 100, iconPack: mobile ? 'remix' : 'material' },
        downloads: [
          download(1, 'offline0001', 'Offline download', 'video', mediaPath,
            [{ videoId: 'offline0001', path: mediaPath, extension: 'webm' }]),
          download(2, 'offline0002', 'Downloaded audio', 'audio', audioPath,
            [{ videoId: 'offline0002', path: audioPath, extension: 'mp3' }]),
          download(3, null, 'Downloaded playlist', 'video', mediaPath, [
            { videoId: 'offline0003', title: 'Playlist video one', path: mediaPath, extension: 'webm' },
            { videoId: 'missing0001', title: 'Missing video', path: missingPath, extension: 'webm' },
            { videoId: 'offline0004', title: 'Playlist video two', path: mediaPath, extension: 'webm' },
          ]),
          download(4, 'missing0002', 'Missing download', 'video', missingPath,
            [{ videoId: 'missing0002', path: missingPath, extension: 'webm' }]),
          download(5, 'subtitle001', 'Subtitles only', 'subtitles', mediaPath,
            [{ videoId: 'subtitle001', path: mediaPath, extension: 'vtt' }]),
          download(6, 'offline0002', 'Second audio download', 'audio', audioPath,
            [{ videoId: 'offline0002', path: audioPath, extension: 'mp3' }]),
        ],
      }
    })

    test('adds saved audio and available playlist videos to the queue and plays them offline', async ({ app, page }, testInfo) => {
      if (mobile) await setWindowSize(app, page, { width: 480, height: 850 })
      await page.context().route(/^https?:/, route => route.abort('internetdisconnected'))
      await page.evaluate(() => {
        Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false })
        window.dispatchEvent(new Event('offline'))
      })
      await expect(page.locator('.connectionStatus')).toHaveText('Offline')
      if (mobile) {
        await page.getByRole('button', { name: 'Quick settings', exact: true }).click()
        await page.getByRole('button', { name: 'Downloads', exact: true }).click()
      } else {
        await goTo(page, 'downloads')
      }
      const row = title => page.locator('.downloadRow').filter({ has: page.getByRole('heading', { name: title, exact: true }) })
      await expect(row('Missing download').getByRole('button', { name: 'Add to Queue', exact: true })).toHaveCount(0)
      await expect(row('Subtitles only').getByRole('button', { name: 'Add to Queue', exact: true })).toHaveCount(0)
      await row('Downloaded audio').getByRole('button', { name: 'Add to Queue', exact: true }).click()
      await row('Downloaded playlist').getByRole('button', { name: 'Add to Queue', exact: true }).click()
      await expect.poll(() => page.evaluate(() => window.$store.getters.getWatchQueueLength)).toBe(3)
      const downloadsDialog = page.getByRole('dialog', { name: 'Downloads', exact: true })
      await expect(downloadsDialog).toBeVisible()
      await downloadsDialog.screenshot({ path: testInfo.outputPath('download-queue.png') })
      await downloadsDialog.getByRole('button', { name: 'Close', exact: true }).click()

      await goTo(page, 'home')
      const homeQueue = page.locator('[data-home-section="watchQueue"]')
      const audioLink = homeQueue.getByRole('link').filter({ hasText: 'Downloaded audio' })
      await expect(audioLink).toHaveAttribute('href', /^#\/watch\/offline0002\?downloadId=2&/)
      expect(new URLSearchParams((await audioLink.getAttribute('href')).split('?')[1]).get('downloadFilePath')).toBe(audioPath)
      await homeQueue.getByRole('link').filter({ hasText: 'Downloaded audio' }).click()
      await expect(page).toHaveURL(/#\/watch\/offline0002\?downloadId=2/)
      const video = page.locator('video').first()
      await expect.poll(() => video.evaluate(element => element.readyState)).toBeGreaterThanOrEqual(2)
      await expect(video).toHaveAttribute('src', downloadSource(2, 'offline0002', audioPath))
      await video.evaluate(element => element.pause())

      if (mobile) await page.getByRole('button', { name: 'Queue Playlist video one', exact: true }).click()
      const queue = page.locator('.watchQueue')
      await expect(queue.locator('.queueItem h3')).toHaveText(['Playlist video one', 'Playlist video two'])
      await expect(queue.locator('.queueItem a.title').first()).toHaveAttribute('href', /^#\/watch\/offline0003\?(.+&)?downloadId=3(&|$)/)
      // Downloads have no duration, so they must not be labelled as live.
      await expect(queue.locator('.videoDuration.live')).toHaveCount(0)
      await video.evaluate(element => element.dispatchEvent(new Event('ended')))
      await expect(page).toHaveURL(/#\/watch\/offline0003\?downloadId=3/)
      await expect.poll(() => video.evaluate(element => element.readyState)).toBeGreaterThanOrEqual(2)
      await expect(video).toHaveAttribute('src', downloadSource(3, 'offline0003', mediaPath))
      await expect.poll(() => video.evaluate(element => !element.paused && element.currentTime > 0.1)).toBe(true)
      await expect(video).not.toHaveAttribute('autoplay')
      await video.evaluate(element => element.pause())
      if (mobile) await page.getByRole('button', { name: 'Queue Playlist video two', exact: true }).click()
      await queue.getByRole('link').filter({ hasText: 'Playlist video two' }).click()
      await expect(page).toHaveURL(/#\/watch\/offline0004\?downloadId=3/)
      await expect.poll(() => video.evaluate(element => element.readyState)).toBeGreaterThanOrEqual(2)
      await expect(video).toHaveAttribute('src', downloadSource(3, 'offline0004', mediaPath))
      await expect(queue).toBeHidden()
    })

    // Queue advancement does not depend on the layout; cover it at one width.
    for (const sameDownload of mobile ? [] : [false, true]) {
      test(`starts a queued ${sameDownload ? 'duplicate' : 'copy'} of the current video from the beginning`, async ({ page }) => {
        await page.context().route(/^https?:/, route => route.abort('internetdisconnected'))
        await page.evaluate(() => {
          Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false })
          window.dispatchEvent(new Event('offline'))
        })
        await goTo(page, 'downloads')
        const row = title => page.locator('.downloadRow').filter({ has: page.getByRole('heading', { name: title, exact: true }) })
        await row(sameDownload ? 'Downloaded audio' : 'Second audio download').getByRole('button', { name: 'Add to Queue', exact: true }).click()
        // A queued copy of a video that starts playing from elsewhere is dropped,
        // so it is queued again once the current video has started.
        const queuedCopy = await page.evaluate(() => {
          const { queueItemId: _queueItemId, ...video } = window.$store.getters.getWatchQueue[0]
          window.$store.commit('clearWatchQueue')
          return video
        })
        await row('Downloaded audio').getByRole('button', { name: 'Play download', exact: true }).click()
        const video = page.locator('video').first()
        await expect(video).toHaveAttribute('src', downloadSource(2, 'offline0002', audioPath))
        await expect.poll(() => video.evaluate(element => element.readyState)).toBeGreaterThanOrEqual(2)
        const originalVideo = await video.elementHandle()
        await video.evaluate(async element => {
          const playing = new Promise(resolve => element.addEventListener('playing', resolve, { once: true }))
          await element.play()
          await playing
          element.pause()
          element.currentTime = 0
        })
        await page.evaluate(video => window.$store.commit('addVideoToWatchQueue', { video }), queuedCopy)
        await expect(page.locator('.watchQueue .queueItem')).toHaveCount(1)
        const ended = originalVideo.evaluate(element => new Promise(resolve => element.addEventListener('ended', resolve, { once: true })))
        await video.evaluate(element => element.play())
        await ended
        const downloadId = sameDownload ? 2 : 6
        await expect(page).toHaveURL(new RegExp(`#/watch/offline0002\\?downloadId=${downloadId}`))
        await expect(video).toHaveAttribute('src', downloadSource(downloadId, 'offline0002', audioPath))
        await expect.poll(() => video.evaluate(element => !element.paused && element.currentTime > 0.1 && !element.ended)).toBe(true)
        await expect(video).not.toHaveAttribute('autoplay')
        expect(await originalVideo.evaluate(element => element === document.querySelector('video'))).toBe(true)
        await originalVideo.dispose()
      })
    }

    test('clearing a download removes all its queued copies', async ({ app, page }) => {
      if (mobile) {
        await setWindowSize(app, page, { width: 480, height: 850 })
        await page.getByRole('button', { name: 'Quick settings', exact: true }).click()
        await page.getByRole('button', { name: 'Downloads', exact: true }).click()
      } else {
        await goTo(page, 'downloads')
      }
      const audio = page.locator('.downloadRow').filter({ hasText: 'Downloaded audio' })
      await audio.getByRole('button', { name: 'Add to Queue', exact: true }).click()
      await audio.getByRole('button', { name: 'Add to Queue', exact: true }).click()
      await page.locator('.downloadRow').filter({ hasText: 'Downloaded playlist' }).getByRole('button', { name: 'Add to Queue', exact: true }).click()
      const queuedIds = () => page.evaluate(() => window.$store.getters.getWatchQueue.map(video => video.route.query.downloadId))
      await expect.poll(queuedIds).toEqual(['2', '2', '3', '3'])
      await audio.getByRole('button', { name: 'Clear From List', exact: true }).click()
      await expect(audio).toHaveCount(0)
      await expect.poll(queuedIds).toEqual(['3', '3'])
    })
  })
}

test.describe('playlist in the mini player', () => {
  const playlistVideo = (videoId, title, index) => ({
    videoId,
    title,
    author: 'Test Channel',
    authorId: 'UC0000000000000000000000',
    lengthSeconds: 60,
    timeAdded: 1700000000000 - index,
    playlistItemId: `item-${index}`,
    type: 'video',
  })
  const download = (id, videoId, title) => ({
    id,
    videoId,
    title,
    status: 'completed',
    mode: 'video',
    destination: mediaPath,
    destinations: [mediaPath],
    files: [{ videoId, path: mediaPath, extension: 'webm' }],
  })
  test.use({
    seed: {
      settings: { landingPage: 'history', enableDownloads: true, keepPlayingOnNavigation: true, defaultInterval: 0 },
      playlists: [{
        _id: 'downloaded-playlist',
        playlistName: 'Downloaded playlist',
        protected: false,
        description: '',
        videos: [playlistVideo('offline0001', 'Playlist video one', 0), playlistVideo('offline0002', 'Playlist video two', 1)],
      }],
      downloads: [download(1, 'offline0001', 'Playlist video one'), download(2, 'offline0002', 'Playlist video two')],
    },
  })

  for (const leave of ['navigation', 'back', 'tab switch']) {
    test(`plays the next video after ${leave}`, async ({ page }) => {
      await page.context().route(/^https?:/, route => route.abort('internetdisconnected'))
      await goTo(page, 'userplaylists')
      await page.getByText('Downloaded playlist').click()
      await page.locator('.ft-list-video').filter({ hasText: 'Playlist video one' }).locator('.thumbnailLink').click()
      const player = page.locator('.ftVideoPlayer')
      const video = player.locator('video')
      await expect(video).toHaveAttribute('src', /^downloadmedia:\/\/file\/1\/offline0001/)
      await expect.poll(() => video.evaluate(element => element.readyState)).toBeGreaterThanOrEqual(2)
      if (leave === 'navigation') {
        await page.getByRole('link', { name: 'Go to History', exact: true }).click()
      } else if (leave === 'back') {
        // Return once through the mini player, so History sits between two
        // entries of this video. Back must keep updating the one it left.
        await page.getByRole('link', { name: 'Go to History', exact: true }).click()
        await revealScrollMiniControls(page, player)
        await player.locator('.scrollMiniScrollTop').click()
        await expect(page).toHaveURL(/#\/watch\/offline0001\?/)
        await page.locator('.navBackButton button').click()
        await expect(page).toHaveURL(/#\/history$/)
      } else {
        await page.locator('.tabBar .newTabButton').click()
      }
      await expect(player).toHaveClass(/scrollMiniPlayer/)
      const url = page.url()
      await video.evaluate(element => {
        element.currentTime = element.duration - 0.2
        return element.play()
      })
      await expect(video).toHaveAttribute('src', /^downloadmedia:\/\/file\/2\/offline0002/)
      await expect.poll(() => video.evaluate(element => !element.paused && element.currentTime > 0.1)).toBe(true)
      await expect(player).toHaveClass(/scrollMiniPlayer/)
      expect(page.url()).toBe(url)
      if (leave === 'back') {
        // Forward returns to the video the mini player plays now.
        await page.getByRole('button', { name: /^Forward/ }).click()
      } else {
        await revealScrollMiniControls(page, player)
        await player.locator('.scrollMiniScrollTop').click()
      }
      await expect(page).toHaveURL(/#\/watch\/offline0002\?/)
      await expect(player).not.toHaveClass(/scrollMiniPlayer/)
      await expect(video).toHaveAttribute('src', /^downloadmedia:\/\/file\/2\/offline0002/)
    })
  }
})

test.describe('mobile downloaded audio mini player', { tag: '@scale' }, () => {
  const audioPath = path.join(repoRoot, 'e2e/fixtures/media/demo-audio.mp3')
  const audioDownload = (id, videoId, title) => ({
    id,
    videoId,
    title,
    status: 'completed',
    mode: 'audio',
    thumbnail: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="purple"/></svg>',
    files: [{ videoId, path: audioPath, extension: 'mp3' }],
  })
  test.use({
    seed: {
      settings: { landingPage: 'history', enableDownloads: true, keepPlayingOnNavigation: true, enableMobileFullscreenSwipe: false },
      downloads: [audioDownload(1, 'offline0001', 'Downloaded audio'), audioDownload(2, 'offline0002', 'Next audio')],
    },
  })

  /** Shows the phone layout offline and opens Downloads. */
  async function openPhoneDownloads(app, page) {
    await setWindowSize(app, page, { width: 480, height: 850 })
    await page.context().route(/^https?:/, route => route.abort('internetdisconnected'))
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false })
      Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, get: () => 5 })
      window.dispatchEvent(new Event('offline'))
      const app = document.querySelector('.app')
      const mobile = () => {
        if (!app.classList.contains('capacitorTabs')) app.classList.add('capacitorTabs')
        if (!app.classList.contains('capacitorPhoneLayout')) app.classList.add('capacitorPhoneLayout')
      }
      new MutationObserver(mobile).observe(app, { attributeFilter: ['class'] })
      mobile()
      const spacer = document.createElement('div')
      spacer.style.height = '2000px'
      document.querySelector('.app > .routerView').append(spacer)
    })
    await page.getByRole('button', { name: 'Quick settings', exact: true }).click()
    await page.getByRole('button', { name: 'Downloads', exact: true }).click()
    return title => page.locator('.downloadRow').filter({ has: page.getByRole('heading', { name: title, exact: true }) })
  }

  test('advances the queue in the mini player while browsing', async ({ app, page }) => {
    const row = await openPhoneDownloads(app, page)
    await row('Next audio').getByRole('button', { name: 'Add to Queue', exact: true }).click()
    await row('Downloaded audio').getByRole('button', { name: 'Play download', exact: true }).click()
    const player = page.locator('.ftVideoPlayer')
    const video = player.locator('video')
    await expect(video).toHaveAttribute('src', downloadSource(1, 'offline0001', audioPath))
    await expect.poll(() => video.evaluate(element => element.readyState)).toBeGreaterThanOrEqual(2)
    await goTo(page, 'subscriptions')
    await expect(player).toHaveClass(/mobileMiniBar/)
    await video.evaluate(element => {
      element.currentTime = element.duration - 0.2
      return element.play()
    })
    await expect(video).toHaveAttribute('src', downloadSource(2, 'offline0002', audioPath))
    await expect.poll(() => video.evaluate(element => !element.paused && element.currentTime > 0.1)).toBe(true)
    await expect(page).toHaveURL(/#\/subscriptions$/)
    await expect(player).toHaveClass(/mobileMiniBar/)
    await expect.poll(() => page.evaluate(() => window.$store.getters.getWatchQueueLength)).toBe(0)
    // The mini player shows the next video, so pausing it saves its progress.
    await expect.poll(() => video.evaluate(element => element.currentTime)).toBeGreaterThan(1)
    // Choosing a position lets the 4 second audio join the history.
    await video.evaluate(seekAsViewer, 1)
    const progress = await video.evaluate(element => { element.pause(); return element.currentTime })
    await expect.poll(() => page.evaluate(() => window.$store.getters.getHistoryCacheById.offline0002?.watchProgress))
      .toBeCloseTo(progress, 1)
    await video.evaluate(element => element.play())
    // Back returns to the video the mini player plays now.
    await page.locator('.navBackButton button').evaluate(element => element.click())
    await expect(page).toHaveURL(/#\/watch\/offline0002\?downloadId=2/)
    await expect(page.locator('.videoTitle:visible')).toHaveText('Next audio')
    await expect.poll(() => video.evaluate(element => !element.paused)).toBe(true)
  })

  test('scrolling, navigation and swiping dock local audio and preserve playback', async ({ app, page }) => {
    const row = await openPhoneDownloads(app, page)
    await row('Downloaded audio').getByRole('button', { name: 'Play download', exact: true }).click()
    await expect.poll(() => page.locator('.ftVideoPlayer video').evaluate(element => element.readyState)).toBeGreaterThanOrEqual(2)
    const watch = await watchViewHandle(page)
    await watch.evaluate(vm => {
      vm.adEndTimeUnixMs = Date.now() + 60000
      vm.playbackSourceKey++
    })
    await watch.dispose()
    const player = page.locator('.ftVideoPlayer')
    const video = player.locator('video')
    await expect.poll(() => video.evaluate(element => element.readyState)).toBeGreaterThanOrEqual(2)
    await expect(player.locator('.countdownOverlay')).toHaveCount(0)
    await video.evaluate(element => { element.loop = true; return element.play() })
    const originalVideo = await video.elementHandle()
    const settle = async () => {
      await expect(player).not.toHaveAttribute('data-mobile-mini-morph')
      await expect.poll(() => player.evaluate(element => element.getAnimations().every(animation => animation.playState !== 'running'))).toBe(true)
    }
    await page.evaluate(() => window.scrollTo(0, 1200))
    await expect(player).toHaveClass(/mobileMiniBar/)
    await settle()
    await expect(player.locator('.countdownPoster img')).toBeVisible()
    await page.evaluate(() => window.scrollTo(0, 0))
    await expect(player).not.toHaveClass(/scrollMiniPlayer/)
    await settle()
    await goTo(page, 'subscriptions')
    await expect(player).toHaveClass(/mobileMiniBar/)
    await settle()
    await player.locator('.mobileMiniBarReturn').click()
    await expect(page).toHaveURL(/#\/watch\/offline0001\?downloadId=1/)
    await expect(player).not.toHaveClass(/scrollMiniPlayer/)
    await settle()
    const bounds = await player.boundingBox()
    const start = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }
    const session = await page.context().newCDPSession(page)
    try {
      await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] })
      for (const distance of [30, 60, 100, 160]) {
        await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...start, y: start.y + distance }] })
      }
      await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await expect(player).toHaveClass(/mobileMiniBar/)
      await expect(page).toHaveURL(/#\/subscriptions/)
      await settle()
      await expect(player.locator('.countdownPoster img')).toBeVisible()
      expect(await originalVideo.evaluate(element => element === document.querySelector('.ftVideoPlayer video') && !element.paused)).toBe(true)
    } finally {
      await session.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] }).catch(() => {})
      await session.detach()
      await originalVideo.dispose()
    }
  })
})

test.describe('downloaded podcast episode', () => {
  const FEED_URL = 'https://podcast.example.test/feed.xml'
  const EPISODE_URL = 'https://cdn.example.test/episode-1.mp3'
  const audioPath = path.join(repoRoot, 'e2e/fixtures/media/demo-audio.mp3')
  const feed = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:psc="http://podlove.org/simple-chapters">
  <channel>
    <title>Example podcast</title>
    <item>
      <title>Episode 1</title>
      <guid isPermaLink="false">episode-1</guid>
      <pubDate>${new Date(Date.now() - 3600000).toUTCString()}</pubDate>
      <enclosure url="${EPISODE_URL}" type="audio/mpeg" length="1"/>
      <content:encoded><![CDATA[<p>Show notes of the <b>first</b> episode.</p><p>Second paragraph.</p>]]></content:encoded>
      <psc:chapters version="1.2">
        <psc:chapter start="00:00:00" title="Welcome"/>
        <psc:chapter start="00:00:02" title="Main topic"/>
      </psc:chapters>
    </item>
  </channel>
</rss>`
  const seed = (deleteListened, history = []) => ({
    history,
    settings: {
      enableDownloads: true,
      enableRssFeeds: true,
      fetchSubscriptionsAutomatically: false,
      followedRssFeeds: [{ url: FEED_URL, title: 'Example podcast' }],
      deleteListenedEpisodeDownloads: deleteListened,
      // Leaving the page closes the episode, which a mini player would otherwise keep open
      keepPlayingOnNavigation: false,
    },
    downloads: [{
      id: 5,
      videoId: '',
      title: 'Episode 1',
      status: 'completed',
      mode: 'audio',
      percent: 100,
      destination: audioPath,
      destinations: [audioPath],
      retryPayload: { externalUrl: EPISODE_URL, rssFeedUrl: FEED_URL, mode: 'audio', title: 'Episode 1' },
      // yt-dlp names media files after their file
      files: [{ videoId: 'episode-1', path: audioPath, extension: 'mp3', title: 'episode-1' }],
    }],
  })

  /** Loads the feed, then the network goes away */
  async function loadFeedOffline(page, body = feed) {
    await page.context().route(/^https?:/, route => route.request().url() === FEED_URL
      ? route.fulfill({ contentType: 'application/rss+xml', body })
      : route.abort('internetdisconnected'))
    await goTo(page, 'subscriptions')
    await page.locator('[data-rss-feeds-tab]').click()
    return page.locator('#subscriptionsPanel .ft-list-item').filter({ hasText: 'Episode 1' })
  }

  /** The downloads that the cleanup is about to remove, also after a restart */
  const pendingRemovals = page => page.evaluate(() => Object.keys(localStorage)
    .filter(key => key.startsWith('listenedEpisodeCleanupPending:'))
    .map(key => Number(key.split(':')[1])))

  /** Records the downloads that the cleanup removes, instead of removing them */
  async function recordRemovals(app) {
    await app.electronApp.evaluate(({ ipcMain }, channel) => {
      globalThis.removedDownloads = []
      ipcMain.removeHandler(channel)
      ipcMain.handle(channel, (_event, id, permanent) => {
        globalThis.removedDownloads.push([id, permanent])
        return true
      })
    }, IpcChannels.YT_DLP_REMOVE_DOWNLOAD)
    return () => app.electronApp.evaluate(() => globalThis.removedDownloads)
  }

  /** Lets the episode stream, as yt-dlp finds the demo media at its address */
  async function streamEpisode(app, page) {
    const executable = path.join(app.userDataDir, 'episode-yt-dlp.sh')
    const response = JSON.stringify({
      title: 'episode-1',
      webpage_url: EPISODE_URL,
      duration: 30,
      formats: [{ format_id: 'webm', url: DEMO_MEDIA_URL, protocol: 'https', ext: 'webm', vcodec: 'vp9', acodec: 'opus', width: 640, height: 360, tbr: 200 }]
    })
    await writeFile(executable, [
      '#!/bin/sh',
      'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
      `printf '%s\\n' '${response}'`
    ].join('\n'))
    await chmod(executable, 0o755)
    await routeDemoMedia(page)
    await choosePickerPaths(app, page, { ytDlpPath: executable })
    await page.evaluate(() => window.$store.dispatch('updateYtDlpSource', 'system'))
  }

  async function playFromDownloads(page) {
    await goTo(page, 'downloads')
    await page.locator('.downloadRow').filter({ hasText: 'Episode 1' }).getByRole('button', { name: 'Play download', exact: true }).click()
    await expect.poll(() => page.evaluate(() => {
      const { path, query } = window.$router.currentRoute.value
      return { path, url: query.url, downloadId: query.downloadId }
    })).toEqual({ path: '/external-media', url: EPISODE_URL, downloadId: '5' })
    const media = page.locator(`${activeTab} .externalMedia video`).first()
    await expect.poll(() => media.evaluate(element => element.currentSrc)).toMatch(/^downloadmedia:\/\/file\/5\//)
    return media
  }

  test.describe('kept after listening', () => {
    test.use({ seed: seed(false) })

    test('shows the feed\'s chapters and show notes, and plays the episode from Downloads under its address', async ({ page }) => {
      // The row offers the swipe with the episode's history entry, which its file isn't named after
      await page.evaluate(() => window.$store.commit('setThumbnailLeftSwipeAction', 'history'))
      const card = await loadFeedOffline(page)
      await expect(card.locator('.chaptersButton .chapterCount')).toHaveText('2')
      // Like YouTube videos, the card shows that the episode plays from its download
      await expect(card.locator('.videoDuration').getByRole('img', { name: 'Downloaded', exact: true })).toBeVisible()
      // Resting the pointer on the card shows the show notes
      await card.locator('.videoThumbnail').hover()
      const popover = page.locator('.cardHoverPopover')
      await expect(popover).toBeVisible()
      await expect(popover.locator('.popoverParagraph')).toHaveText('Show notes of the first episode.\nSecond paragraph.')
      await page.mouse.move(0, 0)
      await expect(popover).toBeHidden()

      const media = await playFromDownloads(page)
      const externalMedia = page.locator(`${activeTab} .externalMedia`)
      await expect(externalMedia.locator('h1.videoTitle')).toHaveText('Episode 1')
      await expect(externalMedia.locator('.externalMediaDescription')).toContainText('Show notes of the first episode.')
      await media.evaluate(element => element.play())
      await expect.poll(() => media.evaluate(element => element.currentTime)).toBeGreaterThan(0)
      await media.evaluate(element => element.pause())

      const player = externalMedia.locator('.videoPlayer')
      await player.hover()
      await player.locator('.shaka-controls-button-panel .ft-chapters-button').click()
      await expect(externalMedia.locator('.sidebarArea .watchVideoChaptersPanel .chapterTitle')).toHaveText(['Welcome', 'Main topic'])
    })
  })

  test.describe('with show notes in the history', () => {
    test.use({
      seed: seed(false, [{
        _id: EPISODE_URL,
        videoId: EPISODE_URL,
        title: 'Episode 1',
        author: 'Example podcast',
        authorId: '',
        published: 0,
        description: 'Saved show notes',
        lengthSeconds: 1800,
        watchProgress: 0,
        isWatched: false,
        timeWatched: Date.now() - 60000,
        isLive: false,
        isUpcoming: false,
        type: 'video',
      }])
    })

    test('keeps the saved show notes of an episode whose cached feed item has none', async ({ page }) => {
      // Like an episode past the items whose details the cache keeps
      await loadFeedOffline(page, feed.replace(/<content:encoded>.*<\/content:encoded>/, ''))
      const media = await playFromDownloads(page)
      await expect(page.locator(`${activeTab} .externalMedia .externalMediaDescription`)).toContainText('Saved show notes')
      await media.evaluate(element => element.play())
      await media.evaluate(element => { element.currentTime = element.duration - 0.2 })
      await expect.poll(() => page.evaluate(url => window.$store.getters.getHistoryCacheById[url]?.isWatched, EPISODE_URL)).toBe(true)
      expect(await page.evaluate(url => window.$store.getters.getHistoryCacheById[url].description, EPISODE_URL)).toBe('Saved show notes')
    })
  })

  test.describe('removed after listening', () => {
    test.use({ seed: seed(true) })

    test('removes the download once the episode that played it to the end is left', async ({ app, page }) => {
      const removed = await recordRemovals(app)
      await loadFeedOffline(page)
      const media = await playFromDownloads(page)
      await media.evaluate(element => element.play())
      await media.evaluate(element => { element.currentTime = element.duration - 0.2 })
      // Saved under the episode's address, like when it streams from its feed
      await expect.poll(() => page.evaluate(url => {
        const entry = window.$store.getters.getHistoryCacheById[url]
        return entry && { title: entry.title, isWatched: entry.isWatched }
      }, EPISODE_URL)).toEqual({ title: 'Episode 1', isWatched: true })
      // The file stays while its page is open
      expect(await media.evaluate(element => element.currentSrc)).toMatch(/^downloadmedia:\/\/file\/5\//)
      expect(await removed()).toEqual([])

      await page.getByRole('link', { name: 'Go to Subscriptions' }).click()
      await expect.poll(removed).toEqual([[5, false]])
      // Once the removal returned
      await expect.poll(() => page.evaluate(() => window.$store.getters.getYtDlpDownloads[5])).toBeUndefined()
    })

    test('retries a removal that failed while the window was in the background once it is focused', async ({ app, page }) => {
      await app.electronApp.evaluate(({ ipcMain }, channel) => {
        globalThis.removedDownloads = []
        globalThis.removeAttempts = 0
        globalThis.focusedWindow = false
        ipcMain.removeHandler(channel)
        // The app only removes downloads for a focused window
        ipcMain.handle(channel, (_event, id, permanent) => {
          globalThis.removeAttempts++
          if (!globalThis.focusedWindow) return false
          globalThis.removedDownloads.push([id, permanent])
          return true
        })
      }, IpcChannels.YT_DLP_REMOVE_DOWNLOAD)
      const removed = () => app.electronApp.evaluate(() => globalThis.removedDownloads)
      await loadFeedOffline(page)
      const media = await playFromDownloads(page)
      await media.evaluate(element => element.play())
      await media.evaluate(element => { element.currentTime = element.duration - 0.2 })
      await expect.poll(() => page.evaluate(url => window.$store.getters.getHistoryCacheById[url]?.isWatched, EPISODE_URL)).toBe(true)
      await page.getByRole('link', { name: 'Go to Subscriptions' }).click()
      await expect.poll(() => page.evaluate(() => window.$store.getters.getYtDlpDownloads[5]?.status)).toBe('completed')
      await expect.poll(() => pendingRemovals(page)).toEqual([5])
      // The removal failed, also when the window got focus events meanwhile
      await expect.poll(() => app.electronApp.evaluate(() => globalThis.removeAttempts)).toBeGreaterThan(0)
      expect(await removed()).toEqual([])
      await app.electronApp.evaluate(() => { globalThis.focusedWindow = true })
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect.poll(removed).toEqual([[5, false]])
    })

    test('keeps the download of an episode that streams until its page is left, also when it completes meanwhile', async ({ app, page }) => {
      test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
      const removed = await recordRemovals(app)
      await loadFeedOffline(page)
      await streamEpisode(app, page)
      const [completed] = seed(true).downloads
      const downloading = { ...completed, status: 'downloading', percent: 50 }
      const listDownloads = record => app.electronApp.evaluate(({ ipcMain }, [channel, record]) => {
        ipcMain.removeHandler(channel)
        ipcMain.handle(channel, () => [record])
      }, [IpcChannels.YT_DLP_LIST_DOWNLOADS, record])
      await listDownloads(downloading)
      await page.evaluate(record => window.$store.commit('upsertYtDlpDownload', record), downloading)
      // Without a file to play yet, the episode streams
      await page.evaluate(url => window.ftElectron.tabs.create({ route: '/external-media', query: { url }, makeActive: true }), EPISODE_URL)
      const episodeLocks = state => page.evaluate(([state, name]) => navigator.locks.query()
        .then(locks => locks[state].filter(lock => lock.name === name).map(lock => lock.mode)), [state, `opentubex-media:${EPISODE_URL}`])
      // The page holds the episode
      await expect.poll(() => episodeLocks('held')).toEqual(['shared'])
      const media = page.locator(`${activeTab} .externalMedia video`).first()
      await playWhenLoaded(media)
      await expect.poll(() => media.evaluate(element => element.currentTime)).toBeGreaterThan(0)
      expect(await media.evaluate(element => element.currentSrc)).not.toMatch(/^downloadmedia:/)
      await page.evaluate(url => window.$store.dispatch('updateHistory', {
        videoId: url,
        title: 'Episode 1',
        author: 'Example podcast',
        authorId: '',
        published: 0,
        description: '',
        lengthSeconds: 5,
        watchProgress: 5,
        isWatched: true,
        timeWatched: Date.now(),
        type: 'video'
      }), EPISODE_URL)
      await expect.poll(() => pendingRemovals(page)).toEqual([5])

      await listDownloads(completed)
      await page.evaluate(record => window.$store.commit('upsertYtDlpDownload', record), completed)
      // The cleanup waits for the page to leave the episode
      await expect.poll(() => episodeLocks('pending')).toEqual(['exclusive'])
      expect(await removed()).toEqual([])
      await page.getByRole('link', { name: 'Go to Subscriptions' }).click()
      await expect.poll(removed).toEqual([[5, false]])
    })
  })

  test.describe('removed after listening, with a downloaded section', () => {
    const sectionSeed = seed(true)
    sectionSeed.downloads[0].retryPayload.endTime = '0:03'
    test.use({ seed: sectionSeed })

    test('leaves the episode unwatched and keeps the download when the section plays to the end', async ({ app, page }) => {
      const removed = await recordRemovals(app)
      await loadFeedOffline(page)
      const media = await playFromDownloads(page)
      // The history writes the page starts, which persist only later
      await page.evaluate(() => {
        window.historyWrites = []
        window.$store.subscribeAction(({ type }) => {
          if (['updateHistory', 'updateWatchProgress', 'updatePlaybackWatchProgress'].includes(type)) window.historyWrites.push(type)
        })
      })
      await media.evaluate(element => element.play())
      await media.evaluate(element => { element.currentTime = element.duration - 0.2 })
      await expect.poll(() => media.evaluate(element => element.ended)).toBe(true)
      await page.getByRole('link', { name: 'Go to Subscriptions' }).click()
      // The page left the episode, which the cleanup would now remove
      await expect.poll(() => page.evaluate(name => navigator.locks.query()
        .then(locks => locks.held.some(lock => lock.name === name)), `opentubex-media:${EPISODE_URL}`)).toBe(false)
      expect(await page.evaluate(() => window.historyWrites)).toEqual([])
      expect(await page.evaluate(url => window.$store.getters.getHistoryCacheById[url]?.isWatched ?? false, EPISODE_URL)).toBe(false)
      expect(await pendingRemovals(page)).toEqual([])
      expect(await removed()).toEqual([])
    })
  })

  test.describe('marked with the whole history', () => {
    test.use({
      seed: seed(true, [{
        _id: EPISODE_URL,
        videoId: EPISODE_URL,
        title: 'Episode 1',
        author: 'Example podcast',
        authorId: '',
        published: 0,
        description: '',
        lengthSeconds: 1800,
        watchProgress: 60,
        isWatched: false,
        timeWatched: Date.now() - 60000,
        isLive: false,
        isUpcoming: false,
        type: 'video',
      }])
    })

    test('keeps the download of the only episode that Mark All As Watched marks', async ({ app, page }) => {
      await recordRemovals(app)
      await expect.poll(() => page.evaluate(() => window.$store.state.downloads.ytDlpDownloadsLoaded)).toBe(true)
      // The cleanup notes the downloads to remove as soon as the write finishes
      const pending = await page.evaluate(async () => {
        await window.$store.dispatch('markAllHistoryAsWatched')
        return Object.keys(localStorage).filter(key => key.startsWith('listenedEpisodeCleanupPending:'))
      })
      expect(await page.evaluate(url => window.$store.getters.getHistoryCacheById[url]?.isWatched, EPISODE_URL)).toBe(true)
      expect(pending).toEqual([])
      expect(await app.electronApp.evaluate(() => globalThis.removedDownloads)).toEqual([])
      expect(await page.evaluate(() => window.$store.getters.getYtDlpDownloads[5]?.status)).toBe('completed')
    })
  })
})
