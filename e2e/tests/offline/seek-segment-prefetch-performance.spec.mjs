import { readFile } from 'node:fs/promises'
import path from 'node:path'

import { expect, repoRoot, sel, test } from '../../helpers/app.mjs'
import { activeTab } from '../../helpers/player.mjs'
import { mapExternalPlaybackMetadata } from '../../../src/ytDlpMetadata.js'

const ORIGIN = 'https://seek-prefetch.example.test'
const SEGMENT_DURATION = 2
const SEGMENT_COUNT = 200
const SEEK_SEGMENT = 150
const PREFETCH_LIMIT = 4

test.use({
  seed: {
    settings: {
      segmentPrefetchLimit: PREFETCH_LIMIT,
      // Keeps the seek target far outside of what is buffered before the seek
      bufferAhead: 10,
      bufferBehind: 10
    }
  }
})

test('a seek downloads the segment it needs before prefetching the next ones', async ({ app, page }) => {
  const segment = await readFile(path.join(repoRoot, 'e2e/fixtures/media/hls-1080.mp4'))
  const segments = Array.from({ length: SEGMENT_COUNT }, (_, index) => `#EXTINF:${SEGMENT_DURATION},\nseg-${index}.mp4`)
  await page.route(`${ORIGIN}/media.m3u8`, route => route.fulfill({
    contentType: 'application/vnd.apple.mpegurl',
    body: `#EXTM3U
#EXT-X-TARGETDURATION:${SEGMENT_DURATION}
#EXT-X-VERSION:7
#EXT-X-MEDIA-SEQUENCE:0
#EXT-X-PLAYLIST-TYPE:VOD
#EXT-X-MAP:URI="init.mp4"
${segments.join('\n')}
#EXT-X-ENDLIST
`
  }))
  // Holds the seek target until the test checked what was requested alongside it
  const heldSegments = []
  let holdingSeekTarget = true
  await page.route(/\/(init|seg-(\d+))\.mp4$/, route => {
    const index = Number(route.request().url().match(/seg-(\d+)\.mp4$/)?.[1])
    if (holdingSeekTarget && index >= SEEK_SEGMENT) {
      heldSegments.push(route)
      return
    }
    return route.fulfill({ contentType: 'video/mp4', body: segment })
  })
  await app.electronApp.evaluate(({ ipcMain }, info) => {
    ipcMain.removeHandler('yt-dlp-get-playback-info')
    ipcMain.handle('yt-dlp-get-playback-info', () => info)
  }, {
    title: 'Example seek test',
    isLive: false,
    liveStatus: 'was_live',
    hlsManifestUrl: `${ORIGIN}/media.m3u8`,
    formats: [],
    duration: SEGMENT_COUNT * SEGMENT_DURATION,
    storyboardVtt: null,
    captions: [],
    captionTranslations: [],
    externalMetadata: mapExternalPlaybackMetadata({})
  })

  await page.locator(sel.searchInput).fill('https://www.twitch.tv/videos/123456789')
  await page.locator(sel.searchInput).press('Enter')
  const player = page.locator(`${activeTab} .ftVideoPlayer`)
  const video = player.locator('video')
  await expect.poll(() => video.evaluate(element => element.readyState)).toBeGreaterThanOrEqual(2)
  expect(await player.evaluate(element => element.ui.getControls().getPlayer().getConfiguration().streaming.segmentPrefetchLimit)).toBe(PREFETCH_LIMIT)

  await player.evaluate((element, seekSegment) => {
    const requested = window.seekSegmentRequests = []
    element.ui.getControls().getPlayer().getNetworkingEngine().registerRequestFilter((_type, request) => {
      const index = Number(request.uris[0].match(/seg-(\d+)\.mp4$/)?.[1])
      if (index >= seekSegment) requested.push(index)
    })
  }, SEEK_SEGMENT)
  await video.evaluate((element, time) => { element.currentTime = time }, SEEK_SEGMENT * SEGMENT_DURATION + 0.5)

  await expect.poll(() => heldSegments.length).toBeGreaterThan(0)
  // shaka-player dispatches its prefetches in the same task as the needed segment
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve)))
  expect(await page.evaluate(() => window.seekSegmentRequests)).toEqual([SEEK_SEGMENT])

  holdingSeekTarget = false
  for (const route of heldSegments) await route.fulfill({ contentType: 'video/mp4', body: segment })
  // Parallel prefetching resumes once the needed segment is buffered
  await expect.poll(() => page.evaluate(() => window.seekSegmentRequests)).toEqual(
    expect.arrayContaining(Array.from({ length: PREFETCH_LIMIT + 1 }, (_, offset) => SEEK_SEGMENT + offset)))
  await expect.poll(() => video.evaluate(element => element.readyState)).toBeGreaterThanOrEqual(2)
})
