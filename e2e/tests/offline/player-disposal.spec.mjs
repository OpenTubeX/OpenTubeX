import { test, expect } from '../../helpers/app.mjs'
import { activeTab, findWatchComponent, openMockedVideo, waitForPlayback } from '../../helpers/player.mjs'
import { DASH_DEMO_FIRST_CLUSTER, dashDemoManifest, fulfillDashDemoRange, requestedDashDemoRange } from '../../helpers/media.mjs'
import { mockPlayableWatchPage, watchViewHandle } from '../../helpers/watch.mjs'
import { WATCH_PAGE_SEED } from '../../helpers/watch-page.mjs'

test.use({ seed: { settings: WATCH_PAGE_SEED } })

const MANIFEST_URL = 'https://media.test/controls-setup.mpd'
const SEGMENT_URL = 'https://media.test/controls-setup.webm'

test('Watch cleanup waits for an overlapping player teardown', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await openMockedVideo(page)
  const watch = await page.evaluateHandle(findWatchComponent)
  try {
    const result = await watch.evaluate(async component => {
      const player = component.proxy.$refs.player
      const host = document.querySelector('.ftVideoPlayer')
      const video = host.querySelector('video')
      const ui = host.ui
      const originalDestroy = ui.destroy.bind(ui)
      let releaseDestroy
      let signalDestroyed
      const released = new Promise(resolve => { releaseDestroy = resolve })
      const destroyed = new Promise(resolve => { signalDestroyed = resolve })
      // Hold the return after Shaka releases its proxy's sender, while the
      // component still has a player reference. This is the unmount/save race.
      ui.destroy = async () => {
        await originalDestroy()
        signalDestroyed()
        await released
      }
      const first = player.destroyPlayer()
      await destroyed
      try {
        const second = component.proxy.destroyPlayer(player)
        const pending = Promise.all([first, second])
        releaseDestroy()
        await pending
        return { hostReleased: host.ui === null, videoReleased: video.ui === null }
      } finally {
        releaseDestroy()
        await first
      }
    })
    expect(result).toEqual({ hostReleased: true, videoReleased: true })
  } finally {
    await watch.dispose()
  }
})

test('A player keeps its tab when its controls are reconfigured before they are set up', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page)
  await openMockedVideo(page)
  await page.locator('.tabBar .newTabButton').click()
  const video = await openMockedVideo(page)
  await video.evaluate(element => element.pause())
  const errors = []
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })

  await page.route(MANIFEST_URL, route => route.fulfill({ contentType: 'application/dash+xml', body: dashDemoManifest(SEGMENT_URL) }))
  // Slow media segments keep the remounted DASH player loaded but not yet
  // playing, so it waits to set up its controls
  await page.route(SEGMENT_URL, async route => {
    const range = requestedDashDemoRange(route)
    if (range[0] >= DASH_DEMO_FIRST_CLUSTER) await new Promise(resolve => setTimeout(resolve, 300))
    await fulfillDashDemoRange(route, range).catch(() => {})
  })
  // The first tab's player keeps its control factories registered. Rebuild
  // every player's controls continuously while the new one starts.
  await page.evaluate(() => {
    const store = window.$store
    const initial = store.getters.getVideoVolumeMouseScroll
    const interval = setInterval(() => {
      if (window.stopControlRebuilds) {
        clearInterval(interval)
        store.dispatch('updateVideoVolumeMouseScroll', initial)
        return
      }
      store.dispatch('updateVideoVolumeMouseScroll', !store.getters.getVideoVolumeMouseScroll)
    }, 10)
  })
  const tabId = await page.locator(activeTab).getAttribute('data-tab-id')
  const watch = await watchViewHandle(page, tabId)
  try {
    await watch.evaluate((view, url) => {
      view.manifestMimeType = 'application/dash+xml'
      view.manifestSrc = url
      view.activeFormat = 'dash'
      view.playerLoadGeneration++
    }, MANIFEST_URL)
    await waitForPlayback(page)
  } finally {
    await page.evaluate(() => { window.stopControlRebuilds = true })
    await watch.dispose()
  }

  await expect(page.locator(`${activeTab} .ftVideoPlayer .shaka-controls-container`)).toBeAttached()
  expect(errors.filter(text => text.includes('failed to render'))).toEqual([])
})
