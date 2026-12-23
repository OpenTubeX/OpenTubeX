import { readFile } from 'node:fs/promises'
import path from 'node:path'

import { expect, repoRoot, sel, test } from '../../helpers/app.mjs'
import { activeTab } from '../../helpers/player.mjs'
import { mapExternalPlaybackMetadata } from '../../../src/ytDlpMetadata.js'

/**
 * Plays an HLS stream with Twitch's qualities for Twitch media.
 * @param {import('../../helpers/app.mjs').App} app
 * @param {import('@playwright/test').Page} page
 */
async function mockTwitchHls(app, page) {
  const masterUrl = 'https://quality.example.test/master.m3u8'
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
#EXT-X-MAP:URI="${segmentUrl}"
#EXTINF:2,
${segmentUrl}
#EXT-X-ENDLIST
`
  }))
  await page.route(segmentUrl, async route => route.fulfill({
    contentType: 'video/mp4',
    body: await readFile(path.join(repoRoot, 'e2e/fixtures/media/hls-1080.mp4'))
  }))
  await app.electronApp.evaluate(({ ipcMain }, info) => {
    ipcMain.removeHandler('yt-dlp-get-playback-info')
    ipcMain.handle('yt-dlp-get-playback-info', () => info)
  }, {
    title: 'Example quality test',
    isLive: false,
    liveStatus: 'was_live',
    hlsManifestUrl: masterUrl,
    formats: [],
    duration: 2,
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
