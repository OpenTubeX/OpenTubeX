import { test, expect } from '../../helpers/app.mjs'
import { openMockedVideo, openPlayerOptions } from '../../helpers/player.mjs'
import { mockPlayableWatchPage } from '../../helpers/watch.mjs'
import { mockHls } from '../../helpers/fake-yt-dlp.mjs'

for (const [format, usePlayerMenuGrid] of [['dash', true], ['audio', false]]) {
  test.describe(`${format} quality in ${usePlayerMenuGrid ? 'grid' : 'list'} menus`, () => {
    test.use({
      seed: {
        settings: {
          videoPlaybackEngine: 'yt-dlp',
          ytDlpPlaybackEngineDefaultMigration: true,
          defaultVideoFormat: format,
          defaultQuality: 'auto',
          usePlayerMenuGrid,
          useSponsorBlock: false,
          playNextVideo: false,
          fetchSubscriptionsAutomatically: false,
        }
      }
    })

    test('releases quality choices after track and submenu updates', { tag: '@performance' }, async ({ app, page }) => {
      test.setTimeout(120_000)
      await mockPlayableWatchPage(app, page)
      await mockHls(app, page, undefined, [180, 360])
      const video = await openMockedVideo(page)
      await video.evaluate(element => element.pause())
      const player = page.locator('.ftVideoPlayer')
      await expect(player.locator('.shaka-resolutions .explicit-resolution').first()).toBeAttached()
      await page.evaluate(() => { window.__discardedQualityChoices = [] })
      const session = await page.context().newCDPSession(page)
      for (const scale of [1, 1.25]) {
        await page.evaluate(scale => window.ftElectron.setZoomFactor(scale), scale)
        for (let index = 0; index < 40; index++) {
          await player.evaluate(element => {
            const controls = element.ui.getControls()
            for (const type of ['adaptation', 'trackschanged', 'variantchanged', 'abrstatuschanged', 'submenuopen', 'submenuclose']) {
              for (const button of element.querySelectorAll('.shaka-resolutions button:not(.shaka-back-to-overflow-button)')) {
                window.__discardedQualityChoices.push(new WeakRef(button))
              }
              const target = type.startsWith('submenu') ? controls : controls.getPlayer()
              target.dispatchEvent({ type })
            }
          })
        }
        await session.send('HeapProfiler.collectGarbage')
        const retained = await page.evaluate(() => window.__discardedQualityChoices.filter(ref => ref.deref() && !ref.deref().isConnected).length)
        console.log('Retained discarded quality choices:', { format, usePlayerMenuGrid, scale, retained })
        expect.soft(retained).toBe(0)
      }
      await player.hover()
      await openPlayerOptions(player)
      await player.locator('.shaka-resolution-button').click()
      await player.locator('.shaka-resolutions .explicit-resolution').first().click()
      await expect.poll(() => player.evaluate(element => element.ui.getControls().getPlayer().getConfiguration().abr.enabled)).toBe(false)
      await player.locator('.shaka-resolution-button').click()
      await player.locator('.shaka-resolutions .shaka-enable-abr-button').click()
      await expect.poll(() => player.evaluate(element => element.ui.getControls().getPlayer().getConfiguration().abr.enabled)).toBe(true)
    })
  })
}
