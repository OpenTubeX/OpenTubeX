import { test, expect, setWindowSize } from '../../helpers/app.mjs'
import { openMockedVideo } from '../../helpers/player.mjs'
import { mockPlayableWatchPage, watchViewHandle } from '../../helpers/watch.mjs'
import { fulfillVisualFixture } from '../../helpers/visual-fixtures.mjs'

test.use({
  trace: 'off',
  seed: { settings: { videoPlaybackEngine: 'built-in', ytDlpPlaybackEngineDefaultMigration: true } }
})

/**
 * Opens the Comments sheet below the player at phone size.
 *
 * @param {{ electronApp: import('@playwright/test').ElectronApplication }} app
 * @param {import('@playwright/test').Page} page
 */
async function openCommentsSheet(app, page) {
  await mockPlayableWatchPage(app, page)
  // Failed thumbnails and avatars retry a few seconds later and lay out again,
  // which can land in a measured settle on slow runners.
  await page.route('https://i.ytimg.com/**', route => fulfillVisualFixture(route, 'video-thumbnail'))
  await page.route('https://yt3.ggpht.com/**', route => fulfillVisualFixture(route, 'avatar'))
  const video = await openMockedVideo(page)
  await setWindowSize(app, page, { width: 480, height: 800 })
  // Expanded sheets stop below the status bar, as on phones.
  await page.evaluate(() => document.documentElement.style.setProperty('--safe-area-inset-top', '28px'))
  const watch = await watchViewHandle(page)
  await watch.evaluate(vm => vm.openPhonePanel('comments'))
  const sheet = page.locator('.dockedSheet[open]')
  await expect(sheet.locator('.comment').first()).toBeVisible()
  const settled = () => sheet.evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished.catch(() => {}))))
  await settled()
  return { video, sheet, settled }
}

test('drags and settles a phone sheet without laying it out on every frame', async ({ app, page }) => {
  const { video, sheet, settled } = await openCommentsSheet(app, page)
  // Playback updates the time display and progress, which lay out on their own.
  await video.evaluate(element => element.pause())

  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  const layoutCount = async () => (await cdp.send('Performance.getMetrics')).metrics
    .find(({ name }) => name === 'LayoutCount').value
  const top = () => sheet.evaluate(element => element.getBoundingClientRect().top)
  const frame = () => sheet.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))

  // Each phase may lay out a few times when it starts or ends, and resize
  // observers can split that work across frames. Laying out on every one of
  // the 20 moves or on every settle frame (about a dozen) would exceed the limit.
  async function drag(x, y, distance) {
    await page.mouse.move(x, y)
    await page.mouse.down()
    let before = await layoutCount()
    for (let step = 1; step <= 20; step++) {
      await page.mouse.move(x, y + distance * step / 20)
    }
    await frame()
    const moved = await layoutCount() - before
    const from = await top()
    before = await layoutCount()
    await page.mouse.up()
    const frames = await sheet.evaluate(element => new Promise(resolve => {
      const samples = []
      const sample = () => {
        const { top, bottom } = element.getBoundingClientRect()
        samples.push({ top, gap: window.innerHeight - bottom })
        if (element.getAnimations().length > 0) requestAnimationFrame(sample)
        else resolve(samples)
      }
      requestAnimationFrame(sample)
    }))
    await settled()
    await frame()
    const settledLayouts = await layoutCount() - before
    expect(moved, 'layouts while dragging').toBeLessThanOrEqual(8)
    expect(settledLayouts, 'layouts while settling').toBeLessThanOrEqual(8)
    // The sheet slides straight to its resting place and keeps reaching the window's bottom edge.
    const to = await top()
    for (const { top, gap } of frames) {
      expect(top).toBeGreaterThanOrEqual(Math.min(from, to) - 1)
      expect(top).toBeLessThanOrEqual(Math.max(from, to) + 1)
      expect(gap).toBeLessThanOrEqual(1)
    }
  }

  const header = await sheet.locator('.mobileSheetHeader').boundingBox()
  const collapsedTop = await top()
  const x = header.x + header.width / 2
  await page.mouse.move(x, header.y + 5)
  await page.mouse.down()
  await page.mouse.move(x, header.y - 95, { steps: 10 })
  // The sheet follows the pointer while it is pulled up.
  await expect.poll(top).toBeCloseTo(collapsedTop - 100, 0)
  await page.mouse.up()
  await settled()
  await expect.poll(top).toBe(28)

  // Pull the expanded sheet down a little, so it returns to the top,
  // then far enough to lower it back below the player.
  await drag(x, 40, 18)
  expect(await top()).toBe(28)
  await drag(x, 40, 200)
  expect(await top()).toBeCloseTo(collapsedTop, 0)
  // Pull it up again, to the top.
  await drag(x, header.y + 5, -200)
  expect(await top()).toBe(28)
})

// Shaka refreshes the shown controls eight times a second while the video
// plays, which moves the seek bar each time.
test('playback refreshes lay out only the seek bar, and nothing behind a sheet at full height', async ({ app, page }) => {
  const { video, sheet, settled } = await openCommentsSheet(app, page)
  // Slow playback moves the seek bar on every refresh without changing the time display.
  const playSlowly = () => video.evaluate(async element => {
    element.currentTime = 5.2
    element.playbackRate = 0.1
    await element.play()
  })
  await playSlowly()
  const controls = page.locator('.shaka-controls-container')
  await video.evaluate(element => element.ui.getControls().showUI())
  await expect(controls).toHaveAttribute('shown', 'true')
  // The controls fade in, which lays out on its own. Wait for animations
  // that end; scroll-driven ones only end at the end of their scroller.
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter(animation => animation.playState === 'running' && animation.timeline === document.timeline &&
      animation.effect?.getComputedTiming().iterations !== Infinity)
    .map(animation => animation.finished.catch(() => {}))))

  const cdp = await page.context().newCDPSession(page)
  const events = []
  cdp.on('Tracing.dataCollected', ({ value }) => events.push(...value))
  // Returns the layouts during eight refreshes.
  async function refreshLayouts() {
    events.length = 0
    await cdp.send('Tracing.start', { categories: 'devtools.timeline', transferMode: 'ReportEvents' })
    await video.evaluate(element => new Promise(resolve => {
      const controls = element.ui.getControls()
      let refreshes = 0
      const refreshed = () => {
        if (++refreshes === 1) console.timeStamp('refreshes start')
        if (refreshes < 9) return
        controls.removeEventListener('timeandseekrangeupdated', refreshed)
        // Let the last refresh render before the end.
        requestAnimationFrame(() => requestAnimationFrame(() => {
          console.timeStamp('refreshes end')
          resolve()
        }))
      }
      controls.addEventListener('timeandseekrangeupdated', refreshed)
    }))
    const complete = new Promise(resolve => cdp.once('Tracing.tracingComplete', resolve))
    await cdp.send('Tracing.end')
    await complete
    const stamp = message => events.find(event => event.name === 'TimeStamp' && event.args?.data?.message === message)
    const start = stamp('refreshes start')
    const end = stamp('refreshes end')
    return events.filter(event => event.name === 'Layout' && event.tid === start.tid && event.ts >= start.ts && event.ts <= end.ts)
  }

  const visible = await refreshLayouts()
  expect(visible.length, 'seek bar layouts while the player shows').toBeGreaterThan(0)
  for (const layout of visible) {
    expect(layout.args.beginData.totalObjects, 'objects in each layout of a refresh').toBeLessThan(20)
  }

  const header = await sheet.locator('.mobileSheetHeader').boundingBox()
  const x = header.x + header.width / 2
  await page.mouse.move(x, header.y + 5)
  await page.mouse.down()
  await page.mouse.move(x, header.y - 195, { steps: 10 })
  await page.mouse.up()
  await settled()
  await expect.poll(() => sheet.evaluate(element => element.getBoundingClientRect().top)).toBe(28)
  // The mouse left the player for the drag, which hid the controls.
  await playSlowly()
  await video.evaluate(element => element.ui.getControls().showUI())
  await expect(controls).toHaveAttribute('shown', 'true')
  expect((await refreshLayouts()).length, 'layouts behind the sheet').toBe(0)
  expect(await video.evaluate(element => element.paused)).toBe(false)
})
