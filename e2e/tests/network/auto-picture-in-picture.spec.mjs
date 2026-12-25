import { sel } from '../../helpers/app.mjs'
import { test, expect } from '../../helpers/innertube.mjs'
import { activeTab, openVideoOrSkip, waitForPlaybackOrSkip, pictureInPictureActive, setFocused } from '../../helpers/player.mjs'

// "Me at the zoo" - the oldest video on YouTube, short and stable.
const VIDEO = { id: 'jNQXAC9IVRw', title: 'Me at the zoo', url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw' }

test.use({ seed: { settings: { autoPictureInPictureTriggers: ['tab', 'minimize', 'blur'] } } })

async function emitFocusedState(app, focused) {
  await app.electronApp.evaluate(({ BrowserWindow }, event) => {
    BrowserWindow.getAllWindows()[0].emit(event)
  }, focused ? 'focus' : 'blur')
}

/**
 * Emits the native window event on the real BrowserWindow, so the main
 * process forwards the minimized state the same way it does in production.
 * Xvfb has no window manager, so `minimize()` itself would never be honoured.
 */
async function setMinimized(app, minimized) {
  await app.electronApp.evaluate(({ BrowserWindow }, event) => {
    BrowserWindow.getAllWindows()[0].emit(event)
  }, minimized ? 'minimize' : 'restore')
}

function openVideo(page) {
  return openVideoOrSkip(test, page, VIDEO)
}

test.describe('automatic Picture-in-Picture', () => {
  test.beforeEach(async ({ app, page, innertube }) => {
    // Auto PiP only applies to a playing video, and recorded fixtures cannot
    // hydrate a watch page or serve media streams.
    test.skip(innertube.replay, 'no recorded fixtures for this video')

    await setFocused(app, page, true)
    await openVideo(page)
    await waitForPlaybackOrSkip(test, page)
    // The blur trigger would fire on its own if the harness window never
    // gained focus, so start from a known focused state.
    await setFocused(app, page, true)
    await expect.poll(() => pictureInPictureActive(page)).toBe(false)
  })

  // Regression (#492, #265): restoring must re-embed the video, and the stale
  // blur delivered while the closing PiP window hands focus back must not
  // immediately reopen it.
  test('a stale blur after restoring does not reopen PiP', async ({ app, page }) => {
    await setMinimized(app, true)
    await expect.poll(() => pictureInPictureActive(page)).toBe(true)

    await setMinimized(app, false)
    await expect.poll(() => pictureInPictureActive(page)).toBe(false)

    await setFocused(app, page, false)
    // Longer than the delay after which the blur trigger is re-checked, so a
    // reopen would have happened by now.
    await page.waitForTimeout(2000)
    expect(await pictureInPictureActive(page)).toBe(false)
  })

  test('losing focus after a real focus still enters PiP', async ({ app, page }) => {
    await setMinimized(app, true)
    await expect.poll(() => pictureInPictureActive(page)).toBe(true)
    await setMinimized(app, false)
    await expect.poll(() => pictureInPictureActive(page)).toBe(false)

    await setFocused(app, page, true)
    await setFocused(app, page, false)
    await expect.poll(() => pictureInPictureActive(page)).toBe(true)

    await setFocused(app, page, true)
    await expect.poll(() => pictureInPictureActive(page)).toBe(false)
  })

  // Regression (#773): Windows can restore native BrowserWindow focus after
  // the covering window is closed without dispatching a renderer focus event.
  test('native focus closes PiP when renderer focus remains stale', async ({ app, page }) => {
    await setFocused(app, page, false)
    await expect.poll(() => pictureInPictureActive(page)).toBe(true)

    // Deliberately keep document.hasFocus() false and only emit the native
    // event that Electron receives when the covering application closes.
    await emitFocusedState(app, true)
    await expect.poll(() => pictureInPictureActive(page)).toBe(false)
  })

  // Regression (#492): blur and minimize fire within the same window
  // transition, and PiP toggling is asynchronous, so the second trigger used
  // to request a toggle that cancelled out the first one.
  test('blur and minimize together open PiP exactly once', async ({ app, page }) => {
    // Deliberately not awaiting the PiP state in between, so the second
    // trigger lands while the PiP request is still in flight.
    await setFocused(app, page, false)
    await setMinimized(app, true)

    await expect.poll(() => pictureInPictureActive(page)).toBe(true)
    await page.waitForTimeout(2000)
    expect(await pictureInPictureActive(page)).toBe(true)

    await setMinimized(app, false)
    await expect.poll(() => pictureInPictureActive(page)).toBe(false)
  })

  test('does not reopen a PiP window that the user closed', async ({ app, page }) => {
    await setMinimized(app, true)
    await expect.poll(() => pictureInPictureActive(page)).toBe(true)

    await page.evaluate(() => document.exitPictureInPicture())
    await expect.poll(() => pictureInPictureActive(page)).toBe(false)

    // Re-evaluating the triggers while the window is still minimized must not
    // undo the manual dismissal.
    await setFocused(app, page, false)
    await setFocused(app, page, true)
    await page.waitForTimeout(2000)
    expect(await pictureInPictureActive(page)).toBe(false)
  })

  test('does not close a PiP window that the user opened', async ({ app, page }) => {
    await page.locator(`${activeTab} video`).evaluate(element => element.requestPictureInPicture())
    await expect.poll(() => pictureInPictureActive(page)).toBe(true)

    await setMinimized(app, true)
    await setMinimized(app, false)
    await page.waitForTimeout(2000)
    expect(await pictureInPictureActive(page)).toBe(true)
  })
})

test.describe('automatic Picture-in-Picture of a video that stops when its tab is left', () => {
  test.use({ seed: { settings: { autoPictureInPictureTriggers: ['tab', 'minimize', 'blur'], keepPlayingOnNavigation: false } } })

  // Regression: play events from an inactive logical tab were rejected even
  // when that tab's video was still presented in the native PiP window (#266).
  test('resumes PiP playback from an inactive tab while minimized', async ({ app, page, innertube }) => {
    test.skip(innertube.replay, 'no recorded fixtures for this video')
    test.slow()

    await setFocused(app, page, true)
    await openVideo(page)
    await waitForPlaybackOrSkip(test, page)
    // Keep targeting the original player after another tab becomes active.
    const video = page.locator('.tabContent').first().locator('video')

    await page.locator(sel.newTabButton).click()
    await expect(page.locator(sel.tabs)).toHaveCount(2)
    await expect.poll(() => video.evaluate(element => document.pictureInPictureElement === element)).toBe(true)

    await setMinimized(app, true)
    await video.evaluate((element) => element.pause())
    await expect.poll(() => video.evaluate((element) => element.paused)).toBe(true)

    await video.evaluate((element) => element.play())
    await expect.poll(() => video.evaluate((element) => element.paused)).toBe(false)
  })
})
