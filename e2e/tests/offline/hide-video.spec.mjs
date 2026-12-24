import { test, expect } from '../../helpers/app.mjs'
import { POST_LIVE_AUDIO_URL, POST_LIVE_VIDEO_URL, routePostLiveMedia } from '../../helpers/media.mjs'
import { activeTab, openMockedVideo, openPlayerOptions } from '../../helpers/player.mjs'
import { mockPlayableWatchPage, watchViewHandle } from '../../helpers/watch.mjs'

test.use({
  seed: {
    settings: {
      videoPlaybackEngine: 'built-in',
      ytDlpPlaybackEngineDefaultMigration: true,
      keyboardShortcuts: JSON.stringify({ VIDEO_PLAYER: { GENERAL: { TOGGLE_HIDE_VIDEO: 'h' } } }),
    }
  }
})

test('hides the video without interrupting playback, and only in its own tab', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  const video = await openMockedVideo(page)
  const player = page.locator(`${activeTab} .ftVideoPlayer`)
  const source = await video.evaluate(element => element.currentSrc)

  // It is off by default, which also leaves its shortcut without effect.
  await player.hover()
  await openPlayerOptions(player)
  const menuToggle = player.locator('.shaka-overflow-menu .hide-video-button')
  await expect(player.locator('.shaka-overflow-menu .loop-button')).toBeVisible()
  await expect(menuToggle).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(player.locator('.shaka-overflow-menu')).toBeHidden()
  await page.locator('body').press('h')
  expect(await page.evaluate(() => window.$store.getters.getTabHideVideo(window.$store.getters.getActiveTabId))).toBe(false)
  await page.evaluate(() => window.$store.dispatch('updateShowHideVideoToggle', true))

  await player.hover()
  await openPlayerOptions(player)
  await expect(menuToggle).toHaveAttribute('aria-checked', 'false')
  await menuToggle.click()
  await expect(menuToggle).toHaveAttribute('aria-checked', 'true')
  await expect(video).toHaveCSS('visibility', 'hidden')

  // The same stream keeps playing, so the audio is not interrupted.
  const hiddenAt = await video.evaluate(element => element.currentTime)
  await expect.poll(() => video.evaluate(element => element.currentTime)).toBeGreaterThan(hiddenAt)
  expect(await video.evaluate(element => [element.currentSrc, element.paused])).toEqual([source, false])

  await page.keyboard.press('Escape')
  await expect(player.locator('.shaka-overflow-menu')).toBeHidden()
  await page.locator('body').press('h')
  await expect(video).toHaveCSS('visibility', 'visible')
  await page.locator('body').press('h')
  await expect(video).toHaveCSS('visibility', 'hidden')

  // Turning the setting off shows the video again.
  await page.evaluate(() => window.$store.dispatch('updateShowHideVideoToggle', false))
  await expect(video).toHaveCSS('visibility', 'visible')
  await page.evaluate(() => window.$store.dispatch('updateShowHideVideoToggle', true))
  await expect(video).toHaveCSS('visibility', 'hidden')

  // On the control bar, the button leaves the menu and still turns it off.
  await video.evaluate(element => element.pause())
  await page.evaluate(() => window.$store.dispatch('updateControlBarButtons', ['hideVideo', 'captions', 'menu', 'fullscreen']))
  const barToggle = player.locator('.shaka-controls-button-panel > .hide-video-button')
  await player.hover()
  await expect(barToggle).toHaveAttribute('aria-pressed', 'true')
  await barToggle.click()
  await expect(barToggle).toHaveAttribute('aria-pressed', 'false')
  await expect(video).toHaveCSS('visibility', 'visible')
  await openPlayerOptions(player)
  await expect(menuToggle).toHaveCount(0)
  await page.keyboard.press('Escape')

  await barToggle.click()
  await expect(video).toHaveCSS('visibility', 'hidden')
  await page.locator('.tabBar .newTabButton').click()
  const otherVideo = await openMockedVideo(page)
  await expect(otherVideo).toHaveCSS('visibility', 'visible')
})

// A video in the background or behind a music track's artwork takes the same path.
test('a hidden video streams its lowest quality without changing the audio or the chosen quality', async ({ app, page }) => {
  const representations = (/** @type {[string, string, string][]} */ list) => list.map(([id, attributes, url]) => `
        <Representation id="${id}" ${attributes}>
          <SegmentList duration="2"><Initialization sourceURL="${url}"/><SegmentURL media="${url}"/></SegmentList>
        </Representation>`).join('')
  const manifestUrl = 'https://hide-video.test/manifest.mpd'
  await mockPlayableWatchPage(app, page)
  await routePostLiveMedia(page)
  let failing = false
  await page.route(manifestUrl, route => failing
    ? route.abort()
    : route.fulfill({
        contentType: 'application/dash+xml',
        headers: { 'access-control-allow-origin': '*' },
        body: `<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT2S" minBufferTime="PT0.1S">
      <Period>
        <AdaptationSet mimeType="video/mp4" codecs="avc1.42c00d">${representations([
    ['high', 'bandwidth="900000" width="1280" height="720"', POST_LIVE_VIDEO_URL],
    ['low', 'bandwidth="90000" width="256" height="144"', POST_LIVE_VIDEO_URL],
  ])}
        </AdaptationSet>
        <AdaptationSet mimeType="audio/mp4" codecs="mp4a.40.2">${representations([
    ['worse', 'bandwidth="48000"', POST_LIVE_AUDIO_URL],
    ['best', 'bandwidth="128000"', POST_LIVE_AUDIO_URL],
  ])}
        </AdaptationSet>
      </Period>
    </MPD>`
      }))
  const element = await openMockedVideo(page)
  await element.evaluate(media => media.pause())
  await page.evaluate(() => window.$store.dispatch('updateShowHideVideoToggle', true))
  const watchView = await watchViewHandle(page)
  await watchView.evaluate((view, url) => {
    view.currentVideoQuality = '720'
    view.manifestMimeType = 'application/dash+xml'
    view.manifestSrc = url
    view.activeFormat = 'dash'
    view.playerLoadGeneration++
  }, manifestUrl)

  const playing = async () => ({
    ...await page.locator(`${activeTab} .ftVideoPlayer`).evaluate(player => {
      const track = (player.ui ?? player.querySelector('video').ui).getControls().getPlayer()
        .getVariantTracks().find(({ active }) => active)
      return { height: track?.height, audio: track?.audioBandwidth }
    }),
    chosen: await watchView.evaluate(view => view.currentVideoQuality),
  })
  const hideVideo = value => page.evaluate(hidden => {
    window.$store.commit('setTabHideVideo', { tabId: window.$store.getters.getActiveTabId, value: hidden })
  }, value)
  await expect.poll(playing).toEqual({ height: 720, audio: 128000, chosen: '720' })
  await hideVideo(true)
  await expect.poll(playing).toEqual({ height: 144, audio: 128000, chosen: '720' })
  await hideVideo(false)
  await expect.poll(playing).toEqual({ height: 720, audio: 128000, chosen: '720' })

  // The lowest quality isn't what a format switch returns to, also when loading the other format fails.
  await hideVideo(true)
  await expect.poll(playing).toEqual({ height: 144, audio: 128000, chosen: '720' })
  failing = true
  const failed = page.waitForEvent('requestfailed', request => request.url() === manifestUrl)
  await watchView.evaluate(view => { view.activeFormat = 'audio' })
  await failed
  await hideVideo(false)
  failing = false
  await watchView.evaluate(view => { view.activeFormat = 'dash' })
  await expect.poll(playing).toEqual({ height: 720, audio: 128000, chosen: '720' })

  // The audio of combined formats gets worse with the video.
  await hideVideo(true)
  await expect.poll(playing).toEqual({ height: 144, audio: 128000, chosen: '720' })
  await watchView.evaluate(view => {
    const [format] = view.legacyFormats
    view.legacyFormats = [360, 144].map(height => ({ ...format, itag: height, height, width: height * 16 / 9, url: `${format.url}&height=${height}` }))
    view.activeFormat = 'legacy'
  })
  await expect.poll(() => element.evaluate(media => new URL(media.currentSrc || 'about:blank').searchParams.get('height'))).toBe('360')
})
