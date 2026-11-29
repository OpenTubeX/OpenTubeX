import { mkdtempSync } from 'node:fs'
import { readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { abortUnmockedRequest, test, expect, goTo } from '../../helpers/app.mjs'

const HOUR = 3_600_000
const now = Date.now()
const CHANNEL_ID = 'UC0000000000000000000000'

// The renderer cannot set the folder, which only the native picker chooses.
const thumbnailFolder = mkdtempSync(path.join(tmpdir(), 'opentubex-e2e-thumbnails-'))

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

test.use({
  seed: {
    settings: {
      fetchSubscriptionsAutomatically: false,
      useRssFeeds: true,
      backendPreference: 'local',
      hideSubscriptionsShorts: true,
      hideSubscriptionsLive: true,
      enableThumbnailSaving: true,
      thumbnailFolderPath: thumbnailFolder,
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
})

test.afterAll(() => rm(thumbnailFolder, { recursive: true, force: true }))

/**
 * @param {import('@playwright/test').Page} page
 * @returns {{ feedRequests: number }}
 */
async function routeRequests(page) {
  const requests = { feedRequests: 0 }
  await page.route(/^https?:\/\//, abortUnmockedRequest)
  await page.route('**/feeds/videos.xml**', route => {
    requests.feedRequests++
    return route.fulfill({ status: 200, contentType: 'application/xml', body: feed })
  })
  // Videos without a maximum resolution thumbnail fall back to the next size.
  await page.route('https://i.ytimg.com/**', (route, request) => request.url().includes('maxresdefault')
    ? route.fulfill({ status: 404, contentType: 'image/jpeg', body: '' })
    : route.fulfill({ status: 200, contentType: 'image/webp', body: 'WEBP' }))
  return requests
}

test('saves the thumbnails of new uploads once and on request, without replacing files', async ({ app, page }) => {
  await routeRequests(page)
  await goTo(page, 'subscriptions')
  await page.getByRole('button', { name: /Refresh Videos/ }).click()
  await expect(page.locator('.ft-list-video', { hasText: 'Fresh video: part 1/2' })).toBeVisible()

  // The extension follows the image that was saved.
  const fileName = 'Channel 0 - Fresh video： part 1／2.webp'
  await expect.poll(() => readdir(thumbnailFolder)).toEqual([fileName])
  expect(await page.evaluate(() => Object.keys(window.$store.getters.getYtDlpDownloads))).toEqual([])

  // After a restart, refreshes find the same upload but do not save it again.
  const { page: relaunchedPage } = await app.relaunch()
  const requests = await routeRequests(relaunchedPage)
  await goTo(relaunchedPage, 'subscriptions')
  await relaunchedPage.getByRole('button', { name: /Refresh Videos/ }).click()
  await expect.poll(() => requests.feedRequests).toBe(1)
  const card = relaunchedPage.locator('.ft-list-video', { hasText: 'Fresh video: part 1/2' })
  await expect(card).toBeVisible()

  await card.locator('.title').click({ button: 'right' })
  await relaunchedPage.getByRole('menuitem', { name: 'Save Thumbnail', exact: true }).click()
  await expect(relaunchedPage.locator('.toast', { hasText: 'Saved thumbnail' })).toBeVisible()
  expect((await readdir(thumbnailFolder)).sort()).toEqual([
    'Channel 0 - Fresh video： part 1／2 (1).webp',
    fileName
  ])
})
