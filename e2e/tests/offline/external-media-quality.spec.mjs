import { readFile } from 'node:fs/promises'
import path from 'node:path'

import { expect, repoRoot, sel, test } from '../../helpers/app.mjs'
import { activeTab, openPlayerOptions } from '../../helpers/player.mjs'
import { mapExternalPlaybackMetadata } from '../../../src/ytDlpMetadata.js'

/**
 * Plays an HLS stream with Twitch's qualities for Twitch media.
 * @param {import('../../helpers/app.mjs').App} app
 * @param {import('@playwright/test').Page} page
 * @param {number} [segments] how many segments of 2 seconds it has
 */
async function mockTwitchHls(app, page, segments = 1) {
  const masterUrl = 'https://quality.example.test/master.m3u8'
  const initUrl = 'https://quality.example.test/init.mp4'
  const segmentUrl = 'https://quality.example.test/segment.mp4'
  // Like Twitch's, which names each quality and only marks the source
  // quality as not the default
  const master = `#EXTM3U
#EXT-X-MEDIA:TYPE=VIDEO,GROUP-ID="chunked",NAME="1080p",AUTOSELECT=NO,DEFAULT=NO
#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=1920x1080,CODECS="avc1.42c028",VIDEO="chunked"
1080.m3u8
#EXT-X-MEDIA:TYPE=VIDEO,GROUP-ID="720p30",NAME="720p",AUTOSELECT=YES,DEFAULT=YES
#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720,CODECS="avc1.42c028",VIDEO="720p30"
720.m3u8
#EXT-X-MEDIA:TYPE=VIDEO,GROUP-ID="360p30",NAME="360p",AUTOSELECT=YES,DEFAULT=YES
#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360,CODECS="avc1.42c028",VIDEO="360p30"
360.m3u8
`
  await page.route('https://quality.example.test/*.m3u8', route => route.fulfill({
    contentType: 'application/vnd.apple.mpegurl',
    body: route.request().url() === masterUrl
      ? master
      : `#EXTM3U
#EXT-X-TARGETDURATION:2
#EXT-X-VERSION:7
#EXT-X-MEDIA-SEQUENCE:0
#EXT-X-PLAYLIST-TYPE:VOD
#EXT-X-MAP:URI="${initUrl}"
${`#EXTINF:2,\n${segmentUrl}\n`.repeat(segments)}#EXT-X-ENDLIST
`
  }))
  const media = await readFile(path.join(repoRoot, 'e2e/fixtures/media/hls-1080.mp4'))
  const segmentStart = media.indexOf('moof') - 4
  for (const [url, body] of [[initUrl, media.subarray(0, segmentStart)], [segmentUrl, media.subarray(segmentStart)]]) {
    await page.route(url, route => route.fulfill({ contentType: 'video/mp4', body }))
  }
  await app.electronApp.evaluate(({ ipcMain }, info) => {
    ipcMain.removeHandler('yt-dlp-get-playback-info')
    ipcMain.handle('yt-dlp-get-playback-info', () => info)
  }, {
    title: 'Example quality test',
    isLive: false,
    liveStatus: 'was_live',
    hlsManifestUrl: masterUrl,
    formats: [],
    duration: 2 * segments,
    storyboardVtt: null,
    captions: [],
    captionTranslations: [],
    externalMetadata: mapExternalPlaybackMetadata({})
  })
}

/**
 * The quality the player of the media plays, and whether it picks it on its own
 * @param {import('@playwright/test').Locator} player
 */
function playedQuality(player) {
  return player.evaluate(element => {
    const shakaPlayer = element.ui.getControls().getPlayer()
    return {
      auto: shakaPlayer.getConfiguration().abr.enabled,
      height: shakaPlayer.getVariantTracks().find(track => track.active)?.height
    }
  })
}

for (const quality of ['1080', '480', 'auto']) {
  test.describe(`external HLS with ${quality} default quality`, () => {
    test.use({ seed: { settings: { defaultQuality: quality } } })

    test('uses the configured default quality for Twitch playback', async ({ app, page }) => {
      await mockTwitchHls(app, page)
      await page.locator(sel.searchInput).fill('https://www.twitch.tv/videos/123456789')
      await page.locator(sel.searchInput).press('Enter')
      const player = page.locator(`${activeTab} .ftVideoPlayer`)
      await expect.poll(() => player.locator('video').evaluate(video => video.readyState)).toBeGreaterThanOrEqual(2)
      await expect.poll(() => playedQuality(player)).toEqual(quality === 'auto'
        ? { auto: true, height: expect.any(Number) }
        : { auto: false, height: quality === '1080' ? 1080 : 360 })
    })
  })
}

test.describe('external HLS that plays on its own with 1080 default quality', () => {
  test.use({ seed: { settings: { defaultQuality: '1080' } } })

  test('picking another quality keeps the position', async ({ app, page }) => {
    await mockTwitchHls(app, page, 3)
    await page.locator(sel.searchInput).fill('https://www.twitch.tv/videos/123456789')
    await page.locator(sel.searchInput).press('Enter')
    const player = page.locator(`${activeTab} .ftVideoPlayer`)
    const video = player.locator('video')
    const buffered = () => video.evaluate(({ buffered }) => Array.from({ length: buffered.length }, (_, index) => [buffered.start(index), buffered.end(index)].map(Math.round)))
    await expect.poll(buffered).toEqual([[0, 6]])
    const position = await video.evaluate(element => {
      element.pause()
      return element.currentTime
    })
    await player.hover()
    await openPlayerOptions(player)
    await player.locator('.shaka-resolution-button').click()
    await player.evaluate(element => {
      window.newQualityAppended = new Promise(resolve => {
        element.ui.getControls().getPlayer().addEventListener('segmentappended', () => resolve(true), { once: true })
      })
    })
    await player.locator('.shaka-resolutions').getByRole('menuitemradio', { name: '360p' }).click()
    await expect.poll(() => playedQuality(player)).toEqual({ auto: false, height: 360 })
    expect(await page.evaluate(() => window.newQualityAppended)).toBe(true)
    // The new quality starts with the segment at the position. Appended after
    // the old quality, it would pull the playback along.
    await expect.poll(buffered).toEqual([[Math.floor(position / 2) * 2, 6]])
    expect(await video.evaluate(element => element.currentTime)).toBeCloseTo(position, 1)
  })

  test('plays media that the app plays on its own in a background tab at its lowest quality until its tab shows', async ({ app, page }) => {
    await mockTwitchHls(app, page)
    // Like a live stream of a channel the user chose, see main/twitchLiveAutoplay.js
    const tab = await page.evaluate(() => window.ftElectron.tabs.create({
      route: '/external-media', query: { url: 'https://www.twitch.tv/videos/123456789', liveAutoplay: '1' }, makeActive: false
    }))
    const player = page.locator(`.tabContent[data-tab-id="${tab.id}"] .ftVideoPlayer`)
    await expect.poll(() => player.locator('video').evaluate(video => video.currentTime > 0)).toBe(true)
    expect(await playedQuality(player)).toEqual({ auto: false, height: 360 })

    await page.locator(`.tab[data-tab-id="${tab.id}"]`).click()
    await expect.poll(() => playedQuality(player)).toEqual({ auto: false, height: 1080 })
    // The page drops the mark, so the quality the player reports is the preferred one
    await expect(page).not.toHaveURL(/liveAutoplay/)
  })
})
