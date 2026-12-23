import { mkdtempSync } from 'node:fs'
import { readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { abortUnmockedRequest, test, expect, goTo } from '../../helpers/app.mjs'
import { IpcChannels } from '../../../src/constants.js'

const HOUR = 3_600_000
const now = Date.now()
const CHANNEL_ID = 'UC0000000000000000000000'

// The renderer cannot set the folder, which only the native picker chooses.
const thumbnailFolder = mkdtempSync(path.join(tmpdir(), 'opentubex-e2e-thumbnails-'))
const closedAppThumbnailFolder = mkdtempSync(path.join(tmpdir(), 'opentubex-e2e-thumbnails-'))

// The cached upload after the new one shows which entries are new.
const feed = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
  <author><name>Channel 0</name></author>
  <entry>
    <yt:videoId>freshvideo0</yt:videoId>
    <title>Fresh video: part 1/2</title>
    <published>${new Date(now - HOUR).toISOString()}</published>
    <media:group>
      <media:statistics views="1000"/>
    </media:group>
  </entry>
  <entry>
    <yt:videoId>cachedvide0</yt:videoId>
    <title>Cached video</title>
    <published>${new Date(now - 3 * HOUR).toISOString()}</published>
    <media:group>
      <media:statistics views="1000"/>
    </media:group>
  </entry>
</feed>`

/**
 * @param {string} folder
 * @param {object} [settings]
 */
function createSeed(folder, settings = {}) {
  return {
    settings: {
      fetchSubscriptionsAutomatically: false,
      useRssFeeds: true,
      backendPreference: 'local',
      hideSubscriptionsShorts: true,
      hideSubscriptionsLive: true,
      enableThumbnailSaving: true,
      thumbnailFolderPath: folder,
      ...settings,
      thumbnailFilenamePattern: '%c - %v',
      // Saves thumbnails without downloading the videos
      ytDlpAutomaticDownloadRules: JSON.stringify({
        [CHANNEL_ID]: { template: 'none', saveThumbnail: true, includeVideos: true, enabledAt: now - 2 * HOUR }
      })
    },
    profiles: [{
      _id: 'allChannels',
      name: 'All Channels',
      bgColor: '#000000',
      textColor: '#FFFFFF',
      subscriptions: [{ id: CHANNEL_ID, name: 'Channel 0', thumbnail: '' }]
    }],
    subscriptionCache: [{
      _id: CHANNEL_ID,
      videos: [{
        videoId: 'cachedvide0',
        title: 'Cached video',
        author: 'Channel 0',
        authorId: CHANNEL_ID,
        published: now - 3 * HOUR,
        viewCount: 1000,
        lengthSeconds: 120,
        liveNow: false,
        isUpcoming: false,
        type: 'video'
      }],
      videosTimestamp: new Date(now - 2 * HOUR).toISOString()
    }]
  }
}

test.use({ seed: createSeed(thumbnailFolder) })

test.afterAll(() => Promise.all([thumbnailFolder, closedAppThumbnailFolder].map(folder => rm(folder, { recursive: true, force: true }))))

/**
 * @param {import('electron').ElectronApplication} electronApp
 * @param {number} width
 * @param {number} height
 */
async function png(electronApp, width, height) {
  return Buffer.from(await electronApp.evaluate(({ nativeImage }, size) => nativeImage
    .createFromBitmap(Buffer.alloc(size.width * size.height * 4, 128), size).toPNG().toString('base64'), { width, height }), 'base64')
}

/**
 * @param {{ electronApp: import('electron').ElectronApplication }} app
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<{ feedRequests: number }>}
 */
async function routeRequests(app, page) {
  const requests = { feedRequests: 0 }
  // YouTube answers a missing resolution with a 120x90 placeholder.
  const placeholder = await png(app.electronApp, 120, 90)
  const thumbnail = await png(app.electronApp, 640, 480)
  await page.route(/^https?:\/\//, abortUnmockedRequest)
  await page.route('**/feeds/videos.xml**', route => {
    requests.feedRequests++
    return route.fulfill({ status: 200, contentType: 'application/xml', body: feed })
  })
  await page.route('https://i.ytimg.com/**', (route, request) => route.fulfill({
    status: 200,
    contentType: 'image/png',
    body: request.url().includes('maxresdefault') ? placeholder : thumbnail
  }))
  return requests
}

test('saves the thumbnails of new uploads once and on request, without replacing files', async ({ app, page }) => {
  await routeRequests(app, page)
  await goTo(page, 'subscriptions')
  await page.getByRole('button', { name: /Refresh Videos/ }).click()
  await expect(page.locator('.ft-list-video', { hasText: 'Fresh video: part 1/2' })).toBeVisible()

  // The next size replaces the placeholder, and the extension follows the image.
  // The record follows the finished file, which exists while it is written.
  await expect.poll(() => page.evaluate(() => window.ftElectron.hasSavedThumbnail('freshvideo0'))).toBe(true)
  const fileName = 'Channel 0 - Fresh video： part 1／2.png'
  expect(await readdir(thumbnailFolder)).toEqual([fileName])
  expect((await readFile(path.join(thumbnailFolder, fileName))).readUInt32BE(16)).toBe(640)
  expect(await page.evaluate(() => Object.keys(window.$store.getters.getYtDlpDownloads))).toEqual([])

  // After a restart, refreshes find the same upload but do not save it again.
  const { page: relaunchedPage } = await app.relaunch()
  const requests = await routeRequests(app, relaunchedPage)
  await goTo(relaunchedPage, 'subscriptions')
  await relaunchedPage.getByRole('button', { name: /Refresh Videos/ }).click()
  await expect.poll(() => requests.feedRequests).toBe(1)
  const card = relaunchedPage.locator('.ft-list-video', { hasText: 'Fresh video: part 1/2' })
  await expect(card).toBeVisible()

  await card.locator('.title').click({ button: 'right' })
  await relaunchedPage.getByRole('menuitem', { name: 'Save Thumbnail', exact: true }).click()
  await expect(relaunchedPage.locator('.toast', { hasText: 'Saved thumbnail' })).toBeVisible()
  expect((await readdir(thumbnailFolder)).sort()).toEqual([
    'Channel 0 - Fresh video： part 1／2 (1).png',
    fileName
  ])
})

test.describe('closed-app refreshes', () => {
  test.use({ seed: createSeed(closedAppThumbnailFolder, { enableClosedAppSubscriptionRefresh: true }) })

  test('save the thumbnails of new uploads like the app, which then skips them', async ({ app, page }) => {
    const placeholder = (await png(app.electronApp, 120, 90)).toString('base64')
    const thumbnail = (await png(app.electronApp, 640, 480)).toString('base64')
    await app.electronApp.evaluate(({ ipcMain, net }, { channel, feed, placeholder, thumbnail }) => {
      const originalFetch = net.fetch
      net.fetch = (url, options) => {
        if (String(url).startsWith('https://www.youtube.com/feeds/videos.xml')) return Promise.resolve(new Response(feed, { status: 200 }))
        if (String(url).startsWith('https://i.ytimg.com/')) {
          const body = Buffer.from(String(url).includes('maxresdefault') ? placeholder : thumbnail, 'base64')
          return Promise.resolve(new Response(body, { status: 200, headers: { 'Content-Type': 'image/png' } }))
        }
        return originalFetch(url, options)
      }
      // Keeps the configuration the app sends, to start the refresh right away.
      const original = ipcMain._invokeHandlers.get(channel)
      ipcMain.removeHandler(channel)
      ipcMain.handle(channel, (event, method, value) => {
        if (method === 'configure') globalThis.closedAppConfiguration = value
        return original(event, method, value)
      })
    }, { channel: IpcChannels.SUBSCRIPTION_BACKGROUND, feed, placeholder, thumbnail })
    // A changed setting sends the configuration again.
    await page.evaluate(() => window.$store.dispatch('updateThumbnailFilenamePattern', '%v [%i]'))
    await expect.poll(() => app.electronApp.evaluate(() => globalThis.closedAppConfiguration?.thumbnails?.pattern)).toBe('%v [%i]')
    const configuration = await app.electronApp.evaluate(() => globalThis.closedAppConfiguration)
    await page.evaluate(value => window.ftElectron.subscriptionAutoRefresh.configureBackground(value), {
      ...configuration,
      intervals: { ...configuration.intervals, videos: 1 }
    })
    await app.electronApp.evaluate(({ BrowserWindow }) => { for (const window of BrowserWindow.getAllWindows()) window.hide() })

    // Only the upload published since thumbnails were turned on, at the next size after the placeholder
    // The record follows the finished file.
    await expect.poll(() => page.evaluate(() => window.ftElectron.hasSavedThumbnail('freshvideo0'))).toBe(true)
    const fileName = 'Fresh video： part 1／2 [freshvideo0].png'
    expect(await readdir(closedAppThumbnailFolder)).toEqual([fileName])
    expect((await readFile(path.join(closedAppThumbnailFolder, fileName))).readUInt32BE(16)).toBe(640)
  })
})
