import { readFile } from 'node:fs/promises'
import { expect } from '@playwright/test'
import { waitForBottomSheet } from '../../e2e/helpers/app.mjs'
import { findWatchComponent } from '../../e2e/helpers/player.mjs'

const media = (name, type) => readFile(new URL(`../../e2e/fixtures/media/${name}`, import.meta.url), 'base64')
  .then(data => `data:${type};base64,${data}`)

/**
 * Opens a Watch page whose player needs no other service. The settings last
 * until the app restarts, which the script runner does before every file.
 * @param {import('@playwright/test').Page} page
 * @param {Record<string, unknown>} [settings] more settings by the name of their getter
 */
export function openWatchFixture(page, settings = {}) {
  return page.evaluate(settings => {
    const store = document.querySelector('#app').__vue_app__.config.globalProperties.$store
    const values = {
      VideoPlaybackEngine: 'built-in',
      AutoplayVideos: false,
      UseSponsorBlock: false,
      UseReturnYouTubeDislikes: false,
      ...settings,
    }
    for (const [key, value] of Object.entries(values)) store.commit('set' + key, value)
    location.hash = '#/watch/jNQXAC9IVRw'
  }, settings)
}

/**
 * Leaves the Watch page for the route that was open before. The app restores
 * its tabs after a restart, so the next script would open the video again.
 * @param {import('@playwright/test').Page} page
 * @param {string} route
 */
export function leaveWatchFixture(page, route) {
  return page.evaluate(async route => {
    if (document.fullscreenElement) await document.exitFullscreen()
    document.querySelectorAll('.ftVideoPlayer video').forEach(video => video.pause())
    location.hash = route
  }, route)
}

/** Fields for `replaceWatchVideo` that play the demo video. */
export const demoVideo = async () => ({
  activeFormat: 'legacy',
  legacyFormats: [{
    itag: 0,
    qualityLabel: 'Test',
    mimeType: 'video/webm',
    width: 320,
    height: 180,
    bitrate: 0,
    localFile: true,
    url: await media('demo.webm', 'video/webm'),
  }],
})

/** Fields for `replaceWatchVideo` that play the demo audio with a thumbnail. */
export const demoAudio = async () => ({
  activeFormat: 'audio',
  legacyFormats: [],
  manifestSrc: await media('demo-audio.mp3', 'audio/mpeg'),
  manifestMimeType: 'audio/mpeg',
  thumbnail: await media('video-thumbnail.svg', 'image/svg+xml'),
})

/**
 * Waits for the Watch page to finish its own load, then replaces its video
 * with a local fixture until the fixture is ready. The tests block the page's
 * requests, and on a busy device the page can report that failure after the
 * fixture replaced its video, which removes the player. A Watch page that
 * loaded the real video before the test blocked its requests keeps that
 * video's chapters and popularity graph, which label the seek bar's previews,
 * so the fixture clears them.
 * @param {import('@playwright/test').Page} page
 * @param {Record<string, unknown>} fields Watch page data for the fixture,
 *   such as `legacyFormats` or `manifestSrc`
 * @param {string} [tabId] selects the Watch page when several tabs have one
 * @returns {Promise<import('@playwright/test').JSHandle>} the Watch component
 */
export async function replaceWatchVideo(page, fields, tabId) {
  await expect.poll(async () => {
    const handle = await page.evaluateHandle(findWatchComponent, tabId)
    try {
      return await handle.evaluate(component => !!component && component.proxy.onMountedRun && !component.proxy.isLoading &&
        component.proxy.preparingVideoLoadGeneration === null && component.proxy.isCurrentlyPresented())
    } finally { await handle.dispose() }
  }, { timeout: 60_000 }).toBe(true)
  const watch = await page.evaluateHandle(findWatchComponent, tabId)
  const video = page.locator(tabId === undefined ? '.ftVideoPlayer video' : `.tabContent[data-tab-id="${tabId}"] .ftVideoPlayer video`)
  await expect(async () => {
    await watch.evaluate((component, fields) => {
      const watch = component.proxy
      watch.videoLoadGeneration++
      Object.assign(watch, {
        isLoading: false,
        ytDlpStreamsPending: false,
        errorMessage: null,
        isUpcoming: false,
        isLive: false,
        localFilePlayback: true,
        videoChapters: [],
        videoPopularity: [],
        ...fields,
      })
    }, fields)
    await expect.poll(() => video.evaluate(element => element.readyState), { timeout: 20_000 }).toBe(4)
  }).toPass({ timeout: 120_000 })
  return watch
}

/**
 * Opens the Cast menu, which phones list in the video toolbar's More menu.
 * Choosing an action closes its sheet, so each call opens it again.
 * @param {import('@playwright/test').Page} page
 */
export async function openCastMenu(page) {
  // The sheet of the previous choice can still slide out over the toolbar.
  await expect(page.locator('[data-bottom-sheet]')).toHaveCount(0)
  await page.locator('.videoOptions .moreActions > button').click()
  // The sheet's actions move while it slides in.
  await waitForBottomSheet(page)
  await page.locator('.mobileLinkActions').getByRole('menuitemcheckbox', { name: 'Cast', exact: true }).click()
}
