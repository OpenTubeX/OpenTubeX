import { createHash } from 'node:crypto'
import { chmod, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import path from 'node:path'

import { answerNextMessageBox, defaultThemeClass, choosePickerPaths, dropInlineHandlerViolations, expect, expectOverlayScrollRange, goTo, repoRoot, sel, setWindowSize, test } from '../../helpers/app.mjs'
import { activeTab, openMockedVideo, playWhenLoaded, waitForPlayback, openPlayerOptions, revealScrollMiniControls, seekAsViewer } from '../../helpers/player.mjs'
import { mockPlayableWatchPage, watchViewHandle } from '../../helpers/watch.mjs'
import { DEMO_MEDIA_PATH, DEMO_MEDIA_URL, routeDemoMedia } from '../../helpers/media.mjs'
import { expectImagesLoaded, fulfillVisualFixture } from '../../helpers/visual-fixtures.mjs'
import { DBActions, IpcChannels } from '../../../src/constants.js'
import { mapExternalPlaybackMetadata } from '../../../src/ytDlpMetadata.js'
import { commentTranslationResponse, decodeCommentTranslationAction } from '../../helpers/innertube.mjs'
import {
  externalHistoryEntry as savedExternalEntry,
  externalResumePosition as savedExternalPosition,
  saveExternalHistoryEntry,
} from '../../helpers/external-media-history.mjs'

async function prepareTwitchYtDlp(app, page, mediaUrl, live, description = '', chapters = [], duration = 30, metadata = {}) {
  const executable = path.join(app.userDataDir, `twitch-${live ? 'live' : 'replay'}-yt-dlp.sh`)
  const response = JSON.stringify({
    title: live ? 'A Twitch livestream' : 'A Twitch broadcast',
    description,
    chapters,
    webpage_url: mediaUrl,
    live_status: live ? 'is_live' : 'was_live',
    ...(live ? {} : { duration }),
    ...metadata,
    formats: [{
      format_id: 'webm-360',
      url: DEMO_MEDIA_URL,
      protocol: 'https',
      ext: 'webm',
      vcodec: 'vp9',
      acodec: 'opus',
      width: 640,
      height: 360,
      tbr: 200
    }]
  })
  await writeFile(executable, [
    '#!/bin/sh',
    'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
    `printf '%s\\n' '${response}'`
  ].join('\n'))
  await chmod(executable, 0o755)
  await routeDemoMedia(page)
  await choosePickerPaths(app, page, { ytDlpPath: executable })
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateYtDlpSource', 'system')
  })
  if (live) {
    await mockTwitchLiveVod(app, null)
    await mockTwitchAdFreeLivePlaylists(app, [{ playlist: null }])
  }
}

/** Twitch's recording of the ongoing broadcast, null for channels that keep no VODs */
async function mockTwitchLiveVod(app, recording) {
  await app.electronApp.evaluate(({ ipcMain }, recording) => {
    ipcMain.removeHandler('twitch-live-vod')
    ipcMain.handle('twitch-live-vod', () => recording)
  }, recording)
}

/**
 * The ad-free master playlists that Twitch returns, one per request, repeating the last.
 * `playlist` is null when every player's playlists have ads.
 * @param {{ playlist: string | null, delayMs?: number }[]} responses
 */
async function mockTwitchAdFreeLivePlaylists(app, responses) {
  await app.electronApp.evaluate(({ ipcMain }, responses) => {
    let request = 0
    ipcMain.removeHandler('twitch-ad-free-live-playlist')
    ipcMain.handle('twitch-ad-free-live-playlist', async () => {
      const { playlist, delayMs = 0 } = responses[Math.min(request++, responses.length - 1)]
      await new Promise(resolve => setTimeout(resolve, delayMs))
      return playlist
    })
  }, responses)
}

/**
 * Opens a channel's live stream, which the search bar opens as the channel page.
 * @param {import('@playwright/test').Page} page
 * @param {string} url
 */
async function openLiveStream(page, url) {
  await page.evaluate(url => window.ftElectron.tabs.create({ route: '/external-media', query: { url }, makeActive: true }), url)
}

test('unloaded Twitch tabs resolve their title when selected, reloaded, and reopened', async ({ app, page }, testInfo) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const mediaUrl = 'https://www.twitch.tv/videos/123456789'
  await prepareTwitchYtDlp(app, page, mediaUrl, false)
  const tab = await page.evaluate(url => window.ftElectron.tabs.create({
    route: '/external-media', query: { url }, makeActive: false, lazyLoad: true
  }), mediaUrl)
  const tabElement = page.locator(`.tab[data-tab-id="${tab.id}"]`)
  await expect(tabElement).toHaveClass(/unloaded/)
  await tabElement.click()
  await waitForPlayback(page)
  await expect(tabElement.locator('.tabTitleText')).toHaveText('A Twitch broadcast')

  await tabElement.click({ button: 'middle', modifiers: ['Control'] })
  await expect(tabElement).toHaveClass(/unloaded/)
  await expect(page.locator(`.tabContent[data-tab-id="${tab.id}"] .routerView`)).toHaveCount(0)
  await tabElement.click()
  await waitForPlayback(page)
  await expect(tabElement.locator('.tabTitleText')).toHaveText('A Twitch broadcast')

  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  await expect(tabElement.locator('.tabTitleText')).toHaveText('A Twitch broadcast')

  await tabElement.click({ button: 'middle', modifiers: ['Control'] })
  await expect(tabElement).toHaveClass(/unloaded/)
  await tabElement.click({ button: 'middle' })
  await page.keyboard.press('Control+Shift+T')
  await waitForPlayback(page)
  await expect(page.locator(`${sel.activeTab} .tabTitleText`)).toHaveText('A Twitch broadcast')
  const screenshot = testInfo.outputPath('restored-twitch-tab.png')
  await page.locator(sel.activeTab).screenshot({ path: screenshot })
  await testInfo.attach('Restored Twitch tab', { path: screenshot, contentType: 'image/png' })
})

test('restored unloaded Twitch tabs replace their route placeholder after startup', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const mediaUrl = 'https://www.twitch.tv/videos/123456789'
  await prepareTwitchYtDlp(app, page, mediaUrl, false)
  await page.evaluate(() => window.$store.dispatch('updateStartupBehavior', 'restoreTabLoadState'))
  const tab = await page.evaluate(url => window.ftElectron.tabs.create({
    route: '/external-media', query: { url }, makeActive: false, lazyLoad: true
  }), mediaUrl)
  ;({ page } = await app.relaunch())
  await routeDemoMedia(page)
  const tabElement = page.locator(`.tab[data-tab-id="${tab.id}"]`)
  await expect(tabElement).toHaveClass(/unloaded/)
  await tabElement.click()
  await waitForPlayback(page)
  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  await expect(tabElement.locator('.tabTitleText')).toHaveText('A Twitch broadcast')
})

test('external media resumes its last playback position after reopening and restarting', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const mediaUrl = 'https://www.twitch.tv/videos/123456789'
  await prepareTwitchYtDlp(app, page, mediaUrl, false)
  // Leaving unloads the media, so reopening it restores the saved position.
  await page.evaluate(async () => {
    await window.$store.dispatch('updateHideSideBarOnWatchPages', false)
    await window.$store.dispatch('updateKeepPlayingOnNavigation', false)
  })
  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  const video = await waitForPlayback(page)
  await expect.poll(() => savedExternalPosition(page, mediaUrl)).toBeGreaterThan(1)
  await video.evaluate(element => element.pause())
  await video.evaluate(seekAsViewer, 12)
  await goTo(page, 'history')
  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  await waitForPlayback(page)
  await video.evaluate(element => element.pause())
  expect(await video.evaluate(element => element.currentTime)).toBeGreaterThanOrEqual(12)
  await video.evaluate(element => element.pause())
  await video.evaluate(seekAsViewer, 18)
  const { page: restartedPage } = await app.relaunch()
  await routeDemoMedia(restartedPage)
  await restartedPage.locator(sel.searchInput).fill(mediaUrl)
  await restartedPage.locator(sel.searchInput).press('Enter')
  const restartedVideo = await waitForPlayback(restartedPage)
  await restartedVideo.evaluate(element => element.pause())
  expect(await restartedVideo.evaluate(element => element.currentTime)).toBeGreaterThanOrEqual(18)
})

test('external media reuses yt-dlp\'s metadata after restarting and runs yt-dlp again when its streams fail', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const mediaUrl = 'https://www.twitch.tv/videos/123456789'
  const runsFile = path.join(app.userDataDir, 'yt-dlp-runs.txt')
  const executable = path.join(app.userDataDir, 'expiring-yt-dlp.sh')
  // Each run returns stream URLs that expire one second later than the previous run's
  const [before, after] = JSON.stringify({
    title: 'A Twitch broadcast',
    webpage_url: mediaUrl,
    live_status: 'was_live',
    duration: 30,
    formats: [{ format_id: 'webm-360', url: `${DEMO_MEDIA_URL}&expire=EXPIRE`, protocol: 'https', ext: 'webm', vcodec: 'vp9', acodec: 'opus', width: 640, height: 360, tbr: 200 }]
  }).split('EXPIRE')
  await writeFile(executable, [
    '#!/bin/sh',
    'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
    `echo run >> '${runsFile}'`,
    `runs=$(wc -l < '${runsFile}')`,
    `printf '%s\\n' '${before}'"$((4102444800 + runs))"'${after}'`
  ].join('\n'))
  await chmod(executable, 0o755)
  const runs = () => readFile(runsFile, 'utf8').then(text => text.split('\n').filter(Boolean).length, () => 0)
  await routeDemoMedia(page)
  await choosePickerPaths(app, page, { ytDlpPath: executable })
  await page.evaluate(async () => {
    await window.$store.dispatch('updateYtDlpSource', 'system')
    // Leaving unloads the media, so opening it again loads it again
    await window.$store.dispatch('updateHideSideBarOnWatchPages', false)
    await window.$store.dispatch('updateKeepPlayingOnNavigation', false)
  })
  const open = async target => {
    await target.locator(sel.searchInput).fill(mediaUrl)
    await target.locator(sel.searchInput).press('Enter')
    return (await waitForPlayback(target)).evaluate(element => element.currentSrc)
  }

  expect(await open(page)).toContain('expire=4102444801')
  expect(await runs()).toBe(1)
  const cacheId = createHash('sha256').update(mediaUrl).digest('hex')
  await expect.poll(() => readFile(path.join(app.userDataDir, 'yt-dlp-playback-cache', `${cacheId}.json`), 'utf8')
    .then(() => true, () => false)).toBe(true)

  // A restored media tab would load before the media route exists
  await goTo(page, 'history')
  ;({ page } = await app.relaunch())
  await routeDemoMedia(page)
  expect(await open(page)).toContain('expire=4102444801')
  expect(await runs()).toBe(1)

  // Stale stream URLs, like those of a livestream that ended, get replaced
  await goTo(page, 'history')
  await page.route(/expire=4102444801/, route => route.fulfill({ status: 403, headers: { 'Access-Control-Allow-Origin': '*' } }))
  expect(await open(page)).toContain('expire=4102444802')
  expect(await runs()).toBe(2)
})

test('external media opens a description timestamp link in a new tab at its time', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const mediaUrl = 'https://www.twitch.tv/videos/123456789'
  await prepareTwitchYtDlp(app, page, mediaUrl, false, 'Highlights at 0:15 and 0:22')
  await page.evaluate(() => window.$store.dispatch('updateHideSideBarOnWatchPages', false))
  await saveExternalHistoryEntry(page, mediaUrl, { watchProgress: 5 })
  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  const video = await waitForPlayback(page)
  await video.evaluate(element => element.pause())

  await page.locator(`${activeTab} .externalMediaDescription a[data-time="15"]`).click({ button: 'middle' })
  await expect(page.locator(sel.tabs)).toHaveCount(2)
  await page.locator(sel.tabs).nth(1).click()
  // The link wins over the saved position. Background tabs do not autoplay.
  const linkedVideo = page.locator(`${activeTab} video`)
  await expect.poll(() => linkedVideo.evaluate(element => element.readyState).catch(() => 0)).toBeGreaterThanOrEqual(1)
  await linkedVideo.evaluate(element => element.pause())
  await expect.poll(() => linkedVideo.evaluate(element => element.currentTime)).toBeCloseTo(15, 0)
  const tabTimestamp = () => page.evaluate(async () => {
    const state = await window.ftElectron.tabs.getState()
    return state.tabs.find(tab => tab.id === state.activeTabId)?.route.query.timestamp ?? null
  })
  // Until the media is watched, restoring the tab returns to the link instead of the saved position.
  await expect.poll(tabTimestamp).toBe('15')

  // Opening another timestamp of the same media in this tab seeks without reloading.
  await app.electronApp.evaluate(({ BrowserWindow }, { channel, route }) => {
    BrowserWindow.getAllWindows()[0].webContents.send(channel, route)
  }, { channel: IpcChannels.CHANGE_VIEW, route: `/external-media?url=${encodeURIComponent(mediaUrl)}&timestamp=22` })
  await expect.poll(() => linkedVideo.evaluate(element => element.currentTime)).toBeCloseTo(22, 0)
  // Opening timestamp links without watching keeps the saved position.
  expect(await savedExternalPosition(page, mediaUrl)).toBe(5)
  // Once watched, the tab drops the timestamp, so restoring it resumes instead.
  await linkedVideo.evaluate(seekAsViewer, 25)
  await expect.poll(tabTimestamp).toBeNull()
  await expect.poll(() => savedExternalPosition(page, mediaUrl)).toBeCloseTo(25, 0)
})

test('parental control hides external media for adults until it is turned off', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const mediaUrl = 'https://www.twitch.tv/videos/123456789'
  await prepareTwitchYtDlp(app, page, mediaUrl, false, '', [], 30, { age_limit: 18 })
  await page.evaluate(() => window.$store.dispatch('updateShowFamilyFriendlyOnly', true))
  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  const restricted = page.locator(`${activeTab} .externalMediaAgeRestricted`)
  await expect(restricted).toBeVisible()
  await expect(page.locator(`${activeTab} .externalMedia video`)).toHaveCount(0)
  expect(await savedExternalEntry(page, mediaUrl)).toBeFalsy()

  await page.evaluate(() => window.$store.dispatch('updateShowFamilyFriendlyOnly', false))
  await expect(restricted).toHaveCount(0)
  await expect(page.locator(`${activeTab} .externalMedia video`)).toHaveCount(1)
})

// Media that starts over already plays while a test pauses it, for a few seconds on a
// busy machine. A position restored by mistake would be at 8 seconds or later.
const STARTED_OVER_LIMIT = 6

test('external media resets completed playback and clears positions with watch history', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const mediaUrl = 'https://www.twitch.tv/videos/123456789'
  await prepareTwitchYtDlp(app, page, mediaUrl, false)
  // Leaving unloads the media, so reopening it restores the saved position.
  await page.evaluate(async () => {
    await window.$store.dispatch('updateHideSideBarOnWatchPages', false)
    await window.$store.dispatch('updateKeepPlayingOnNavigation', false)
  })
  const open = async () => {
    await page.locator(sel.searchInput).fill(mediaUrl)
    await page.locator(sel.searchInput).press('Enter')
    return waitForPlayback(page)
  }
  let video = await open()
  await video.evaluate(element => element.pause())
  await video.evaluate(seekAsViewer, 12)
  await expect.poll(() => savedExternalPosition(page, mediaUrl)).toBeCloseTo(12, 0)
  await video.evaluate(element => { element.currentTime = element.duration - 0.1; return element.play() })
  await expect.poll(() => video.evaluate(element => element.ended)).toBe(true)
  await expect.poll(() => savedExternalPosition(page, mediaUrl)).toBeNull()
  // Lists such as the RSS feed tab show finished media as watched
  expect((await savedExternalEntry(page, mediaUrl))?.isWatched).toBe(true)
  await goTo(page, 'history')
  video = await open()
  await video.evaluate(element => element.pause())
  expect(await video.evaluate(element => element.currentTime)).toBeLessThan(STARTED_OVER_LIMIT)
  await video.evaluate(seekAsViewer, 12)
  await expect.poll(() => savedExternalPosition(page, mediaUrl)).toBeCloseTo(12, 0)
  await goTo(page, 'history')
  await page.evaluate(() => window.$store.dispatch('removeAllHistory'))
  expect(await savedExternalEntry(page, mediaUrl)).toBeNull()
  video = await open()
  await video.evaluate(element => element.pause())
  expect(await video.evaluate(element => element.currentTime)).toBeLessThan(STARTED_OVER_LIMIT)
})

test('external media joins the watch history, where its menu marks it as watched and removes it', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const mediaUrl = 'https://www.twitch.tv/videos/123456789'
  await prepareTwitchYtDlp(app, page, mediaUrl, false)
  await page.evaluate(() => window.$store.dispatch('updateHideSideBarOnWatchPages', false))
  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  const video = await waitForPlayback(page)
  await video.evaluate(element => element.pause())
  await video.evaluate(seekAsViewer, 12)
  await expect.poll(() => savedExternalPosition(page, mediaUrl)).toBeCloseTo(12, 0)

  await goTo(page, 'history')
  const item = page.locator(`${activeTab} .ft-list-item`, { hasText: 'A Twitch broadcast' })
  await expect(item.locator('.watchedProgressBar')).toBeVisible()
  // The Hidden thumbnail preference shows the placeholder instead of the media's image.
  await page.evaluate(videoId => {
    const entry = window.$store.getters.getHistoryCacheById[videoId]
    return window.$store.dispatch('updateHistory', { ...entry, thumbnail: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7' })
  }, new URL(mediaUrl).href)
  const thumbnail = item.locator('.thumbnailImage:not(.thumbnailPlaceholder)')
  await expect(thumbnail).toHaveCount(1)
  await page.evaluate(() => window.$store.dispatch('updateThumbnailPreference', 'hidden'))
  await expect(thumbnail).toHaveCount(0)
  await expect(item.locator('.thumbnailPlaceholder')).toBeVisible()
  await page.evaluate(() => window.$store.dispatch('updateThumbnailPreference', ''))
  await item.locator('.title').click()
  await expect(page).toHaveURL(/#\/external-media\?url=/)
  await waitForPlayback(page)
  await video.evaluate(element => element.pause())
  expect(await video.evaluate(element => element.currentTime)).toBeGreaterThanOrEqual(12)

  await goTo(page, 'history')
  const menu = page.locator('.contextMenu')
  await item.locator('.title').click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Mark As Watched' }).click()
  await expect(item.locator('.videoWatched')).toBeVisible()
  await item.locator('.title').click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Remove From History' }).click()
  await expect(item).toHaveCount(0)
  expect(await savedExternalEntry(page, mediaUrl)).toBeNull()

  // At a 0% threshold, a seek during a pause that adds the media to the history also marks it watched.
  await page.evaluate(() => window.$store.dispatch('updateWatchedPercentageThreshold', 0))
  // The first tab keeps the media loaded, which joined the history before
  await page.keyboard.press('Control+t')
  await expect(page.locator(sel.tabs).nth(1)).toHaveClass(/active/)
  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  const reopened = await waitForPlayback(page)
  await reopened.evaluate(element => element.pause())
  await reopened.evaluate(seekAsViewer, 12)
  await expect.poll(async () => (await savedExternalEntry(page, mediaUrl))?.isWatched).toBe(true)
})

test('positions saved by earlier versions move into the watch history in watch order', async ({ app, page }) => {
  const mediaUrl = 'https://videos.example.test/episode'
  await page.evaluate(url => {
    localStorage.setItem(`externalMediaPosition:${url}`, JSON.stringify({ seconds: 12, duration: 60, updatedAt: Date.now() - 60000 }))
    return window.$store.dispatch('updateHistory', {
      videoId: 'aaaaaaaaaaa',
      title: 'Newer video',
      author: 'Channel',
      authorId: 'UC-channel',
      lengthSeconds: 60,
      watchProgress: 0,
      isWatched: false,
      timeWatched: Date.now(),
      isLive: false,
      type: 'video',
    })
  }, mediaUrl)
  const { page: restartedPage } = await app.relaunch()
  await expect.poll(() => restartedPage.evaluate(() => window.$store.getters.getHistoryCacheSorted.map(entry => entry.videoId)))
    .toEqual(['aaaaaaaaaaa', mediaUrl])
  expect(await savedExternalPosition(restartedPage, mediaUrl)).toBe(12)
  expect(await restartedPage.evaluate(url => localStorage.getItem(`externalMediaPosition:${url}`), mediaUrl)).toBeNull()
})

test('external media restarts when its extracted duration is shorter than the saved position', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const mediaUrl = 'https://www.twitch.tv/videos/123456789'
  await prepareTwitchYtDlp(app, page, mediaUrl, false)
  // Leaving unloads the media, so reopening it restores the saved position.
  await page.evaluate(async () => {
    await window.$store.dispatch('updateHideSideBarOnWatchPages', false)
    await window.$store.dispatch('updateKeepPlayingOnNavigation', false)
  })
  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  let video = await waitForPlayback(page)
  await video.evaluate(element => element.pause())
  await video.evaluate(seekAsViewer, 18)
  await expect.poll(() => savedExternalPosition(page, mediaUrl)).toBeCloseTo(18, 0)
  await goTo(page, 'history')
  await prepareTwitchYtDlp(app, page, mediaUrl, false, '', [], 8)
  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  video = await waitForPlayback(page)
  await video.evaluate(element => element.pause())
  expect(await video.evaluate(element => element.currentTime)).toBeLessThan(STARTED_OVER_LIMIT)
})

/**
 * Serves a looping video whose separate soundtrack is longer than it.
 * @param {() => Promise<void> | null} waitForAudio delays the soundtrack's media requests
 */
async function prepareCompanionAudioYtDlp(app, page, waitForAudio = () => null) {
  const videoUrl = 'https://clips.example.test/video.mp4'
  const audioUrl = 'https://clips.example.test/audio.m4a'
  const executable = path.join(app.userDataDir, 'external-resume-audio.sh')
  const response = JSON.stringify({
    title: 'Looping video with a longer soundtrack',
    formats: [
      { format_id: 'audio', url: audioUrl, protocol: 'https', ext: 'm4a', vcodec: 'none', acodec: 'mp4a.40.2' },
      { format_id: 'video', url: videoUrl, protocol: 'https', ext: 'mp4', acodec: 'none' },
    ]
  })
  await writeFile(executable, ['#!/bin/sh',
    'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
  `printf '%s\\n' '${response}'`,
  ].join('\n'))
  await chmod(executable, 0o755)
  for (const [url, file, contentType] of [
    [videoUrl, 'post-live-video.mp4.b64', 'video/mp4'],
    [audioUrl, 'post-live-long-audio.m4a.b64', 'audio/mp4'],
  ]) {
    const body = Buffer.from((await readFile(path.join(repoRoot, 'e2e/fixtures/media', file), 'utf8')).replaceAll('\n', ''), 'base64')
    await page.route(`${url}*`, async route => {
      if (url === audioUrl && route.request().resourceType() === 'media') await waitForAudio()
      const range = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range ?? '')
      const start = range ? Number(range[1]) : 0
      const end = range?.[2] ? Math.min(Number(range[2]), body.length - 1) : body.length - 1
      return route.fulfill({
        status: range ? 206 : 200,
        contentType,
        headers: { 'accept-ranges': 'bytes', 'content-length': String(end - start + 1), ...(range ? { 'content-range': `bytes ${start}-${end}/${body.length}` } : {}) },
        body: body.subarray(start, end + 1)
      })
    })
  }
  await choosePickerPaths(app, page, { ytDlpPath: executable })
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateYtDlpSource', 'system')
    await store.dispatch('updateHideSideBarOnWatchPages', false)
  })
}

for (const seekBeforeMetadata of [false, true]) {
  test(seekBeforeMetadata
    ? 'external media preserves seeks made before companion metadata arrives'
    : 'external media resumes and clears the longer companion-audio timeline', async ({ app, page }) => {
    test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
    const mediaUrl = 'https://clips.example.test/clip'
    let releaseAudio
    let audioReady = new Promise(resolve => { releaseAudio = resolve })
    await prepareCompanionAudioYtDlp(app, page, () => seekBeforeMetadata ? audioReady : null)
    // Leaving unloads the media, so reopening it restores the saved position.
    await page.evaluate(() => window.$store.dispatch('updateKeepPlayingOnNavigation', false))
    const open = async () => {
      await page.locator(sel.searchInput).fill(mediaUrl)
      await page.locator(sel.searchInput).press('Enter')
      await waitForPlayback(page)
      await expect.poll(() => audio.evaluate(element => element.currentTime)).toBeGreaterThan(0)
      await video.evaluate(element => element.pause())
    }
    const video = page.locator(`${activeTab} .videoPlayer video`)
    const audio = page.locator(`${activeTab} .externalMediaCompanionAudio`)
    if (seekBeforeMetadata) {
      await saveExternalHistoryEntry(page, mediaUrl, { watchProgress: 3 })
      await page.locator(sel.searchInput).fill(mediaUrl)
      await page.locator(sel.searchInput).press('Enter')
      await expect.poll(() => video.evaluate(element => element.readyState).catch(() => 0)).toBeGreaterThanOrEqual(2)
      expect(await audio.evaluate(element => Number.isFinite(element.duration))).toBe(false)
      // The second seek lands within the playback drift tolerance of the first.
      for (const seconds of [1.2, 0.75]) {
        await video.evaluate(element => element.pause())
        await video.evaluate(seekAsViewer, seconds)
      }
      releaseAudio()
      await expect.poll(() => audio.evaluate(element => Number.isFinite(element.duration))).toBe(true)
      await expect(video).toHaveJSProperty('loop', true)
      await expect.poll(() => audio.evaluate(element => element.currentTime)).toBeCloseTo(0.75, 1)
      await video.evaluate(element => element.play())
      await expect.poll(() => audio.evaluate(element => element.currentTime)).toBeGreaterThan(1)
      await video.evaluate(element => element.pause())
      const position = await audio.evaluate(element => element.currentTime)
      await expect.poll(() => savedExternalPosition(page, mediaUrl)).toBeCloseTo(position, 1)

      // A timestamp for the loaded video waits for the soundtrack's metadata
      // too, since only then is the soundtrack known to supply the timeline.
      const videoDuration = await video.evaluate(element => element.duration)
      const timestamp = Math.floor(videoDuration) + 1
      expect(timestamp).toBeLessThan(await audio.evaluate(element => element.duration))
      audioReady = new Promise(resolve => { releaseAudio = resolve })
      await goTo(page, 'history')
      await page.locator(sel.searchInput).fill(mediaUrl)
      await page.locator(sel.searchInput).press('Enter')
      await expect.poll(() => video.evaluate(element => element.readyState).catch(() => 0)).toBeGreaterThanOrEqual(2)
      await video.evaluate(element => element.pause())
      expect(await audio.evaluate(element => Number.isFinite(element.duration))).toBe(false)
      await app.electronApp.evaluate(({ BrowserWindow }, { channel, route }) => {
        BrowserWindow.getAllWindows()[0].webContents.send(channel, route)
      }, { channel: IpcChannels.CHANGE_VIEW, route: `/external-media?url=${encodeURIComponent(mediaUrl)}&timestamp=${timestamp}` })
      await expect.poll(() => page.evaluate(async () => {
        const state = await window.ftElectron.tabs.getState()
        return state.tabs.find(tab => tab.id === state.activeTabId)?.route.query.timestamp ?? null
      })).toBe(String(timestamp))
      releaseAudio()
      await expect.poll(() => audio.evaluate(element => element.currentTime)).toBeCloseTo(timestamp, 1)
      await expect.poll(() => video.evaluate(element => element.currentTime)).toBeCloseTo(timestamp % videoDuration, 1)
      return
    }
    await open()
    await expect(video).toHaveJSProperty('loop', true)
    const position = await audio.evaluate(element => element.duration / 2)
    // Choosing a position lets the media join the history before it has played for a few seconds.
    await video.evaluate(seekAsViewer, 0)
    await audio.evaluate((element, seconds) => { element.currentTime = seconds }, position)
    await expect.poll(() => audio.evaluate(element => element.seeking)).toBe(false)
    await video.evaluate(element => element.dispatchEvent(new Event('pause')))
    await expect.poll(() => savedExternalPosition(page, mediaUrl)).toBeCloseTo(position, 1)
    await goTo(page, 'history')
    // Check the restored positions before playback moves them: on a slow
    // runner the looping video can wrap before a playing check reads it.
    await page.evaluate(() => window.$store.dispatch('updateAutoplayVideos', false))
    await page.locator(sel.searchInput).fill(mediaUrl)
    await page.locator(sel.searchInput).press('Enter')
    await expect.poll(() => audio.evaluate(element => element.currentTime).catch(() => 0)).toBeCloseTo(position, 1)
    const videoDuration = await video.evaluate(element => element.duration)
    await expect.poll(() => video.evaluate(element => element.currentTime)).toBeCloseTo(position % videoDuration, 1)
    // Reaching the end counts as watching only after the viewer played or chose a position.
    await video.evaluate(seekAsViewer, 0)
    await audio.evaluate(element => { element.currentTime = element.duration - 0.1 })
    await video.evaluate(element => element.play())
    await expect.poll(() => audio.evaluate(element => element.ended)).toBe(true)
    await expect.poll(() => savedExternalPosition(page, mediaUrl)).toBeNull()
    // A timestamp link moves both tracks there once their metadata arrives.
    const timestamp = Math.floor(position)
    await page.evaluate(({ url, timestamp }) => window.ftElectron.tabs.create({
      route: '/external-media', query: { url, timestamp: String(timestamp) }, makeActive: true
    }), { url: mediaUrl, timestamp })
    await expect.poll(() => audio.evaluate(element => element.currentTime).catch(() => 0)).toBeCloseTo(timestamp, 1)
    await expect.poll(() => video.evaluate(element => element.currentTime)).toBeCloseTo(timestamp % videoDuration, 1)
    // A timestamp for the loaded media seeks the soundtrack's timeline in place.
    const inPlace = timestamp + 1
    expect(inPlace).toBeGreaterThan(videoDuration)
    expect(inPlace).toBeLessThan(await audio.evaluate(element => element.duration))
    await app.electronApp.evaluate(({ BrowserWindow }, { channel, route }) => {
      BrowserWindow.getAllWindows()[0].webContents.send(channel, route)
    }, { channel: IpcChannels.CHANGE_VIEW, route: `/external-media?url=${encodeURIComponent(mediaUrl)}&timestamp=${inPlace}` })
    await expect.poll(() => audio.evaluate(element => element.currentTime)).toBeCloseTo(inPlace, 1)
    await expect.poll(() => video.evaluate(element => element.currentTime)).toBeCloseTo(inPlace % videoDuration, 1)
  })
}

test('external media keeps a longer soundtrack\'s position while it plays in the mini player', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const mediaUrl = 'https://clips.example.test/clip'
  await prepareCompanionAudioYtDlp(app, page)
  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  const video = await (await waitForPlayback(page)).elementHandle()
  const audio = await page.locator(`${activeTab} .externalMediaCompanionAudio`).elementHandle()
  await expect.poll(() => video.evaluate(element => element.loop)).toBe(true)
  await video.evaluate(element => element.pause())
  // The soundtrack continues past the end of the looping video.
  const videoDuration = await video.evaluate(element => element.duration)
  // Choosing a position lets the media join the history before it has played for a few seconds.
  await video.evaluate(seekAsViewer, 0)
  await audio.evaluate((element, seconds) => { element.currentTime = seconds }, videoDuration + 0.5)
  await expect.poll(() => audio.evaluate(element => element.seeking)).toBe(false)
  await goTo(page, 'history')
  await expect(page.locator('.ftVideoPlayer')).toHaveClass(/scrollMiniPlayer/)
  await video.evaluate(element => element.play())
  await expect.poll(() => audio.evaluate(element => element.currentTime)).toBeGreaterThan(videoDuration + 1)
  await video.evaluate(element => element.pause())
  await expect.poll(() => savedExternalPosition(page, mediaUrl)).toBeGreaterThan(videoDuration + 1)
})

for (const { label, settings, live, timestamp } of [
  { label: 'history is disabled', settings: { rememberHistory: false }, live: false },
  // A timestamp link only sets where playback starts.
  { label: 'progress saving is disabled', settings: { watchedProgressSavingMode: 'never' }, live: false, timestamp: 15 },
  { label: 'the media is live', settings: {}, live: true },
]) {
  test(`external media does not save or restore positions when ${label}`, async ({ app, page }) => {
    test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
    const mediaUrl = live ? 'https://www.twitch.tv/example' : 'https://www.twitch.tv/videos/123456789'
    await prepareTwitchYtDlp(app, page, mediaUrl, live)
    await saveExternalHistoryEntry(page, mediaUrl, { watchProgress: 12 })
    await page.evaluate(async settings => {
      const store = window.$store
      for (const [key, value] of Object.entries(settings)) {
        await store.dispatch(`update${key[0].toUpperCase()}${key.slice(1)}`, value)
      }
    }, settings)
    if (live) {
      await openLiveStream(page, mediaUrl)
    } else if (timestamp === undefined) {
      await page.locator(sel.searchInput).fill(mediaUrl)
      await page.locator(sel.searchInput).press('Enter')
    } else {
      await page.evaluate(({ url, timestamp }) => window.ftElectron.tabs.create({
        route: '/external-media', query: { url, timestamp: String(timestamp) }, makeActive: true
      }), { url: mediaUrl, timestamp })
    }
    const video = await waitForPlayback(page)
    await video.evaluate(element => element.pause())
    if (timestamp === undefined) expect(await video.evaluate(element => element.currentTime)).toBeLessThan(STARTED_OVER_LIMIT)
    else expect(await video.evaluate(element => element.currentTime)).toBeGreaterThanOrEqual(timestamp)
    await video.evaluate(element => { element.currentTime = 18 })
    await expect.poll(() => video.evaluate(element => element.seeking)).toBe(false)
    expect(await savedExternalPosition(page, mediaUrl)).toBe(12)
  })
}

test('external media in an incognito tab saves no position, even when the tab closes', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const mediaUrl = 'https://www.twitch.tv/videos/123456789'
  await prepareTwitchYtDlp(app, page, mediaUrl, false)
  await page.evaluate(() => window.$store.dispatch('updateWatchedProgressSavingMode', 'auto'))
  await page.evaluate(url => window.ftElectron.tabs.create({ route: '/external-media', query: { url }, makeActive: true, isIncognito: true }), mediaUrl)
  const video = await waitForPlayback(page)
  await video.evaluate(element => { element.currentTime = 12 })
  await expect.poll(() => video.evaluate(element => element.seeking)).toBe(false)
  await page.evaluate(() => window.$store.dispatch('closeActiveTab'))
  await expect(page.locator('.tab .incognitoIcon')).toHaveCount(0)
  // A regular tab saves the same media, so the closed tab's save would have landed before it
  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  const regular = await waitForPlayback(page)
  expect(await regular.evaluate(element => element.currentTime)).toBeLessThan(STARTED_OVER_LIMIT)
})

test('external media keeps a watched mark that is still saving when the length changes', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const mediaUrl = 'https://www.twitch.tv/videos/123456789'
  const storedEntry = () => page.evaluate(async ({ action, videoId }) => {
    // The main process sends each stored record as JSON text.
    const records = (await window.ftElectron.dbHistory(action)).map(record => JSON.parse(record))
    return records.find(record => record.videoId === videoId) ?? null
  }, { action: DBActions.GENERAL.FIND, videoId: new URL(mediaUrl).href })
  await prepareTwitchYtDlp(app, page, mediaUrl, false)
  // Hold the reply to the watched write once it is stored, so the page still shows the media as unwatched.
  await app.electronApp.evaluate(({ ipcMain }, action) => {
    const original = ipcMain._invokeHandlers.get('db-history')
    ipcMain.removeHandler('db-history')
    ipcMain.handle('db-history', async (event, request) => {
      const reply = await original(event, request)
      if (request.action === action && request.data?.[0]?.records?.[0]?.isWatched === true && !globalThis.releaseWatchedMark) {
        await new Promise(resolve => { globalThis.releaseWatchedMark = resolve })
      }
      return reply
    })
  }, 'updateSubscriptionState')
  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  const video = await waitForPlayback(page)
  await video.evaluate(seekAsViewer, 1)
  await expect.poll(async () => (await savedExternalEntry(page, mediaUrl))?.isWatched).toBe(false)
  await video.evaluate(element => { element.currentTime = element.duration - 0.1; return element.play() })
  await expect.poll(() => app.electronApp.evaluate(() => typeof globalThis.releaseWatchedMark)).toBe('function')
  expect((await savedExternalEntry(page, mediaUrl))?.isWatched).toBe(false)
  // Another format changes the length, so the next save writes the whole record.
  await page.evaluate(videoId => {
    const entry = window.$store.getters.getHistoryCacheById[videoId]
    window.$store.commit('upsertToHistoryCache', { ...entry, lengthSeconds: 1 })
  }, new URL(mediaUrl).href)
  // Paused, so that no save during playback follows the mark
  await video.evaluate(element => element.pause())
  // The seek also saves once it completes, which must happen while the mark is pending.
  await video.evaluate(element => new Promise(resolve => {
    element.addEventListener('seeked', () => requestAnimationFrame(resolve), { once: true })
    element.currentTime = 5
  }))
  await video.evaluate(element => element.dispatchEvent(new Event('pause')))
  await app.electronApp.evaluate(() => globalThis.releaseWatchedMark())
  await expect.poll(async () => (await savedExternalEntry(page, mediaUrl))?.isWatched).toBe(true)
  expect((await storedEntry())?.isWatched).toBe(true)
  // The position saved while the mark was pending follows it.
  await expect.poll(async () => (await storedEntry())?.watchProgress).toBeCloseTo(5, 0)
  // Saves after the mark is stored keep it and save the position.
  await video.evaluate(element => { element.currentTime = 8; element.dispatchEvent(new Event('pause')) })
  await expect.poll(async () => (await storedEntry())?.watchProgress).toBeCloseTo(8, 0)
  expect((await storedEntry())?.isWatched).toBe(true)
})

test('external media saves the position of playing media when the app goes to the background', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const mediaUrl = 'https://www.twitch.tv/videos/123456789'
  await prepareTwitchYtDlp(app, page, mediaUrl, false)
  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  const video = await waitForPlayback(page)
  await expect.poll(() => savedExternalPosition(page, mediaUrl)).toBeGreaterThan(1)
  // Stops the saves every 2 seconds during playback, so that only hiding the app saves the position
  await page.evaluate(() => {
    const now = Date.now()
    Date.now = () => now
  })
  const saved = await savedExternalPosition(page, mediaUrl)
  await expect.poll(() => video.evaluate(element => element.currentTime)).toBeGreaterThan(saved + 1)
  const position = await video.evaluate(element => element.currentTime)
  // Android can close a background app without notice, so this is the last chance to save.
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect.poll(() => savedExternalPosition(page, mediaUrl)).toBeGreaterThanOrEqual(position)
  expect(await video.evaluate(element => element.paused)).toBe(false)
})

test('external media saves on pause in semi-auto mode without periodically saving', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const mediaUrl = 'https://www.twitch.tv/videos/123456789'
  await prepareTwitchYtDlp(app, page, mediaUrl, false)
  await page.evaluate(() => window.$store.dispatch('updateWatchedProgressSavingMode', 'semi-auto'))
  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  const video = await waitForPlayback(page)
  // Past the playback after which the media joins the history
  await expect.poll(() => video.evaluate(element => element.currentTime)).toBeGreaterThan(6)
  expect(await savedExternalPosition(page, mediaUrl)).toBeNull()
  await video.evaluate(element => element.pause())
  const pausedTime = await video.evaluate(element => element.currentTime)
  await expect.poll(() => savedExternalPosition(page, mediaUrl)).toBeCloseTo(pausedTime, 1)
})

test('external media playback counts towards watch stats only while they are enabled', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const mediaUrl = 'https://www.twitch.tv/videos/123456789'
  const watchedSeconds = () => page.evaluate(() => Object.values(window.$store.getters.getWatchSecondsByDate)
    .reduce((total, seconds) => total + seconds, 0))
  await prepareTwitchYtDlp(app, page, mediaUrl, false)
  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  const video = await waitForPlayback(page)
  await expect.poll(() => video.evaluate(element => element.currentTime)).toBeGreaterThan(3)
  await video.evaluate(element => element.pause())
  await expect.poll(watchedSeconds).toBeGreaterThan(2)

  const recorded = await watchedSeconds()
  await page.evaluate(() => window.$store.dispatch('updateEnableWatchStats', false))
  const resumedAt = await video.evaluate(element => { element.play(); return element.currentTime })
  await expect.poll(() => video.evaluate(element => element.currentTime)).toBeGreaterThan(resumedAt + 2)
  await video.evaluate(element => element.pause())
  expect(await watchedSeconds()).toBe(recorded)
})

test('external media keeps playing in the mini player while browsing and returning', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const mediaUrl = 'https://www.twitch.tv/videos/123456789'
  await prepareTwitchYtDlp(app, page, mediaUrl, false)
  await page.evaluate(() => window.$store.dispatch('updateHideSideBarOnWatchPages', false))
  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  const video = await (await waitForPlayback(page)).elementHandle()
  const player = page.locator('.ftVideoPlayer')
  await goTo(page, 'history')
  await expect(player).toHaveClass(/scrollMiniPlayer/)
  const time = await video.evaluate(element => element.currentTime)
  await expect.poll(() => video.evaluate(element => element.currentTime)).toBeGreaterThan(time)
  await revealScrollMiniControls(page, player)
  await player.locator('.scrollMiniScrollTop').click()
  await expect(page).toHaveURL(/#\/external-media\?/)
  await expect(player).not.toHaveClass(/scrollMiniPlayer/)
  expect(await page.locator(`${activeTab} video`).evaluate((element, original) => element === original, video)).toBe(true)
})

test.describe('in the TV layout', () => {
  test.use({ seed: { settings: { tvLayout: true } } })

  test('external media plays on the whole screen, where Back shows the controls and then returns to the page', async ({ app, page }) => {
    test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
    const mediaUrl = 'https://www.twitch.tv/videos/123456789'
    await prepareTwitchYtDlp(app, page, mediaUrl, false)
    await goTo(page, 'history')
    // The rail's search opens the search field, which opens links of other sites.
    await page.locator('.tvNavRail').getByRole('button', { name: 'Search', exact: true }).click()
    const searchInput = page.locator('.topNav .searchInput input')
    await searchInput.fill(mediaUrl)
    await searchInput.press('Enter')
    await waitForPlayback(page)
    const player = page.locator(`${activeTab} .ftVideoPlayer`)
    await expect(player).toHaveClass(/\bfullWindow\b/)
    await expect(player).toBeFocused()

    await expect(player).toHaveAttribute('data-shaka-controls-shown', 'false', { timeout: 15_000 })
    await page.keyboard.press('Escape')
    await expect(player).toHaveAttribute('data-shaka-controls-shown', 'true')
    await page.keyboard.press('Escape')
    await expect(page).toHaveURL(/#\/history/)
  })
})

test('external media keeps background pause and completion positions after switching tabs', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const mediaUrl = 'https://www.twitch.tv/videos/123456789'
  await prepareTwitchYtDlp(app, page, mediaUrl, false)
  await page.evaluate(() => window.$store.dispatch('updateWatchedProgressSavingMode', 'semi-auto'))
  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  await waitForPlayback(page)
  const video = page.locator('.videoPlayer video')
  // Past the playback after which the media joins the history
  await expect.poll(() => video.evaluate(element => element.currentTime)).toBeGreaterThan(6)
  await video.evaluate(element => element.requestPictureInPicture())
  await page.locator(sel.newTabButton).click()
  await expect(page.locator(`${activeTab} .externalMedia`)).toHaveCount(0)
  await video.evaluate(element => element.pause())
  const pausedTime = await video.evaluate(element => element.currentTime)
  await expect.poll(() => savedExternalPosition(page, mediaUrl)).toBeCloseTo(pausedTime, 1)
  await video.evaluate(element => { element.currentTime = element.duration - 0.1; return element.play() })
  await expect.poll(() => video.evaluate(element => element.ended)).toBe(true)
  await expect.poll(() => savedExternalPosition(page, mediaUrl)).toBeNull()
})

test('external media does not overwrite saved positions from a never-presented tab', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const mediaUrl = 'https://www.twitch.tv/videos/123456789'
  await prepareTwitchYtDlp(app, page, mediaUrl, false)
  await saveExternalHistoryEntry(page, mediaUrl, { watchProgress: 12 })
  await page.evaluate(url => window.ftElectron.tabs.create({ route: '/external-media', query: { url }, makeActive: false }), mediaUrl)
  const video = page.locator('.videoPlayer video')
  await expect.poll(() => video.evaluate(element => element.readyState)).toBeGreaterThanOrEqual(2)
  await video.evaluate(element => { element.pause(); element.currentTime = 18 })
  await expect.poll(() => video.evaluate(element => element.seeking)).toBe(false)
  expect(await savedExternalPosition(page, mediaUrl)).toBe(12)
})

for (const newerPosition of [18, 0]) {
  test(`external media keeps newer same-URL progress at ${newerPosition} when a stale paused tab closes`, async ({ app, page }) => {
    test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
    const mediaUrl = 'https://www.twitch.tv/videos/123456789'
    await prepareTwitchYtDlp(app, page, mediaUrl, false)
    await page.locator(sel.searchInput).fill(mediaUrl)
    await page.locator(sel.searchInput).press('Enter')
    const olderVideo = await waitForPlayback(page)
    await olderVideo.evaluate(element => element.pause())
    await olderVideo.evaluate(seekAsViewer, 12)
    await expect.poll(() => savedExternalPosition(page, mediaUrl)).toBeCloseTo(12, 0)
    const olderTabId = await page.evaluate(async () => (await window.ftElectron.tabs.getState()).activeTabId)
    await page.locator(sel.newTabButton).click()
    await page.locator(sel.searchInput).fill(mediaUrl)
    await page.locator(sel.searchInput).press('Enter')
    const newerVideo = await waitForPlayback(page)
    await newerVideo.evaluate(element => element.pause())
    await newerVideo.evaluate(seekAsViewer, newerPosition)
    const expected = newerPosition || null
    await expect.poll(() => savedExternalPosition(page, mediaUrl)).toBe(expected)
    await page.evaluate(id => window.ftElectron.tabs.close(id), olderTabId)
    await expect(page.locator('.videoPlayer video')).toHaveCount(1)
    expect(await savedExternalPosition(page, mediaUrl)).toBe(expected)
  })
}

test('external media honors the hide sidebar on watch pages setting', { tag: '@scale' }, async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const mediaUrl = 'https://www.twitch.tv/videos/123456789'
  await prepareTwitchYtDlp(app, page, mediaUrl, false)
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateHideSideBarOnWatchPages', true)
    if (!store.getters.getIsSideNavOpen) store.commit('toggleSideNav')
  })
  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  await expect(page.locator(`${activeTab} .videoPlayer`)).toBeVisible()

  const sideNav = page.locator('.sideNav')
  await expect(sideNav).not.toBeInViewport()
  await page.locator('.menuButton').click()
  await expect(sideNav).toBeInViewport()
  // An open prompt keeps focus out of the backdrop too.
  await page.evaluate(() => window.$store.commit('addOpenPrompt', 'backdrop-test'))
  await expect(page.locator('.sideNavBackdrop')).toHaveAttribute('inert')
  await page.evaluate(() => window.$store.commit('removeOpenPrompt', 'backdrop-test'))
  await expect(page.locator('.sideNavBackdrop')).not.toHaveAttribute('inert')
  await page.locator('.sideNavBackdrop').click()
  await expect(sideNav).not.toBeInViewport()

  await page.evaluate(() => window.$store.dispatch('updateHideSideBarOnWatchPages', false))
  await expect(sideNav).toBeInViewport()
  await expect(sideNav).toHaveClass(/opened/)
  await expect(page.locator('.sideNavBackdrop')).toHaveCount(0)
  await page.evaluate(() => window.$store.dispatch('updateHideSideBarOnWatchPages', true))
  await expect(sideNav).not.toBeInViewport()

  await page.locator('.menuButton').click()
  await goTo(page, 'history')
  await expect(sideNav).toBeInViewport()
  await expect(sideNav).toHaveClass(/opened/)
  await expect(page.locator('.app')).not.toHaveClass(/watchSideNavOverlay/)
})

for (const withChat of [false, true]) {
  test(`external chapters use the watch sidebar${withChat ? ' alongside chat' : ' without chat'}`, { tag: '@scale' }, async ({ app, page, attachScreenshot, uiScale }, testInfo) => {
    test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
    await setWindowSize(app, page, { width: 1800, height: 1000 })
    const mediaUrl = withChat ? 'https://www.twitch.tv/videos/123456789' : 'https://vimeo.com/123456789'
    await prepareTwitchYtDlp(app, page, mediaUrl, false, 'A recording with chapters', [
      { start_time: 0, end_time: 10, title: 'Introduction' },
      { start_time: 10, end_time: 30, title: 'Main segment' }
    ])
    await page.locator(sel.searchInput).fill(mediaUrl)
    await page.locator(sel.searchInput).press('Enter')
    const video = await waitForPlayback(page)
    await video.evaluate(element => element.pause())
    const externalMedia = page.locator(`${activeTab} .externalMedia`)
    const player = externalMedia.locator('.videoPlayer')
    const chaptersButton = player.locator('.shaka-controls-button-panel .ft-chapters-button')
    const panel = externalMedia.locator('.sidebarArea .watchVideoChaptersPanel')
    await player.hover()
    await chaptersButton.click()
    await expect(panel).toBeVisible()
    await expect.poll(async () => {
      const playerBox = await player.boundingBox()
      const panelBox = await panel.boundingBox()
      return panelBox.x >= playerBox.x + playerBox.width - 2 && Math.abs(panelBox.y - playerBox.y) < 2 &&
        panelBox.x + panelBox.width <= await page.evaluate(() => innerWidth)
    }).toBe(true)
    await expect(player.locator('.theatre-button')).toBeVisible()
    if (withChat) {
      const panelBox = await panel.boundingBox()
      const chatBox = await externalMedia.locator('.twitchChat').boundingBox()
      expect(chatBox.y).toBeGreaterThanOrEqual(panelBox.y + panelBox.height)
    }
    if (!withChat && uiScale === 100) {
      await page.evaluate(async () => {
        const store = window.$store
        await store.dispatch('updateBaseTheme', 'system')
      })
      for (const theme of ['dark', 'light']) {
        await page.emulateMedia({ colorScheme: theme })
        await expect(page.locator('body')).toHaveClass(defaultThemeClass(theme))
        // The current chapter is a filled row, so check one that is not current.
        await expect.poll(() => panel.locator('.chapter:not(.current) .chapterSeek').first().evaluate(element =>
          getComputedStyle(element).color === getComputedStyle(document.body).color)).toBe(true)
        const playerBox = await player.boundingBox()
        const panelBox = await panel.boundingBox()
        const screenshotPath = testInfo.outputPath(`external-chapters-${theme}.png`)
        await page.screenshot({
          path: screenshotPath,
          clip: {
            x: playerBox.x,
            y: playerBox.y,
            width: panelBox.x + panelBox.width - playerBox.x,
            height: Math.max(playerBox.height, panelBox.height)
          }
        })
        await testInfo.attach(`External chapters sidebar (${theme})`, { path: screenshotPath, contentType: 'image/png' })
      }
    }
    await attachScreenshot(`External chapters in the sidebar${withChat ? ' with chat' : ''}`)
    await player.hover()
    await player.locator('.theatre-button').click()
    await expect.poll(async () => {
      const playerBox = await player.boundingBox()
      const panelBox = await panel.boundingBox()
      return panelBox.y >= playerBox.y + playerBox.height - 2
    }).toBe(true)
    await player.hover()
    await player.locator('.theatre-button').click()
    // Leaving theatre mode slides the sidebar back up from below the viewport.
    // Clicking a chapter while it moves can scroll the page and miss the button.
    await expect.poll(() => externalMedia.evaluate(element => element.getAnimations({ subtree: true })
      .filter(animation => animation.effect?.target?.matches('.videoPlayer, .infoArea, .sidebarArea')).length)).toBe(0)
    await panel.getByRole('button', { name: /^Main segment/ }).click()
    await expect.poll(() => video.evaluate(element => element.currentTime)).toBeGreaterThanOrEqual(10)
    // A 960 CSS-pixel viewport stacks the chapters below the details.
    await setWindowSize(app, page, { width: Math.round(960 * uiScale / 100), height: 900 })
    await expect.poll(async () => {
      const detailsBox = await externalMedia.locator('.infoArea').boundingBox()
      const panelBox = await panel.boundingBox()
      return panelBox.y >= detailsBox.y + detailsBox.height - 2
    }).toBe(true)
    await panel.getByRole('button', { name: 'Close Chapters' }).click()
    await expect(panel).toHaveCount(0)
    if (!withChat) await expect(externalMedia.locator('.videoLayout')).toHaveClass(/noSidebar/)
  })
}

test('external media captions open a transcript in the sidebar and the full window dock', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  await setWindowSize(app, page, { width: 1800, height: 1000 })
  const mediaUrl = 'https://vimeo.com/123456789'
  const captionUrl = 'https://captions.example.test/en.vtt'
  await page.route(`${captionUrl}*`, route => route.fulfill({
    status: 200,
    contentType: 'text/vtt',
    // The last cue tries to run script through markup in the caption text.
    body: 'WEBVTT\n\n00:00:00.000 --> 00:00:05.000\nFirst caption line\n\n00:00:05.000 --> 00:00:29.000\nSecond caption line\n\n' +
      '00:00:29.000 --> 00:00:30.000\n<img src="https://tracker.example.test/cue.png" onerror="window.transcriptCueScript = true">Last caption line\n'
  }))
  const cueImageRequests = []
  await page.route('https://tracker.example.test/**', route => {
    cueImageRequests.push(route.request().url())
    return route.fulfill({ status: 404 })
  })
  await prepareTwitchYtDlp(app, page, mediaUrl, false, '', [], 30, {
    requested_subtitles: { en: { ext: 'vtt', url: captionUrl } },
    subtitles: { en: [{ ext: 'vtt', url: captionUrl }] }
  })
  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  const video = await waitForPlayback(page)
  await video.evaluate(element => element.pause())
  const externalMedia = page.locator(`${activeTab} .externalMedia`)
  const layout = externalMedia.locator('.videoLayout')
  const actions = externalMedia.locator('.externalMediaDetails .videoOptions')
  const transcript = externalMedia.locator('.sidebarArea .transcriptCard')
  await expect(layout).toHaveClass(/noSidebar/)

  await actions.getByRole('button', { name: 'Show transcript' }).click()
  await expect(transcript).toContainText('Last caption line')
  // Caption markup is parsed inertly, so its image neither loads nor runs its handler.
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 500)))
  expect(await page.evaluate(() => window.transcriptCueScript)).toBeUndefined()
  expect(cueImageRequests).toEqual([])
  await expect(layout).not.toHaveClass(/noSidebar/)
  await transcript.getByText('Second caption line').click()
  await expect.poll(() => video.evaluate(element => element.currentTime)).toBeGreaterThanOrEqual(5)
  await video.evaluate(element => element.pause())
  await actions.getByRole('button', { name: 'Hide transcript' }).click()
  await expect(transcript).toHaveCount(0)
  await expect(layout).toHaveClass(/noSidebar/)

  // Like on the watch page, a phone layout keeps the open transcript in a
  // closed sheet until it is requested.
  await actions.getByRole('button', { name: 'Show transcript' }).click()
  await expect(transcript).toBeVisible()
  await page.setViewportSize({ width: 375, height: 667 })
  const transcriptSheet = page.locator('dialog[open]').filter({ has: page.locator('.transcriptCard') })
  await expect(externalMedia.locator('.transcriptCard')).toBeHidden()
  await expect(transcriptSheet).toHaveCount(0)
  await actions.getByRole('button', { name: 'Show transcript' }).click()
  await expect(transcriptSheet).toContainText('Second caption line')
  await page.keyboard.press('Escape')
  await expect(transcriptSheet).toHaveCount(0)
  await page.setViewportSize({ width: 1800, height: 1000 })
  await expect(transcript).toHaveCount(0)

  // The player offers its transcript action for any media with captions.
  await externalMedia.locator('.videoPlayer .ftVideoPlayer').click({ position: { x: 20, y: 20 } })
  await page.keyboard.press('s')
  await externalMedia.locator('.fullscreenTranscriptToggle').click()
  const dockedTranscript = externalMedia.locator('.fullscreenTranscriptTarget .transcriptCard')
  await expect(dockedTranscript).toContainText('First caption line')
  await dockedTranscript.getByRole('button', { name: 'Close transcript' }).click()
  await expect(externalMedia.locator('.transcriptCard')).toHaveCount(0)
  await expect(actions.getByRole('button', { name: 'Show transcript' })).toHaveAttribute('aria-pressed', 'false')
  // Every parse of the cue reports its handler.
  dropInlineHandlerViolations(app)
})

test('an open phone transcript sheet moves into the full window dock', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const captionUrl = 'https://captions.example.test/en.vtt'
  await page.route(`${captionUrl}*`, route => route.fulfill({
    status: 200,
    contentType: 'text/vtt',
    body: 'WEBVTT\n\n00:00:00.000 --> 00:00:30.000\nDocked caption line\n'
  }))
  const mediaUrl = 'https://vimeo.com/123456789'
  await prepareTwitchYtDlp(app, page, mediaUrl, false, '', [], 30, {
    requested_subtitles: { en: { ext: 'vtt', url: captionUrl } },
    subtitles: { en: [{ ext: 'vtt', url: captionUrl }] }
  })
  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  await (await waitForPlayback(page)).evaluate(element => element.pause())
  // A short landscape window uses the phone sheets and side docks.
  await page.setViewportSize({ width: 960, height: 540 })
  const externalMedia = page.locator(`${activeTab} .externalMedia`)
  await externalMedia.getByRole('button', { name: 'Show transcript' }).click()
  await expect(page.locator('dialog[open] .transcriptCard')).toContainText('Docked caption line')

  // Docking hides the sheet, which must not close the transcript it moves into the dock.
  await externalMedia.locator('.videoPlayer .ftVideoPlayer').evaluate(element => element.dispatchEvent(new KeyboardEvent('keydown', { key: 's', bubbles: true })))
  await externalMedia.locator('.fullscreenTranscriptToggle').evaluate(element => element.click())
  await expect(externalMedia.locator('.fullscreenTranscriptTarget .transcriptCard')).toContainText('Docked caption line')
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  // Escape inside the dock still closes the transcript.
  await externalMedia.locator('.fullscreenTranscriptTarget .transcriptCard').getByRole('button', { name: 'Search transcript' }).press('Escape')
  await expect(externalMedia.locator('.transcriptCard')).toHaveCount(0)
})

test('external media with only TTML captions offers no transcript', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const captionUrl = 'https://captions.example.test/en.ttml'
  await page.route(`${captionUrl}*`, route => route.fulfill({
    status: 200,
    contentType: 'application/ttml+xml',
    body: '<tt xmlns="http://www.w3.org/ns/ttml"><body><div><p begin="00:00:00.000" end="00:00:30.000">Only caption</p></div></body></tt>'
  }))
  const mediaUrl = 'https://vimeo.com/123456789'
  await prepareTwitchYtDlp(app, page, mediaUrl, false, '', [], 30, {
    requested_subtitles: { en: { ext: 'ttml', url: captionUrl } },
    subtitles: { en: [{ ext: 'ttml', url: captionUrl }] }
  })
  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  await (await waitForPlayback(page)).evaluate(element => element.pause())
  const externalMedia = page.locator(`${activeTab} .externalMedia`)
  await expect(externalMedia.locator('.externalMediaDetails')).toBeVisible()
  await expect(externalMedia.getByRole('button', { name: 'Show transcript' })).toHaveCount(0)
  // The transcript reads WebVTT and SRT only, so the player must not offer an empty dock.
  await externalMedia.locator('.videoPlayer .ftVideoPlayer').click({ position: { x: 20, y: 20 } })
  await page.keyboard.press('s')
  await expect(externalMedia.locator('.fullscreenActions')).toBeAttached()
  await expect(externalMedia.locator('.fullscreenTranscriptToggle')).toHaveCount(0)
})

test('external chapters use a phone sheet and keep valid scrolling after resizing', async ({ app, page, attachScreenshot }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const mediaUrl = 'https://vimeo.com/123456789'
  await prepareTwitchYtDlp(app, page, mediaUrl, false, '', Array.from({ length: 30 }, (_, index) => ({
    start_time: index, end_time: index + 1, title: `Chapter ${index + 1}`
  })))
  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  const video = await waitForPlayback(page)
  await video.evaluate(element => element.pause())
  await setWindowSize(app, page, { width: 375, height: 850 })
  const player = page.locator(`${activeTab} .videoPlayer`)
  await player.hover()
  await openPlayerOptions(player)
  await player.locator('.phonePlayerOptions[open] .ft-chapters-button').click()
  const sheet = page.locator('dialog[open]').filter({ has: page.locator('.watchVideoChaptersPanel') })
  await expect(sheet).toBeVisible()
  const scroller = page.locator('.watchVideoChaptersPanel .chaptersWrapper')
  const scrollMaximum = () => scroller.evaluate(element => Math.max(0, element.scrollHeight - element.clientHeight))
  const expectValidScroll = async () => {
    await expect.poll(() => scroller.evaluate(element => {
      const content = element.querySelector('.chaptersContent').getBoundingClientRect()
      const viewport = element.getBoundingClientRect()
      const maximum = Math.max(0, content.bottom - viewport.top + element.scrollTop - element.clientHeight)
      const scrollbar = element.querySelector('.os-scrollbar-vertical')
      const thumb = scrollbar?.querySelector('.os-scrollbar-handle').getBoundingClientRect()
      const track = scrollbar?.querySelector('.os-scrollbar-track').getBoundingClientRect()
      return element.scrollTop <= maximum + 1 && content.bottom >= viewport.bottom - 1 &&
        scrollbar.classList.contains('os-scrollbar-visible') &&
        Math.abs(thumb.height / track.height - element.clientHeight / element.scrollHeight) < 0.02
    })).toBe(true)
  }
  await scroller.evaluate(element => { element.scrollTop = element.scrollHeight })
  await expectValidScroll()
  await attachScreenshot('External chapters phone sheet')
  await setWindowSize(app, page, { width: 850, height: 500 })
  await expectValidScroll()
  const unzoomedMaximum = await scrollMaximum()
  await scroller.evaluate(element => { element.scrollTop = element.scrollHeight })
  await page.evaluate(() => window.ftElectron.setZoomFactor(1.25))
  await expect.poll(scrollMaximum).toBeGreaterThan(unzoomedMaximum)
  await expectValidScroll()
  const zoomedMaximum = await scrollMaximum()
  await scroller.evaluate(element => { element.scrollTop = element.scrollHeight })
  await page.evaluate(() => window.ftElectron.setZoomFactor(1))
  await expect.poll(scrollMaximum).toBeLessThan(zoomedMaximum)
  await expectValidScroll()
  const landscapeMaximum = await scrollMaximum()
  await scroller.evaluate(element => { element.scrollTop = element.scrollHeight })
  await setWindowSize(app, page, { width: 375, height: 850 })
  await expect.poll(scrollMaximum).toBeLessThan(landscapeMaximum)
  await expectValidScroll()
  const phoneMaximum = await scrollMaximum()
  await scroller.evaluate(element => { element.scrollTop = element.scrollHeight })
  await setWindowSize(app, page, { width: 1800, height: 1000 })
  await expect(sheet).toHaveCount(0)
  // Leaving phone mode closes the sheet, as on the YouTube watch page.
  await expect(page.locator('.watchVideoChaptersPanel')).toHaveCount(0)
  await player.hover()
  await player.locator('.shaka-controls-button-panel .ft-chapters-button').click()
  const panel = page.locator(`${activeTab} .sidebarArea .watchVideoChaptersPanel`)
  await expect(panel).toBeVisible()
  await expect.poll(scrollMaximum).not.toBe(phoneMaximum)
  await expectValidScroll()
  await scroller.evaluate(element => { element.scrollTop = element.scrollHeight })
  await setWindowSize(app, page, { width: 375, height: 850 })
  await expect(sheet).toBeVisible()
  await expectValidScroll()
  await sheet.locator('.mobileSheetHeader').getByRole('button', { name: 'Close', exact: true }).click()
  await expect(sheet).toHaveCount(0)
  await expect(page.locator(`${activeTab} .videoLayout`)).toHaveClass(/noSidebar/)

  // Media that keeps playing in the mini player must not leave the sheet
  // over the next page.
  await player.hover()
  await openPlayerOptions(player)
  await player.locator('.phonePlayerOptions[open] .ft-chapters-button').click()
  await expect(sheet).toBeVisible()
  await app.electronApp.evaluate(({ BrowserWindow }, { channel, route }) => {
    BrowserWindow.getAllWindows()[0].webContents.send(channel, route)
  }, { channel: IpcChannels.CHANGE_VIEW, route: '/history' })
  await expect(page).toHaveURL(/#\/history$/)
  await expect(page.locator('.ftVideoPlayer')).toHaveCount(1)
  await expect(sheet).toHaveCount(0)
})

test('external media can stop at the end of its current chapter', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const mediaUrl = 'https://www.twitch.tv/videos/123456789'
  await prepareTwitchYtDlp(app, page, mediaUrl, false, '', [
    { start_time: 0, end_time: 6, title: 'First' },
    { start_time: 6, end_time: 30, title: 'Second' },
  ])
  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  const video = await waitForPlayback(page)
  await video.evaluate(element => element.pause())

  const player = page.locator(`${activeTab} .videoPlayer`)
  await openPlayerOptions(player)
  await player.locator('.sleep-timer-button').click()
  await player.locator('.sleep-timer-menu').getByRole('menuitemradio', { name: 'End of current chapter' }).click()
  await video.evaluate(element => element.play())

  await expect.poll(() => video.evaluate(element => element.paused), { timeout: 10_000 }).toBe(true)
  expect(await video.evaluate(element => element.currentTime)).toBeLessThan(6)
})

test('adds a web URL from Downloads and passes it to yt-dlp', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const executable = path.join(app.userDataDir, 'external-download-yt-dlp.sh')
  const argsFile = path.join(app.userDataDir, 'external-download-args.txt')
  await writeFile(executable, [
    '#!/bin/sh',
    `printf '%s\\n' "$@" > '${argsFile}'`
  ].join('\n'))
  await chmod(executable, 0o755)
  await choosePickerPaths(app, page, { ytDlpPath: executable, ytDlpDownloadFolderPath: app.userDataDir })
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateYtDlpSource', 'system')
    await store.dispatch('updateYtDlpFfmpegSource', 'system')
  })
  await goTo(page, 'downloads')
  await page.getByRole('button', { name: 'Add download' }).click()
  const urlPrompt = page.getByRole('dialog', { name: 'Add download' })
  await expect(urlPrompt).toBeVisible()
  await urlPrompt.getByRole('textbox', { name: 'URL' }).fill('file:///tmp/video.mp4')
  await expect(urlPrompt.getByRole('button', { name: 'Next' })).toBeDisabled()
  await urlPrompt.getByRole('textbox', { name: 'URL' }).fill('https://vimeo.com/123456789')
  await urlPrompt.getByRole('textbox', { name: 'URL' }).press('Enter')
  const options = page.getByRole('dialog', { name: 'https://vimeo.com/123456789' })
  await expect(options).toBeVisible()
  await app.electronApp.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].focus()
  })
  await expect.poll(() => app.electronApp.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].isFocused())).toBe(true)
  await options.getByRole('button', { name: 'Download', exact: true }).focus()
  await options.getByRole('button', { name: 'Download', exact: true }).press('Enter')
  await expect.poll(() => readFile(argsFile, 'utf8').catch(() => '')).toContain('https://vimeo.com/123456789')
  await options.getByRole('button', { name: 'Close', exact: true }).click()
  await page.getByRole('button', { name: 'Add download' }).click()
  await expect(page.getByRole('dialog', { name: 'Add download' }).getByRole('textbox', { name: 'URL' })).toBeEmpty()
})

test('opens the template menu from the Download button on external media pages', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const mediaUrl = 'https://vimeo.com/123456789'
  const executable = path.join(app.userDataDir, 'external-watch-download-yt-dlp.sh')
  const argsFile = path.join(app.userDataDir, 'external-watch-download-args.txt')
  const response = JSON.stringify({
    title: 'External download video',
    webpage_url: mediaUrl,
    duration: 30,
    formats: [{
      format_id: 'webm-360',
      url: DEMO_MEDIA_URL,
      protocol: 'https',
      ext: 'webm',
      vcodec: 'vp9',
      acodec: 'opus',
      width: 640,
      height: 360,
      tbr: 200
    }]
  })
  await writeFile(executable, [
    '#!/bin/sh',
    'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
    'for arg in "$@"; do',
    `  if [ "$arg" = "--ignore-no-formats-error" ]; then printf '%s\\n' '${response}'; exit; fi`,
    'done',
    `printf '%s\\n' "$@" > '${argsFile}'`
  ].join('\n'))
  await chmod(executable, 0o755)
  await routeDemoMedia(page)
  await choosePickerPaths(app, page, { ytDlpPath: executable, ytDlpDownloadFolderPath: app.userDataDir })
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateYtDlpSource', 'system')
    await store.dispatch('updateYtDlpFfmpegSource', 'system')
  })

  await openLiveStream(page, mediaUrl)
  const downloadButton = page.locator(`${activeTab} .videoOptions`).getByRole('button', { name: 'Download', exact: true })
  await expect(downloadButton).toBeVisible()

  await downloadButton.click()
  const menu = page.locator('.contextMenu')
  await expect(menu).toBeVisible()
  await expect(page.locator('.downloadPromptCard')).toHaveCount(0)

  await menu.getByRole('menuitem', { name: 'Customize…', exact: true }).click()
  const prompt = page.locator('.downloadPromptCard')
  await expect(prompt).toBeVisible()
  await prompt.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(prompt).toHaveCount(0)

  await downloadButton.click()
  await expect(menu).toBeVisible()
  await menu.getByRole('menuitemradio', { name: 'Video - 720p', exact: true }).click()
  await expect(prompt).toHaveCount(0)
  await expect.poll(() => readFile(argsFile, 'utf8').catch(() => '')).toContain(mediaUrl)
})

test('offers in-app playback for downloads of YouTube and other sites', async ({ page }) => {
  await page.evaluate(() => {
    const store = window.$store
    for (const [id, title, externalUrl, videoId] of [
      [101, 'YouTube URL download', 'https://www.youtube.com/watch?v=jNQXAC9IVRw', 'jNQXAC9IVRw'],
      [102, 'Other site download', 'https://vimeo.com/123456789', '123456789']
    ]) {
      store.commit('upsertYtDlpDownload', {
        id,
        title,
        mode: 'video',
        status: 'completed',
        destination: '/tmp/example.mp4',
        retryPayload: { externalUrl },
        files: [{ videoId, path: '/tmp/example.mp4', available: true }]
      })
    }
  })
  await goTo(page, 'downloads')
  await expect(page.locator('.downloadRow').filter({ hasText: 'YouTube URL download' }).getByRole('button', { name: 'Play download' })).toBeVisible()
  await expect(page.locator('.downloadRow').filter({ hasText: 'Other site download' }).getByRole('button', { name: 'Play download' })).toBeVisible()
})

for (const thumbnail of ['https://static-cdn.jtvnw.net/cf_vods/thumbnail.svg', null]) {
  test(`external media ${thumbnail ? 'with' : 'without'} a thumbnail replaces the previous video's media session artwork`, async ({ app, page }) => {
    test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
    const mediaSession = () => page.evaluate(() => {
      const metadata = navigator.mediaSession.metadata
      return metadata && { title: metadata.title, artist: metadata.artist, artwork: metadata.artwork.map(image => image.src) }
    })
    await mockPlayableWatchPage(app, page)
    await openMockedVideo(page)
    await expect.poll(mediaSession).toMatchObject({ artwork: [expect.stringContaining('jNQXAC9IVRw')] })

    const mediaUrl = 'https://www.twitch.tv/videos/123456789'
    if (thumbnail) await page.route(thumbnail, route => fulfillVisualFixture(route, 'video-thumbnail'))
    await prepareTwitchYtDlp(app, page, mediaUrl, false, '', [], 30, { artists: ['Example Artist'], thumbnail })
    await page.locator(sel.searchInput).fill(mediaUrl)
    await page.locator(sel.searchInput).press('Enter')
    await waitForPlayback(page)
    // Chromium never clears the MPRIS artwork on Linux, so media without a
    // thumbnail needs the app icon to replace the previous video's thumbnail.
    const artwork = thumbnail ?? (process.platform === 'linux' ? expect.stringMatching(/^data:image\/png;base64,/) : null)
    const externalMediaSession = {
      title: 'A Twitch broadcast',
      artist: 'Example Artist',
      artwork: artwork ? [artwork] : []
    }
    // The external media replaces the YouTube video, whose teardown must not
    // clear the new metadata or media actions.
    await expect(page.locator('.watchVideoInfo')).toHaveCount(0)
    await expect.poll(mediaSession).toEqual(externalMediaSession)
    const video = page.locator(`${activeTab} .videoPlayer video`)
    await expect.poll(() => video.evaluate(element => element.paused)).toBe(false)
    await app.electronApp.evaluate(({ BrowserWindow }, channel) => {
      BrowserWindow.getAllWindows()[0].webContents.send(channel, 'pause')
    }, IpcChannels.TABS_REQUEST_MEDIA_SESSION_ACTION)
    await expect.poll(() => video.evaluate(element => element.paused)).toBe(true)
  })
}

test('external media uses phone sheets for chat and the description', { tag: '@scale' }, async ({ app, page, attachScreenshot }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const mediaUrl = 'https://www.twitch.tv/videos/123456789'
  await prepareTwitchYtDlp(app, page, mediaUrl, false, 'A Twitch broadcast description')
  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  const externalMedia = page.locator(`${activeTab} .externalMedia`)
  await expect(externalMedia.locator('.externalMediaDescription')).toBeVisible()
  await expect(externalMedia.locator('.twitchChat')).toBeVisible()

  // Like on the watch page, phones show a description preview and keep the
  // chat in a sheet until it is opened.
  await page.setViewportSize({ width: 375, height: 667 })
  const preview = externalMedia.locator('.phoneDescriptionPreview')
  await expect(preview).toBeVisible()
  await expect(externalMedia.locator('.twitchChat')).toBeHidden()
  const detailsBox = await externalMedia.locator('.externalMediaDetails').boundingBox()
  const previewBox = await preview.boundingBox()
  expect(previewBox.y - detailsBox.y - detailsBox.height).toBeGreaterThanOrEqual(12)

  // A page too short to scroll keeps the mobile navigation over its last
  // card, so use the keyboard like the watch page's phone description test.
  await expect(preview).toHaveAccessibleName('Description')
  await preview.press('Enter')
  const descriptionSheet = page.locator('dialog[open]').filter({ has: page.locator('.externalMediaDescription') })
  await expect(descriptionSheet).toContainText('A Twitch broadcast description')
  await page.keyboard.press('Escape')
  await expect(descriptionSheet).toHaveCount(0)

  const chatToggle = externalMedia.getByRole('button', { name: 'Show Live Chat Replay' })
  await expect(chatToggle).toHaveAttribute('aria-pressed', 'false')
  await chatToggle.click()
  const chatSheet = page.locator('dialog[open]').filter({ has: page.locator('.twitchChat') })
  await expect(chatSheet).toBeVisible()
  // The sheet's title bar takes the chat header and its close button.
  await expect(chatSheet.locator('.phonePanelHeaderContent .titleContainer')).toContainText('Live Chat Replay')
  await expect(chatSheet.locator('.twitchChat').getByRole('button', { name: 'Close Live Chat Replay' })).toHaveCount(0)
  await attachScreenshot('External chat phone sheet')

  // Chat is read from its bottom, which stays in place while the sheet is
  // dragged up and down instead of moving below the window.
  const chatGap = () => chatSheet.locator('.twitchChat').evaluate(element => window.innerHeight - element.getBoundingClientRect().bottom)
  const settled = () => chatSheet.evaluate(element => Promise.all(element.getAnimations({ subtree: true }).map(animation => animation.finished.catch(() => {}))))
  await settled()
  const restingGap = await chatGap()
  const header = await chatSheet.locator('.mobileSheetHeader').boundingBox()
  const x = header.x + header.width / 2
  await page.mouse.move(x, header.y + 5)
  await page.mouse.down()
  for (const distance of [-120, 40]) {
    await page.mouse.move(x, header.y + 5 + distance, { steps: 8 })
    await expect.poll(async () => Math.abs(await chatGap() - restingGap)).toBeLessThanOrEqual(1)
  }
  await page.mouse.up()
  await settled()
  await page.keyboard.press('Escape')
  await expect(chatSheet).toHaveCount(0)
  await expect(externalMedia.getByRole('button', { name: 'Show Live Chat Replay' })).toHaveAttribute('aria-pressed', 'false')

  // Media that keeps playing in the mini player must not leave its sheet
  // over the next page.
  await chatToggle.click()
  await expect(chatSheet).toBeVisible()
  await app.electronApp.evaluate(({ BrowserWindow }, { channel, route }) => {
    BrowserWindow.getAllWindows()[0].webContents.send(channel, route)
  }, { channel: IpcChannels.CHANGE_VIEW, route: '/history' })
  await expect(page).toHaveURL(/#\/history$/)
  await expect(page.locator('.ftVideoPlayer')).toHaveCount(1)
  await expect(chatSheet).toHaveCount(0)
})

test('Twitch replay uses the watch chat toggle and side panel', async ({ app, page, attachScreenshot }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  await setWindowSize(app, page, { width: 1800, height: 1000 })

  const mediaUrl = 'https://www.twitch.tv/videos/123456789'
  await prepareTwitchYtDlp(app, page, mediaUrl, false)

  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  const externalMedia = page.locator(`${activeTab} .externalMedia`)
  expect(await externalMedia.locator('.videoPlayer video').evaluate(video => video.ui.getConfiguration().overflowMenuButtons)).toContain('playback_rate')
  const toggle = externalMedia.locator('.externalMediaDetails').getByRole('button', { name: 'Close Live Chat Replay' })
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await expect(externalMedia.locator('.twitchChat')).toBeVisible()
  const playerBox = await externalMedia.locator('.videoPlayer').boundingBox()
  const chatBox = await externalMedia.locator('.twitchChat').boundingBox()
  const infoBox = await externalMedia.locator('.externalMediaDetails').boundingBox()
  const viewportWidth = await page.evaluate(() => innerWidth)
  // Align the player with its details card so the gap beside the chat
  // matches the gap at the right edge of the page.
  expect(Math.abs(playerBox.x - infoBox.x)).toBeLessThan(2)
  expect(Math.abs(playerBox.x + playerBox.width - infoBox.x - infoBox.width)).toBeLessThan(2)
  expect(Math.abs(chatBox.x - playerBox.x - playerBox.width - (viewportWidth - chatBox.x - chatBox.width))).toBeLessThan(3)
  expect(chatBox.x).toBeGreaterThan(playerBox.x + playerBox.width - 5)
  expect(Math.abs(chatBox.y - playerBox.y)).toBeLessThan(12)
  // Chat has a fixed reading area independent of the video's aspect ratio.
  // The whole panel should remain in view at both desktop UI scales.
  expect(chatBox.y + chatBox.height).toBeLessThanOrEqual(await page.evaluate(() => innerHeight))
  await page.evaluate(() => window.ftElectron.setZoomFactor(1.25))
  const scaledPlayerBox = await externalMedia.locator('.videoPlayer').boundingBox()
  const scaledChatBox = await externalMedia.locator('.twitchChat').boundingBox()
  const scaledInfoBox = await externalMedia.locator('.externalMediaDetails').boundingBox()
  const scaledViewportWidth = await page.evaluate(() => innerWidth)
  expect(Math.abs(scaledPlayerBox.x - scaledInfoBox.x)).toBeLessThan(2)
  expect(Math.abs(scaledPlayerBox.x + scaledPlayerBox.width - scaledInfoBox.x - scaledInfoBox.width)).toBeLessThan(2)
  expect(Math.abs(scaledChatBox.x - scaledPlayerBox.x - scaledPlayerBox.width - (scaledViewportWidth - scaledChatBox.x - scaledChatBox.width))).toBeLessThan(3)
  expect(scaledChatBox.y + scaledChatBox.height).toBeLessThanOrEqual(await page.evaluate(() => innerHeight))
  await page.evaluate(() => window.ftElectron.setZoomFactor(1))
  await attachScreenshot('Twitch chat normal layout')

  await externalMedia.locator('.videoPlayer').hover()
  await externalMedia.locator('.videoPlayer .theatre-button').click()
  await externalMedia.locator('.videoPlayer').evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished.catch(() => {}))))
  const theatrePlayerBox = await externalMedia.locator('.videoPlayer').boundingBox()
  const theatreChatBox = await externalMedia.locator('.twitchChat').boundingBox()
  expect(theatrePlayerBox.width).toBeGreaterThan(playerBox.width)
  expect(theatreChatBox.y).toBeGreaterThan(theatrePlayerBox.y + theatrePlayerBox.height - 5)
  await attachScreenshot('Twitch chat theatre layout')
  await externalMedia.locator('.videoPlayer .theatre-button').click()
  await externalMedia.locator('.videoPlayer').evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished.catch(() => {}))))

  await toggle.click()
  await expect(externalMedia.locator('.twitchChat')).toHaveCount(0)
  // The player grows into the closed sidebar's space after the panel leaves.
  await expect.poll(async () => {
    const closedPlayerBox = await externalMedia.locator('.videoPlayer').boundingBox()
    return Math.abs(closedPlayerBox.width - theatrePlayerBox.width)
  }).toBeLessThan(2)
  const closedToggle = externalMedia.locator('.externalMediaDetails').getByRole('button', { name: 'Show Live Chat Replay' })
  await expect(closedToggle).toHaveAttribute('aria-pressed', 'false')
  await closedToggle.click()
  await expect(externalMedia.locator('.twitchChat')).toBeVisible()
  await externalMedia.locator('.twitchChat').getByRole('button', { name: 'Close Live Chat Replay' }).click()
  await expect(externalMedia.locator('.twitchChat')).toHaveCount(0)
  await expect(closedToggle).toHaveAttribute('aria-pressed', 'false')

  await closedToggle.click()
  await externalMedia.locator('.videoPlayer .ftVideoPlayer').click({ position: { x: 20, y: 20 } })
  await page.keyboard.press('s')
  const fullscreenChatToggle = externalMedia.locator('.fullscreenLiveChatToggle')
  await fullscreenChatToggle.click()
  await expect(externalMedia.locator('.fullscreenLiveChatTarget .twitchChat')).toBeVisible()
  await externalMedia.locator('.fullscreenLiveChatTarget .twitchChat').getByRole('button', { name: 'Close Live Chat Replay' }).click()
  await expect(externalMedia.locator('.twitchChat')).toHaveCount(0)
  await page.keyboard.press('s')
})

test('returns Twitch replay chat to the sidebar after opening a tab from fullscreen', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const mediaUrl = 'https://www.twitch.tv/videos/123456789'
  await prepareTwitchYtDlp(app, page, mediaUrl, false)

  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  const externalMedia = page.locator(`${activeTab} .externalMedia`)
  const player = externalMedia.locator('.ftVideoPlayer')
  await expect(externalMedia.locator('.sidebarArea .twitchChat')).toBeVisible()

  await player.click({ position: { x: 20, y: 20 } })
  await page.keyboard.press('f')
  await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true)
  await player.locator('.fullscreenLiveChatToggle').click()
  await expect(player.locator('.fullscreenLiveChatTarget .twitchChat')).toBeVisible()

  await page.keyboard.press('Control+t')
  await expect(page.locator('.tabBar .tab')).toHaveCount(2)
  await page.locator('.tabBar .tab').first().click()

  await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(false)
  await expect(player.locator('.fullscreenLiveChatOverlay')).toBeHidden()
  await expect(externalMedia.locator('.sidebarArea .twitchChat')).toBeVisible()

  await page.keyboard.press('f')
  await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true)
  await expect(player.locator('.fullscreenLiveChatTarget .twitchChat')).toBeVisible()
})

test('plays a Twitch VOD when yt-dlp reports subscriber-only access', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')

  const executable = path.join(app.userDataDir, 'twitch-subscriber-yt-dlp.sh')
  await writeFile(executable, '#!/bin/sh\nif [ "$1" = "--version" ]; then echo 2026.09.01; exit; fi\necho "subscriber-only content" >&2\nexit 1\n')
  await chmod(executable, 0o755)
  await choosePickerPaths(app, page, { ytDlpPath: executable })
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateYtDlpSource', 'system')
  })

  const variantUrl = 'https://vod.example.test/720p60/index-dvr.m3u8'
  const initUrl = 'https://vod.example.test/720p60/init.mp4'
  const mutedUrl = 'https://vod.example.test/720p60/segment-muted.mp4'
  const storyboardUrl = 'https://vod.example.test/storyboards/0.jpg'
  const fixture = await readFile(path.join(repoRoot, 'e2e/fixtures/media/hls-1080.mp4'))
  const fragmentStart = fixture.indexOf(Buffer.from('moof')) - 4
  expect(fragmentStart).toBeGreaterThan(0)
  let mutedSegmentRequested = false
  await app.electronApp.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('twitch-sub-only-vod')
    ipcMain.handle('twitch-sub-only-vod', (_event, id) => ({
      playlist: '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5040000,CODECS="avc1.64001f",RESOLUTION=1920x1080,FRAME-RATE=30\nhttps://vod.example.test/720p60/index-dvr.m3u8\n',
      storyboardVtt: 'WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nhttps://vod.example.test/storyboards/0.jpg#xywh=0,0,320,180\n\n',
      video: { title: 'Subscriber archive', lengthSeconds: 2, owner: { login: 'example' } },
      id
    }))
  })
  await page.route(storyboardUrl, route => fulfillVisualFixture(route, 'video-thumbnail'))
  await page.route(variantUrl, route => route.fulfill({
    contentType: 'application/vnd.apple.mpegurl',
    headers: { 'Access-Control-Allow-Origin': '*' },
    body: `#EXTM3U
#EXT-X-TARGETDURATION:2
#EXT-X-VERSION:7
#EXT-X-MEDIA-SEQUENCE:0
#EXT-X-PLAYLIST-TYPE:VOD
#EXT-X-MAP:URI="${initUrl}"
#EXTINF:2,
https://vod.example.test/720p60/segment-unmuted.mp4
#EXT-X-ENDLIST
`
  }))
  await page.route(initUrl, route => route.fulfill({
    contentType: 'video/mp4',
    headers: { 'Access-Control-Allow-Origin': '*' },
    body: fixture.subarray(0, fragmentStart)
  }))
  await page.route(mutedUrl, route => {
    mutedSegmentRequested = true
    return route.fulfill({
      contentType: 'video/mp4',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: fixture.subarray(fragmentStart)
    })
  })
  await page.route('https://vod.example.test/720p60/segment-unmuted.mp4', route => route.fulfill({
    status: 403,
    headers: { 'Access-Control-Allow-Origin': '*' }
  }))

  await page.locator(sel.searchInput).fill('https://www.twitch.tv/videos/123456789')
  await page.locator(sel.searchInput).press('Enter')
  await expect(page.locator(`${activeTab} .externalMediaDetails`)).toContainText('Subscriber archive')
  await expect(page.locator(`${activeTab} .externalMediaDetails`).getByRole('button', { name: 'Download', exact: true })).toHaveCount(0)
  await expect.poll(() => mutedSegmentRequested).toBe(true)
  await expect.poll(async () => {
    const diagnostic = page.locator(`${activeTab} .externalMediaDiagnostic`)
    if (await diagnostic.count()) return await diagnostic.textContent()
    return await page.locator(`${activeTab} .videoPlayer video`).evaluate(video => video.currentTime > 0.2 ? 'playing' : 'pending')
  }, { timeout: 10_000 }).toBe('playing')
  const player = page.locator(`${activeTab} .videoPlayer`)
  await player.locator('video').evaluate(video => video.pause())
  await player.hover()
  await player.locator('.shaka-seek-bar-container').hover({ position: { x: 120, y: 4 } })
  await expect(player.locator('.shaka-player-ui-thumbnail-image-container')).toBeVisible()
  await expectImagesLoaded(player.locator('.shaka-player-ui-thumbnail-image'))
  await expect(player.locator('.shaka-player-ui-thumbnail-image')).toHaveAttribute('src', storyboardUrl)
})

/**
 * Serves a Twitch VOD of 4-second MPEG-TS segments from the media fixtures.
 * Like Twitch's, it has more than one quality, which lets Shaka recover from
 * media errors by itself.
 * @param {string[]} segments the fixture of each segment
 */
async function mockTwitchTsVod(app, page, segments) {
  const masterUrl = 'https://vod.example.test/master.m3u8'
  const master = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=64x36,CODECS="avc1.42c00a,mp4a.40.2"
chunked/index-dvr.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=64x36,CODECS="avc1.42c00a,mp4a.40.2"
360p30/index-dvr.m3u8
`
  const playlist = `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-TARGETDURATION:4
#EXT-X-MEDIA-SEQUENCE:0
#EXT-X-PLAYLIST-TYPE:VOD
${segments.map((name, index) => `${index > 0 ? '#EXT-X-DISCONTINUITY\n' : ''}#EXTINF:4.000,\n${index}.ts`).join('\n')}
#EXT-X-ENDLIST
`
  const fixtures = await Promise.all(segments.map(name => readFile(path.join(repoRoot, `e2e/fixtures/media/${name}.mpegts`))))
  await page.route('https://vod.example.test/**', route => {
    const url = route.request().url()
    const headers = { 'Access-Control-Allow-Origin': '*' }
    if (url.endsWith('.m3u8')) {
      return route.fulfill({ contentType: 'application/vnd.apple.mpegurl', headers, body: url === masterUrl ? master : playlist })
    }
    return route.fulfill({ contentType: 'video/mp2t', headers, body: fixtures[parseInt(url.split('/').pop())] })
  })
  await app.electronApp.evaluate(({ ipcMain }, info) => {
    ipcMain.removeHandler('yt-dlp-get-playback-info')
    // A test can fail the extraction with an error message
    ipcMain.handle('yt-dlp-get-playback-info', () => globalThis.extractionError ? { error: globalThis.extractionError } : info)
  }, {
    title: 'A Twitch broadcast',
    isLive: false,
    liveStatus: 'was_live',
    hlsManifestUrl: masterUrl,
    formats: [],
    duration: segments.length * 4,
    storyboardVtt: null,
    captions: [],
    captionTranslations: [],
    externalMetadata: mapExternalPlaybackMetadata({})
  })
}

test('Twitch VOD plays on past an audio frame that the decoder rejects', async ({ app, page }) => {
  // The corrupt frame is 2 seconds into the second segment
  await mockTwitchTsVod(app, page, ['hls-audio-video', 'hls-corrupt-audio-frame', 'hls-audio-video'])
  await page.locator(sel.searchInput).fill('https://www.twitch.tv/videos/123456789')
  await page.locator(sel.searchInput).press('Enter')
  const video = await waitForPlayback(page)
  await expect.poll(async () => {
    const diagnostic = page.locator(`${activeTab} .externalMediaDiagnostic`)
    if (await diagnostic.count()) return await diagnostic.textContent()
    return await video.evaluate(element => element.ended || (element.currentTime > 7 && !element.paused) ? 'past the frame' : 'pending')
  }, { timeout: 20_000 }).toBe('past the frame')
})

test('external media reports undecodable audio and retries from where it failed', async ({ app, page }) => {
  // Without the history, so that the retry can't resume at a saved position
  await page.evaluate(() => window.$store.dispatch('updateRememberHistory', false))
  // Every audio frame from 4 to 20 seconds is corrupt, more than restarting
  // further and further past the rejected frames skips
  await mockTwitchTsVod(app, page, ['hls-audio-video', 'hls-corrupt-audio', 'hls-corrupt-audio', 'hls-corrupt-audio', 'hls-corrupt-audio', 'hls-audio-video'])
  // Holds back the damage until the seek below, which a slow machine could
  // otherwise only make once the player restarts past it
  let releaseDamage
  const damageHeld = new Promise(resolve => { releaseDamage = resolve })
  await page.route('https://vod.example.test/*/1.ts', async route => {
    await damageHeld
    await route.fallback()
  })
  await page.locator(sel.searchInput).fill('https://www.twitch.tv/videos/123456789')
  await page.locator(sel.searchInput).press('Enter')
  const video = await waitForPlayback(page)
  // Shaka's MediaSource recovery would decode the rejected packets again. A
  // seek into unbuffered media, such as each recovery's own, allows the next
  // recovery right away, so it could retry them forever. Allow it every time,
  // so that the error doesn't depend on that race.
  await video.evaluate(element => element.ui.getControls().getPlayer().configure('streaming.minTimeBetweenRecoveries', 0))
  // A seek consumes the timestamp link, of which there is none
  await video.evaluate(seekAsViewer, 1)
  releaseDamage()
  const error = page.locator(`${activeTab} .externalMediaError`)
  await expect(error).toBeVisible({ timeout: 30_000 })
  // A retry whose extraction fails keeps the position for the next one
  await app.electronApp.evaluate(() => { globalThis.extractionError = 'The network connection was lost' })
  await error.getByRole('button', { name: 'Retry', exact: true }).click()
  await expect(page.locator(`${activeTab} .externalMediaDiagnostic`)).toHaveText('The network connection was lost')
  await app.electronApp.evaluate(() => { globalThis.extractionError = null })
  await error.getByRole('button', { name: 'Retry', exact: true }).click()
  // The last restart was at 19 seconds, which leaves a second of corrupt frames
  const retried = await waitForPlayback(page)
  await expect.poll(() => retried.evaluate(element => element.currentTime > 20.5 && !element.paused), { timeout: 20_000 }).toBe(true)
})

test('external media retries a stream that failed to load from its saved position', async ({ app, page }) => {
  const mediaUrl = 'https://www.twitch.tv/videos/123456789'
  await mockTwitchTsVod(app, page, ['hls-audio-video', 'hls-audio-video', 'hls-audio-video', 'hls-audio-video', 'hls-audio-video'])
  let playlistAvailable = false
  await page.route('https://vod.example.test/*/index-dvr.m3u8', route => playlistAvailable
    ? route.fallback()
    : route.fulfill({ status: 500, headers: { 'Access-Control-Allow-Origin': '*' } }))
  await saveExternalHistoryEntry(page, mediaUrl, { lengthSeconds: 20, watchProgress: 9 })
  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  const error = page.locator(`${activeTab} .externalMediaError`)
  await expect(error).toBeVisible({ timeout: 30_000 })
  // The media element reported 0 before it had a position
  playlistAvailable = true
  await error.getByRole('button', { name: 'Retry', exact: true }).click()
  const video = await waitForPlayback(page)
  expect(await video.evaluate(element => element.currentTime)).toBeGreaterThanOrEqual(9)
})

test('Twitch livestream omits playback speed from player options', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const mediaUrl = 'https://www.twitch.tv/testchannel'
  await prepareTwitchYtDlp(app, page, mediaUrl, true)
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateUseQuickPlaybackSpeedBar', true)
    await store.dispatch('updateDefaultPlayback', 1.5)
  })
  await openLiveStream(page, mediaUrl)

  const player = page.locator(`${activeTab} .videoPlayer`)
  await expect(player.locator('.shaka-overflow-menu-button')).toBeVisible()
  expect(await player.locator('video').evaluate(video => video.ui.getConfiguration().overflowMenuButtons)).not.toContain('playback_rate')
  expect(await player.locator('video').evaluate(video => video.ui.getConfiguration().controlPanelElements)).not.toContain('ft_quick_playback_rate_bar')
  // Shaka temporarily sets the effective rate to zero while buffering.
  await expect.poll(() => player.locator('video').evaluate(video => video.playbackRate)).toBe(1)
})

for (const rememberHistory of [true, false]) {
  test(`Twitch livestream renamed during its first history write ${rememberHistory ? 'saves the new title' : 'saves nothing more once Remember History is off'}`, async ({ app, page }) => {
    test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
    const mediaUrl = 'https://www.twitch.tv/testchannel'
    // yt-dlp puts the stream title into the description
    await prepareTwitchYtDlp(app, page, mediaUrl, true, 'Stream title')
    let releaseRename
    const renameHeld = new Promise(resolve => { releaseRename = resolve })
    await page.route('https://gql.twitch.tv/gql', async route => {
      if (!route.request().postDataJSON().query.includes('viewersCount')) return route.fallback()
      await renameHeld
      return route.fulfill({ json: { data: { user: { stream: { title: 'Renamed stream', viewersCount: 1 } } } } })
    })
    // Holds the first history write until the rename has arrived
    await app.electronApp.evaluate(({ ipcMain }, channel) => {
      const handler = ipcMain._invokeHandlers.get(channel)
      let releaseWrite
      globalThis.e2eHeldHistoryWrite = { arrived: false, release: () => releaseWrite(), titlePatches: 0 }
      const held = new Promise(resolve => { releaseWrite = resolve })
      ipcMain.removeHandler(channel)
      ipcMain.handle(channel, async (event, request) => {
        if (request?.data?.[0]?.metadata?.some(patch => 'title' in patch)) globalThis.e2eHeldHistoryWrite.titlePatches++
        if (request?.data?.[0]?.records?.length && !globalThis.e2eHeldHistoryWrite.arrived) {
          globalThis.e2eHeldHistoryWrite.arrived = true
          await held
        }
        return handler(event, request)
      })
    }, IpcChannels.DB_HISTORY)
    await openLiveStream(page, mediaUrl)
    await expect.poll(() => app.electronApp.evaluate(() => globalThis.e2eHeldHistoryWrite.arrived)).toBe(true)
    if (!rememberHistory) await page.evaluate(() => window.$store.dispatch('updateRememberHistory', false))
    releaseRename()
    await expect(page.locator(`${activeTab} .externalMediaDetails h1`)).toHaveText('Renamed stream')
    await app.electronApp.evaluate(() => globalThis.e2eHeldHistoryWrite.release())

    const savedTitle = () => page.evaluate(id => window.$store.getters.getHistoryCacheById[id]?.title ?? null, new URL(mediaUrl).href)
    if (rememberHistory) {
      await expect.poll(savedTitle).toBe('Renamed stream')
    } else {
      // The held write saves the title from before the setting changed, and nothing follows it.
      await expect.poll(savedTitle).toBe('Stream title')
      // A patch would be sent as soon as the saved entry reaches the cache.
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      expect(await app.electronApp.evaluate(() => globalThis.e2eHeldHistoryWrite.titlePatches)).toBe(0)
    }
  })
}

test('Twitch livestream seeks back through the recording of its broadcast and returns to live', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const fixture = await readFile(path.join(repoRoot, 'e2e/fixtures/media/hls-1080.mp4'))
  const fragmentStart = fixture.indexOf(Buffer.from('moof')) - 4
  expect(fragmentStart).toBeGreaterThan(0)
  const masterUrl = 'https://live.example.test/master.m3u8'
  const liveUrl = 'https://live.example.test/1080.m3u8'
  const executable = path.join(app.userDataDir, 'twitch-live-rewind-yt-dlp.sh')
  const response = JSON.stringify({
    title: 'A Twitch livestream',
    webpage_url: 'https://www.twitch.tv/testchannel',
    live_status: 'is_live',
    manifest_url: masterUrl,
    formats: [{ format_id: '1080p', url: liveUrl, manifest_url: masterUrl, protocol: 'm3u8_native', ext: 'mp4', vcodec: 'avc1.64001f', acodec: 'none', width: 1920, height: 1080 }]
  })
  await writeFile(executable, [
    '#!/bin/sh',
    'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
    `printf '%s\\n' '${response}'`
  ].join('\n'))
  await chmod(executable, 0o755)
  await choosePickerPaths(app, page, { ytDlpPath: executable })
  await page.evaluate(() => window.$store.dispatch('updateYtDlpSource', 'system'))

  // The live playlist only lists the last few segments, the recording every
  // segment since the broadcast started a minute before
  const liveStart = Date.now() - 20_000
  const startedAt = liveStart - 60_000
  const recordingUrl = 'https://vod.example.test/chunked/index-dvr.m3u8'
  await mockTwitchLiveVod(app, {
    playlist: `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=8534000,CODECS="avc1.64001f",RESOLUTION=1920x1080\n${recordingUrl}\n`,
    startedAt
  })
  await mockTwitchAdFreeLivePlaylists(app, [{ playlist: null }])
  const playlist = (body) => route => route.fulfill({
    contentType: 'application/vnd.apple.mpegurl',
    headers: { 'Access-Control-Allow-Origin': '*' },
    body: typeof body === 'function' ? body() : body
  })
  await page.route(masterUrl, playlist(`#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=6000000,CODECS="avc1.64001f",RESOLUTION=1920x1080\n${liveUrl}\n`))
  await page.route(liveUrl, playlist(() => {
    const last = Math.floor((Date.now() - liveStart) / 2000) - 1
    const sequence = Array.from({ length: 4 }, (_, index) => last - 3 + index)
    return `#EXTM3U
#EXT-X-VERSION:6
#EXT-X-TARGETDURATION:2
#EXT-X-MEDIA-SEQUENCE:${sequence[0]}
#EXT-X-MAP:URI="https://live.example.test/init.mp4"
${sequence.map(index => `#EXT-X-PROGRAM-DATE-TIME:${new Date(liveStart + index * 2000).toISOString()}\n#EXTINF:2.000,\nhttps://live.example.test/${index}.mp4`).join('\n')}
`
  }))
  await page.route(recordingUrl, playlist(`#EXTM3U
#EXT-X-VERSION:6
#EXT-X-TARGETDURATION:2
#EXT-X-PLAYLIST-TYPE:EVENT
#EXT-X-MEDIA-SEQUENCE:0
#EXT-X-MAP:URI="init-0.mp4"
${Array.from({ length: 35 }, (_, index) => `#EXTINF:2.000,\n${index}.mp4`).join('\n')}
`))
  let recordingRequested = false
  await page.route(/^https:\/\/(?:live|vod)\.example\.test\/(?:chunked\/)?(?:init|init-0|\d+)\.mp4$/, route => {
    const isInit = /\/init(?:-0)?\.mp4$/.test(route.request().url())
    if (route.request().url().startsWith('https://vod.')) recordingRequested = true
    return route.fulfill({
      contentType: 'video/mp4',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: isInit ? fixture.subarray(0, fragmentStart) : fixture.subarray(fragmentStart)
    })
  })
  await page.evaluate(() => window.$store.dispatch('updateUseQuickPlaybackSpeedBar', true))

  await openLiveStream(page, 'https://www.twitch.tv/testchannel')
  const player = page.locator(`${activeTab} .ftVideoPlayer`)
  const video = player.locator('video')
  const isLive = () => player.evaluate(element => element.ui?.getControls().getPlayer().isLive() ?? false)
  await expect.poll(isLive).toBe(true)
  const liveTime = player.locator('.shaka-current-time:not(.ft-playback-adjusted-time)')
  const speedBar = player.locator('.ft-quick-playback-rate-bar')
  // Shaka cancels faster speeds at the live edge, so the speed presets only show behind it
  await player.hover()
  await expect(liveTime).toBeDisabled()
  // toBeHidden would also pass while Shaka rebuilds the controls without the bar
  await expect(speedBar).toHaveCSS('display', 'none')
  // The seek bar covers the whole broadcast, although the live playlist only covers the last seconds
  await expect.poll(() => player.evaluate(element => {
    const { start, end } = element.ui.getControls().getPlayer().seekRange()
    return end - start
  })).toBeGreaterThan(70)
  expect(recordingRequested).toBe(false)

  const seekBar = player.locator('.shaka-seek-bar-container')
  await player.hover()
  const box = await seekBar.boundingBox()
  await seekBar.click({ position: { x: box.width * 0.2, y: box.height / 2 } })
  await expect.poll(() => recordingRequested).toBe(true)
  await expect.poll(isLive).toBe(false)
  // A fifth of the broadcast, which started a minute before the live playlist
  await expect.poll(() => video.evaluate(element => element.currentTime)).toBeGreaterThan(10)
  expect(await video.evaluate(element => element.currentTime)).toBeLessThan(25)
  await expect.poll(() => video.evaluate(element => element.paused)).toBe(false)

  // Shaka only enables the time once playback is behind live, and only updates it while the controls are shown
  let hoverX = 10
  await expect.poll(async () => {
    hoverX = 30 - hoverX
    await player.hover({ position: { x: hoverX, y: 10 } })
    return await liveTime.isEnabled()
  }).toBe(true)
  await expect(speedBar).toBeVisible()
  await liveTime.click()
  // The recording is an EVENT playlist, which Shaka does not consider live
  await expect.poll(isLive).toBe(true)
  await expect.poll(async () => {
    hoverX = 30 - hoverX
    await player.hover({ position: { x: hoverX, y: 10 } })
    return await liveTime.isDisabled()
  }).toBe(true)
  await expect(speedBar).toHaveCSS('display', 'none')
})

/**
 * Plays a Twitch livestream from an ad-free session, which gets an ad break,
 * until the player requests the playlist of a second session without ads.
 * @param {boolean} secondLoads whether the second session's playlist loads
 */
async function startTwitchLiveAdBreak(app, page, secondLoads) {
  const fixture = await readFile(path.join(repoRoot, 'e2e/fixtures/media/hls-1080.mp4'))
  const fragmentStart = fixture.indexOf(Buffer.from('moof')) - 4
  expect(fragmentStart).toBeGreaterThan(0)
  const masterUrl = 'https://live.example.test/master.m3u8'
  const liveUrl = 'https://live.example.test/1080.m3u8'
  const firstUrl = 'https://first.example.test/1080.m3u8'
  const secondUrl = 'https://second.example.test/1080.m3u8'
  const executable = path.join(app.userDataDir, 'twitch-live-ads-yt-dlp.sh')
  const response = JSON.stringify({
    title: 'A Twitch livestream',
    webpage_url: 'https://www.twitch.tv/testchannel',
    live_status: 'is_live',
    manifest_url: masterUrl,
    formats: [{ format_id: '1080p', url: liveUrl, manifest_url: masterUrl, protocol: 'm3u8_native', ext: 'mp4', vcodec: 'avc1.64001f', acodec: 'none', width: 1920, height: 1080 }]
  })
  await writeFile(executable, [
    '#!/bin/sh',
    'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
    `printf '%s\\n' '${response}'`
  ].join('\n'))
  await chmod(executable, 0o755)
  await choosePickerPaths(app, page, { ytDlpPath: executable })
  await page.evaluate(() => window.$store.dispatch('updateYtDlpSource', 'system'))
  await mockTwitchLiveVod(app, null)
  // The stream opens on an ad-free session, which later gets an ad break. Finding
  // another session without ads takes a while, during which the first lists ads.
  const master = url => `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=6000000,CODECS="avc1.64001f",RESOLUTION=1920x1080\n${url}\n`
  await mockTwitchAdFreeLivePlaylists(app, [{ playlist: master(firstUrl) }, { playlist: master(secondUrl), delayMs: 3000 }])

  const liveStart = Date.now() - 20_000
  /** @type {number | null} the segment from which the first session has ads */
  let firstAd = null
  const mediaPlaylist = (origin, withAds) => {
    const last = Math.floor((Date.now() - liveStart) / 2000) - 1
    const segments = Array.from({ length: 4 }, (_, index) => last - 3 + index).map(index => {
      const isAd = withAds && firstAd !== null && index >= firstAd
      return `#EXT-X-PROGRAM-DATE-TIME:${new Date(liveStart + index * 2000).toISOString()}\n#EXTINF:2.000,${isAd ? 'Advertiser|1234' : 'live'}\n${origin}/${isAd ? 'ad-' : ''}${index}.mp4`
    })
    const adRange = withAds && firstAd !== null
      ? `#EXT-X-DATERANGE:ID="stitched-ad-${firstAd}",CLASS="twitch-stitched-ad",START-DATE="${new Date(liveStart + firstAd * 2000).toISOString()}",DURATION=30.000\n`
      : ''
    return `#EXTM3U
#EXT-X-VERSION:6
#EXT-X-TARGETDURATION:2
#EXT-X-MEDIA-SEQUENCE:${last - 3}
${adRange}#EXT-X-MAP:URI="${origin}/init.mp4"
${segments.join('\n')}
`
  }
  const playlist = body => route => route.fulfill({
    contentType: 'application/vnd.apple.mpegurl',
    headers: { 'Access-Control-Allow-Origin': '*' },
    body: body()
  })
  // yt-dlp's playlist, which has Twitch's ads
  let ytDlpPlaylistRequested = false
  await page.route(/^https:\/\/live\.example\.test\//, route => {
    ytDlpPlaylistRequested = true
    return route.abort()
  })
  let firstRequested = false
  let secondRequested = false
  await page.route(firstUrl, playlist(() => {
    firstRequested = true
    return mediaPlaylist('https://first.example.test', true)
  }))
  await page.route(secondUrl, route => {
    secondRequested = true
    return secondLoads ? playlist(() => mediaPlaylist('https://second.example.test', false))(route) : route.abort()
  })
  const adRequests = []
  await page.route(/^https:\/\/(?:first|second)\.example\.test\/(?:init|ad-\d+|\d+)\.mp4$/, route => {
    const url = route.request().url()
    if (url.includes('/ad-')) adRequests.push(url)
    return route.fulfill({
      contentType: 'video/mp4',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: url.endsWith('/init.mp4') ? fixture.subarray(0, fragmentStart) : fixture.subarray(fragmentStart)
    })
  })

  await openLiveStream(page, 'https://www.twitch.tv/testchannel')
  const player = page.locator(`${activeTab} .ftVideoPlayer`)
  const video = player.locator('video')
  const isLive = () => player.evaluate(element => element.ui?.getControls().getPlayer().isLive() ?? false)
  await expect.poll(isLive).toBe(true)
  await expect.poll(() => video.evaluate(element => element.paused)).toBe(false)
  expect(firstRequested).toBe(true)
  expect(secondRequested).toBe(false)

  // The break starts with the next segment of the first session
  firstAd = Math.floor((Date.now() - liveStart) / 2000)
  await expect.poll(() => secondRequested).toBe(true)
  return { adRequests, isLive, video, ytDlpPlaylistRequested: () => ytDlpPlaylistRequested }
}

/** @param {import('@playwright/test').Locator} video */
async function expectPlaybackToContinue(video) {
  await expect.poll(() => video.evaluate(element => element.paused)).toBe(false)
  const resumedAt = await video.evaluate(element => element.currentTime)
  await expect.poll(() => video.evaluate(element => element.currentTime)).toBeGreaterThan(resumedAt + 1)
}

test('Twitch livestream plays an ad-free playlist and replaces it when an ad break starts', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const { adRequests, isLive, video, ytDlpPlaylistRequested } = await startTwitchLiveAdBreak(app, page, true)
  await expect.poll(isLive).toBe(true)
  await expectPlaybackToContinue(video)
  expect(adRequests).toEqual([])
  expect(ytDlpPlaylistRequested()).toBe(false)
})

test('Twitch livestream plays its ads when the ad-free replacement fails to load', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const { adRequests, isLive, video } = await startTwitchLiveAdBreak(app, page, false)
  await expect.poll(() => adRequests.length).toBeGreaterThan(0)
  await expect.poll(isLive).toBe(true)
  await expectPlaybackToContinue(video)
  await expect(page.locator(`${activeTab} .externalMediaError`)).toHaveCount(0)
})

test('Twitch livestream plays yt-dlp\'s playlist when the ad-free one fails to load at the start', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const fixture = await readFile(path.join(repoRoot, 'e2e/fixtures/media/hls-1080.mp4'))
  const fragmentStart = fixture.indexOf(Buffer.from('moof')) - 4
  expect(fragmentStart).toBeGreaterThan(0)
  const masterUrl = 'https://live.example.test/master.m3u8'
  const liveUrl = 'https://live.example.test/1080.m3u8'
  const adFreeUrl = 'https://first.example.test/1080.m3u8'
  const executable = path.join(app.userDataDir, 'twitch-live-fallback-yt-dlp.sh')
  const response = JSON.stringify({
    title: 'A Twitch livestream',
    webpage_url: 'https://www.twitch.tv/testchannel',
    live_status: 'is_live',
    manifest_url: masterUrl,
    formats: [{ format_id: '1080p', url: liveUrl, manifest_url: masterUrl, protocol: 'm3u8_native', ext: 'mp4', vcodec: 'avc1.64001f', acodec: 'none', width: 1920, height: 1080 }]
  })
  await writeFile(executable, [
    '#!/bin/sh',
    'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
    `printf '%s\\n' '${response}'`
  ].join('\n'))
  await chmod(executable, 0o755)
  await choosePickerPaths(app, page, { ytDlpPath: executable })
  await page.evaluate(() => window.$store.dispatch('updateYtDlpSource', 'system'))
  await mockTwitchLiveVod(app, null)
  const master = url => `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=6000000,CODECS="avc1.64001f",RESOLUTION=1920x1080\n${url}\n`
  await mockTwitchAdFreeLivePlaylists(app, [{ playlist: master(adFreeUrl) }])

  const liveStart = Date.now() - 20_000
  const playlist = body => route => route.fulfill({
    contentType: 'application/vnd.apple.mpegurl',
    headers: { 'Access-Control-Allow-Origin': '*' },
    body: body()
  })
  let adFreeRequested = false
  await page.route(adFreeUrl, route => {
    adFreeRequested = true
    return route.abort()
  })
  await page.route(masterUrl, playlist(() => master(liveUrl)))
  await page.route(liveUrl, playlist(() => {
    const last = Math.floor((Date.now() - liveStart) / 2000) - 1
    const sequence = Array.from({ length: 4 }, (_, index) => last - 3 + index)
    return `#EXTM3U
#EXT-X-VERSION:6
#EXT-X-TARGETDURATION:2
#EXT-X-MEDIA-SEQUENCE:${sequence[0]}
#EXT-X-MAP:URI="https://live.example.test/init.mp4"
${sequence.map(index => `#EXT-X-PROGRAM-DATE-TIME:${new Date(liveStart + index * 2000).toISOString()}\n#EXTINF:2.000,live\nhttps://live.example.test/${index}.mp4`).join('\n')}
`
  }))
  await page.route(/^https:\/\/live\.example\.test\/(?:init|\d+)\.mp4$/, route => route.fulfill({
    contentType: 'video/mp4',
    headers: { 'Access-Control-Allow-Origin': '*' },
    body: route.request().url().endsWith('/init.mp4') ? fixture.subarray(0, fragmentStart) : fixture.subarray(fragmentStart)
  }))

  await openLiveStream(page, 'https://www.twitch.tv/testchannel')
  const player = page.locator(`${activeTab} .ftVideoPlayer`)
  const video = player.locator('video')
  await expect.poll(() => player.evaluate(element => element.ui?.getControls().getPlayer().getAssetUri() ?? null)).toBe(masterUrl)
  expect(adFreeRequested).toBe(true)
  await expectPlaybackToContinue(video)
  await expect(page.locator(`${activeTab} .externalMediaError`)).toHaveCount(0)
})

/**
 * Opens a livestream whose first session fails to load, without a playlist from
 * yt-dlp to return to, as on iOS, which cannot play them, and expects the
 * second session to play.
 * @param {boolean} firstHasAds whether the first session's playlist loads and lists ads,
 *   which starts the search for the second session, and only its segments fail to load
 */
async function expectSecondTwitchSessionToPlay(app, page, firstHasAds) {
  await prepareTwitchYtDlp(app, page, 'https://www.twitch.tv/testchannel', true)
  const fixture = await readFile(path.join(repoRoot, 'e2e/fixtures/media/hls-1080.mp4'))
  const fragmentStart = fixture.indexOf(Buffer.from('moof')) - 4
  expect(fragmentStart).toBeGreaterThan(0)
  const firstUrl = 'https://first.example.test/1080.m3u8'
  const secondUrl = 'https://second.example.test/1080.m3u8'
  const master = url => `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=6000000,CODECS="avc1.64001f",RESOLUTION=1920x1080\n${url}\n`
  // With ads, the search outlasts the first session's failure
  await mockTwitchAdFreeLivePlaylists(app, [{ playlist: master(firstUrl) }, { playlist: master(secondUrl), delayMs: firstHasAds ? 3000 : 0 }])

  const liveStart = Date.now() - 20_000
  const mediaPlaylist = (origin, adRange) => {
    const last = Math.floor((Date.now() - liveStart) / 2000) - 1
    const sequence = Array.from({ length: 4 }, (_, index) => last - 3 + index)
    return route => route.fulfill({
      contentType: 'application/vnd.apple.mpegurl',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: `#EXTM3U
#EXT-X-VERSION:6
#EXT-X-TARGETDURATION:2
#EXT-X-MEDIA-SEQUENCE:${sequence[0]}
${adRange}#EXT-X-MAP:URI="${origin}/init.mp4"
${sequence.map(index => `#EXT-X-PROGRAM-DATE-TIME:${new Date(liveStart + index * 2000).toISOString()}\n#EXTINF:2.000,live\n${origin}/${index}.mp4`).join('\n')}
`
    })
  }
  const adRange = `#EXT-X-DATERANGE:ID="stitched-ad-1",CLASS="twitch-stitched-ad",START-DATE="${new Date().toISOString()}",DURATION=30.000\n`
  await page.route(/^https:\/\/first\.example\.test\//, route => firstHasAds && route.request().url() === firstUrl
    ? mediaPlaylist('https://first.example.test', adRange)(route)
    : route.abort())
  await page.route(secondUrl, route => mediaPlaylist('https://second.example.test', '')(route))
  await page.route(/^https:\/\/second\.example\.test\/(?:init|\d+)\.mp4$/, route => route.fulfill({
    contentType: 'video/mp4',
    headers: { 'Access-Control-Allow-Origin': '*' },
    body: route.request().url().endsWith('/init.mp4') ? fixture.subarray(0, fragmentStart) : fixture.subarray(fragmentStart)
  }))

  await openLiveStream(page, 'https://www.twitch.tv/testchannel')
  const player = page.locator(`${activeTab} .ftVideoPlayer`)
  await expect.poll(() => player.evaluate(element => element.ui?.getControls().getPlayer().getAssetUri() ?? '')).toContain(encodeURIComponent(secondUrl))
  await expectPlaybackToContinue(player.locator('video'))
  await expect(page.locator(`${activeTab} .externalMediaError`)).toHaveCount(0)
}

test('Twitch livestream loads another session when its playlist fails to load without one to return to', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  await expectSecondTwitchSessionToPlay(app, page, false)
})

test('Twitch livestream loads the ad-free session it finds when its playlist fails to load meanwhile', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  await expectSecondTwitchSessionToPlay(app, page, true)
})

test('external media starts at the default playback speed', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const mediaUrl = 'https://www.twitch.tv/videos/123456789'
  await prepareTwitchYtDlp(app, page, mediaUrl, false)
  await page.evaluate(() => window.$store.dispatch('updateDefaultPlayback', 1.5))
  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')

  const video = page.locator(`${activeTab} .videoPlayer video`)
  await waitForPlayback(page)
  await expect.poll(() => video.evaluate(element => element.playbackRate)).toBe(1.5)
})

test('external media opens in the external player from its page and from lists', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const mediaUrl = 'https://www.twitch.tv/videos/123456789'
  await prepareTwitchYtDlp(app, page, mediaUrl, false)
  const executable = path.join(app.userDataDir, 'capture-player-arguments.mjs')
  const capturedArguments = path.join(app.userDataDir, 'player-arguments.json')
  await writeFile(executable, "import { writeFileSync } from 'node:fs'\nwriteFileSync(process.argv[2], JSON.stringify(process.argv.slice(3)))\n")
  await choosePickerPaths(app, page, { externalPlayerExecutable: process.execPath })
  await page.evaluate(async ({ executable, capturedArguments }) => {
    const store = window.$store
    await store.dispatch('updateExternalPlayer', 'mpv')
    await store.dispatch('updateDefaultPlayback', 1.5)
    await store.dispatch('updateExternalPlayerCustomArgs', JSON.stringify([executable, capturedArguments]))
    await store.dispatch('updateHideSideBarOnWatchPages', false)
  }, { executable, capturedArguments })
  const launchedArguments = async () => {
    try {
      return JSON.parse(await readFile(capturedArguments, 'utf8'))
    } catch (error) {
      if (error.code === 'ENOENT') return null
      throw error
    }
  }

  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  const video = await waitForPlayback(page)
  await video.evaluate(element => element.pause())
  await video.evaluate(seekAsViewer, 12)
  await video.evaluate(element => element.play())
  await answerNextMessageBox(app, 1)
  await page.locator(`${activeTab} .externalMediaDetails`).getByRole('button', { name: 'Open in mpv' }).click()
  // The player continues where and how fast the page played.
  await expect.poll(async () => (await launchedArguments())?.at(-1)).toBe(mediaUrl)
  const [start, speed] = (await launchedArguments()).slice(0, 2)
  expect(Number(start.replace('--start=', ''))).toBeGreaterThanOrEqual(12)
  expect(speed).toBe('--speed=1.5')
  await expect.poll(() => video.evaluate(element => element.paused)).toBe(true)

  // As the default viewing mode, clicking the media in lists opens it there too.
  await rm(capturedArguments)
  await page.evaluate(() => window.$store.dispatch('updateDefaultViewingMode', 'external_player'))
  await goTo(page, 'history')
  const item = page.locator(`${activeTab} .ft-list-item`, { hasText: 'A Twitch broadcast' })
  await item.locator('.title').click()
  await expect.poll(async () => (await launchedArguments())?.at(-1)).toBe(mediaUrl)
  await expect(page).toHaveURL(/#\/history/)
  await expect(item.locator('.videoWatched')).toBeVisible()
})

test('external media applies and saves the playback settings of its platform channel', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const mediaUrl = 'https://www.twitch.tv/videos/123456789'
  await prepareTwitchYtDlp(app, page, mediaUrl, false, '', [], 30, {
    channel: 'Test Channel',
    channel_url: 'https://www.twitch.tv/testchannel'
  })
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateAutoUpdateChannelPlaybackSpeeds', false)
    await store.dispatch('updateChannelPlaybackSpeeds', JSON.stringify({ 'twitch:testchannel': 1.75, other: 1.25 }))
    await store.dispatch('updateChannelVolumes', JSON.stringify({ 'twitch:testchannel': 0.4 }))
  })
  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')

  const video = page.locator(`${activeTab} .videoPlayer video`)
  await waitForPlayback(page)
  await expect.poll(() => video.evaluate(element => ({ speed: element.playbackRate, volume: element.volume })))
    .toEqual({ speed: 1.75, volume: 0.4 })

  await video.evaluate(element => { element.playbackRate = 1.5 })
  await page.locator(`${activeTab} .externalMediaDetails`).getByRole('button', { name: 'Save channel setting…', exact: true }).click()
  await page.locator('.channelSettingRow').filter({ hasText: 'Playback speed' }).locator('.channelSettingSave').click()
  await expect.poll(() => page.evaluate(() => JSON.parse(window.$store.getters.getChannelPlaybackSpeeds)))
    .toEqual({ 'twitch:testchannel': 1.5, other: 1.25 })
})

test('Twitch replay retries a failed page and refreshes once after seeking settles', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const mediaUrl = 'https://www.twitch.tv/videos/123456789'
  await prepareTwitchYtDlp(app, page, mediaUrl, false)
  await app.electronApp.evaluate(({ ipcMain }) => {
    globalThis.twitchReplayRequests = 0
    ipcMain.removeHandler('twitch-chat-replay-page')
    ipcMain.handle('twitch-chat-replay-page', () => {
      globalThis.twitchReplayRequests++
      if (globalThis.twitchReplayRequests === 1) throw new Error('Temporary Twitch failure')
      return {
        data: {
          video: {
            comments: {
              pageInfo: { hasNextPage: false },
              edges: [{
                cursor: 'last',
                node: {
                  id: 'recovered',
                  contentOffsetSeconds: 0,
                  commenter: { displayName: 'Viewer' },
                  message: { fragments: [{ text: 'Recovered chat' }] }
                }
              }]
            }
          }
        }
      }
    })
  })

  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  // Loading the page under load must not use up the 5s retry delay's budget.
  await expect.poll(() => app.electronApp.evaluate(() => globalThis.twitchReplayRequests)).toBeGreaterThan(0)
  await expect(page.locator(`${activeTab} .twitchChat`).getByText('Recovered chat')).toBeVisible()
  expect(await app.electronApp.evaluate(() => globalThis.twitchReplayRequests)).toBe(2)

  await page.locator(`${activeTab} .videoPlayer video`).evaluate(video => {
    for (let index = 0; index < 3; index++) video.dispatchEvent(new Event('seeking'))
  })
  // No refetch may start while seeking.
  await page.waitForTimeout(300)
  expect(await app.electronApp.evaluate(() => globalThis.twitchReplayRequests)).toBe(2)
  await page.locator(`${activeTab} .videoPlayer video`).evaluate(video => {
    for (let index = 0; index < 3; index++) video.dispatchEvent(new Event('seeked'))
  })
  await expect.poll(() => app.electronApp.evaluate(() => globalThis.twitchReplayRequests)).toBe(3)
  // The settled seeks must refetch only once.
  await page.waitForTimeout(300)
  expect(await app.electronApp.evaluate(() => globalThis.twitchReplayRequests)).toBe(3)
})

test('Twitch replay keeps loading chat when cursor requests fail integrity checks', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const mediaUrl = 'https://www.twitch.tv/videos/123456789'
  await prepareTwitchYtDlp(app, page, mediaUrl, false)
  await app.electronApp.evaluate(({ ipcMain }) => {
    globalThis.twitchReplayPositions = []
    ipcMain.removeHandler('twitch-chat-replay-page')
    ipcMain.handle('twitch-chat-replay-page', (_event, _videoId, position) => {
      globalThis.twitchReplayPositions.push(position)
      if (typeof position === 'string') throw new Error('failed integrity check')
      const node = (id, offset, text) => ({
        cursor: 'opaque',
        node: {
          id,
          contentOffsetSeconds: offset,
          commenter: { displayName: 'Viewer' },
          message: { fragments: [{ text }] }
        }
      })
      return {
        data: {
          video: {
            comments: {
              pageInfo: { hasNextPage: position === 0 },
              edges: position === 0
                ? [node('boundary', 0, 'Boundary chat')]
                : [node('boundary', 0, 'Boundary chat'), node('after', 0, 'After boundary')]
            }
          }
        }
      }
    })
  })

  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  const chat = page.locator(`${activeTab} .twitchChat`)
  await expect(chat.getByText('After boundary')).toBeVisible()
  await expect(chat.getByText('Boundary chat')).toHaveCount(1)
  await expect(chat.getByText('Live Chat is unavailable for this stream.')).toHaveCount(0)
  expect(await app.electronApp.evaluate(() => globalThis.twitchReplayPositions)).toEqual([0, 1])
})

test('Twitch replay waits for a seek to settle before fetching from the new position', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const mediaUrl = 'https://www.twitch.tv/videos/123456789'
  await prepareTwitchYtDlp(app, page, mediaUrl, false)
  await app.electronApp.evaluate(({ ipcMain }) => {
    globalThis.twitchReplayPositions = []
    ipcMain.removeHandler('twitch-chat-replay-page')
    ipcMain.handle('twitch-chat-replay-page', (_event, _videoId, position) => {
      globalThis.twitchReplayPositions.push(position)
      return {
        data: {
          video: {
            comments: {
              pageInfo: { hasNextPage: position !== 25 },
              edges: [{
                cursor: 'next',
                node: {
                  id: String(position),
                  contentOffsetSeconds: position === 25 ? 25 : 21,
                  commenter: { displayName: 'Viewer' },
                  message: { fragments: [{ text: String(position) }] }
                }
              }]
            }
          }
        }
      }
    })
  })

  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  const video = page.locator(`${activeTab} .videoPlayer video`)
  await video.evaluate(element => element.pause())
  await expect.poll(() => app.electronApp.evaluate(() => globalThis.twitchReplayPositions.length)).toBe(1)

  await video.evaluate(element => {
    element.addEventListener('seeked', event => event.stopImmediatePropagation(), { capture: true, once: true })
    element.currentTime = 25
    element.dispatchEvent(new Event('seeking'))
  })
  // Nothing may be fetched until the seek settles.
  await page.waitForTimeout(300)
  expect(await app.electronApp.evaluate(() => globalThis.twitchReplayPositions)).toHaveLength(1)
  await expect(page.locator(`${activeTab} .twitchChat`).getByText('21')).toHaveCount(0)

  await video.evaluate(element => element.dispatchEvent(new Event('seeked')))
  await expect.poll(() => app.electronApp.evaluate(() => globalThis.twitchReplayPositions)).toEqual([0, 25])
  await expect(page.locator(`${activeTab} .twitchChat`).getByText('25')).toBeVisible()
})

test('Twitch replay continues past a page with no usable messages', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const mediaUrl = 'https://www.twitch.tv/videos/123456789'
  await prepareTwitchYtDlp(app, page, mediaUrl, false)
  await app.electronApp.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('twitch-chat-replay-page')
    ipcMain.handle('twitch-chat-replay-page', async (_event, _videoId, position) => {
      if (position !== 1) await new Promise(resolve => setTimeout(resolve, 1000))
      return {
        data: {
          video: {
            comments: position === 1
              ? {
                  pageInfo: { hasNextPage: false },
                  edges: [{
                    cursor: 'last',
                    node: {
                      id: 'after-empty-page',
                      contentOffsetSeconds: 0,
                      commenter: { displayName: 'Viewer' },
                      message: { fragments: [{ text: 'Chat after empty page' }] }
                    }
                  }]
                }
              : { pageInfo: { hasNextPage: true }, edges: [{ cursor: 'next', node: null }] }
          }
        }
      }
    })
  })

  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  await page.locator(`${activeTab} .videoPlayer video`).evaluate(video => video.pause())
  await expect(page.locator(`${activeTab} .twitchChat`).getByText('Chat after empty page')).toBeVisible()
})

test('Twitch live chat scrolls like the YouTube chat panel', async ({ app, page, attachScreenshot }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  await setWindowSize(app, page, { width: 1800, height: 1000 })

  const mediaUrl = 'https://www.twitch.tv/testchannel'
  await prepareTwitchYtDlp(app, page, mediaUrl, true)
  await page.evaluate(() => {
    class MockTwitchSocket extends EventTarget {
      constructor() {
        super()
        window.mockTwitchSocket = this
        queueMicrotask(() => this.dispatchEvent(new Event('open')))
      }

      send() {}
      close() {}
    }
    window.WebSocket = MockTwitchSocket
  })

  await openLiveStream(page, mediaUrl)
  const chat = page.locator(`${activeTab} .twitchChat`)
  await expect(chat).toBeVisible()
  await page.evaluate(() => {
    const lines = Array.from({ length: 100 }, (_, index) =>
      `@display-name=Viewer;id=message-${index};tmi-sent-ts=1700000000000 :viewer!viewer@viewer.tmi.twitch.tv PRIVMSG #testchannel :Test message ${index}`)
    window.mockTwitchSocket.dispatchEvent(new MessageEvent('message', { data: `${lines.join('\r\n')}\r\n` }))
  })
  const scroller = chat.locator('.liveChatComments')
  await expect(scroller.locator('.comment')).toHaveCount(100)
  await expect(scroller.locator('.twitchChatAvatar')).toHaveCount(0)
  expect(await scroller.locator('.chatContent').first().evaluate(element => getComputedStyle(element).fontSize)).toBe('12px')
  await chat.getByRole('button', { name: 'Live chat settings' }).click()
  await chat.getByText('Show timestamps').click()
  await expect(scroller.locator('.liveChatTimestamp')).toHaveCount(100)
  await chat.getByRole('button', { name: 'Live chat settings' }).click()
  const scrollRange = await scroller.evaluate(element => element.scrollHeight - element.clientHeight)
  expect(scrollRange).toBeGreaterThan(100)
  await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBeGreaterThan(scrollRange - 20)
  await scroller.hover()
  await page.mouse.wheel(0, -300)
  await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBeLessThan(scrollRange - 20)
  await expect(chat.getByRole('button', { name: 'Scroll to Bottom' })).toBeVisible()
  const scrolledTop = await scroller.evaluate(element => element.scrollTop)
  await page.evaluate(() => {
    window.mockTwitchSocket.dispatchEvent(new MessageEvent('message', {
      data: '@display-name=Viewer;id=message-100;tmi-sent-ts=1700000000000 :viewer!viewer@viewer.tmi.twitch.tv PRIVMSG #testchannel :New message\r\n'
    }))
  })
  await expect(scroller.locator('.comment')).toHaveCount(101)
  expect(Math.abs((await scroller.evaluate(element => element.scrollTop)) - scrolledTop)).toBeLessThan(2)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(page.locator('body')).toHaveClass(defaultThemeClass('dark'))
  await attachScreenshot('Twitch live chat scrolled up')
  await chat.getByRole('button', { name: 'Scroll to Bottom' }).click()
  await expect.poll(() => scroller.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThan(2)
  await chat.getByRole('button', { name: 'Live chat settings' }).click()
  await chat.getByText('Show timestamps').click()
  await expect(scroller.locator('.liveChatTimestamp')).toHaveCount(0)
  await expect.poll(() => scroller.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThan(2)
  await expect(scroller.locator(':scope > .os-scrollbar-vertical')).toHaveClass(/os-scrollbar-visible/)

  await setWindowSize(app, page, { width: 1500, height: 980 })
  await page.evaluate(() => {
    const longText = 'A long Twitch chat message with several words to wrap. '.repeat(8)
    const lines = Array.from({ length: 20 }, (_, index) =>
      `@display-name=Viewer;id=long-${index};tmi-sent-ts=1700000000000 :viewer!viewer@viewer.tmi.twitch.tv PRIVMSG #testchannel :${longText}`)
    window.mockTwitchSocket.dispatchEvent(new MessageEvent('message', { data: `${lines.join('\r\n')}\r\n` }))
  })
  await expect(scroller.locator('.comment')).toHaveCount(121)
  await expect.poll(() => scroller.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThan(2)
  const beforeReflowHeight = await scroller.locator('.liveChatCommentList').evaluate(element => element.scrollHeight)
  await setWindowSize(app, page, { width: 1800, height: 1000 })
  await expect.poll(() => scroller.locator('.liveChatCommentList').evaluate(element => element.scrollHeight))
    .toBeLessThan(beforeReflowHeight)
  await expect.poll(() => scroller.evaluate(element => Math.abs(
    element.scrollHeight - element.querySelector('.liveChatCommentList').offsetHeight
  ))).toBeLessThan(2)
  await expect.poll(() => scroller.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThan(2)
  await expect(scroller.locator(':scope > .os-scrollbar-vertical')).toHaveClass(/os-scrollbar-visible/)
  await page.evaluate(() => window.ftElectron.setZoomFactor(1.25))
  await expect.poll(() => scroller.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThan(2)
  await expect(scroller.locator(':scope > .os-scrollbar-vertical')).toHaveClass(/os-scrollbar-visible/)
  await page.evaluate(() => window.ftElectron.setZoomFactor(1))

  const externalPlayer = page.locator(`${activeTab} .videoPlayer .ftVideoPlayer`)
  await externalPlayer.click({ position: { x: 20, y: 20 } })
  await page.keyboard.press('s')
  await expect(externalPlayer).toHaveClass(/\bfullWindow\b/)
  await expect(externalPlayer).not.toHaveClass(/\bpresentationModeChanging\b/)
  // Revealing dock content while it slides in from beyond the player edge, as
  // focus, find-in-page and Playwright's actionability checks do, must not
  // scroll the clipped player sideways. Wait for the slide so the wheel lands on
  // the chat's final position.
  const dockOpening = await page.locator(`${activeTab} .fullscreenLiveChatToggle`).evaluate(async toggle => {
    const player = toggle.closest('.ftVideoPlayer')
    const overlay = player.querySelector('.fullscreenLiveChatOverlay')
    await new Promise(resolve => {
      const observer = new MutationObserver(() => {
        if (!overlay.classList.contains('open')) return
        observer.disconnect()
        resolve()
      })
      observer.observe(overlay, { attributeFilter: ['class'] })
      toggle.click()
    })
    const transitions = overlay.getAnimations()
    overlay.querySelector('.liveChatComments').scrollIntoView({ block: 'nearest', inline: 'nearest' })
    await Promise.all(transitions.map(transition => transition.finished))
    return { transitions: transitions.length, scrollLeft: player.scrollLeft }
  })
  expect(dockOpening.transitions).toBeGreaterThan(0)
  expect(dockOpening.scrollLeft).toBe(0)
  const dockedChat = page.locator(`${activeTab} .fullscreenLiveChatTarget .twitchChat`)
  await expect(dockedChat).toBeVisible()
  const dockedScroller = dockedChat.locator('.liveChatComments')
  expect(await dockedScroller.evaluate(element => element.scrollHeight - element.clientHeight)).toBeGreaterThan(100)
  await dockedScroller.hover()
  await page.mouse.wheel(0, -300)
  await expect(dockedChat.getByRole('button', { name: 'Scroll to Bottom' })).toBeVisible()
  await dockedChat.getByRole('button', { name: 'Scroll to Bottom' }).click()
  await expect.poll(() => dockedScroller.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThan(2)
  await page.keyboard.press('s')
})

test('shows search for an unknown URL on the selected Invidious instance', async ({ page }) => {
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateDefaultInvidiousInstance', 'https://invidious.test')
  })
  await page.locator(sel.searchInput).fill('https://invidious.test/does/not/exist')
  await expect(page.locator('.topNav .searchInput .inputAction .buttonIcon'))
    .toHaveAttribute('data-icon', 'magnifying-glass')
  await page.locator(sel.searchInput).press('Enter')
  await expect(page).toHaveURL(/#\/search\//)
})

test('opens a pasted external media URL with trailing whitespace', async ({ page }) => {
  const mediaUrl = 'https://www.instagram.com/reel/example/?stkn=sample'
  await page.locator(sel.searchInput).fill(`${mediaUrl} `)
  await expect(page.locator('.topNav .searchInput .inputAction .buttonIcon'))
    .toHaveAttribute('data-icon', 'arrow-right')
  await page.locator(sel.searchInput).press('Enter')
  await expect(page).toHaveURL(/#\/external-media\?url=/)
  const hash = new URL(page.url()).hash
  expect(new URLSearchParams(hash.slice(hash.indexOf('?') + 1)).get('url')).toBe(mediaUrl)
})

test('impersonates Chrome when extracting and downloading Rumble videos', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')

  const executable = path.join(app.userDataDir, 'rumble-yt-dlp.sh')
  const argumentsFile = path.join(app.userDataDir, 'rumble-download-arguments.txt')
  const mediaUrl = 'https://rumble.com/v123456-example.html'
  const response = JSON.stringify({ title: 'Rumble video', formats: [] })
  await writeFile(executable, [
    '#!/bin/sh',
    'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
    `case " $* " in *' --paths '*) printf '%s\\n' "$@" > '${argumentsFile}' ;; esac`,
    'case " $* " in',
    `  *' --impersonate chrome '*) printf '%s\\n' '${response}' ;;`,
    '  *) printf "%s\\n" "ERROR: [Rumble] Unable to download webpage: HTTP Error 403: Forbidden" >&2; exit 1 ;;',
    'esac'
  ].join('\n'))
  await chmod(executable, 0o755)
  await choosePickerPaths(app, page, { ytDlpPath: executable })
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateYtDlpSource', 'system')
  })

  const info = await page.evaluate(url => window.ftElectron.ytDlpGetPlaybackInfo(url), mediaUrl)
  expect(info).toMatchObject({ title: 'Rumble video' })

  await page.evaluate(async () => {
    await window.$store.dispatch('updateEnableDownloads', true)
    await window.$store.dispatch('updateYtDlpFfmpegSource', 'system')
  })
  await expect.poll(() => page.evaluate(url => window.ftElectron.ytDlpDownload({ externalUrl: url, title: 'Rumble video', mode: 'video' }), mediaUrl))
    .not.toBeNull()
  await expect.poll(async () => (await readFile(argumentsFile, 'utf8').catch(() => '')).includes(mediaUrl)).toBe(true)
  const args = (await readFile(argumentsFile, 'utf8')).trim().split('\n')
  expect(args[args.indexOf('--impersonate') + 1]).toBe('chrome')
})

test('retries failed external playback with configured cookies', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')

  const executable = path.join(app.userDataDir, 'cookie-retry-yt-dlp.sh')
  const cookiePath = path.join(app.userDataDir, 'playback-cookies.txt')
  const mediaUrl = 'https://videos.example.test/cookie-required'
  const response = JSON.stringify({
    title: 'Cookie protected video',
    formats: [{ url: DEMO_MEDIA_URL, protocol: 'https', ext: 'webm', vcodec: 'vp9', acodec: 'opus', width: 640, height: 360 }]
  })
  await writeFile(cookiePath, '# Netscape HTTP Cookie File\nvideos.example.test\tFALSE\t/\tTRUE\t4102444800\tsession\tsigned-in\n')
  // yt-dlp receives a copy of the cookie file.
  await writeFile(executable, [
    '#!/bin/sh',
    'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
    'previous=',
    'for argument do',
    `  if [ "$previous" = --cookies ] && grep -q signed-in "$argument"; then printf '%s\\n' '${response}'; exit; fi`,
    '  previous="$argument"',
    'done',
    'printf "%s\\n" "ERROR: Sign in to view this video" >&2',
    'exit 1'
  ].join('\n'))
  await chmod(executable, 0o755)
  await routeDemoMedia(page)
  await choosePickerPaths(app, page, { ytDlpPath: executable, ytDlpPlaybackCookiesPath: cookiePath })
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateYtDlpSource', 'system')
    await store.dispatch('updateYtDlpPlaybackAuthMode', 'file')
  })

  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  await expect(page.locator('.externalMediaError')).toContainText('Sign in to view this video')
  await page.getByRole('button', { name: 'Try with configured cookies' }).click()
  await expect(page.locator('.externalMediaDetails h1')).toHaveText('Cookie protected video')
  await expect(page.getByRole('button', { name: 'Try with configured cookies' })).toHaveCount(0)
})

test('offers cookie retry only after an unauthenticated external extraction', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')

  const executable = path.join(app.userDataDir, 'failing-external-yt-dlp.sh')
  const cookiePath = path.join(app.userDataDir, 'playback-cookies.txt')
  await writeFile(cookiePath, '# Netscape HTTP Cookie File\n')
  await writeFile(executable, [
    '#!/bin/sh',
    'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
    'printf "%s\\n" "ERROR: Unable to extract video" >&2',
    'exit 1'
  ].join('\n'))
  await chmod(executable, 0o755)
  await choosePickerPaths(app, page, { ytDlpPath: executable, ytDlpPlaybackCookiesPath: cookiePath })
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateYtDlpSource', 'system')
    await store.dispatch('updateYtDlpPlaybackAuthMode', 'file')
  })

  await page.locator(sel.searchInput).fill('https://videos.example.test/unavailable')
  await page.locator(sel.searchInput).press('Enter')
  await expect(page.locator('.externalMediaError')).toContainText('Unable to extract video')
  await page.getByRole('button', { name: 'Try with configured cookies' }).click()
  await expect(page.locator('.externalMediaError')).toContainText('Unable to extract video')
  await expect(page.getByRole('button', { name: 'Try with configured cookies' })).toHaveCount(0)

  await page.evaluate(() => {
    const store = window.$store
    const route = { path: '/external-media', query: { url: 'not-a-url' }, fullPath: '/external-media?url=not-a-url' }
    store.commit('setTabNavigation', {
      tabId: store.getters.getActiveTabId,
      route,
      history: [{ route, title: 'Watch' }],
      historyIndex: 0
    })
  })
  await expect(page.locator('.externalMediaError')).toContainText('Invalid')
  await expect(page.getByRole('button', { name: 'Try with configured cookies' })).toHaveCount(0)
})

test('plays a non-YouTube URL and shows the available yt-dlp metadata', async ({ app, page }, testInfo) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  await page.clock.setFixedTime(new Date('2026-10-09T12:00:00Z'))

  const executable = path.join(app.userDataDir, 'external-media-yt-dlp.sh')
  const capturedArgs = path.join(app.userDataDir, 'external-media-args.txt')
  const mediaUrl = 'https://videos.example.test/episode-1'
  const nextMediaUrl = 'https://videos.example.test/episode-2'
  const avatarUrl = 'https://videos.example.test/creator-avatar.png'
  const storyboardUrl = 'https://videos.example.test/storyboard.jpg'
  const response = JSON.stringify({
    title: 'An example episode',
    channel: 'Example creator',
    channel_url: 'https://videos.example.test/@creator',
    channel_avatar: avatarUrl,
    description: 'A video from another site.',
    webpage_url: mediaUrl,
    view_count: 1190,
    concurrent_view_count: 42,
    like_count: 15,
    dislike_count: 2,
    comment_count: 4,
    repost_count: 3,
    save_count: 5,
    series: 'Example series',
    season_number: 2,
    episode_number: 1,
    artists: ['Example artist'],
    album: 'Example album',
    genres: ['Documentary'],
    license: 'Creative Commons',
    categories: ['People & Blogs'],
    tags: ['example'],
    availability: 'unlisted',
    age_limit: 18,
    media_type: 'episode',
    chapters: [{ start_time: 5, title: 'Introduction' }, { title: 'Invalid chapter' }, { start_time: 10, title: 'Main segment' }],
    upload_date: '20190716',
    timestamp: Date.parse('2019-07-16T12:00:00Z') / 1000,
    release_date: '20260919',
    formats: [{
      format_id: 'webm-360',
      url: DEMO_MEDIA_URL,
      protocol: 'https',
      ext: 'webm',
      vcodec: 'vp9',
      acodec: 'opus',
      width: 640,
      height: 360,
      tbr: 200
    }]
  })
  const nextResponse = JSON.stringify({
    ...JSON.parse(response),
    title: 'Another episode',
    like_count: 1,
    dislike_count: 0,
    view_count: 0,
    timestamp: null,
    channel: null,
    channel_url: null,
    channel_avatar: null,
    uploader: 'Another creator',
    webpage_url: nextMediaUrl
  })
  const storyboardResponse = JSON.stringify({
    ...JSON.parse(response),
    storyboard: {
      protocol: 'mhtml',
      width: 160,
      height: 90,
      fps: 1 / 30,
      rows: 1,
      columns: 1,
      fragments: [{ url: storyboardUrl, duration: 30 }]
    }
  })
  await writeFile(executable, [
    '#!/bin/sh',
    'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
    `printf '%s\\n' "$@" > '${capturedArgs}'`,
    `case "$*" in *episode-2*) printf '%s\\n' '${nextResponse}' ;; *) printf '%s\\n' '${response}' '${storyboardResponse}' ;; esac`
  ].join('\n'))
  await chmod(executable, 0o755)
  await routeDemoMedia(page)
  await page.route('https://videos.example.test/favicon.ico*', route => fulfillVisualFixture(route, 'avatar'))
  await page.route(avatarUrl, route => route.fulfill({
    contentType: 'image/png',
    headers: { 'access-control-allow-origin': '*' },
    body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABAQMAAAAl21bKAAAAA1BMVEUzZpk7I4HSAAAACklEQVQI12NgAAAAAgAB4iG8MwAAAABJRU5ErkJggg==', 'base64')
  }))
  await page.route(storyboardUrl, route => route.fulfill({
    contentType: 'image/png',
    headers: { 'access-control-allow-origin': '*' },
    body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABAQMAAAAl21bAAAAA1BMVEUzZpk7I4HSAAAACklEQVQI12NgAAAAAgAB4iG8MwAAAABJRU5ErkJggg==', 'base64')
  }))
  await choosePickerPaths(app, page, { ytDlpPath: executable })
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateYtDlpSource', 'system')
    await store.dispatch('updateUseSponsorBlock', true)
    await store.dispatch('updateCurrentLocale', 'en-US')
  })

  const sponsorBlockRequests = []
  page.on('request', request => {
    if (request.url().includes('/api/skipSegments')) sponsorBlockRequests.push(request.url())
  })

  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  await expect(page).toHaveURL(/#\/external-media\?url=/)
  await expect(page.locator(`${activeTab} .externalMediaDetails h1`)).toHaveText('An example episode')
  await expect(page.locator(`${activeTab} .externalMediaDetails`)).toContainText('Example creator')
  await expect(page.locator(`${activeTab} .externalMediaCreator img`)).toHaveAttribute('src', avatarUrl)
  await expect(page.locator(`${activeTab} .externalMediaCreator a`).first()).toHaveAttribute('href', 'https://videos.example.test/@creator')
  await expect(page.locator(`${activeTab} .externalMediaDescription`)).toContainText('A video from another site.')
  await page.locator(`${activeTab} .externalMediaDescription`).getByRole('button', { name: 'Show more' }).click()
  await expect(page.locator(`${activeTab} .externalMediaDescription`)).toContainText('Creative Commons')
  await expect(page.locator(`${activeTab} .externalMediaDescription`)).toContainText('example')
  await expect(page.locator(`${activeTab} .externalMediaDescription`)).toBeVisible()
  const metadata = page.locator(`${activeTab} .externalMediaMainMetrics`)
  await expect(metadata.locator(':scope > *')).toHaveText([
    'videos.example.test',
    'Jul 16, 2019',
    '7 years ago',
    '1,190 views',
    '42 watching',
    'People & Blogs'
  ])
  await expect(metadata.locator(':scope > * > .statIcon:first-child')).toHaveCount(6)
  await expect(metadata.getByRole('link', { name: 'videos.example.test' })).toHaveAttribute('href', mediaUrl)
  await expect(metadata.locator('.publishedDate')).toHaveAttribute('title', /^Published on Jul\s16,\s2019$/)
  await expect(metadata.getByRole('img', { name: 'Video Category:', exact: true })).toHaveCount(1)
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateDateFormat', 'YYYY-MM-DD')
    await store.dispatch('updateHideVideoViews', true)
  })
  await expect(metadata.locator('.publishedDate')).toHaveText('2019-07-16')
  await expect(metadata.locator('.videoViews')).toHaveCount(0)
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateDateFormat', 'locale')
    await store.dispatch('updateHideVideoViews', false)
  })
  await expect(page.locator(`${activeTab} .externalMediaDetails .likeCount`)).toHaveText('15')
  await expect(page.locator(`${activeTab} .externalMediaDetails`)).toContainText('42 watching')
  await expect(page.locator(`${activeTab} .externalMediaDetails .dislikeCount`)).toHaveText('2')
  const ratings = page.locator(`${activeTab} .externalMediaHeader .likeBarContainer`)
  await expect(ratings.locator('[data-icon="thumbs-up"] svg')).toBeVisible()
  await expect(ratings.locator('[data-icon="thumbs-down"] svg')).toBeVisible()
  await expect(ratings.locator('.likeBar')).toHaveAttribute('style', /88%/)
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateUseReturnYouTubeDislikes', false)
    await store.dispatch('updateHideVideoLikesAndDislikes', true)
  })
  await expect(ratings).toHaveCount(0)
  await page.evaluate(() => window.$store.dispatch('updateHideVideoLikesAndDislikes', false))
  await expect(ratings.locator('.dislikeCount')).toHaveText('2')
  await expect(page.locator(`${activeTab} .externalMediaDetails`)).toContainText('4 comments')
  await expect(page.locator(`${activeTab} .externalMediaDetails`)).toContainText('3 reposts')
  await expect(page.locator(`${activeTab} .externalMediaDetails`)).toContainText('5 saves')
  await expect(page.locator(`${activeTab} .externalMediaDetails .externalMediaMetrics`).last().locator('.statIcon')).toHaveCount(3)
  await expect(page.locator(`${activeTab} .externalMediaDetails`)).toContainText('People & Blogs')
  await expect(page.locator(`${activeTab} .externalMediaDetails`)).toContainText('Age restricted')
  await expect(page.locator(`${activeTab} .externalMediaExtra`)).toContainText('Example series')
  await expect(page.locator(`${activeTab} .externalMediaExtra`)).toContainText('Example album')
  await expect(page.locator(`${activeTab} .externalMediaExtra`)).toContainText('Release date')
  await waitForPlayback(page)
  const externalMedia = page.locator(`${activeTab} .externalMedia`)
  const player = externalMedia.locator('.videoPlayer')
  await player.hover()
  await player.locator('video.player').evaluate(video => video.pause())
  await player.locator('.shaka-seek-bar-container').hover({ position: { x: 120, y: 4 } })
  await expect(player.locator('.shaka-player-ui-thumbnail-image-container')).toBeVisible()
  await player.locator('video.player').evaluate(video => {
    video.currentTime = 0
    video.dispatchEvent(new Event('timeupdate'))
  })
  const chaptersButton = player.locator('.shaka-controls-button-panel .ft-chapters-button')
  const chaptersPanel = externalMedia.locator('.watchVideoChaptersPanel')
  // While the panel opens, it clips its content and Playwright scrolls it to
  // reach a button. The button moves once the panel grows past it, which can
  // happen between mousedown and mouseup, so wait for the panel to open.
  // A forced click skips the stability check, so first wait for the player
  // to finish sliding back after a previous panel closed, or the click lands
  // on the seek bar where the button was.
  const openChapters = async () => {
    await chaptersButton.click({ trial: true })
    await chaptersButton.click({ force: true })
    await expect(chaptersPanel).toHaveCount(1)
    await expect(chaptersPanel).not.toHaveClass(/chapters-panel-enter-active/)
  }
  await expect(externalMedia.locator('.watchVideoChaptersPanel')).toHaveCount(0)
  await expect(chaptersButton).toHaveAttribute('aria-label', 'Open Chapters')
  await expect(chaptersButton.locator('.ft-chapters-current-title')).toHaveText('Chapters')
  await openChapters()
  await expect(externalMedia.locator('.watchVideoChaptersPanel')).toContainText('Main segment')
  await expect(externalMedia.locator('.watchVideoChaptersPanel [aria-current="true"]')).toHaveCount(0)
  await expect(chaptersButton).toHaveAttribute('aria-label', 'Close Chapters')
  await externalMedia.locator('.watchVideoChaptersPanel').getByRole('button', { name: 'Close Chapters' }).click()
  await expect(externalMedia.locator('.watchVideoChaptersPanel')).toHaveCount(0)
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
  await expect(player.locator('.ftVideoPlayer')).not.toHaveClass(/scrollMiniPlayer/)
  await expect(chaptersButton).toHaveAttribute('aria-label', 'Open Chapters')
  await openChapters()
  await externalMedia.locator('.watchVideoChaptersPanel').getByRole('button', { name: /^Main segment/ }).click()
  await expect.poll(() => player.locator('video.player').evaluate(video => video.currentTime)).toBeGreaterThanOrEqual(10)
  const seekBar = player.locator('.shaka-seek-bar-container')
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
  await expect(player.locator('.ftVideoPlayer')).not.toHaveClass(/scrollMiniPlayer/)
  await player.hover()
  await seekBar.hover({ position: { x: Math.floor((await seekBar.boundingBox()).width * 0.8), y: 4 } })
  await expect(player.locator('.ft-chapter-preview')).toHaveText('Main segment')
  await expect(player.locator('.ft-chapter-preview')).toBeVisible()
  await externalMedia.locator('.watchVideoChaptersPanel').getByRole('button', { name: 'Copy link at 0:10' }).click()
  await expect.poll(() => app.electronApp.evaluate(({ clipboard }) => clipboard.readText())).toBe(`${mediaUrl}?t=10`)
  await externalMedia.locator('.watchVideoChaptersPanel').getByRole('button', { name: 'Close Chapters' }).click()
  // The sidebar column collapses once the panel has animated out, which moves
  // the share button and would move its menu during the click.
  await expect(externalMedia.locator('.videoLayout')).toHaveClass(/noSidebar/)
  await expect(player.locator('.fullscreenSponsorBlockToggle, .ft-shaka-sponsorblock-button')).toHaveCount(0)
  await expect(player.locator('.playerFullscreenTitleOverlay')).not.toHaveAttribute('role', 'button')
  await expect(player.locator('.theatre-button')).toBeHidden()
  const shareButton = externalMedia.getByRole('button', { name: 'Share Video' }).first()
  await shareButton.click()
  await expect(externalMedia.getByRole('button', { name: 'Copy Link', exact: true })).toBeVisible()
  await expect(externalMedia.getByRole('button', { name: 'Copy Embed' })).toHaveCount(0)
  await externalMedia.getByRole('button', { name: 'Copy Link', exact: true }).click()
  await expect.poll(() => app.electronApp.evaluate(({ clipboard }) => clipboard.readText())).toBe(mediaUrl)
  expect(sponsorBlockRequests).toEqual([])
  await expect(page.locator(`${sel.activeTab} img.tabAvatar`)).toBeVisible()
  await expect(page.locator('.toast-holder .toast')).toHaveCount(0)
  await expect.poll(() => page.locator(`${activeTab} .externalMediaCreator img`).evaluate(image => image.complete && image.naturalWidth > 0)).toBe(true)
  await player.locator('.ftVideoPlayer').click({ position: { x: 20, y: 20 } })
  await page.keyboard.press('s')
  await expect(player.locator('.ftVideoPlayer')).toHaveClass(/fullWindow/)
  // Wait for the full-window animation so the click cannot miss a moving action.
  await expect(player.locator('.ftVideoPlayer')).not.toHaveClass(/presentationModeChanging/)
  await expect(player.locator('.fullscreenMetadataOverlay.open')).toHaveCount(0)
  await player.locator('.fullscreenShareAction').getByRole('button', { name: 'Share Video' }).click()
  const fullscreenShareDialog = page.getByRole('dialog', { name: 'Share Video' })
  await expect(fullscreenShareDialog.getByRole('button', { name: 'Copy Embed' })).toHaveCount(0)
  await fullscreenShareDialog.getByRole('button', { name: 'Copy Link' }).click()
  await expect.poll(() => app.electronApp.evaluate(({ clipboard }) => clipboard.readText())).toBe(mediaUrl)
  await page.keyboard.press('s')
  await page.setViewportSize({ width: 375, height: 667 })
  expect(await externalMedia.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  await expect(ratings.locator('.likeCount')).toHaveText('15')
  await expect(ratings.locator('.dislikeCount')).toHaveText('2')
  await page.evaluate(() => window.$store.dispatch('updateUiScale', 95))
  await expect(ratings).toBeVisible()
  expect(await externalMedia.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  await page.locator(`${activeTab} .externalMediaDetails`).screenshot({ path: testInfo.outputPath('external-media-details-phone-95.png') })
  await page.evaluate(() => window.$store.dispatch('updateUiScale', 100))
  await page.setViewportSize({ width: 1280, height: 720 })

  const args = (await readFile(capturedArgs, 'utf8')).trim().split('\n')
  expect(args).toContain(mediaUrl)
  expect(args).toContain('--write-subs')
  expect(args).toContain('--write-auto-subs')
  expect(args[args.indexOf('--sub-format') + 1]).toBe('vtt/srt/ttml/dfxp')
  expect(args).not.toContain('--extractor-args')
  expect(args[args.indexOf('--format') + 1]).toBe('bestvideo*+bestaudio/best,mhtml')

  await page.locator(sel.searchInput).fill(nextMediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  await expect(page.locator(`${activeTab} .externalMediaDetails h1`)).toHaveText('Another episode')
  await expect(metadata.locator('.publishedDate')).toHaveText('Jul 16, 2019')
  await expect(metadata.locator('.publishedTimeAgo')).toHaveText('7 years ago')
  await expect(metadata.locator('.videoViews')).toHaveText('0 views')
  await expect(ratings.locator('.likeCount')).toHaveText('1')
  await expect(ratings.locator('.dislikeCount')).toHaveText('0')
  await expect(ratings.locator('.likeBar')).toHaveAttribute('style', /100%/)
  await expect(page.locator(`${activeTab} .externalMediaCreator img`)).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => {
    const store = window.$store
    return store.getters.getTabById(store.getters.getActiveTabId)?.avatarUrl
  })).toBeNull()
  await waitForPlayback(page)
  await page.locator(`${activeTab} .videoPlayer video.player`).evaluate(video => video.pause())
  await expect(page.locator(`${sel.activeTab} .tabAvatar, ${sel.activeTab} .tabPageIcon`)).toBeVisible()
})

test('expands a metadata-only description card', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')

  const executable = path.join(app.userDataDir, 'external-media-metadata-only.sh')
  const mediaUrl = 'https://videos.example.test/metadata-only'
  const response = JSON.stringify({
    title: 'Metadata-only episode',
    description: '',
    dislike_count: 1,
    repost_count: 5,
    save_count: 5,
    license: 'Creative Commons',
    tags: ['documentary'],
    formats: [{ format_id: 'webm', url: DEMO_MEDIA_URL, protocol: 'https', ext: 'webm', vcodec: 'vp9', acodec: 'opus' }]
  })
  await writeFile(executable, [
    '#!/bin/sh',
    'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
    `printf '%s\\n' '${response}'`
  ].join('\n'))
  await chmod(executable, 0o755)
  await routeDemoMedia(page)
  await choosePickerPaths(app, page, { ytDlpPath: executable })
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateYtDlpSource', 'system')
    await store.dispatch('updateUiScale', 95)
  })

  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  await waitForPlayback(page)
  const ratings = page.locator(`${activeTab} .externalMediaDetails .likeBarContainer`)
  await expect(page.locator(`${activeTab} .publishedDate, ${activeTab} .publishedTimeAgo, ${activeTab} .videoViews`)).toHaveCount(0)
  await expect(ratings.locator('.likeCount')).toHaveCount(0)
  await expect(ratings.locator('.dislikeCount')).toHaveText('1')
  await expect(ratings.locator('.likeBar')).toHaveCount(0)
  const description = page.locator(`${activeTab} .externalMediaDescription`)
  await expect(description.getByRole('button', { name: 'Show more' })).toBeVisible()
  await description.getByRole('button', { name: 'Show more' }).click()
  await expect(description).not.toHaveClass(/\bshort\b/)
  await expect(description).toContainText('Creative Commons')
  await description.getByRole('button', { name: 'Show less' }).click()
  await expect(description).toHaveClass(/\bshort\b/)
  await expect(description.getByRole('button', { name: 'Show more' })).toBeVisible()
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateUseAITranslationCompletions', true)
    await store.dispatch('updateCurrentLocale', 'uk')
  })
  await expect(ratings.locator('.dislikeCount')).toHaveAttribute('aria-label', '1 дизлайк')
  await expect(page.locator(`${activeTab} .externalMediaDetails`)).toContainText('5 репостів')
  await expect(page.locator(`${activeTab} .externalMediaDetails`)).toContainText('5 збережень')
})

test('shows an upcoming external stream before formats are available', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')

  const executable = path.join(app.userDataDir, 'upcoming-external-yt-dlp.sh')
  const mediaUrl = 'https://videos.example.test/upcoming'
  const response = JSON.stringify({
    title: 'Upcoming stream',
    live_status: 'is_upcoming',
    release_timestamp: 1790870400,
    channel: 'Example creator',
    license: 'Creative Commons',
    formats: []
  })
  await writeFile(executable, [
    '#!/bin/sh',
    'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
    `printf '%s\\n' '${response}'`
  ].join('\n'))
  await chmod(executable, 0o755)
  await choosePickerPaths(app, page, { ytDlpPath: executable })
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateYtDlpSource', 'system')
  })

  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  await expect(page.locator(`${activeTab} .externalMediaDetails h1`)).toHaveText('Upcoming stream')
  await expect(page.locator(`${activeTab} .externalMediaDetails .likeBarContainer`)).toHaveCount(0)
  await expect(page.locator(`${activeTab} .externalMediaBadges`)).toContainText('Upcoming')
  await expect(page.locator(`${activeTab} .externalMediaDetails .publishedDate`)).toHaveCount(0)
  await expect(page.locator(`${activeTab} .publishedTimeAgo`)).toHaveCount(0)
  await expect(page.locator(`${activeTab} .externalMediaExtra`)).toContainText('Release date')
  await expect(page.locator(`${activeTab} .externalMediaExtra`)).toContainText('1 Oct 2026')
  const description = page.locator(`${activeTab} .externalMediaDescription`)
  // Short metadata-only descriptions show in full without a Show more button.
  await expect(description).toContainText('Creative Commons')
  await expect(description.getByRole('button', { name: 'Show more' })).toHaveCount(0)
  await expect(page.locator(`${activeTab} .videoPlayer`)).toHaveCount(0)
})

for (const layout of [
  { width: 1800, height: 1000, mediaUrl: 'https://soundcloud.com/example/unavailable' },
  { width: 1800, height: 400, mediaUrl: 'https://soundcloud.com/example/unavailable' }
]) {
  const { mediaUrl, viewingMode = 'default', hideChat = false, ...size } = layout
  test(`external media error keeps the loading panel bounds for ${mediaUrl} in ${viewingMode} mode${hideChat ? ' without chat' : ''} at ${size.width}×${size.height}`, { tag: '@scale' }, async ({ app, page, uiScale }, testInfo) => {
    await app.electronApp.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('twitch-sub-only-vod')
      ipcMain.handle('twitch-sub-only-vod', () => null)
      ipcMain.removeHandler('yt-dlp-get-playback-info')
      ipcMain.handle('yt-dlp-get-playback-info', () => new Promise(resolve => {
        globalThis.failExternalExtraction = () => resolve({ error: 'yt-dlp did not return any playable formats' })
      }))
    })
    await page.evaluate(async ({ viewingMode, hideChat }) => {
      const store = window.$store
      await store.dispatch('updateDefaultViewingMode', viewingMode)
      await store.dispatch('updateHideLiveChatReplay', hideChat)
    }, { viewingMode, hideChat })
    await page.locator(sel.searchInput).fill(mediaUrl)
    await page.locator(sel.searchInput).press('Enter')
    const loading = page.locator(`${activeTab} .externalMediaLoading`)
    await expect(loading).toBeVisible()
    await page.setViewportSize(size)
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const loadingBounds = await loading.boundingBox()
    await expect.poll(() => app.electronApp.evaluate(() => typeof globalThis.failExternalExtraction)).toBe('function')
    await app.electronApp.evaluate(() => globalThis.failExternalExtraction())
    const error = page.locator(`${activeTab} .externalMediaError`)
    await expect(error).toBeVisible()
    const errorBounds = await error.boundingBox()
    for (const dimension of ['x', 'y', 'width', 'height']) {
      expect.soft(Math.abs(loadingBounds[dimension] - errorBounds[dimension]), `${dimension}: loading ${loadingBounds[dimension]}, error ${errorBounds[dimension]}`).toBeLessThan(2)
    }
    for (const content of await error.locator('.externalMediaStateContent > *').all()) {
      const bounds = await content.boundingBox()
      expect.soft(bounds.y).toBeGreaterThanOrEqual(errorBounds.y - 1)
      expect.soft(bounds.y + bounds.height).toBeLessThanOrEqual(errorBounds.y + errorBounds.height + 1)
    }
    if (size.height === 400 && uiScale === 125) {
      await page.screenshot({ path: testInfo.outputPath('short-window-error.png') })
    }
    await expect(error.getByRole('button', { name: 'Retry', exact: true })).toBeVisible()
    await error.getByRole('button', { name: 'Retry', exact: true }).click()
    await expect(loading).toBeVisible()
    const retryBounds = await loading.boundingBox()
    // Clicking Retry can scroll the route to bring the button into view.
    for (const dimension of ['width', 'height']) {
      expect.soft(Math.abs(errorBounds[dimension] - retryBounds[dimension]), `${dimension}: error ${errorBounds[dimension]}, retry ${retryBounds[dimension]}`).toBeLessThan(2)
    }
  })
}

test('shows a recoverable extraction error in the player area', async ({ app, page }, testInfo) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')

  const executable = path.join(app.userDataDir, 'external-media-failing-yt-dlp.sh')
  const releaseGate = path.join(app.userDataDir, 'release-extraction')
  await writeFile(executable, [
    '#!/bin/sh',
    'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
    `while [ ! -f '${releaseGate}' ]; do sleep 0.1; done`,
    'printf "%s\\n" "ERROR: [generic] Unable to download webpage: HTTP Error 503: Service Unavailable. The handshake operation timed out (caused by TransportError: The handshake operation timed out)" >&2',
    'exit 1'
  ].join('\n'))
  await chmod(executable, 0o755)
  await routeDemoMedia(page)
  await choosePickerPaths(app, page, { ytDlpPath: executable })
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateYtDlpSource', 'system')
  })

  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(page.locator('body')).toHaveClass(defaultThemeClass('dark'))
  await page.locator(sel.searchInput).fill('https://videos.example.test/unavailable')
  await page.locator(sel.searchInput).press('Enter')
  const state = page.locator(`${activeTab} .externalMediaState`)
  await expect(state).toContainText('Fetching streams with yt-dlp…')
  await state.screenshot({ path: testInfo.outputPath('external-media-loading-dark.png') })
  await page.setViewportSize({ width: 375, height: 667 })
  try {
    for (const selector of ['.externalMediaLoading', '.externalMediaStateContent']) {
      const bounds = await page.locator(`${activeTab} ${selector}`).boundingBox()
      expect(bounds.x).toBeGreaterThanOrEqual(0)
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(375)
    }
  } finally {
    await writeFile(releaseGate, '')
  }
  await expect(state.locator('h1')).toHaveText('videos.example.test')
  await expect(state).toContainText('HTTP Error 503: Service Unavailable')
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(state.locator('.externalMediaDiagnostic')).toHaveCSS('text-align', 'center')
  for (const theme of ['dark', 'light']) {
    await page.emulateMedia({ colorScheme: theme })
    await expect(page.locator('body')).toHaveClass(defaultThemeClass(theme))
    await state.screenshot({ path: testInfo.outputPath(`external-media-error-${theme}.png`) })
  }
  await page.setViewportSize({ width: 375, height: 667 })
  await expect(state.locator('.externalMediaDiagnostic')).toHaveCSS('text-align', 'center')
  await state.screenshot({ path: testInfo.outputPath('external-media-error-phone.png') })
  expect(await state.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  const errorBounds = await state.boundingBox()
  const contentBounds = await state.locator('.externalMediaStateContent').boundingBox()
  expect(contentBounds.y + contentBounds.height).toBeLessThanOrEqual(errorBounds.y + errorBounds.height + 2)
  await state.getByRole('button', { name: 'Retry' }).scrollIntoViewIfNeeded()
  await expect(state.getByRole('button', { name: 'Retry' })).toBeInViewport()
  await rm(releaseGate)
  await state.getByRole('button', { name: 'Retry' }).click()
  await expect(state).toContainText('Fetching streams with yt-dlp…')
  await writeFile(releaseGate, '')
  await expect(state).toContainText('HTTP Error 503: Service Unavailable')
})

test('shows the extractor reason when external media has no formats', async ({ app, page }, testInfo) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')

  const executable = path.join(app.userDataDir, 'external-media-no-formats.sh')
  await writeFile(executable, [
    '#!/bin/sh',
    'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
    'printf "%s\\n" "WARNING: [Instagram] example: No CSRF token set by Instagram API" "WARNING: [Instagram] There is no video in this post" "WARNING: No video formats found!" "WARNING: Requested format is not available" >&2',
    `printf '%s\\n' '${JSON.stringify({ title: 'Example post', formats: [] })}'`
  ].join('\n'))
  await chmod(executable, 0o755)
  await choosePickerPaths(app, page, { ytDlpPath: executable })
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateYtDlpSource', 'system')
  })

  await page.locator(sel.searchInput).fill('https://www.instagram.com/p/example/')
  await page.locator(sel.searchInput).press('Enter')
  const diagnostic = page.locator(`${activeTab} .externalMediaError .externalMediaDiagnostic`)
  await expect(diagnostic).toHaveText('[Instagram] There is no video in this post')
  await page.locator(`${activeTab} .externalMediaError`).screenshot({ path: testInfo.outputPath('external-media-no-formats.png') })
})

test('plays a progressive external format when yt-dlp omits codec fields', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')

  const executable = path.join(app.userDataDir, 'external-media-missing-codecs.sh')
  const mediaUrl = 'https://clips.twitch.tv/example'
  const response = JSON.stringify({
    title: 'Example clip',
    formats: [{
      format_id: '360',
      url: DEMO_MEDIA_URL,
      protocol: 'https',
      ext: 'webm',
      height: 360
    }]
  })
  await writeFile(executable, [
    '#!/bin/sh',
    'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
    `printf '%s\\n' '${response}'`
  ].join('\n'))
  await chmod(executable, 0o755)
  await routeDemoMedia(page)
  await choosePickerPaths(app, page, { ytDlpPath: executable })
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateYtDlpSource', 'system')
  })

  await page.locator(sel.searchInput).fill(mediaUrl)
  await page.locator(sel.searchInput).press('Enter')
  await expect(page.locator(`${activeTab} .videoPlayer`)).toBeVisible({ timeout: 3000 })
  await waitForPlayback(page)
})

for (const [name, mediaUrl, format] of [
  ['a direct MP4 without codecs or dimensions', 'https://media.example.test/video.mp4', { format_id: 'mp4', ext: 'mp4' }],
  ['an Instagram video-only MP4', 'https://www.instagram.com/reel/example/', { format_id: 'dash-video', ext: 'mp4', vcodec: 'avc1.64001F', acodec: 'none', width: 720, height: 1280 }],
  ['a Streamable MP4 without an audio codec', 'https://streamable.com/example', { format_id: 'mp4', ext: 'mp4', vcodec: 'h264', width: 1280, height: 720 }]
]) {
  test(`plays ${name}`, async ({ app, page }) => {
    test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')

    const executable = path.join(app.userDataDir, 'external-media-direct-mp4.sh')
    const streamUrl = 'https://media.example.test/video.mp4'
    const response = JSON.stringify({
      title: name,
      formats: [{ ...format, url: streamUrl, protocol: 'https' }]
    })
    await writeFile(executable, [
      '#!/bin/sh',
      'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
      `printf '%s\\n' '${response}'`
    ].join('\n'))
    await chmod(executable, 0o755)
    const media = Buffer.from((await readFile(path.join(repoRoot, 'e2e', 'fixtures', 'media', 'post-live-video.mp4.b64'), 'utf8')).replaceAll('\n', ''), 'base64')
    await page.route(streamUrl, route => route.fulfill({
      contentType: 'video/mp4',
      headers: { 'content-length': String(media.length), 'accept-ranges': 'bytes' },
      body: media
    }))
    await choosePickerPaths(app, page, { ytDlpPath: executable })
    await page.evaluate(async () => {
      const store = window.$store
      await store.dispatch('updateYtDlpSource', 'system')
    })

    await page.locator(sel.searchInput).fill(mediaUrl)
    await page.locator(sel.searchInput).press('Enter')
    await expect(page.locator(`${activeTab} .videoPlayer`)).toBeVisible({ timeout: 20000 })
    await waitForPlayback(page)
  })
}

test('keeps protected media headers with a long external storyboard', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')

  const media = await readFile(DEMO_MEDIA_PATH)
  const receivedHeaders = []
  const captionHeaders = []
  const siblingHeaders = []
  const storyboardHeaders = []
  const redirectedStoryboardHeaders = []
  const server = createServer((request, response) => {
    if (request.url === '/foobar/ping') {
      siblingHeaders.push(request.headers)
      response.writeHead(204).end()
      return
    }
    if (request.url === '/storyboard.jpg') {
      storyboardHeaders.push(request.headers)
      response.writeHead(204).end()
      return
    }
    if (request.url === '/storyboard/1.jpg') {
      response.writeHead(302, { Location: '/foo/preview.jpg' }).end()
      return
    }
    if (request.url === '/foo/preview.jpg') {
      redirectedStoryboardHeaders.push(request.headers)
      response.writeHead(204).end()
      return
    }
    if (request.url === '/foo/captions.vtt') captionHeaders.push(request.headers)
    // Other local processes may probe the listening port; only record the stream.
    else if (request.url === '/foo/video.webm') receivedHeaders.push(request.headers)
    if (
      !request.headers.cookie?.includes('stream_session=test-token') ||
      request.headers.referer !== 'https://www.tiktok.com/' ||
      request.headers['user-agent'] !== 'yt-dlp-test-agent'
    ) {
      response.writeHead(403).end()
      return
    }
    if (request.url === '/foo/captions.vtt') {
      response.writeHead(200, { 'content-type': 'text/vtt' })
        .end('WEBVTT\n\n00:00:00.000 --> 00:00:30.000\nCaption text\n')
      return
    }
    response.writeHead(200, {
      'content-type': 'video/webm',
      'content-length': media.length,
      'accept-ranges': 'bytes'
    }).end(media)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))

  try {
    const executable = path.join(app.userDataDir, 'external-media-cookie-stream.sh')
    const streamUrl = `http://127.0.0.1:${server.address().port}/foo/video.webm`
    const captionUrl = `http://127.0.0.1:${server.address().port}/foo/captions.vtt`
    const siblingUrl = `http://127.0.0.1:${server.address().port}/foobar/ping`
    const storyboardUrl = `http://127.0.0.1:${server.address().port}/storyboard.jpg`
    const response = JSON.stringify({
      title: 'Cookie protected stream',
      requested_subtitles: {
        en: {
          ext: 'vtt',
          url: captionUrl,
          http_headers: { Referer: 'https://www.tiktok.com/', 'User-Agent': 'yt-dlp-test-agent' }
        }
      },
      subtitles: { en: [{ ext: 'vtt', url: captionUrl }] },
      formats: [{
        format_id: '360',
        url: streamUrl,
        protocol: 'http',
        ext: 'webm',
        height: 360,
        http_headers: { Referer: 'https://www.tiktok.com/', 'User-Agent': 'yt-dlp-test-agent' }
      }]
    })
    const storyboardResponse = JSON.stringify({
      ...JSON.parse(response),
      storyboard: {
        protocol: 'mhtml',
        width: 160,
        height: 90,
        fps: 1,
        rows: 1,
        columns: 1,
        http_headers: { Referer: 'https://www.tiktok.com/' },
        fragments: Array.from({ length: 300 }, (_, index) => ({
          url: `http://127.0.0.1:${server.address().port}/${index === 0 ? 'storyboard.jpg' : `storyboard/${index}.jpg`}`,
          duration: 1
        }))
      }
    })
    await writeFile(executable, [
      '#!/bin/sh',
      'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
      'previous=""',
      'for argument in "$@"; do',
      '  if [ "$previous" = "--cookies" ]; then',
      '    printf "127.0.0.1\\tFALSE\\t/foo\\tFALSE\\t4102444800\\tstream_session\\ttest-token\\n127.0.0.1\\tFALSE\\t/storyboard.jpg\\tFALSE\\t4102444800\\tpreview_session\\ttest-token\\n" > "$argument"',
      '  fi',
      '  previous="$argument"',
      'done',
    `printf '%s\\n' '${response}' '${storyboardResponse}'`
    ].join('\n'))
    await chmod(executable, 0o755)
    await choosePickerPaths(app, page, { ytDlpPath: executable })
    await page.evaluate(async () => {
      const store = window.$store
      await store.dispatch('updateYtDlpSource', 'system')
      await store.dispatch('updateEnableSubtitlesByDefault', true)
    })

    await page.locator(sel.searchInput).fill('https://www.tiktok.com/@example/video/123')
    await page.locator(sel.searchInput).press('Enter')
    await waitForPlayback(page)
    await expect.poll(() => captionHeaders.length).toBeGreaterThan(0)
    expect(receivedHeaders.length).toBeGreaterThan(0)
    expect(receivedHeaders.every(headers => headers.cookie?.includes('stream_session=test-token'))).toBe(true)
    expect(receivedHeaders.every(headers => headers.referer === 'https://www.tiktok.com/')).toBe(true)
    expect(receivedHeaders.every(headers => headers['user-agent'] === 'yt-dlp-test-agent')).toBe(true)
    await page.evaluate(async url => { await fetch(url, { mode: 'no-cors' }) }, storyboardUrl)
    expect(storyboardHeaders.length).toBe(1)
    expect(storyboardHeaders[0].referer).toBe('https://www.tiktok.com/')
    expect(storyboardHeaders[0].cookie).toBeUndefined()
    await page.evaluate(async url => { await fetch(url, { mode: 'no-cors' }) }, `http://127.0.0.1:${server.address().port}/storyboard/1.jpg`)
    expect(redirectedStoryboardHeaders.length).toBe(1)
    expect(redirectedStoryboardHeaders[0].cookie).toBeUndefined()
    expect(captionHeaders.every(headers => headers.cookie?.includes('stream_session=test-token'))).toBe(true)
    expect(captionHeaders.every(headers => headers.referer === 'https://www.tiktok.com/')).toBe(true)
    expect(captionHeaders.every(headers => headers['user-agent'] === 'yt-dlp-test-agent')).toBe(true)
    await page.evaluate(async url => { await fetch(url, { mode: 'no-cors' }) }, siblingUrl)
    expect(siblingHeaders.length).toBe(1)
    expect(siblingHeaders[0].cookie).toBeUndefined()
    expect(siblingHeaders[0].referer).not.toBe('https://www.tiktok.com/')
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
})

test('uses configured playback cookies for external streams', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')

  const media = await readFile(DEMO_MEDIA_PATH)
  const server = createServer((request, response) => {
    if (!request.headers.cookie?.includes('account_session=test-token')) {
      response.writeHead(403).end()
      return
    }
    response.writeHead(200, {
      'content-type': 'video/webm',
      'content-length': media.length,
      'accept-ranges': 'bytes'
    }).end(media)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))

  try {
    const executable = path.join(app.userDataDir, 'external-media-auth-stream.sh')
    const cookiePath = path.join(app.userDataDir, 'external-media-auth-cookies.txt')
    const streamUrl = `http://127.0.0.1:${server.address().port}/video.webm`
    const response = JSON.stringify({
      title: 'Authenticated stream',
      formats: [{ format_id: '360', url: streamUrl, protocol: 'http', ext: 'webm', height: 360 }]
    })
    await writeFile(cookiePath, '127.0.0.1\tFALSE\t/\tFALSE\t4102444800\taccount_session\ttest-token\n')
    await writeFile(executable, [
      '#!/bin/sh',
      'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
      `printf '%s\\n' '${response}'`
    ].join('\n'))
    await chmod(executable, 0o755)
    await choosePickerPaths(app, page, { ytDlpPath: executable, ytDlpPlaybackCookiesPath: cookiePath })
    await page.evaluate(async () => {
      const store = window.$store
      await store.dispatch('updateYtDlpSource', 'system')
      await store.dispatch('updateYtDlpPlaybackAuthMode', 'file')
      await store.dispatch('updateYtDlpCookieUses', ['playback'])
    })

    await page.locator(sel.searchInput).fill('https://www.tiktok.com/@example/video/123')
    await page.locator(sel.searchInput).press('Enter')
    await waitForPlayback(page)
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
})

test('deduplicates cookies separately for parent and subdomain streams', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')

  const server = createServer((request, response) => {
    const expectedCookie = request.headers.host.startsWith('media.localhost:')
      ? 'account_session=shared-token'
      : 'account_session=host-token'
    response.writeHead(request.headers.cookie === expectedCookie ? 200 : 403).end()
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))

  try {
    const executable = path.join(app.userDataDir, 'external-media-cookie-scopes.sh')
    const cookiePath = path.join(app.userDataDir, 'external-media-cookie-scopes.txt')
    const streamUrls = ['localhost', 'media.localhost'].map(host =>
      `http://${host}:${server.address().port}/video.webm`
    )
    const response = JSON.stringify({
      title: 'Cookie scopes',
      formats: streamUrls.map((url, index) => ({
        format_id: String(index), url, protocol: 'http', ext: 'webm', height: 360
      }))
    })
    await writeFile(cookiePath, [
      '.localhost\tTRUE\t/\tFALSE\t4102444800\taccount_session\tshared-token',
      'localhost\tFALSE\t/\tFALSE\t4102444800\taccount_session\thost-token',
      ''
    ].join('\n'))
    await writeFile(executable, [
      '#!/bin/sh',
      'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
      `printf '%s\\n' '${response}'`
    ].join('\n'))
    await chmod(executable, 0o755)
    await choosePickerPaths(app, page, { ytDlpPath: executable, ytDlpPlaybackCookiesPath: cookiePath })
    await page.evaluate(async () => {
      const store = window.$store
      await store.dispatch('updateYtDlpSource', 'system')
      await store.dispatch('updateYtDlpPlaybackAuthMode', 'file')
      await window.ftElectron.ytDlpGetPlaybackInfo('https://media.example.test/video', true)
    })

    for (const url of streamUrls) {
      expect(await page.evaluate(async streamUrl => (await fetch(streamUrl)).status, url), url).toBe(200)
    }
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
})

test('decodes and deduplicates format cookies for browser-authenticated external streams', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')

  const quotedCookies = 'space_token="a b"; quote_token="a\\"b"; slash_token="a\\\\b"; semi_token="a\\073b"; byte_token="a\\351b"'
  const expectedCookies = `account_session=test-token==; chain_token=test/value=; ${quotedCookies}`
  const media = await readFile(DEMO_MEDIA_PATH)
  const server = createServer((request, response) => {
    if (request.headers.cookie !== expectedCookies) {
      response.writeHead(403).end()
      return
    }
    response.writeHead(200, {
      'content-type': 'video/webm',
      'content-length': media.length,
      'accept-ranges': 'bytes'
    }).end(media)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))

  try {
    const executable = path.join(app.userDataDir, 'external-media-browser-auth.sh')
    const capturedArgs = path.join(app.userDataDir, 'external-media-browser-args.txt')
    const streamUrl = `http://127.0.0.1:${server.address().port}/video.webm`
    const response = JSON.stringify({
      title: 'Browser authenticated stream',
      formats: ['360', '720'].map(formatId => ({
        format_id: formatId,
        url: `${streamUrl}?format=${formatId}`,
        protocol: 'http',
        ext: 'webm',
        height: Number(formatId),
        cookies: `account_session="test-token=="; Domain=127.0.0.1; Path=/; chain_token="test\\057value\\075"; Domain=127.0.0.1; Path=/; ${quotedCookies}`
      }))
    })
    await writeFile(executable, [
      '#!/bin/sh',
      'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
      `printf '%s\\n' "$@" > '${capturedArgs}'`,
      `printf '%s\\n' '${response}'`
    ].join('\n'))
    await chmod(executable, 0o755)
    await choosePickerPaths(app, page, { ytDlpPath: executable })
    await page.evaluate(async () => {
      const store = window.$store
      await store.dispatch('updateYtDlpSource', 'system')
      await store.dispatch('updateYtDlpPlaybackAuthMode', 'browser')
      await store.dispatch('updateYtDlpPlaybackCookiesBrowser', 'firefox')
      await store.dispatch('updateYtDlpCookieUses', ['playback'])
    })

    await page.evaluate(async () => {
      await window.ftElectron.ytDlpGetPlaybackInfo('https://media.example.test/video', true)
    })
    expect(await page.evaluate(async url => (await fetch(url)).status, streamUrl)).toBe(200)

    await page.locator(sel.searchInput).fill('https://www.tiktok.com/@example/video/123')
    await page.locator(sel.searchInput).press('Enter')
    await waitForPlayback(page)
    const args = (await readFile(capturedArgs, 'utf8')).trim().split('\n')
    expect(args).toContain('--cookies-from-browser')
    expect(args).not.toContain('--cookies')
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
})

test('skips a TikTok codec unsupported by the player when a compatible stream exists', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')

  const executable = path.join(app.userDataDir, 'external-media-unsupported-codec.sh')
  const unsupportedUrl = 'https://codec.example.test/video.mp4'
  const response = JSON.stringify({
    title: 'Example short video',
    formats: [
      { format_id: 'vp9-540', url: DEMO_MEDIA_URL, protocol: 'https', ext: 'webm', vcodec: 'vp9', acodec: 'opus', width: 540, height: 960 },
      { format_id: 'bytevc1-720', url: unsupportedUrl, protocol: 'https', ext: 'mp4', vcodec: 'h265', acodec: 'aac', width: 720, height: 1280 }
    ]
  })
  await writeFile(executable, [
    '#!/bin/sh',
    'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
    `printf '%s\\n' '${response}'`
  ].join('\n'))
  await chmod(executable, 0o755)
  await routeDemoMedia(page)
  await page.route(unsupportedUrl, async route => route.fulfill({
    status: 200,
    contentType: 'video/mp4',
    body: await readFile(DEMO_MEDIA_PATH)
  }))
  await choosePickerPaths(app, page, { ytDlpPath: executable })
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateYtDlpSource', 'system')
  })

  await page.locator(sel.searchInput).fill('https://www.tiktok.com/@example/video/123')
  await page.locator(sel.searchInput).press('Enter')
  await waitForPlayback(page)
})

test('tries an accessible H.265 stream when another codec URL is blocked', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')

  const executable = path.join(app.userDataDir, 'external-media-h265-fallback.sh')
  const blockedUrl = 'https://codec.example.test/blocked.mp4'
  const fallbackUrl = 'https://codec.example.test/fallback.mp4'
  const response = JSON.stringify({
    title: 'Example short video',
    formats: [
      { format_id: 'h264-540', url: blockedUrl, protocol: 'https', ext: 'mp4', vcodec: 'h264', acodec: 'aac', width: 540, height: 960 },
      { format_id: 'h265-720', url: fallbackUrl, protocol: 'https', ext: 'mp4', vcodec: 'h265', acodec: 'aac', width: 720, height: 1280 }
    ]
  })
  await writeFile(executable, [
    '#!/bin/sh',
    'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
    `printf '%s\\n' '${response}'`
  ].join('\n'))
  await chmod(executable, 0o755)
  const mp4Base64 = await readFile(path.join(repoRoot, 'e2e', 'fixtures', 'media', 'post-live-video.mp4.b64'), 'utf8')
  const media = Buffer.from(mp4Base64.replaceAll('\n', ''), 'base64')
  await page.route(blockedUrl, route => route.fulfill({ status: 403 }))
  await page.route(fallbackUrl, route => route.fulfill({
    status: 200,
    contentType: 'video/mp4',
    headers: { 'content-length': String(media.length), 'accept-ranges': 'bytes' },
    body: media
  }))
  await choosePickerPaths(app, page, { ytDlpPath: executable })
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateYtDlpSource', 'system')
  })

  await page.locator(sel.searchInput).fill('https://www.tiktok.com/@example/video/123')
  await page.locator(sel.searchInput).press('Enter')
  await waitForPlayback(page)
})

test('plays an H.264 MP4 when yt-dlp supplies short codec names', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')

  const executable = path.join(app.userDataDir, 'external-media-h264.sh')
  const streamUrl = 'https://mp4.example.test/video.mp4'
  const response = JSON.stringify({
    title: 'Example H.264 video',
    formats: [{ format_id: 'h264-540', url: streamUrl, protocol: 'https', ext: 'mp4', vcodec: 'h264', acodec: 'aac', width: 540, height: 960 }]
  })
  await writeFile(executable, [
    '#!/bin/sh',
    'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
    `printf '%s\\n' '${response}'`
  ].join('\n'))
  await chmod(executable, 0o755)
  const mp4Base64 = await readFile(path.join(repoRoot, 'e2e', 'fixtures', 'media', 'post-live-video.mp4.b64'), 'utf8')
  const media = Buffer.from(mp4Base64.replaceAll('\n', ''), 'base64')
  await page.route(streamUrl, route => route.fulfill({
    status: 200,
    contentType: 'video/mp4',
    headers: { 'content-length': String(media.length), 'accept-ranges': 'bytes' },
    body: media
  }))
  await choosePickerPaths(app, page, { ytDlpPath: executable })
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateYtDlpSource', 'system')
  })

  await page.locator(sel.searchInput).fill('https://www.tiktok.com/@example/video/123')
  await page.locator(sel.searchInput).press('Enter')
  await waitForPlayback(page)
})

const musicCreatorAvatarUrl = 'https://audio.example.test/creator-avatar.png'
for (const [label, creatorMetadata, artist, avatar] of [
  ['uploader information', { uploader: 'Example Artist', uploader_avatar: musicCreatorAvatarUrl }, 'Example Artist', true],
  ['artist information', { artists: ['Example Artist', 'Guest artist'], channel: 'Record label', channel_avatar: musicCreatorAvatarUrl }, 'Example Artist, Guest artist', true],
  ['a single artist', { artist: 'Example Artist', uploader: 'Record label' }, 'Example Artist', false],
  ['channel information', { channel: 'Record label' }, 'Record label', false],
  ['no creator information', {}, '', false]
]) {
  test(`plays an audio-only SoundCloud HLS stream with ${label}`, async ({ app, page, attachScreenshot }) => {
    test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')

    const mediaUrl = 'https://soundcloud.com/example-artist/example-track'
    const playlistUrl = 'https://audio.example.test/playlist.m3u8'
    const segmentUrl = 'https://audio.example.test/segment.mp3'
    const executable = path.join(app.userDataDir, 'soundcloud-yt-dlp.sh')
    const response = JSON.stringify({
      title: 'Example Track',
      ...creatorMetadata,
      thumbnail: 'https://audio.example.test/artwork.svg',
      duration: 4,
      webpage_url: mediaUrl,
      formats: [
        { format_id: 'hls_mp3_1_0', url: playlistUrl, protocol: 'm3u8_native', ext: 'mp3', vcodec: 'none', acodec: 'mp3' },
        { format_id: 'http_mp3_1_0', url: segmentUrl, protocol: 'http', ext: 'mp3', vcodec: 'none', acodec: 'mp3' }
      ]
    })
    await writeFile(executable, [
      '#!/bin/sh',
      'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
      `printf '%s\\n' '${response}'`
    ].join('\n'))
    await chmod(executable, 0o755)
    await page.route(musicCreatorAvatarUrl, route => fulfillVisualFixture(route, 'avatar'))
    await page.route('https://audio.example.test/artwork.svg', route => fulfillVisualFixture(route, 'video-thumbnail'))
    await page.route(playlistUrl, route => route.fulfill({
      contentType: 'application/x-mpegurl',
      body: '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:4\n#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:4,\nsegment.mp3\n#EXT-X-ENDLIST\n'
    }))
    await page.route(segmentUrl, async route => route.fulfill({
      contentType: 'audio/mpeg',
      body: await readFile(path.join(repoRoot, 'e2e', 'fixtures', 'media', 'demo-audio.mp3'))
    }))
    await choosePickerPaths(app, page, { ytDlpPath: executable })
    await page.evaluate(async () => {
      const store = window.$store
      await store.dispatch('updateYtDlpSource', 'system')
    })

    await page.locator(sel.searchInput).fill(mediaUrl)
    await page.locator(sel.searchInput).press('Enter')
    await waitForPlayback(page)
    const player = page.locator(`${activeTab} .videoPlayer`)
    await expect(player.locator('video')).toHaveClass(/audioOnly/)
    const surface = player.locator('.musicAudioSurface')
    await expect(surface.locator('.musicAudioTitle')).toHaveText('Example Track')
    expect(await surface.locator('.musicAudioArtist').count()).toBe(artist ? 1 : 0)
    if (artist) await expect(surface.locator('.musicAudioArtist')).toHaveText(artist)
    expect(await surface.locator('.musicAudioAvatar').count()).toBe(avatar ? 1 : 0)
    expect(await surface.locator('.musicAudioCreator').count()).toBe(artist || avatar ? 1 : 0)
    if (avatar) {
      await expect(surface.locator('.musicAudioAvatar')).toHaveAttribute('src', musicCreatorAvatarUrl)
      await expect.poll(() => surface.locator('.musicAudioAvatar').evaluate(image => image.naturalWidth)).toBeGreaterThan(0)
      if (label === 'uploader information') await attachScreenshot('SoundCloud audio player creator information')
    }
    await expect(page.locator(`${activeTab} .externalMediaError`)).toHaveCount(0)
  })
}

test('does not show an audio-only player when a video site blocks its video streams', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')

  const executable = path.join(app.userDataDir, 'external-media-blocked-video.sh')
  const response = JSON.stringify({
    title: 'Example short video',
    formats: [
      { format_id: 'audio', url: DEMO_MEDIA_URL, protocol: 'https', ext: 'mp3', vcodec: 'none', acodec: 'mp3' },
      { format_id: 'video', url: 'https://blocked-video.example.test/stream.mp4', protocol: 'https', ext: 'mp4', vcodec: 'h264', acodec: 'aac', width: 576, height: 1024 }
    ]
  })
  await writeFile(executable, [
    '#!/bin/sh',
    'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
    `printf '%s\\n' '${response}'`
  ].join('\n'))
  await chmod(executable, 0o755)
  await routeDemoMedia(page)
  await page.route('https://blocked-video.example.test/stream.mp4', route => route.fulfill({ status: 403 }))
  await choosePickerPaths(app, page, { ytDlpPath: executable })
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateYtDlpSource', 'system')
  })

  await page.locator(sel.searchInput).fill('https://www.tiktok.com/@example/video/123')
  await page.locator(sel.searchInput).press('Enter')
  await expect(page.locator(`${activeTab} .externalMediaError`)).toBeVisible()
  await expect(page.locator(`${activeTab} .videoPlayer`)).toHaveCount(0)
})

test('plays an audio-only HLS stream from external media', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')

  const executable = path.join(app.userDataDir, 'external-media-audio-hls.sh')
  const manifestUrl = 'https://audio.example.test/playlist.m3u8'
  const segmentUrl = 'https://audio.example.test/segment.m4a'
  const response = JSON.stringify({
    title: 'Example audio show',
    formats: [{
      format_id: 'hls-audio',
      url: manifestUrl,
      manifest_url: manifestUrl,
      protocol: 'm3u8_native',
      ext: 'mp4',
      vcodec: 'none',
      acodec: 'mp4a.40.2'
    }]
  })
  await writeFile(executable, [
    '#!/bin/sh',
    'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
    `printf '%s\\n' '${response}'`
  ].join('\n'))
  await chmod(executable, 0o755)
  const media = Buffer.from((await readFile(path.join(repoRoot, 'e2e/fixtures/media/post-live-audio.m4a.b64'), 'utf8')).replaceAll('\n', ''), 'base64')
  await page.route(manifestUrl, route => route.fulfill({
    contentType: 'application/vnd.apple.mpegurl',
    body: `#EXTM3U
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
  await page.route(segmentUrl, route => route.fulfill({ contentType: 'audio/mp4', body: media }))
  await choosePickerPaths(app, page, { ytDlpPath: executable })
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateAmbientMode', true)
    await store.dispatch('updateYtDlpSource', 'system')
  })

  await page.locator(sel.searchInput).fill('https://www.mixcloud.com/example/show/')
  await page.locator(sel.searchInput).press('Enter')
  await expect.poll(async () => {
    const diagnostic = page.locator(`${activeTab} .externalMediaDiagnostic`)
    if (await diagnostic.count()) return await diagnostic.textContent()
    const video = page.locator(`${activeTab} .videoPlayer video`)
    return await video.count() && await video.evaluate(element => element.currentTime > 0)
      ? 'playing'
      : 'pending'
  }, { timeout: 20000 }).toBe('playing')
  await expect(page.locator(`${activeTab} .videoLayout`)).not.toHaveClass(/ambientModeActive/)
  await expect(page.locator(`${activeTab} .ambientLayoutCanvas`)).toBeHidden()
})

test('plays both streams when an external clip has separate audio and codec-free video', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')

  const executable = path.join(app.userDataDir, 'external-media-separate-tracks.sh')
  const videoUrl = 'https://coub.example.test/video.mp4'
  const audioUrl = 'https://coub.example.test/audio.m4a'
  const response = JSON.stringify({
    title: 'Example clip',
    formats: [
      { format_id: 'audio', url: audioUrl, protocol: 'https', ext: 'm4a', vcodec: 'none', acodec: 'mp4a.40.2' },
      { format_id: 'video', url: videoUrl, protocol: 'https', ext: 'mp4', acodec: 'none' }
    ]
  })
  await writeFile(executable, [
    '#!/bin/sh',
    'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
    `printf '%s\\n' '${response}'`
  ].join('\n'))
  await chmod(executable, 0o755)
  const videoBytes = Buffer.from((await readFile(path.join(repoRoot, 'e2e/fixtures/media/post-live-video.mp4.b64'), 'utf8')).replaceAll('\n', ''), 'base64')
  const audioBytes = Buffer.from((await readFile(path.join(repoRoot, 'e2e/fixtures/media/post-live-long-audio.m4a.b64'), 'utf8')).replaceAll('\n', ''), 'base64')
  await page.route(videoUrl, route => route.fulfill({ contentType: 'video/mp4', body: videoBytes }))
  await page.route(audioUrl, route => route.fulfill({ contentType: 'audio/mp4', body: audioBytes }))
  await choosePickerPaths(app, page, { ytDlpPath: executable })
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateYtDlpSource', 'system')
    await store.dispatch('updateWatchedPercentageThreshold', 100)
  })

  await page.locator(sel.searchInput).fill('https://coub.com/view/example')
  await page.locator(sel.searchInput).press('Enter')
  const video = page.locator(`${activeTab} .videoPlayer video`)
  const audio = page.locator(`${activeTab} .externalMediaCompanionAudio`)
  // Under load a poll round trip can take longer than the looping soundtrack
  // spends inside a short window, so watch its playback in the page.
  const playsAudioBetween = (min, max, timeout = 10000) => audio.evaluate((element, { min, max, timeout }) => new Promise(resolve => {
    const finish = result => {
      element.removeEventListener('timeupdate', check)
      clearTimeout(timer)
      resolve(result)
    }
    const check = () => {
      if (element.currentTime > min && element.currentTime < max && !element.paused) finish(true)
    }
    const timer = setTimeout(() => finish(false), timeout)
    element.addEventListener('timeupdate', check)
    check()
  }), { min, max, timeout })
  await expect.poll(() => video.evaluate(element => element.videoWidth).catch(() => 0), { timeout: 20000 }).toBeGreaterThan(0)
  await expect.poll(() => audio.evaluate(element => element.currentTime > 0 && !element.paused).catch(() => false), { timeout: 20000 }).toBe(true)
  await video.evaluate(element => {
    Object.defineProperty(element, 'duration', { configurable: true, value: 4 })
  })
  await audio.evaluate(element => {
    Object.defineProperty(element, 'duration', { configurable: true, value: 4 })
    element.dispatchEvent(new Event('loadedmetadata'))
  })
  await expect(video).toHaveJSProperty('loop', true)
  await video.evaluate(element => {
    Object.defineProperty(element, 'duration', { configurable: true, value: NaN })
  })
  await audio.evaluate(element => {
    Object.defineProperty(element, 'duration', { configurable: true, value: NaN })
    element.dispatchEvent(new Event('loadedmetadata'))
  })
  await expect(video).toHaveJSProperty('loop', true)
  await video.evaluate(element => { delete element.duration })
  await audio.evaluate(element => { delete element.duration })
  // The looping video fires real waiting and playing events of its own, so check
  // each simulated buffering event in one evaluation before one of them can run.
  expect(await video.evaluate((element, companion) => {
    companion.currentTime = 0
    // A real buffering pause may interrupt this play request.
    companion.play().catch(() => {})
    const playing = !companion.paused
    element.dispatchEvent(new Event('waiting'))
    const pausedWhileBuffering = companion.paused
    element.dispatchEvent(new Event('playing'))
    return { playing, pausedWhileBuffering, resumed: !companion.paused }
  }, await audio.elementHandle())).toEqual({ playing: true, pausedWhileBuffering: true, resumed: true })
  expect(await playsAudioBetween(2.5, Infinity, 20000)).toBe(true)
  await expect(video).toHaveJSProperty('loop', true)
  await expect.poll(() => video.evaluate(element => !element.paused)).toBe(true)
  expect(await playsAudioBetween(1, 3)).toBe(true)
  // The looping soundtrack never ends, so starting over counts as a full play.
  await expect.poll(async () => (await savedExternalEntry(page, 'https://coub.com/view/example'))?.isWatched, { timeout: 20000 }).toBe(true)
  const audioBeforeSeek = await video.evaluate((element, companion) => {
    element.currentTime = 0.5
    return companion.currentTime
  }, await audio.elementHandle())
  await expect.poll(() => video.evaluate(element => element.currentTime), { timeout: 5000 }).toBeGreaterThan(0.4)
  expect(await audio.evaluate(element => element.currentTime)).toBeGreaterThan(audioBeforeSeek - 0.25)
  expect(await playsAudioBetween(0, 1)).toBe(true)
  await expect(video).toHaveJSProperty('paused', false)
  await video.evaluate(element => element.pause())
  await expect.poll(() => audio.evaluate(element => element.paused)).toBe(true)
  await video.evaluate(element => element.play())
  await expect.poll(() => audio.evaluate(element => !element.paused)).toBe(true)
  await video.evaluate(element => element.pause())
  await expect.poll(() => audio.evaluate(element => element.paused)).toBe(true)
  await audio.evaluate(element => {
    element.play = () => {
      HTMLMediaElement.prototype.play.call(element).catch(() => {})
      element.pendingPlay = new Promise((_resolve, reject) => {
        element.addEventListener('pause', () => reject(new DOMException('Playback interrupted', 'AbortError')), { once: true })
      })
      return element.pendingPlay
    }
  })
  await video.evaluate(element => element.play())
  await expect.poll(() => audio.evaluate(element => !element.paused)).toBe(true)
  await video.evaluate(element => element.dispatchEvent(new Event('waiting')))
  await audio.evaluate(async element => {
    try { await element.pendingPlay } catch { /* the buffering pause interrupted play */ }
    await new Promise(resolve => setTimeout(resolve, 0))
  })
  await expect(video).toHaveJSProperty('paused', false)
  await video.evaluate(element => element.pause())
  await audio.evaluate(element => { element.play = () => Promise.reject(new DOMException('Autoplay blocked', 'NotAllowedError')) })
  // The blocked audio makes the player pause again, which may interrupt this play request.
  await video.evaluate(element => { element.playResult = element.play().then(() => null, error => error.name) })
  await expect.poll(() => video.evaluate(element => element.paused), { timeout: 1000 }).toBe(true)
  expect([null, 'AbortError']).toContain(await video.evaluate(element => element.playResult))
})

test.describe('with a playlist that removes watched entries', () => {
  const MEDIA_URL = 'https://clips.example.test/clip'
  test.use({
    seed: {
      playlists: [{
        _id: 'watch-later',
        playlistName: 'Watch later',
        protected: false,
        removeWatchedVideos: true,
        removeWatchedVideosThreshold: 50,
        videos: [{ videoId: MEDIA_URL, title: 'Clip', author: 'Example', authorId: '', lengthSeconds: 0, published: 1, timeAdded: 1, playlistItemId: 'item-1', type: 'video' }],
      }],
    },
  })

  test('the media page keeps an entry until the longer soundtrack\'s length is known', async ({ app, page }) => {
    test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
    let releaseAudio
    const audioReady = new Promise(resolve => { releaseAudio = resolve })
    await prepareCompanionAudioYtDlp(app, page, () => audioReady)
    const tab = await page.evaluate(url => window.ftElectron.tabs.create({ route: '/external-media', query: { url, playlistId: 'watch-later', playlistType: 'user', playlistItemId: 'item-1' }, makeActive: false }), MEDIA_URL)
    await page.locator(`.tab[data-tab-id="${tab.id}"]`).click()
    const video = page.locator(`${activeTab} .videoPlayer video`)
    const audio = page.locator(`${activeTab} .externalMediaCompanionAudio`)
    await expect.poll(() => video.evaluate(element => element.readyState).catch(() => 0)).toBeGreaterThanOrEqual(2)
    // Past half of the shorter video, which is only a small part of the soundtrack.
    await video.evaluate(element => { element.currentTime = element.duration * 0.55 })
    await video.evaluate(element => new Promise(resolve => {
      const onUpdate = () => {
        if (element.paused || element.currentTime <= element.duration * 0.55) return
        element.removeEventListener('timeupdate', onUpdate)
        element.pause()
        resolve()
      }
      element.addEventListener('timeupdate', onUpdate)
      element.play()
    }))
    expect(await audio.evaluate(element => Number.isFinite(element.duration))).toBe(false)
    expect(await page.evaluate(() => window.$store.getters.getPlaylist('watch-later').videos.map(video => video.playlistItemId))).toEqual(['item-1'])
    releaseAudio()
  })
})

test('uses companion audio only for a selected video-only legacy format', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')

  const executable = path.join(app.userDataDir, 'external-media-mixed-formats.sh')
  const videoUrl = 'https://coub.example.test/video.mp4'
  const audioUrl = 'https://coub.example.test/audio.m4a'
  const response = JSON.stringify({
    title: 'Mixed formats',
    formats: [
      { format_id: 'audio', url: audioUrl, protocol: 'https', ext: 'm4a', vcodec: 'none', acodec: 'mp4a.40.2' },
      { format_id: 'muxed', url: DEMO_MEDIA_URL, protocol: 'https', ext: 'webm', vcodec: 'vp9', acodec: 'opus', width: 640, height: 360, tbr: 100 },
      { format_id: 'video', url: videoUrl, protocol: 'https', ext: 'mp4', acodec: 'none', width: 1280, height: 720, tbr: 200 }
    ]
  })
  await writeFile(executable, [
    '#!/bin/sh',
    'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
    `printf '%s\\n' '${response}'`
  ].join('\n'))
  await chmod(executable, 0o755)
  await routeDemoMedia(page)
  const videoBytes = Buffer.from((await readFile(path.join(repoRoot, 'e2e/fixtures/media/post-live-video.mp4.b64'), 'utf8')).replaceAll('\n', ''), 'base64')
  const audioBytes = Buffer.from((await readFile(path.join(repoRoot, 'e2e/fixtures/media/post-live-long-audio.m4a.b64'), 'utf8')).replaceAll('\n', ''), 'base64')
  await page.route(videoUrl, route => route.fulfill({ contentType: 'video/mp4', body: videoBytes }))
  await page.route(audioUrl, route => route.fulfill({ contentType: 'audio/mp4', body: audioBytes }))
  await choosePickerPaths(app, page, { ytDlpPath: executable })
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateYtDlpSource', 'system')
  })

  await page.locator(sel.searchInput).fill('https://coub.com/view/mixed')
  await page.locator(sel.searchInput).press('Enter')
  const player = page.locator(`${activeTab} .videoPlayer`)
  const video = player.locator('video')
  const audio = page.locator(`${activeTab} .externalMediaCompanionAudio`)
  const selectedQuality = player.locator('.legacy-quality-button').first()
  await expect(selectedQuality).toHaveAttribute('shaka-status', '720p', { timeout: 20000 })
  await expect.poll(() => audio.evaluate(element => !element.paused && element.currentTime > 0)).toBe(true)
  await player.locator('.legacy-qualities .legacy-resolution').filter({ hasText: '360p' }).first().evaluate(element => element.click())
  await expect(selectedQuality).toHaveAttribute('shaka-status', '360p')
  await expect.poll(() => video.evaluate(element => !element.paused && element.readyState >= 2)).toBe(true)
  await video.evaluate(async element => { element.pause(); await element.play() })
  await audio.evaluate(element => {
    element.originalPlay = element.play
    element.playCalls = 0
    element.play = () => { element.playCalls++; return Promise.resolve() }
  })
  await video.evaluate(element => element.dispatchEvent(new Event('playing')))
  await expect(audio).toHaveJSProperty('playCalls', 0)
  await expect.poll(() => audio.evaluate(element => element.paused)).toBe(true)
  await audio.evaluate(element => { element.play = element.originalPlay })
  await player.locator('.legacy-qualities .legacy-resolution').filter({ hasText: '720p' }).first().evaluate(element => element.click())
  await expect(selectedQuality).toHaveAttribute('shaka-status', '720p')
  await expect.poll(() => audio.evaluate(element => !element.paused)).toBe(true)
})

for (const [name, videoCodec] of [
  ['uses a playable HLS variant when the master playlist is blocked', 'avc1.64001f'],
  ['keeps HLS video enabled when its codec metadata is missing', undefined]
]) {
  test(name, async ({ app, page }) => {
    test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')

    const executable = path.join(app.userDataDir, 'external-media-hls-variant.sh')
    const masterUrl = 'https://hls.example.test/master.m3u8'
    const variantUrl = 'https://hls.example.test/1080.m3u8'
    const segmentUrl = 'https://hls.example.test/segment.mp4'
    const response = JSON.stringify({
      title: 'Example HLS video',
      manifest_url: masterUrl,
      formats: [{
        format_id: 'hls-1080',
        url: variantUrl,
        manifest_url: masterUrl,
        protocol: 'm3u8_native',
        ext: 'mp4',
        vcodec: videoCodec,
        acodec: 'mp4a.40.2',
        width: 1920,
        height: 1080
      }]
    })
    await writeFile(executable, [
      '#!/bin/sh',
      'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
      `printf '%s\\n' '${response}'`
    ].join('\n'))
    await chmod(executable, 0o755)
    await page.route(masterUrl, route => route.fulfill({ status: 403 }))
    await page.route(variantUrl, route => route.fulfill({
      status: 200,
      contentType: 'application/vnd.apple.mpegurl',
      body: `#EXTM3U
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
    await choosePickerPaths(app, page, { ytDlpPath: executable })
    await page.evaluate(async () => {
      const store = window.$store
      await store.dispatch('updateYtDlpSource', 'system')
    })

    const variantRequested = page.waitForRequest(variantUrl)
    await page.locator(sel.searchInput).fill('https://www.dailymotion.com/video/example')
    await page.locator(sel.searchInput).press('Enter')
    await variantRequested
    await expect(page.locator(`${activeTab} .videoPlayer video`)).not.toHaveClass(/audioOnly/)
    await expect.poll(async () => {
      const diagnostic = page.locator(`${activeTab} .externalMediaDiagnostic`)
      if (await diagnostic.count()) return await diagnostic.textContent()
      const player = page.locator(`${activeTab} .videoPlayer`)
      const playbackTime = await player.count()
        ? await player.evaluate(el => el.querySelector('video')?.currentTime ?? 0)
        : 0
      return playbackTime > 0.2 ? 'playing' : 'pending'
    }, { timeout: 8_000 }).toBe('playing')
  })
}

test('passes yt-dlp headers to HLS media segments', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')

  const media = await readFile(path.join(repoRoot, 'e2e/fixtures/media/hls-1080.mp4'))
  const server = createServer((request, response) => {
    if (request.headers.referer !== 'https://www.dailymotion.com/') {
      response.writeHead(403).end()
      return
    }
    if (request.url === '/media/variant.m3u8') {
      response.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' }).end(`#EXTM3U
#EXT-X-TARGETDURATION:2
#EXT-X-VERSION:7
#EXT-X-MEDIA-SEQUENCE:0
#EXT-X-PLAYLIST-TYPE:VOD
#EXT-X-MAP:URI="segment.mp4"
#EXTINF:2,
segment.mp4
#EXT-X-ENDLIST
`)
      return
    }
    response.writeHead(200, {
      'content-type': 'video/mp4',
      'content-length': media.length,
      'accept-ranges': 'bytes'
    }).end(media)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))

  try {
    const executable = path.join(app.userDataDir, 'external-media-hls-headers.sh')
    const manifestUrl = `http://127.0.0.1:${server.address().port}/media/variant.m3u8`
    const response = JSON.stringify({
      title: 'Header protected HLS video',
      formats: [{
        format_id: 'hls-1080',
        url: manifestUrl,
        manifest_url: manifestUrl,
        protocol: 'm3u8_native',
        ext: 'mp4',
        vcodec: 'avc1.64001f',
        acodec: 'mp4a.40.2',
        width: 1920,
        height: 1080,
        http_headers: { Referer: 'https://www.dailymotion.com/' }
      }]
    })
    await writeFile(executable, [
      '#!/bin/sh',
      'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
      `printf '%s\\n' '${response}'`
    ].join('\n'))
    await chmod(executable, 0o755)
    await choosePickerPaths(app, page, { ytDlpPath: executable })
    await page.evaluate(async () => {
      const store = window.$store
      await store.dispatch('updateYtDlpSource', 'system')
    })

    await page.locator(sel.searchInput).fill('https://www.dailymotion.com/video/example')
    await page.locator(sel.searchInput).press('Enter')
    await waitForPlayback(page)
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
})

test.describe('with a followed podcast feed', () => {
  const FEED_URL = 'https://feeds.example.test/podcast.xml'
  const EPISODES = ['https://media.example.test/episode-1', 'https://media.example.test/episode-2']
  const THUMBNAIL = 'https://feeds.example.test/thumbnail.svg'
  test.use({
    seed: {
      settings: {
        fetchSubscriptionsAutomatically: false,
        enableRssFeeds: true,
        followedRssFeeds: [{ url: FEED_URL, title: 'Example podcast' }]
      }
    }
  })

  test('the watch queue plays feed episodes between YouTube videos', async ({ app, page }) => {
    test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
    await mockPlayableWatchPage(app, page)
    await prepareTwitchYtDlp(app, page, 'https://media.example.test/', false)
    // Registered last, so it takes precedence over the catch-all routes of the mocks.
    await page.route(FEED_URL, route => route.fulfill({
      contentType: 'application/rss+xml',
      body: `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>Example podcast</title><link>https://media.example.test/</link>
${EPISODES.map((url, index) => `<item><title>Episode ${index + 1}</title><link>${url}</link>` +
  `<description><![CDATA[<img src="${THUMBNAIL}">]]></description>` +
  `<pubDate>${new Date(Date.now() - (index + 1) * 3600000).toUTCString()}</pubDate><guid>${url}</guid></item>`).join('\n')}
</channel></rss>`
    }))
    await page.route(THUMBNAIL, route => fulfillVisualFixture(route, 'video-thumbnail'))

    await goTo(page, 'subscriptions')
    await page.locator('[data-rss-feeds-tab]').click()
    for (const title of ['Episode 1', 'Episode 2']) {
      await page.locator('#subscriptionsPanel .ft-list-item').filter({ hasText: title }).locator('.title').click({ button: 'right' })
      await page.locator('.contextMenu').getByRole('menuitem', { name: 'Add to Queue' }).click()
    }
    await page.evaluate(() => window.$store.commit('addVideoToWatchQueue', {
      video: { videoId: 'jNQXAC9IVRw', title: 'Me at the zoo', author: 'jawed', lengthSeconds: 19 }
    }))

    const video = await openMockedVideo(page)
    const queue = page.locator(`${activeTab} .watchQueue`)
    await expect(queue.locator('.queueItem h3')).toHaveText(['Episode 1', 'Episode 2', 'Me at the zoo'])
    // Queued media starts even where videos don't start automatically.
    await page.evaluate(() => window.$store.dispatch('updateAutoplayVideos', false))
    const currentRoute = () => page.evaluate(() => {
      const { path, query } = window.$router.currentRoute.value
      return query.url ? `${path}?url=${query.url}` : path
    })
    const playsToTheEnd = async () => {
      await expect.poll(() => video.evaluate(element => element.paused === false && element.readyState > 0).catch(() => false)).toBe(true)
      await video.evaluate(element => { element.currentTime = element.duration - 0.1 })
    }

    for (const [index, episode] of EPISODES.entries()) {
      await playsToTheEnd()
      await expect.poll(currentRoute).toBe(`/external-media?url=${episode}`)
      await expect(page.locator(`${activeTab} .externalMedia .watchQueue .queueItem h3`))
        .toHaveText(index === 0 ? ['Episode 2', 'Me at the zoo'] : ['Me at the zoo'])
      if (index === 0) {
        // Like the feed, the queue leaves out thumbnails while they are hidden.
        const thumbnail = page.locator(`${activeTab} .externalMedia .watchQueue img[src="${THUMBNAIL}"]`)
        await expect(thumbnail).toHaveCount(1)
        await page.evaluate(() => window.$store.dispatch('updateThumbnailPreference', 'hidden'))
        await expect(thumbnail).toHaveCount(0)
      }
    }
    await playsToTheEnd()
    await expect.poll(currentRoute).toBe('/watch/jNQXAC9IVRw')
    await expect.poll(() => video.evaluate(element => element.paused === false).catch(() => false)).toBe(true)
    await expect(queue).toHaveCount(0)
    expect(await page.evaluate(() => window.$store.getters.getWatchQueueLength)).toBe(0)
  })
})

test.describe('with a playlist of podcast episodes', () => {
  const EPISODES = ['https://media.example.test/episode-1', 'https://media.example.test/episode-2']
  const entry = (videoId, playlistItemId, title) => ({ videoId, title, author: 'Example podcast', authorId: '', lengthSeconds: 30, published: 1, timeAdded: 1, playlistItemId, type: 'video' })
  test.use({
    seed: {
      playlists: [{
        _id: 'listen-later',
        playlistName: 'Listen later',
        protected: false,
        removeWatchedVideos: true,
        videos: [
          { ...entry('jNQXAC9IVRw', 'item-video', 'Me at the zoo'), author: 'jawed', authorId: 'UC4QobU6STFB0P71PMvOGN5A', lengthSeconds: 19 },
          entry(EPISODES[0], 'item-1', 'Episode 1'),
          entry(EPISODES[1], 'item-2', 'Episode 2'),
        ],
      }],
    }
  })

  test('a playlist continues from YouTube videos through its episodes and removes them once watched', async ({ app, page }) => {
    test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
    await mockPlayableWatchPage(app, page)
    await prepareTwitchYtDlp(app, page, 'https://media.example.test/', false)
    const tab = await page.evaluate(() => window.ftElectron.tabs.create({ route: '/watch/jNQXAC9IVRw?playlistId=listen-later&playlistType=user&playlistItemId=item-video', makeActive: false }))
    await page.locator(`.tab[data-tab-id="${tab.id}"]`).click()
    const video = await waitForPlayback(page)
    const currentRoute = () => page.evaluate(() => {
      const { path, query } = window.$router.currentRoute.value
      return { path, ...query }
    })
    const playsToTheEnd = async () => {
      await expect.poll(() => video.evaluate(element => element.paused === false && element.readyState > 0).catch(() => false)).toBe(true)
      await video.evaluate(element => { element.currentTime = element.duration - 0.1 })
    }
    const entries = () => page.evaluate(() => window.$store.getters.getPlaylist('listen-later').videos.map(video => video.playlistItemId))

    // The watch page continues with the next entry on the media page, which starts it.
    await playsToTheEnd()
    await expect.poll(currentRoute).toEqual({ path: '/external-media', url: EPISODES[0], playlistId: 'listen-later', playlistType: 'user', playlistItemId: 'item-1' })
    await playsToTheEnd()
    await expect.poll(currentRoute).toEqual({ path: '/external-media', url: EPISODES[1], playlistId: 'listen-later', playlistType: 'user', playlistItemId: 'item-2' })
    // Like the watch page, the media page removes watched entries.
    await expect.poll(entries).toEqual(['item-2'])
    await playsToTheEnd()
    await expect.poll(entries).toEqual([])
    // The last entry ends the playlist. The entry goes at the watched
    // threshold, before the media ends and could continue elsewhere.
    await expect.poll(() => video.evaluate(element => element.ended)).toBe(true)
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    expect((await currentRoute()).url).toBe(EPISODES[1])
  })
})

test.describe('with a playlist that mixes episodes and videos', () => {
  const EPISODES = ['https://media.example.test/episode-1', 'https://media.example.test/episode-2', 'https://media.example.test/episode-3']
  const entry = (videoId, playlistItemId, title) => ({ videoId, title, author: 'Example podcast', authorId: '', lengthSeconds: 30, published: 1, timeAdded: 1, playlistItemId, type: 'video' })
  const VIDEO = { ...entry('jNQXAC9IVRw', 'item-video', 'Me at the zoo'), author: 'jawed', authorId: 'UC4QobU6STFB0P71PMvOGN5A', lengthSeconds: 19 }
  // Media opened by a skip or the playlist still starts, unlike media the user opens.
  test.use({ seed: { settings: { autoplayVideos: false }, playlists: [{ _id: 'mixed', playlistName: 'Mixed', protected: false, videos: [entry(EPISODES[0], 'item-1', 'Episode 1'), VIDEO, entry(EPISODES[1], 'item-2', 'Episode 2')] }] } })

  /** @param {import('@playwright/test').Page} page */
  function currentRoute(page) {
    return page.evaluate(() => {
      const { path, query } = window.$router.currentRoute.value
      return { path, ...query }
    })
  }

  /** @param {import('@playwright/test').Page} page */
  async function expectPlaying(page) {
    await expect.poll(() => page.locator(`${activeTab} video`).evaluate(element => element.paused === false && element.readyState > 0).catch(() => false)).toBe(true)
  }

  /** @param {import('@playwright/test').Page} page */
  async function playToTheEnd(page) {
    await expectPlaying(page)
    await page.locator(`${activeTab} video`).evaluate(element => { element.currentTime = element.duration - 0.1 })
  }

  test('skips back to episodes and returns to the playlist after the queue on either page', async ({ app, page }) => {
    test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
    await mockPlayableWatchPage(app, page)
    await prepareTwitchYtDlp(app, page, 'https://media.example.test/', false)
    const tab = await page.evaluate(() => window.ftElectron.tabs.create({ route: '/watch/jNQXAC9IVRw?playlistId=mixed&playlistType=user&playlistItemId=item-video', makeActive: false }))
    await page.locator(`.tab[data-tab-id="${tab.id}"]`).click()
    await expect(page.locator(`${activeTab} video`)).toHaveCount(1)
    await page.locator(`${activeTab} video`).evaluate(element => element.play())
    await expectPlaying(page)

    // Skipping back while the video plays starts the episode before it on its own page.
    await (await watchViewHandle(page, tab.id)).evaluate(view => view.handleSkipToPrev())
    await expect.poll(() => currentRoute(page)).toEqual({ path: '/external-media', url: EPISODES[0], playlistId: 'mixed', playlistType: 'user', playlistItemId: 'item-1' })
    await expectPlaying(page)

    // Like on the watch page, skipping on from a paused episode leaves the next entry paused.
    await page.locator(`${activeTab} video`).evaluate(element => element.pause())
    await page.keyboard.press('Shift+N')
    await expect.poll(() => currentRoute(page)).toEqual({ path: '/watch/jNQXAC9IVRw', playlistId: 'mixed', playlistType: 'user', playlistItemId: 'item-video' })
    await expect.poll(() => page.locator(`${activeTab} video`).evaluate(element => element.readyState).catch(() => 0)).toBeGreaterThanOrEqual(2)
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    expect(await page.locator(`${activeTab} video`).evaluate(element => element.paused)).toBe(true)
    await (await watchViewHandle(page, tab.id)).evaluate(view => view.handleSkipToPrev())
    await expect.poll(() => currentRoute(page)).toEqual({ path: '/external-media', url: EPISODES[0], playlistId: 'mixed', playlistType: 'user', playlistItemId: 'item-1' })
    await playWhenLoaded(page.locator(`${activeTab} video`))
    await expectPlaying(page)

    // A video queued on the media page plays first, then the watch page continues the playlist.
    await page.evaluate(() => window.$store.commit('addVideoToWatchQueue', { video: { videoId: 'jNQXAC9IVRw', title: 'Me at the zoo', author: 'jawed', lengthSeconds: 19 } }))
    await playToTheEnd(page)
    await expect.poll(() => currentRoute(page)).toEqual({ path: '/watch/jNQXAC9IVRw' })
    await playToTheEnd(page)
    await expect.poll(() => currentRoute(page)).toEqual({ path: '/watch/jNQXAC9IVRw', playlistId: 'mixed', playlistType: 'user', playlistItemId: 'item-video' })

    // An episode queued on the watch page plays first, then the media page continues the playlist.
    await page.evaluate(url => window.$store.commit('addVideoToWatchQueue', { video: { videoId: url, title: 'Episode 3', author: 'Example podcast', route: { path: '/external-media', query: { url } } } }), EPISODES[2])
    await playToTheEnd(page)
    await expect.poll(() => currentRoute(page)).toEqual({ path: '/external-media', url: EPISODES[2] })
    await playToTheEnd(page)
    await expect.poll(() => currentRoute(page)).toEqual({ path: '/external-media', url: EPISODES[1], playlistId: 'mixed', playlistType: 'user', playlistItemId: 'item-2' })
    await expectPlaying(page)

    // The media page skips back through the playlist too, and the video before the episode starts.
    await page.keyboard.press('Shift+P')
    await expect.poll(() => currentRoute(page)).toEqual({ path: '/watch/jNQXAC9IVRw', playlistId: 'mixed', playlistType: 'user', playlistItemId: 'item-video' })
    await expectPlaying(page)
  })

  test('a playlist set to Music Mode plays in it on either page until the player turns it off or the tab leaves it', async ({ app, page }) => {
    test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
    await mockPlayableWatchPage(app, page)
    await prepareTwitchYtDlp(app, page, 'https://media.example.test/', false)
    await page.evaluate(async entries => {
      const store = window.$store
      await store.dispatch('updateDefaultPlayback', 2)
      await store.dispatch('updatePlaylist', { _id: 'mixed', musicMode: true })
      for (const entry of entries) await store.dispatch('updateHistory', entry)
    }, [VIDEO, entry(EPISODES[0], 'item-1', 'Episode 1'), entry(EPISODES[1], 'item-2', 'Episode 2')]
      .map(video => ({ ...video, watchProgress: 10, timeWatched: Date.now(), isLive: false })))
    const tab = await page.evaluate(() => window.ftElectron.tabs.create({ route: '/watch/jNQXAC9IVRw?playlistId=mixed&playlistType=user&playlistItemId=item-video', makeActive: false }))
    await page.locator(`.tab[data-tab-id="${tab.id}"]`).click()
    /** The entries load paused, so they stay where they start. */
    const expectStart = async (path, position, rate) => {
      await expect.poll(() => currentRoute(page)).toMatchObject(path.startsWith('/watch/') ? { path } : { path: '/external-media', url: path })
      await expect.poll(() => page.locator(`${activeTab} video`).evaluate(element => (
        element.readyState >= 2 && [Math.round(element.currentTime), element.playbackRate]
      )).catch(() => false)).toEqual([position, rate])
      await expect(page.locator('.musicModeIndicator')).toHaveCount(rate === 1 ? 1 : 0)
    }
    const watchPage = () => watchViewHandle(page, tab.id)

    await expectStart('/watch/jNQXAC9IVRw', 0, 1)
    await (await watchPage()).evaluate(view => view.handleSkipToPrev())
    await expectStart(EPISODES[0], 0, 1)
    await page.keyboard.press('Shift+N')
    await expectStart('/watch/jNQXAC9IVRw', 0, 1)

    // Turning it off in the player lasts for the rest of the playlist.
    await page.evaluate(tabId => window.$store.commit('setTabMusicMode', { tabId, value: false }), tab.id)
    await expectStart('/watch/jNQXAC9IVRw', 0, 2)
    await page.keyboard.press('Shift+N')
    await expectStart(EPISODES[1], 10, 2)

    await page.keyboard.press('Shift+P')
    await expectStart('/watch/jNQXAC9IVRw', 10, 2)

    // Videos outside the playlist keep the usual speed and position, and returning to it starts its Music Mode again.
    const watch = await watchPage()
    const open = query => watch.evaluate((view, query) => view.tabRouter.push({ path: '/watch/jNQXAC9IVRw', query }), query)
    await open({})
    await expect.poll(() => watch.evaluate(view => view.watchingPlaylist)).toBe(false)
    await expectStart('/watch/jNQXAC9IVRw', 10, 2)
    await open({ playlistId: 'mixed', playlistType: 'user', playlistItemId: 'item-video' })
    await expectStart('/watch/jNQXAC9IVRw', 0, 1)
  })

  test('the media page follows the watch page\'s Autoplay choice for the playlist', async ({ app, page }) => {
    test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
    await mockPlayableWatchPage(app, page)
    await prepareTwitchYtDlp(app, page, 'https://media.example.test/', false)
    await page.evaluate(() => window.$store.dispatch('updateAutoplayPlaylists', false))
    const tab = await page.evaluate(() => window.ftElectron.tabs.create({ route: '/watch/jNQXAC9IVRw?playlistId=mixed&playlistType=user&playlistItemId=item-video', makeActive: false }))
    await page.locator(`.tab[data-tab-id="${tab.id}"]`).click()
    await expect(page.locator(`${activeTab} video`)).toHaveCount(1)
    await page.locator(`${activeTab} video`).evaluate(element => element.play())
    await expectPlaying(page)

    // An episode queued while the playlist plays, and the button switched on for the playlist after it
    await page.evaluate(url => window.$store.commit('addVideoToWatchQueue', { video: { videoId: url, title: 'Episode 3', author: 'Example podcast', route: { path: '/external-media', query: { url } } } }), EPISODES[2])
    const player = page.locator(`${activeTab} .ftVideoPlayer`)
    const toggle = player.locator('.shaka-controls-button-panel > .autoplay-toggle')
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await player.hover()
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')

    // The media page plays the episode and then continues the playlist.
    await playToTheEnd(page)
    await expect.poll(() => currentRoute(page)).toEqual({ path: '/external-media', url: EPISODES[2] })
    await playToTheEnd(page)
    await expect.poll(() => currentRoute(page)).toEqual({ path: '/external-media', url: EPISODES[1], playlistId: 'mixed', playlistType: 'user', playlistItemId: 'item-2' })
    await expectPlaying(page)
  })

  test('the media page lists the playlist beside the episode and in a phone sheet', async ({ app, page, attachScreenshot }) => {
    test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
    await prepareTwitchYtDlp(app, page, 'https://media.example.test/', false)
    const tab = await page.evaluate(url => window.ftElectron.tabs.create({ route: '/external-media', query: { url, playlistId: 'mixed', playlistType: 'user', playlistItemId: 'item-1' }, makeActive: false }), EPISODES[0])
    // The tab plays the playlist shuffled, which the panel lists in its saved order.
    await page.evaluate(tabId => window.$store.commit('setPlaylistSession', {
      tabId,
      value: { key: 'user:mixed', shuffle: true, shuffleFromDefault: false, loop: false, order: ['item-1', 'item-2', 'item-video'] },
    }), tab.id)
    const playingOrder = () => page.evaluate(tabId => window.$store.getters.getPlaylistSession(tabId)?.order, tab.id)
    await page.locator(`.tab[data-tab-id="${tab.id}"]`).click()
    const panel = page.locator(`${activeTab} .externalMedia .sidebarArea .watchVideoPlaylist`)
    const rows = panel.locator('.playlistItem')
    const playing = rows.filter({ has: page.locator('.videoIndexIcon') })
    await expect(rows.locator('.h3Title')).toHaveText(['Episode 1', 'Me at the zoo', 'Episode 2'])
    await expect(playing.locator('.h3Title')).toHaveText('Episode 1')
    await expect(page.locator(`${activeTab} .externalMedia video`)).toHaveCount(1)
    await attachScreenshot('media page playlist panel')

    // Another entry opens from the panel, which stays as it is while it loads.
    await panel.evaluate(element => { element.dataset.e2eShownBefore = '' })
    await rows.filter({ hasText: 'Episode 2' }).locator('.h3Title').click()
    await expect.poll(() => currentRoute(page)).toEqual({ path: '/external-media', url: EPISODES[1], playlistId: 'mixed', playlistType: 'user', playlistItemId: 'item-2' })
    await expect(playing.locator('.h3Title')).toHaveText('Episode 2')
    await expect(panel).toHaveAttribute('data-e2e-shown-before')

    // The next entry in the shuffled order played, and removing another keeps the order of the rest.
    expect(await playingOrder()).toEqual(['item-1', 'item-2', 'item-video'])
    await page.evaluate(() => window.$store.dispatch('removeVideo', { _id: 'mixed', videoId: 'jNQXAC9IVRw', playlistItemId: 'item-video' }))
    await expect(rows.locator('.h3Title')).toHaveText(['Episode 1', 'Episode 2'])
    await expect.poll(playingOrder).toEqual(['item-1', 'item-2'])

    // Phones list it in a sheet instead.
    await setWindowSize(app, page, { width: 400, height: 800 })
    await expect(panel).toBeHidden()
    await page.locator(`${activeTab} .externalMedia .phonePlaylistButton`).click()
    const sheet = page.locator('.dockedSheet[open]')
    await sheet.evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished.catch(() => {}))))
    await expect(sheet.locator('.playlistItem .h3Title')).toHaveText(['Episode 1', 'Episode 2'])
    await attachScreenshot('media page playlist sheet')
  })
})

test.describe('with a playlist that lists an episode twice', () => {
  const EPISODE = 'https://media.example.test/episode-1'
  const entry = (videoId, playlistItemId) => ({ videoId, title: 'Episode 1', author: 'Example podcast', authorId: '', lengthSeconds: 30, published: 1, timeAdded: 1, playlistItemId, type: 'video' })
  const VIDEO = { ...entry('jNQXAC9IVRw', 'item-video'), title: 'Me at the zoo', author: 'jawed', authorId: 'UC4QobU6STFB0P71PMvOGN5A', lengthSeconds: 19 }
  test.use({ seed: { playlists: [{ _id: 'repeats', playlistName: 'Repeats', protected: false, videos: [entry(EPISODE, 'item-1'), entry(EPISODE, 'item-again'), VIDEO] }] } })

  test('the media page follows the autoplay setting and the tab\'s shuffle and loop', async ({ app, page }) => {
    test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
    await mockPlayableWatchPage(app, page)
    await prepareTwitchYtDlp(app, page, 'https://media.example.test/', false)
    const tab = await page.evaluate(url => window.ftElectron.tabs.create({ route: '/external-media', query: { url, playlistId: 'repeats', playlistType: 'user', playlistItemId: 'item-1' }, makeActive: false }), EPISODE)
    await page.locator(`.tab[data-tab-id="${tab.id}"]`).click()
    const video = () => page.locator(`${activeTab} video`)
    const playItemId = () => page.evaluate(() => window.$router.currentRoute.value.query.playlistItemId)
    const playToTheEnd = async () => {
      await expect.poll(() => video().evaluate(element => element.paused === false && element.readyState > 0).catch(() => false)).toBe(true)
      await video().evaluate(element => { element.currentTime = element.duration - 0.1 })
    }

    // Media that loaded before its tab showed stays paused, like on the watch page
    await expect(video()).toHaveCount(1)
    await playWhenLoaded(video())
    // The second entry of the same episode plays it again.
    await playToTheEnd()
    await expect.poll(playItemId).toBe('item-again')
    await expect.poll(() => video().evaluate(element => element.paused === false && element.currentTime < 5)).toBe(true)
    // Skipping back to the first entry of the episode starts it over too.
    await video().evaluate(element => { element.currentTime = element.duration * 0.8 })
    await page.keyboard.press('Shift+P')
    // Without the restart, the media ends and the playlist moves on.
    await expect.poll(async () => await playItemId() === 'item-1' &&
      await video().evaluate(element => element.paused === false && element.currentTime < element.duration * 0.5)).toBe(true)
    await playToTheEnd()
    await expect.poll(playItemId).toBe('item-again')

    // Without Autoplay Playlists, the playlist waits once the media ends.
    await page.evaluate(() => window.$store.dispatch('updateAutoplayPlaylists', false))
    await playToTheEnd()
    await expect.poll(() => video().evaluate(element => element.ended)).toBe(true)
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    expect(await playItemId()).toBe('item-again')
    await page.evaluate(() => window.$store.dispatch('updateAutoplayPlaylists', true))

    // The tab plays the playlist shuffled and looping, as the watch page's playlist left it.
    await page.evaluate(tabId => window.$store.commit('setPlaylistSession', {
      tabId,
      value: { key: 'user:repeats', shuffle: true, shuffleFromDefault: false, loop: true, order: ['item-video', 'item-again', 'item-1'] },
    }), tab.id)
    await video().evaluate(element => { element.currentTime = 0; return element.play() })
    await playToTheEnd()
    await expect.poll(playItemId).toBe('item-1')
    // Looping wraps around to the start of the shuffled order, on the watch page.
    await playToTheEnd()
    await expect.poll(() => page.evaluate(() => window.$router.currentRoute.value.path)).toBe('/watch/jNQXAC9IVRw')
    const watchPage = page.locator(activeTab)
    await expect(watchPage.getByRole('button', { name: 'Shuffle Playlist', exact: true }).first()).toHaveAttribute('aria-pressed', 'true')
    await expect(watchPage.getByRole('button', { name: 'Loop Playlist', exact: true }).first()).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(async () => (await watchViewHandle(page, tab.id)).evaluate(view => view.$refs.watchVideoPlaylist?.nextVideo?.playlistItemId)).toBe('item-again')
  })
})

/**
 * Twitch chat's message box shows emotes as images, which keep their names as text.
 * @param {import('@playwright/test').Locator} composer
 * @param {string} text
 */
async function expectComposerText(composer, text) {
  await expect.poll(() => composer.evaluate(element => element.textContent)).toBe(text)
}

test.describe('with a Twitch account', () => {
  const ACCESS_TOKEN = 'e2etwitchaccesstoken0000000000'
  test.use({ seed: { settings: { twitchAccount: { accessToken: ACCESS_TOKEN, id: '42', login: 'exampleviewer', name: 'ExampleViewer', signInId: 'test-sign-in' } } } })

  test('Twitch livestreams load as the account, whose chat messages are sent and shown once Twitch confirms them', async ({ app, page }) => {
    test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
    const ircLines = []
    let confirmSlow = null
    const userState = id => `@badges=;color=#1E90FF;display-name=ExampleViewer;emote-sets=0;${id ? `id=${id};` : ''}mod=0;subscriber=0;user-type= :tmi.twitch.tv USERSTATE #example\r\n`
    await page.routeWebSocket(/irc-ws\.chat\.twitch\.tv/, ws => {
      ws.onMessage(message => {
        for (const line of String(message).split('\r\n').filter(Boolean)) {
          ircLines.push(line)
          if (line.startsWith('JOIN ')) ws.send(userState(null))
          // Twitch drops some messages without a word.
          if (line === 'PRIVMSG #example :Dropped') continue
          if (line === 'PRIVMSG #example :Slow') {
            confirmSlow = () => ws.send(userState('slow'))
            continue
          }
          if (line === 'PRIVMSG #example :Too fast') {
            ws.send('@msg-id=msg_ratelimit :tmi.twitch.tv NOTICE #example :Your message was not sent because you are sending messages too quickly.\r\n')
          } else if (line.startsWith('PRIVMSG ')) {
            ws.send(userState(`sent-${ircLines.length}`))
          }
        }
      })
    })
    const mediaUrl = 'https://www.twitch.tv/example'
    await prepareTwitchYtDlp(app, page, mediaUrl, true)
    await app.electronApp.evaluate(({ ipcMain }) => {
      globalThis.e2eTwitchPlaylistTokens = []
      ipcMain.removeHandler('twitch-ad-free-live-playlist')
      ipcMain.handle('twitch-ad-free-live-playlist', (_event, _login, _allowAds, accessToken) => {
        globalThis.e2eTwitchPlaylistTokens.push(accessToken)
        return null
      })
    })
    await openLiveStream(page, mediaUrl)
    await waitForPlayback(page)
    // The account's playlists include qualities only it may watch, such as 1440p
    expect(await app.electronApp.evaluate(() => globalThis.e2eTwitchPlaylistTokens)).toEqual([ACCESS_TOKEN])

    const chat = page.locator(`${activeTab} .twitchChat`)
    const composer = chat.getByRole('textbox', { name: 'Send a message as ExampleViewer' })
    await expect(composer).toBeEnabled()
    expect(ircLines.slice(0, 4)).toEqual(['CAP REQ :twitch.tv/tags twitch.tv/commands twitch.tv/membership', `PASS oauth:${ACCESS_TOKEN}`, 'NICK exampleviewer', 'JOIN #example'])

    await composer.fill('Hello chat')
    await composer.press('Enter')
    await expect(chat.locator('.comment').filter({ hasText: 'Hello chat' })).toContainText('ExampleViewer')
    await expectComposerText(composer, '')
    // A long message shows in full over several lines, but stays one chat message: pasted lines join, and Enter sends.
    const oneLineHeight = await composer.evaluate(element => element.getBoundingClientRect().height)
    // The box grows within the chat's fixed height, so a page scrolled partway, which then
    // anchors its scroll position in the chat, keeps its place.
    await page.evaluate(() => window.scrollTo(0, 60))
    const pageScrollY = await page.evaluate(() => window.scrollY)
    expect(pageScrollY).toBeGreaterThan(0)
    const words = 'long message '.repeat(8).trim()
    await composer.fill(`First line\r\n${words}`)
    await expectComposerText(composer, `First line ${words}`)
    await expect.poll(() => composer.evaluate(element => element.getBoundingClientRect().height)).toBeGreaterThan(oneLineHeight * 1.5)
    expect(await page.evaluate(() => window.scrollY)).toBe(pageScrollY)
    const scroller = composer.locator('xpath=..')
    expect(await scroller.evaluate(element => element.scrollHeight - element.clientHeight)).toBe(0)
    await composer.press('Enter')
    await expect(chat.locator('.comment').filter({ hasText: `First line ${words}` })).toContainText('ExampleViewer')
    expect(ircLines).toContain(`PRIVMSG #example :First line ${words}`)
    await expect.poll(() => composer.evaluate(element => element.getBoundingClientRect().height)).toBe(oneLineHeight)
    // A message longer than the box scrolls, and shortening it leaves no offset past its end.
    await composer.fill('scrolling message '.repeat(30).trim())
    await expect.poll(() => scroller.evaluate(element => element.scrollHeight - element.clientHeight)).toBeGreaterThan(0)
    await scroller.evaluate(element => { element.scrollTop = element.scrollHeight })
    await composer.fill('short')
    await expectOverlayScrollRange(scroller)
    // A refused message shows Twitch's reason instead of the message
    await composer.fill('Too fast')
    await composer.press('Enter')
    // In the app's words, as Twitch sends its notices in English only
    await expect(chat.getByRole('status')).not.toBeEmpty()
    await expect(chat.getByRole('status')).not.toHaveText('Your message was not sent because you are sending messages too quickly.')
    await expect(chat.locator('.comment').filter({ hasText: 'Too fast' })).toHaveCount(0)
    expect(ircLines).toEqual(expect.arrayContaining(['PRIVMSG #example :Hello chat', 'PRIVMSG #example :Too fast']))

    // A message sent before Twitch answered the previous one follows it
    await composer.fill('Slow')
    await composer.press('Enter')
    await expect.poll(() => confirmSlow).not.toBeNull()
    await composer.fill('Queued')
    await composer.press('Enter')
    await expectComposerText(composer, 'Queued')
    expect(ircLines).not.toContain('PRIVMSG #example :Queued')
    // What the user types meanwhile stays
    await composer.fill('Draft')
    confirmSlow()
    await expect(chat.locator('.comment').filter({ hasText: 'Queued' })).toContainText('ExampleViewer')
    await expect(chat.locator('.comment').filter({ hasText: 'Slow' })).toContainText('ExampleViewer')
    await expectComposerText(composer, 'Draft')
    await composer.fill('')

    // A message Twitch never answers holds back the next one until chat reconnects
    await composer.fill('Dropped')
    await composer.press('Enter')
    await composer.fill('After reconnecting')
    await composer.press('Enter')
    await expectComposerText(composer, 'After reconnecting')
    await expect(chat.getByRole('status')).toHaveText('Twitch did not confirm your message, so it may not have been sent.', { timeout: 15_000 })
    await expect.poll(() => ircLines.filter(line => line === 'JOIN #example').length).toBe(2)
    await composer.press('Enter')
    await expect(chat.locator('.comment').filter({ hasText: 'After reconnecting' })).toContainText('ExampleViewer')
    await expect(chat.locator('.comment').filter({ hasText: 'Dropped' })).toHaveCount(0)
  })

  test('sends a Twitch draft to the YouTube translation service only once the user sends it', async ({ app, page }) => {
    test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
    const ircLines = []
    const youTubeTranslations = []
    await page.route(/\/youtubei\/v1\/comment\/perform_comment_action/, (route, request) => {
      youTubeTranslations.push(decodeCommentTranslationAction(request.postData()).text)
      return route.fulfill({ status: 200, contentType: 'application/json', body: commentTranslationResponse('Bonsoir, tout le monde') })
    })
    const userState = id => `@badges=;color=#1E90FF;display-name=ExampleViewer;emote-sets=0;${id ? `id=${id};` : ''}mod=0;subscriber=0;user-type= :tmi.twitch.tv USERSTATE #example\r\n`
    await page.routeWebSocket(/irc-ws\.chat\.twitch\.tv/, ws => ws.onMessage((message) => {
      for (const line of String(message).split('\r\n').filter(Boolean)) {
        ircLines.push(line)
        if (line.startsWith('JOIN ')) ws.send(userState(null))
        else if (line.startsWith('PRIVMSG ')) ws.send(userState(`sent-${ircLines.length}`))
      }
    }))
    await page.route(/gql\.twitch\.tv/, (route, request) => (request.postData() ?? '').includes('broadcastSettings')
      ? route.fulfill({ json: { data: { user: { broadcastSettings: { language: 'FR' } } } } })
      : route.abort())
    const mediaUrl = 'https://www.twitch.tv/example'
    await prepareTwitchYtDlp(app, page, mediaUrl, true)
    await page.evaluate(async () => {
      await window.$store.dispatch('updateTranslationService', 'device')
      // The preview while typing is an automatic translation, which only downloads models in this mode
      await window.$store.dispatch('updateTranslationModelDownloads', 'always')
    })
    await openLiveStream(page, mediaUrl)
    const chat = page.locator(`${activeTab} .twitchChat`)
    const composer = chat.getByRole('textbox', { name: 'Send a message as ExampleViewer' })
    await expect(composer).toBeEnabled()
    await chat.getByRole('button', { name: 'Translate your messages' }).click()
    await expect(chat.locator('.twitchChatTranslateLanguage')).toContainText('French')

    // A preview that started on the device stays there when the setting changes
    // before it runs. The device can't download its models here.
    const catalogRequests = []
    await page.route(/firefox\.settings\.services\.mozilla\.com/, (route, request) => {
      catalogRequests.push(request.url())
      return route.fulfill({ status: 404 })
    })
    const preview = chat.locator('.twitchChatTranslatePreview')
    // The paused clock holds the preview's delay until the setting has changed.
    await page.clock.install()
    await page.clock.pauseAt(Date.now() + 1000)
    await composer.fill('Good evening, everyone')
    await page.evaluate(() => window.$store.dispatch('updateTranslationService', 'youtube'))
    await page.clock.runFor(1000)
    await expect.poll(() => catalogRequests.length).toBeGreaterThan(0)
    // With YouTube's service, typing previews nothing.
    await composer.fill('Good evening, everyone!')
    await page.clock.runFor(1000)
    await expect(preview.locator('bdi')).toHaveCount(0)
    expect(youTubeTranslations).toEqual([])

    // Send shows the translation, and sends it when pressed again.
    await composer.press('Enter')
    await expect(preview.locator('bdi')).toHaveText('Bonsoir, tout le monde')
    expect(youTubeTranslations).toEqual(['Good evening, everyone!'])
    expect(ircLines.filter(line => line.startsWith('PRIVMSG'))).toEqual([])
    await composer.press('Enter')
    await expect.poll(() => ircLines.filter(line => line.startsWith('PRIVMSG'))).toEqual(['PRIVMSG #example :Bonsoir, tout le monde'])
    expect(youTubeTranslations).toHaveLength(1)

    // An edited translation is sent as the user left it, without translating it again.
    await expectComposerText(composer, '')
    await composer.fill('Good night, everyone')
    await composer.press('Enter')
    await expect(preview.locator('bdi')).toHaveText('Bonsoir, tout le monde')
    await chat.getByRole('button', { name: 'Edit the translation' }).click()
    await expectComposerText(composer, 'Bonsoir, tout le monde')
    await expect(preview).toHaveText('Your edited translation is sent as it is.')
    await composer.fill('Bonne nuit, tout le monde')
    await composer.press('Enter')
    await expect.poll(() => ircLines.filter(line => line.startsWith('PRIVMSG')).at(-1)).toBe('PRIVMSG #example :Bonne nuit, tout le monde')
    await expectComposerText(composer, '')
    expect(youTubeTranslations).toEqual(['Good evening, everyone!', 'Good night, everyone'])
    // The arrow keys bring the edit back, which sends it again as it is,
    // as Twitch may refuse it after the message box was cleared.
    await composer.press('ArrowUp')
    await expectComposerText(composer, 'Bonne nuit, tout le monde')
    await expect(preview).toHaveText('Your edited translation is sent as it is.')
    await composer.press('Enter')
    await expect.poll(() => ircLines.filter(line => line.startsWith('PRIVMSG'))).toEqual([
      'PRIVMSG #example :Bonsoir, tout le monde',
      'PRIVMSG #example :Bonne nuit, tout le monde',
      'PRIVMSG #example :Bonne nuit, tout le monde'
    ])
    await expectComposerText(composer, '')
    expect(youTubeTranslations).toHaveLength(2)
    // The next message is translated again.
    await composer.fill('See you tomorrow')
    await composer.press('Enter')
    await expect.poll(() => youTubeTranslations).toHaveLength(3)
    expect(ircLines.filter(line => line.startsWith('PRIVMSG'))).toHaveLength(3)
  })

  test('replies to Twitch chat messages in their thread, suggests chatters to mention, and highlights mentions of the account', { tag: '@scale' }, async ({ app, page }) => {
    test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
    const ircLines = []
    let socket = null
    const userState = id => `@badges=;color=#1E90FF;display-name=ExampleViewer;emote-sets=0;${id ? `id=${id};` : ''}mod=0;subscriber=0;user-type= :tmi.twitch.tv USERSTATE #example\r\n`
    await setWindowSize(app, page, { width: 1500, height: 980 })
    await page.routeWebSocket(/irc-ws\.chat\.twitch\.tv/, ws => {
      socket = ws
      ws.onMessage(message => {
        for (const line of String(message).split('\r\n').filter(Boolean)) {
          ircLines.push(line)
          if (line.startsWith('JOIN ')) {
            ws.send(userState(null))
            // Who is in the chat, including someone who hasn't written yet
            ws.send(':exampleviewer.tmi.twitch.tv 353 exampleviewer = #example :exampleviewer quiet\r\n')
          } else if (line.includes('PRIVMSG ')) ws.send(userState(`00000000-0000-4000-8000-0000000000${String(ircLines.length).padStart(2, '0')}`))
        }
      })
    })
    const START_ID = '11111111-0000-4000-8000-000000000001'
    // Signed in, the chat starts with what was said before it opened, which
    // the test holds until the chat received some of it live.
    const recentQueries = []
    let releaseRecent
    const recentHeld = new Promise(resolve => { releaseRecent = resolve })
    await page.route('https://gql.twitch.tv/gql', async route => {
      const { query, variables } = route.request().postDataJSON()
      if (!query.includes('recentChatMessages')) return route.fallback()
      recentQueries.push({ variables, authorization: route.request().headers().authorization })
      await recentHeld
      const recent = (id, sentAt, login, text) => ({
        id,
        sentAt,
        deletedAt: null,
        sender: { login, displayName: login[0].toUpperCase() + login.slice(1), chatColor: null, displayBadges: [] },
        content: { text, fragments: [{ text, content: null }] },
        parentMessage: null,
        threadParentMessage: null
      })
      return route.fulfill({
        json: {
          data: {
            channel: {
              recentChatMessages: [
                recent('11111111-0000-4000-8000-000000000000', '2023-11-14T22:12:00Z', 'earlybird', 'Good morning chat'),
                recent(START_ID, '2023-11-14T22:13:20Z', 'starter', 'What should we play next?')
              ]
            }
          }
        }
      })
    })
    const mediaUrl = 'https://www.twitch.tv/example'
    await prepareTwitchYtDlp(app, page, mediaUrl, true)
    await openLiveStream(page, mediaUrl)
    await waitForPlayback(page)

    const chat = page.locator(`${activeTab} .twitchChat`)
    const composer = chat.getByRole('textbox', { name: 'Send a message as ExampleViewer' })
    await expect(composer).toBeEnabled()
    socket.send([
      `@display-name=Starter;id=${START_ID};tmi-sent-ts=1700000000000 :starter!starter@starter.tmi.twitch.tv PRIVMSG #example :What should we play next?`,
      `@display-name=Helper;id=11111111-0000-4000-8000-000000000002;reply-parent-display-name=Starter;reply-parent-msg-body=What\\sshould\\swe\\splay\\snext?;reply-parent-msg-id=${START_ID};reply-parent-user-login=starter;reply-thread-parent-msg-id=${START_ID};reply-thread-parent-user-login=starter;tmi-sent-ts=1700000001000 :helper!helper@helper.tmi.twitch.tv PRIVMSG #example :@Starter chess, right @exampleviewer?`,
      '@display-name=Lurker;id=11111111-0000-4000-8000-000000000003;tmi-sent-ts=1700000002000 :lurker!lurker@lurker.tmi.twitch.tv PRIVMSG #example :hello'
    ].join('\r\n') + '\r\n')
    const messages = chat.locator('.liveChatBody .comment')
    await expect(messages.locator('.chatMessage')).toHaveText(['What should we play next?', 'chess, right @exampleviewer?', 'hello'])
    // The recent messages take their place before the live ones, once each,
    // even when Twitch sends one of them again.
    releaseRecent()
    await expect(messages.locator('.chatMessage')).toHaveText(['Good morning chat', 'What should we play next?', 'chess, right @exampleviewer?', 'hello'])
    socket.send(`@display-name=Starter;id=${START_ID};tmi-sent-ts=1700000000000 :starter!starter@starter.tmi.twitch.tv PRIVMSG #example :What should we play next?\r\n`)
    socket.send('@display-name=Lurker;id=11111111-0000-4000-8000-000000000004;tmi-sent-ts=1700000003000 :lurker!lurker@lurker.tmi.twitch.tv PRIVMSG #example :anyone?\r\n')
    await expect(messages.locator('.chatMessage')).toHaveText(['Good morning chat', 'What should we play next?', 'chess, right @exampleviewer?', 'hello', 'anyone?'])
    expect(recentQueries).toEqual([{ variables: { login: 'example' }, authorization: `OAuth ${ACCESS_TOKEN}` }])
    // The account's mention stands out, and the reply leaves out the mention of whom it answers.
    await expect(messages.and(page.locator('.mention'))).toHaveText(/chess, right @exampleviewer\?/)

    // Typing @ suggests the latest chatters, then the streamer and the others in
    // the chat, without those who left.
    socket.send(':lurker!lurker@lurker.tmi.twitch.tv PART #example\r\n')
    const suggestions = page.getByRole('listbox', { name: 'Mention suggestions' })
    await composer.pressSequentially('@')
    await expect(suggestions.getByRole('option')).toHaveText(['Helper', 'Starter', 'Earlybird', 'example', 'quiet'])
    await composer.press('Backspace')
    await expect(suggestions).toHaveCount(0)

    const start = messages.nth(1)
    await start.hover()
    await start.getByRole('button', { name: 'Reply to Starter' }).click()
    await expect(composer).toBeFocused()
    const replyBar = chat.locator('.twitchChatReplyBar')
    await expect(replyBar).toContainText('Replying to @Starter')
    // Enter picks the chatter instead of sending.
    await composer.pressSequentially('Sure @HE')
    await expect(suggestions.getByRole('option')).toHaveText(['Helper'])
    await composer.press('Enter')
    await expectComposerText(composer, 'Sure @Helper ')
    await expect(suggestions).toHaveCount(0)
    await composer.press('Enter')
    await expect.poll(() => ircLines).toContain(`@reply-parent-msg-id=${START_ID} PRIVMSG #example :@Starter Sure @Helper`)
    await expect(replyBar).toHaveCount(0)
    const own = messages.last()
    await expect(own.locator('.channelName')).toHaveText('ExampleViewer')
    await expect(own.locator('.chatMessage')).toHaveText('Sure @Helper')

    // A reply opens its thread, which answers in the thread until it closes.
    await own.getByRole('button', { name: /Replying to @Starter/ }).click()
    const thread = chat.getByRole('region', { name: 'Thread' })
    await expect(thread.locator('.chatMessage')).toHaveText(['What should we play next?', 'chess, right @exampleviewer?', 'Sure @Helper'])
    await expect(replyBar).toContainText('Replying to @Starter')
    await composer.fill('In the thread')
    await composer.press('Enter')
    await expect(thread.locator('.chatMessage')).toHaveText(['What should we play next?', 'chess, right @exampleviewer?', 'Sure @Helper', 'In the thread'])
    expect(ircLines).toContain(`@reply-parent-msg-id=${START_ID} PRIVMSG #example :@Starter In the thread`)
    // A reply that fills the limit is sent whole, without the mention.
    const longReply = 'x'.repeat(500)
    await composer.fill(longReply)
    await composer.press('Enter')
    await expect.poll(() => ircLines).toContain(`@reply-parent-msg-id=${START_ID} PRIVMSG #example :${longReply}`)
    await expect(thread.locator('.comment')).toHaveCount(5)

    // A wider chat wraps the replies into fewer lines, which shortens the thread's scroll range.
    socket.send(Array.from({ length: 20 }, (_, index) =>
      `@display-name=Helper;id=22222222-0000-4000-8000-0000000000${String(index).padStart(2, '0')};reply-parent-msg-id=${START_ID};reply-parent-user-login=starter;reply-thread-parent-msg-id=${START_ID};tmi-sent-ts=${1700000010000 + index} :helper!helper@helper.tmi.twitch.tv PRIVMSG #example :${'A long reply that wraps across several lines of the thread. '.repeat(3)}`
    ).join('\r\n') + '\r\n')
    await expect(thread.locator('.comment')).toHaveCount(25)
    const threadScroller = thread.locator('.liveChatComments')
    await expect.poll(() => threadScroller.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThan(2)
    const narrowHeight = await threadScroller.locator('.liveChatCommentList').evaluate(element => element.offsetHeight)
    await setWindowSize(app, page, { width: 1800, height: 1000 })
    await expect.poll(() => threadScroller.locator('.liveChatCommentList').evaluate(element => element.offsetHeight)).toBeLessThan(narrowHeight)
    await expectOverlayScrollRange(threadScroller)

    await composer.press('Escape')
    await expect(thread).toHaveCount(0)
    await expect(replyBar).toHaveCount(0)
    await expect(messages).toHaveCount(28)
  })

  test.describe('and chat emotes', () => {
    test.use({ seed: { settings: { twitchAccount: { accessToken: ACCESS_TOKEN, id: '42', login: 'exampleviewer', name: 'ExampleViewer', signInId: 'test-sign-in' }, showTwitchChatEmotes: true, showBttvChatEmotes: true } } })

    test('the emote picker inserts the emotes the account can send, and its own messages show them', { tag: '@scale' }, async ({ app, page }) => {
      test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
      await setWindowSize(app, page, { width: 1500, height: 850 })
      const emote = (id, token, type = 'SUBSCRIPTIONS') => ({ id, token, assetType: 'STATIC', type })
      const usable = Array.from({ length: 60 }, (_, index) => emote(`sub${index + 1}`, `chanEmote${index + 1}`))
      const channelQueries = []
      await page.route('https://gql.twitch.tv/gql', async route => {
        const body = route.request().postDataJSON()
        if (!String(body?.query).includes('subscriptionProducts')) return route.fallback()
        channelQueries.push({ variables: body.variables, authorization: route.request().headers().authorization })
        await route.fulfill({
          json: {
            data: {
              user: {
                subscriptionProducts: [
                  { tier: '1000', emotes: usable },
                  { tier: '2000', emotes: [emote('locked1', 'chanLocked')] }
                ],
                channel: {
                  localEmoteSets: [],
                  self: {
                    availableEmoteSets: [
                      { id: '1', owner: { id: '42', login: 'example', displayName: 'Example' }, emotes: usable },
                      { id: '0', owner: null, emotes: [emote('25', 'Kappa', 'GLOBALS')] }
                    ]
                  }
                }
              }
            }
          }
        })
      })
      await page.route(/^https:\/\/(static-cdn\.jtvnw\.net\/emoticons|cdn\.betterttv\.net\/emote)\//, route => fulfillVisualFixture(route, 'avatar'))
      await page.route('https://api.betterttv.net/3/cached/emotes/global', route => route.fulfill({ json: [{ id: '000000000000000000000001', code: 'sharedEmote' }] }))
      await page.route('https://api.betterttv.net/3/cached/users/twitch/42', route => route.fulfill({ status: 404, json: { message: 'user not found' } }))
      await page.routeWebSocket(/irc-ws\.chat\.twitch\.tv/, ws => {
        ws.onMessage(message => {
          for (const line of String(message).split('\r\n').filter(Boolean)) {
            if (line.startsWith('JOIN ')) {
              ws.send('@emote-only=0;room-id=42;slow=0 :tmi.twitch.tv ROOMSTATE #example\r\n')
              ws.send('@color=#1E90FF;display-name=ExampleViewer;emote-sets=0 :tmi.twitch.tv USERSTATE #example\r\n')
            } else if (line.startsWith('PRIVMSG ')) {
              ws.send('@color=#1E90FF;display-name=ExampleViewer;emote-sets=0;id=sent :tmi.twitch.tv USERSTATE #example\r\n')
            }
          }
        })
      })
      const mediaUrl = 'https://www.twitch.tv/example'
      await prepareTwitchYtDlp(app, page, mediaUrl, true)
      await openLiveStream(page, mediaUrl)
      await waitForPlayback(page)

      const chat = page.locator(`${activeTab} .twitchChat`)
      const composer = chat.getByRole('textbox', { name: 'Send a message as ExampleViewer' })
      await expect(composer).toBeEnabled()
      const pickerButton = chat.getByRole('button', { name: 'Emotes' })
      await pickerButton.click()
      const picker = chat.getByRole('group', { name: 'Emotes' })
      const search = picker.getByRole('searchbox', { name: 'Search emotes' })
      await expect(search).toBeFocused()
      await expect(picker.getByRole('button', { name: 'chanEmote60' })).toBeVisible()
      expect(channelQueries).toEqual([{ variables: { id: '42' }, authorization: `OAuth ${ACCESS_TOKEN}` }])
      await expect(picker.locator('.emotePickerSectionTitle')).toHaveText(['Example', 'Twitch', 'BetterTTV'])

      // A locked emote can't be chosen.
      const locked = picker.getByRole('button', { name: 'chanLocked, for tier 2 subscribers' })
      await expect(locked).toHaveAttribute('aria-disabled', 'true')
      await locked.click({ force: true })
      await expectComposerText(composer, '')

      // Searching shortens the list, which keeps the scroll offset within it.
      const scroller = picker.locator('.emotePickerScroller')
      await scroller.evaluate(element => { element.scrollTop = element.scrollHeight })
      await search.fill('chanEmote60')
      await expect(picker.locator('.emotePickerEmote')).toHaveCount(1)
      await expectOverlayScrollRange(scroller)
      // So does a wider chat, which fits more emotes in each row.
      await search.fill('')
      const rowsBefore = await scroller.evaluate(element => element.scrollHeight)
      await scroller.evaluate(element => { element.scrollTop = element.scrollHeight })
      await setWindowSize(app, page, { width: 1800, height: 1000 })
      await expect.poll(() => scroller.evaluate(element => element.scrollHeight)).toBeLessThan(rowsBefore)
      await expectOverlayScrollRange(scroller)

      // The keyboard moves from the search through the grid.
      await search.fill('')
      await search.press('ArrowDown')
      await expect(picker.getByRole('button', { name: 'chanEmote1', exact: true })).toBeFocused()
      await page.keyboard.press('ArrowRight')
      await expect(picker.getByRole('button', { name: 'chanEmote2', exact: true })).toBeFocused()
      await page.keyboard.press('Enter')
      await expectComposerText(composer, 'chanEmote2 ')
      // An emote that would not fit in Twitch's 500 characters is left out, as sending would cut the message.
      const full = `chanEmote2 ${'x'.repeat(485)}`
      await composer.fill(full)
      await picker.getByRole('button', { name: 'sharedEmote' }).click()
      await expectComposerText(composer, full)
      await composer.fill('chanEmote2 ')
      await picker.getByRole('button', { name: 'sharedEmote' }).click()
      await expectComposerText(composer, 'chanEmote2 sharedEmote ')
      // Like on Twitch, the message box shows the emotes instead of their names.
      await expect(composer.locator('img')).toHaveCount(2)
      await expect(composer.locator('img').first()).toHaveAttribute('src', /^https:\/\/static-cdn\.jtvnw\.net\/emoticons\/v2\/sub2\//)
      // Another emote from the open picker follows the last one.
      await picker.getByRole('button', { name: 'chanEmote3', exact: true }).click()
      await expectComposerText(composer, 'chanEmote2 sharedEmote chanEmote3 ')
      await page.keyboard.press('Escape')
      await expect(picker).toHaveCount(0)
      await expect(pickerButton).toBeFocused()

      await composer.press('Enter')
      const sent = chat.locator('.comment').filter({ hasText: 'ExampleViewer' })
      await expect(sent.locator('img.chatEmoteImage')).toHaveCount(3)
      await expect(sent.locator('img.chatEmoteImage').first()).toHaveAttribute('src', /^https:\/\/static-cdn\.jtvnw\.net\/emoticons\/v2\/sub2\/default\/(dark|light)\/1\.0$/)
    })

    test('Twitch chat shows events, actions, links, and chatters\' cards, and completes emotes and commands', { tag: '@scale' }, async ({ app, page }) => {
      test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
      const ircLines = []
      let socket = null
      const userState = id => `@badges=;color=#1E90FF;display-name=ExampleViewer;emote-sets=0;${id ? `id=${id};` : ''}mod=0;subscriber=0;user-type= :tmi.twitch.tv USERSTATE #example\r\n`
      await setWindowSize(app, page, { width: 1500, height: 980 })
      await page.routeWebSocket(/irc-ws\.chat\.twitch\.tv/, ws => {
        socket = ws
        ws.onMessage(message => {
          for (const line of String(message).split('\r\n').filter(Boolean)) {
            ircLines.push(line)
            if (line.startsWith('JOIN ')) ws.send(userState(null))
            else if (line.includes('PRIVMSG ')) ws.send(userState(`00000000-0000-4000-8000-0000000001${String(ircLines.length).padStart(2, '0')}`))
          }
        })
      })
      const gqlQueries = []
      // The blocked accounts load after some of their messages arrived.
      let releaseBlocked
      const blockedHeld = new Promise(resolve => { releaseBlocked = resolve })
      await page.route('https://gql.twitch.tv/gql', async route => {
        const { query, variables } = route.request().postDataJSON()
        gqlQueries.push({ query, variables })
        if (query.includes('blockedUsers')) {
          await blockedHeld
          return route.fulfill({ json: { data: { currentUser: { blockedUsers: [{ login: 'blockeduser' }] } } } })
        }
        if (query.includes('updateChatColor')) return route.fulfill({ json: { data: { updateChatColor: { user: { chatColor: variables.color } } } } })
        if (query.includes('follow(targetID')) {
          return route.fulfill({
            json: { data: { user: { id: '555', login: variables.login, displayName: variables.login[0].toUpperCase() + variables.login.slice(1), createdAt: '2019-03-04T05:06:07Z', profileImageURL: 'https://static-cdn.jtvnw.net/jtv_user_pictures/fan-profile_image-70x70.png', follow: { followedAt: '2024-01-02T00:00:00Z' } } } }
          })
        }
        if (query.includes('cheerConfig')) {
          return route.fulfill({
            json: { data: { cheerConfig: { groups: [{ templateURL: 'https://d3aqoihi2n8ty8.cloudfront.net/actions/PREFIX/BACKGROUND/ANIMATION/TIER/SCALE.EXTENSION', nodes: [{ prefix: 'Cheer', tiers: [{ bits: 1 }, { bits: 100 }] }] }] }, user: null } }
          })
        }
        return route.fallback()
      })
      await page.route('https://api.betterttv.net/3/cached/**', route => route.fulfill({
        json: route.request().url().endsWith('/emotes/global') ? [{ id: 'aaaaaaaaaaaaaaaaaaaaaaaa', code: 'PogTest' }, { id: 'bbbbbbbbbbbbbbbbbbbbbbbb', code: 'PopcornTest' }] : { channelEmotes: [], sharedEmotes: [] }
      }))
      // Emotes, cheermotes, and avatars show as simple images.
      const emoteImage = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28"><circle cx="14" cy="14" r="13" fill="#f5c400"/><circle cx="9" cy="11" r="2"/><circle cx="19" cy="11" r="2"/><path d="M8 18q6 6 12 0" stroke="#000" stroke-width="2" fill="none"/></svg>'
      await page.route(/^https:\/\/(cdn\.betterttv\.net|d3aqoihi2n8ty8\.cloudfront\.net)\//, route => route.fulfill({ contentType: 'image/svg+xml', body: emoteImage }))
      await page.route('https://static-cdn.jtvnw.net/jtv_user_pictures/**', route => fulfillVisualFixture(route, 'avatar'))

      const mediaUrl = 'https://www.twitch.tv/example'
      await prepareTwitchYtDlp(app, page, mediaUrl, true)
      await openLiveStream(page, mediaUrl)
      await waitForPlayback(page)
      const chat = page.locator(`${activeTab} .twitchChat`)
      const composer = chat.getByRole('textbox', { name: 'Send a message as ExampleViewer' })
      await expect(composer).toBeEnabled()
      // The blocked accounts load with the chat.
      await expect.poll(() => gqlQueries.some(({ query }) => query.includes('blockedUsers'))).toBe(true)

      const ts = 1700000000000
      socket.send([
        `@badge-info=subscriber/7;badges=;color=#0000FF;display-name=Fan;emotes=;id=n1;login=fan;msg-id=resub;msg-param-cumulative-months=7;msg-param-sub-plan=1000;room-id=999;tmi-sent-ts=${ts} :tmi.twitch.tv USERNOTICE #example :Seven months PogTest`,
        `@display-name=Gifter;id=n2;login=gifter;msg-id=submysterygift;msg-param-community-gift-id=77;msg-param-mass-gift-count=2;msg-param-sub-plan=1000;room-id=999;tmi-sent-ts=${ts + 1} :tmi.twitch.tv USERNOTICE #example`,
        // The single gifts of the gift above count in it already.
        `@display-name=Gifter;id=n3;login=gifter;msg-id=subgift;msg-param-community-gift-id=77;msg-param-recipient-display-name=Lucky;msg-param-sub-plan=1000;room-id=999;tmi-sent-ts=${ts + 2} :tmi.twitch.tv USERNOTICE #example`,
        `@display-name=Raider;id=n4;login=raider;msg-id=raid;msg-param-viewerCount=1234;room-id=999;tmi-sent-ts=${ts + 3} :tmi.twitch.tv USERNOTICE #example`,
        `@display-name=Mod;id=n5;login=mod;msg-id=announcement;msg-param-color=GREEN;room-id=999;tmi-sent-ts=${ts + 4} :tmi.twitch.tv USERNOTICE #example :Be nice in chat`,
        `@color=#8A2BE2;display-name=Fan;id=m1;room-id=999;tmi-sent-ts=${ts + 5} :fan!fan@fan.tmi.twitch.tv PRIVMSG #example :\u0001ACTION waves at everyone\u0001`,
        `@badge-info=subscriber/7;bits=100;display-name=Fan;first-msg=1;id=m2;room-id=999;tmi-sent-ts=${ts + 6} :fan!fan@fan.tmi.twitch.tv PRIVMSG #example :Cheer100 see twitch.tv/example @Raider`,
        `@display-name=BlockedUser;id=m3;reply-parent-display-name=Fan;reply-parent-msg-body=waves;reply-parent-msg-id=m1;reply-parent-user-login=fan;tmi-sent-ts=${ts + 7} :blockeduser!blockeduser@blockeduser.tmi.twitch.tv PRIVMSG #example :You should not see this`,
        // A reply to a blocked account doesn't quote it.
        `@display-name=Lurker;id=m8;reply-parent-display-name=BlockedUser;reply-parent-msg-body=You\\sshould\\snot\\ssee\\sthis;reply-parent-msg-id=m3;reply-parent-user-login=blockeduser;tmi-sent-ts=${ts + 7} :lurker!lurker@lurker.tmi.twitch.tv PRIVMSG #example :what?`,
        `@display-name=Raider;id=m5;reply-parent-display-name=Fan;reply-parent-msg-body=waves;reply-parent-msg-id=m1;reply-parent-user-login=fan;tmi-sent-ts=${ts + 7} :raider!raider@raider.tmi.twitch.tv PRIVMSG #example :Raider waves back`,
        `@display-name=Troll;id=m4;tmi-sent-ts=${ts + 8} :troll!troll@troll.tmi.twitch.tv PRIVMSG #example :spam spam`,
        `@ban-duration=600;room-id=999;target-user-id=666;tmi-sent-ts=${ts + 9} :tmi.twitch.tv CLEARCHAT #example :troll`
      ].join('\r\n') + '\r\n')
      const messages = chat.locator('.liveChatBody .comment')
      await expect(messages.locator('.chatNotice')).toHaveText([
        'Fan subscribed at Tier 1. They\'ve subscribed for 7 months.',
        'Gifter is gifting 2 Tier 1 subs to the community.',
        'Raider is raiding with 1,234 viewers.',
        'Troll was timed out for 10 minutes.'
      ])
      await expect(messages.filter({ hasText: 'Be nice in chat' }).locator('.chatLabel')).toHaveText('Announcement')
      await expect(messages.locator('.chatMessage.action')).toHaveText('waves at everyone')
      const cheer = messages.filter({ hasText: 'see twitch.tv/example' })
      await expect(cheer.locator('.chatLabel')).toHaveText('First message')
      await expect(cheer.locator('.chatCheer')).toHaveText('100')
      await expect(cheer.getByRole('link', { name: 'twitch.tv/example' })).toHaveAttribute('href', 'https://twitch.tv/example')
      await expect(messages.filter({ hasText: 'spam spam' })).toHaveCount(0)
      await expectImagesLoaded(chat.locator('.liveChatBody .chatEmoteImage, .liveChatBody .chatCheerImage'))
      // Once the blocked accounts load, their messages go, also from the threads.
      await expect(messages.filter({ hasText: 'You should not see this' })).toHaveCount(2)
      releaseBlocked()
      await expect(chat.getByText('You should not see this')).toHaveCount(0)
      await expect(messages.filter({ hasText: 'what?' })).toHaveCount(1)
      await messages.filter({ hasText: 'Raider waves back' }).getByRole('button', { name: /Replying to @Fan/ }).click()
      const thread = chat.getByRole('region', { name: 'Thread' })
      await expect(thread.locator('.chatMessage')).toHaveText(['waves at everyone', 'Raider waves back'])
      await thread.getByRole('button', { name: 'Back' }).click()
      await expect(thread).toHaveCount(0)

      // In a shared chat, a cheer shows the cheermotes of the channel it was sent in.
      socket.send(`@badges=;bits=1;display-name=Visitor;id=m7;room-id=999;source-badges=;source-id=o7;source-room-id=888;tmi-sent-ts=${ts + 10} :visitor!visitor@visitor.tmi.twitch.tv PRIVMSG #example :Cheer1 from afar\r\n`)
      await expect(messages.filter({ hasText: 'from afar' }).locator('.chatCheer')).toHaveText('1')
      expect(gqlQueries.filter(({ query }) => query.includes('cheerConfig')).map(({ variables }) => variables.id).sort()).toEqual(['888', '999'])

      // A name opens the card of whoever it names, with their messages in the chat.
      await messages.filter({ hasText: 'waves at everyone' }).getByRole('button', { name: 'Fan', exact: true }).click()
      const card = chat.getByRole('region', { name: 'Fan', exact: true })
      // The dates follow the app's locale and date format.
      await expect(card).toContainText(/Account created on .*2019/)
      await expect(card).toContainText(/Following since .*2024/)
      await expect(card).toContainText('Subscribed for 7 months')
      await expect(card.locator('.chatMessage')).toHaveText(['Seven months', 'waves at everyone', '100 see twitch.tv/example @Raider'])
      await expect(card.getByRole('button', { name: 'Back' })).toBeFocused()
      // The card asks for the follow of the channel by its ID, which replays know too.
      expect(gqlQueries.find(({ query }) => query.includes('follow(targetID')).variables).toEqual({ login: 'fan', channel: '999' })
      // The messages behind the card don't show, and the card takes new ones.
      await expect(messages.first()).toBeHidden()
      socket.send(`@display-name=Fan;id=m6;room-id=999;tmi-sent-ts=${ts + 11} :fan!fan@fan.tmi.twitch.tv PRIVMSG #example :still here\r\n`)
      await expect(card.locator('.chatMessage')).toHaveText(['Seven months', 'waves at everyone', '100 see twitch.tv/example @Raider', 'still here'])
      await expectImagesLoaded(card.locator('img.twitchUserCardAvatar'))
      await card.getByRole('button', { name: 'Mention' }).click()
      await expect(card).toHaveCount(0)
      await expectComposerText(composer, '@Fan ')
      // Mentions open cards too.
      await cheer.getByRole('button', { name: '@Raider' }).click()
      await expect(chat.getByRole('region', { name: 'Raider', exact: true })).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(chat.getByRole('region', { name: 'Raider', exact: true })).toHaveCount(0)
      await expect(cheer.getByRole('button', { name: '@Raider' })).toBeFocused()

      // : suggests emotes.
      await composer.click()
      await page.keyboard.press('End')
      await composer.pressSequentially(':pog')
      const emoteSuggestions = page.getByRole('listbox', { name: 'Emote suggestions' })
      await expect(emoteSuggestions.getByRole('option')).toHaveText(['PogTest'])
      await composer.press('Tab')
      await expectComposerText(composer, '@Fan PogTest ')
      await composer.press('Enter')
      await expect.poll(() => ircLines).toContain('PRIVMSG #example :@Fan PogTest')
      await expectComposerText(composer, '')

      // / suggests commands, and /me sends an action.
      await composer.pressSequentially('/')
      const commandSuggestions = page.getByRole('listbox', { name: 'Command suggestions' })
      await expect(commandSuggestions.getByRole('option')).toHaveText([/^\/me/, /^\/color/])
      await composer.press('Enter')
      await expectComposerText(composer, '/me ')
      await composer.pressSequentially('dances')
      await composer.press('Enter')
      await expect.poll(() => ircLines).toContain('PRIVMSG #example :\u0001ACTION dances\u0001')
      await expect(messages.last().locator('.chatMessage.action')).toHaveText('dances')
      // /color changes the name's color with Twitch's API.
      await composer.pressSequentially('/color HotPink')
      await composer.press('Enter')
      await expect(chat.getByRole('status')).toHaveText('Your name color is now #FF69B4.')
      expect(gqlQueries.find(({ query }) => query.includes('updateChatColor')).variables).toEqual({ color: '#FF69B4' })
      expect(ircLines.some(line => line.includes('/color'))).toBe(false)

      // The arrow keys bring back what was sent.
      await composer.press('ArrowUp')
      await expectComposerText(composer, '/color HotPink')
      await composer.press('ArrowUp')
      await expectComposerText(composer, '/me dances')
      await composer.press('ArrowDown')
      await composer.press('ArrowDown')
      await expectComposerText(composer, '')

      // The emotes sent come first in the picker.
      await chat.getByRole('button', { name: 'Emotes' }).click()
      const picker = chat.locator('.twitchEmotePicker')
      await expect(picker.locator('.emotePickerSectionTitle').first()).toHaveText('Frequently used')

      // The last characters a message has room for count down.
      await composer.click()
      await composer.fill('x'.repeat(460))
      await expect(chat.locator('.twitchChatCounter')).toHaveText('40')

      // A wider chat wraps the card's messages into fewer lines, which shortens its scroll range.
      socket.send(Array.from({ length: 30 }, (_, index) => {
        const [login, name] = index % 2 === 0 ? ['fan', 'Fan'] : ['raider', 'Raider']
        return `@display-name=${name};id=long-${index};room-id=999;tmi-sent-ts=${ts + 100 + index} :${login}!${login}@${login}.tmi.twitch.tv PRIVMSG #example :${'A long message that wraps across several lines of the card. '.repeat(3)}`
      }).join('\r\n') + '\r\n')
      await expect(messages.filter({ hasText: 'A long message' })).toHaveCount(30)
      await messages.filter({ hasText: 'A long message' }).nth(-2).getByRole('button', { name: 'Fan', exact: true }).click()
      const cardScroller = card.locator('.twitchUserCardScroller')
      await expect.poll(() => cardScroller.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThan(2)
      const cardContent = card.locator('.twitchUserCardContent')
      const narrowHeight = await cardContent.evaluate(element => element.offsetHeight)
      await setWindowSize(app, page, { width: 1800, height: 1000 })
      await expect.poll(() => cardContent.evaluate(element => element.offsetHeight)).toBeLessThan(narrowHeight)
      await expectOverlayScrollRange(cardScroller)
      // Another person's card opens at their latest messages too, wherever the last one was scrolled.
      await cardScroller.evaluate(element => { element.scrollTop = 0 })
      await card.getByRole('button', { name: '@Raider' }).click()
      const raiderCard = chat.getByRole('region', { name: 'Raider', exact: true })
      await expect(raiderCard.locator('.chatMessage').last()).toContainText('A long message')
      await expect.poll(() => raiderCard.locator('.twitchUserCardScroller').evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThan(2)
      await expectOverlayScrollRange(raiderCard.locator('.twitchUserCardScroller'))
    })
  })

  test('spends channel points on the rewards of a Twitch livestream from its chat', { tag: '@scale' }, async ({ app, page }) => {
    test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
    await page.routeWebSocket(/irc-ws\.chat\.twitch\.tv/, ws => {
      ws.onMessage(message => {
        if (!String(message).includes('JOIN #example')) return
        ws.send('@color=;display-name=ExampleViewer :tmi.twitch.tv USERSTATE #example\r\n')
        ws.send('@emote-only=0;room-id=7;slow=0 :tmi.twitch.tv ROOMSTATE #example\r\n')
      })
    })
    const reward = (id, title, cost, more = {}) => ({
      id,
      title,
      cost,
      prompt: null,
      isEnabled: true,
      isPaused: false,
      isInStock: true,
      isSubOnly: false,
      isUserInputRequired: false,
      pricingType: 'POINTS',
      cooldownExpiresAt: null,
      backgroundColor: '#00E5CB',
      image: null,
      defaultImage: null,
      ...more
    })
    let balance = 1200
    // Enough rewards to scroll, which the channel removes after the first redemption
    let fillers = Array.from({ length: 8 }, (_, index) => reward(`filler-${index}`, `Filler ${index}`, index + 1))
    const redemptions = []
    const emote = (id, token) => ({ id, token, assetType: 'STATIC', type: 'SUBSCRIPTIONS' })
    const modification = (id, token, modifier) => ({ emote: emote(id, token), modifier: { id: modifier } })
    // The account unlocked one modification before
    const owned = [emote('101_HF', 'exampleWave_HF')]
    let emoteQueries = 0
    let rewardQueries = 0
    // The account's emotes and the unlock answer when the test lets them
    let releaseEmotes
    const emotesHeld = new Promise(resolve => { releaseEmotes = resolve })
    let releaseUnlock
    const unlockHeld = new Promise(resolve => { releaseUnlock = resolve })
    await page.route('https://gql.twitch.tv/gql', async route => {
      const { query, variables } = route.request().postDataJSON()
      // The stream's viewers and category load without the account.
      if (query.includes('viewersCount')) return route.fallback()
      expect(route.request().headers().authorization).toBe(`OAuth ${ACCESS_TOKEN}`)
      if (query.includes('subscriptionProducts')) {
        // The first load waits for the test, then fails
        if (++emoteQueries === 1) {
          await emotesHeld
          return route.fulfill({ status: 500 })
        }
        return route.fulfill({
          json: {
            data: {
              user: {
                subscriptionProducts: [],
                channel: {
                  localEmoteSets: [],
                  self: { availableEmoteSets: [{ id: '1', owner: { id: '7', login: 'example', displayName: 'Example' }, emotes: [...owned] }] }
                }
              }
            }
          }
        })
      }
      if (query.includes('communityPointsSettings')) {
        // The first load fails, and opening the rewards tries again
        if (++rewardQueries === 1) return route.fulfill({ status: 500 })
        return route.fulfill({
          json: {
            data: {
              user: {
                id: '7',
                self: { subscriptionBenefit: null },
                channel: {
                  self: { communityPoints: { balance } },
                  communityPointsSettings: {
                    isEnabled: true,
                    name: 'Coins',
                    image: null,
                    emoteVariants: [
                      {
                        isUnlockable: true,
                        emote: emote('101', 'exampleWave'),
                        modifications: [modification('101_BW', 'exampleWave_BW', 'MOD_BW'), modification('101_HF', 'exampleWave_HF', 'MOD_HF')]
                      },
                      { isUnlockable: true, emote: emote('102', 'exampleHug'), modifications: [modification('102_BW', 'exampleHug_BW', 'MOD_BW')] }
                    ],
                    automaticRewards: [
                      { id: '7:CHOSEN_MODIFIED_SUB_EMOTE_UNLOCK', type: 'CHOSEN_MODIFIED_SUB_EMOTE_UNLOCK', cost: 50, isEnabled: true, isHiddenForSubs: false, backgroundColor: null, image: null, defaultImage: null }
                    ],
                    customRewards: [
                      ...fillers,
                      reward('song', 'Song request', 1000, { prompt: 'Name a song', isUserInputRequired: true }),
                      reward('hydrate', 'Hydrate', 100),
                      reward('expensive', 'Play a horror game', 5000)
                    ]
                  }
                }
              }
            }
          }
        })
      }
      if (query.includes('redeemCommunityPointsCustomReward')) {
        redemptions.push(variables.input)
        fillers = []
        if (variables.input.rewardID === 'hydrate') {
          return route.fulfill({ json: { data: { redeemCommunityPointsCustomReward: { error: { code: 'NOT_ENOUGH_POINTS' }, redemption: null } } } })
        }
        balance -= variables.input.cost
        return route.fulfill({ json: { data: { redeemCommunityPointsCustomReward: { error: null, redemption: { id: 'redemption' } } } } })
      }
      if (query.includes('unlockChosenModifiedSubscriberEmote')) {
        redemptions.push(variables.input)
        balance -= variables.input.cost
        await unlockHeld
        owned.push(emote('101_BW', 'exampleWave_BW'))
        return route.fulfill({ json: { data: { unlockChosenModifiedSubscriberEmote: { error: null, balance } } } })
      }
      return route.abort()
    })
    const mediaUrl = 'https://www.twitch.tv/example'
    await prepareTwitchYtDlp(app, page, mediaUrl, true)
    await openLiveStream(page, mediaUrl)
    await waitForPlayback(page)

    const chat = page.locator(`${activeTab} .twitchChat`)
    await chat.getByRole('button', { name: 'Channel Points' }).click()
    const rewards = chat.getByRole('region', { name: 'Coins' })
    await expect(chat.getByRole('button', { name: 'Coins: 1,200' })).toBeVisible()
    // Rewards the account cannot afford stay listed but disabled
    await expect(rewards.getByRole('button', { name: /Play a horror game/ })).toBeDisabled()
    // Emotes can't be chosen until the account's emotes load, as it could already have them
    const modifyEmote = rewards.getByRole('button', { name: /Modify a single emote/ })
    await expect(modifyEmote).toBeDisabled()
    await expect(modifyEmote).toContainText('Loading…')
    releaseEmotes()
    await expect(modifyEmote).toContainText("Couldn't load your emotes")
    await expect(modifyEmote).toBeDisabled()
    // Opening the rewards again loads the emotes again
    const pointsButton = chat.getByRole('button', { name: 'Coins: 1,200' })
    await pointsButton.click()
    await expect(rewards).toBeHidden()
    await pointsButton.click()
    await expect(modifyEmote).toBeEnabled()
    await expect(rewards.getByRole('button', { name: /Filler 0/ })).toBeFocused()
    await expect(rewards.getByRole('button', { name: /Filler 0/ })).toBeFocused()
    await expect(chat.locator('.liveChatBody, .liveChatMessage')).toBeHidden()

    // Twitch's refusal shows, and the rewards load again in case they changed
    const list = rewards.locator('.twitchRewardList')
    await list.evaluate(element => { element.scrollTop = element.scrollHeight })
    await rewards.getByRole('button', { name: /Hydrate/ }).click()
    await rewards.getByRole('button', { name: 'Redeem for 100' }).click()
    await expect(rewards.getByRole('alert')).toHaveText("You don't have enough points for this reward.")
    await page.keyboard.press('Escape')
    await expect(rewards.getByRole('button', { name: /Hydrate/ })).toBeFocused()
    // The list returns to where it was, within its shorter range
    await expect(rewards.getByRole('button', { name: /Filler/ })).toHaveCount(0)
    await expectOverlayScrollRange(list)

    await rewards.getByRole('button', { name: /Song request/ }).click()
    await expect(rewards.getByText('Name a song')).toBeVisible()
    const redeem = rewards.getByRole('button', { name: 'Redeem for 1,000' })
    await expect(redeem).toBeDisabled()
    // A long message grows its field, and the details scroll to reach Redeem
    const message = rewards.getByRole('textbox', { name: 'Your message' })
    await message.fill('A line\n'.repeat(60))
    const details = rewards.locator('.twitchRewardDetailScroller')
    await details.evaluate(element => { element.scrollTop = element.scrollHeight })
    expect(await details.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
    await expect(redeem).toBeInViewport()
    await expectOverlayScrollRange(details)
    await message.fill('An example song')
    await expectOverlayScrollRange(details)
    await redeem.click()
    await expect(chat.getByRole('status')).toHaveText('Redeemed Song request')
    await expect(rewards).toBeHidden()
    await expect(chat.getByRole('button', { name: 'Coins: 200' })).toBeFocused()

    // An emote modification is chosen from those the account doesn't have yet
    await chat.getByRole('button', { name: 'Coins: 200' }).click()
    await rewards.getByRole('button', { name: /Modify a single emote/ }).click()
    await expect(rewards.getByRole('searchbox', { name: 'Search emotes' })).toBeFocused()
    const waveModifications = rewards.getByRole('group', { name: 'exampleWave' }).getByRole('button')
    await expect(waveModifications).toHaveAccessibleName('Black and white')
    await expect(rewards.getByRole('group', { name: 'exampleHug' }).getByRole('button')).toHaveAccessibleName('Black and white')
    await expect(rewards.getByRole('button', { name: 'Redeem for 50' })).toHaveCount(0)
    await waveModifications.click()
    await expect(rewards.getByText('exampleWave_BW')).toBeVisible()
    await expect(rewards.getByRole('button', { name: 'Redeem for 50' })).toBeFocused()
    // Escape returns to the emotes to choose another
    await page.keyboard.press('Escape')
    await expect(rewards.getByRole('searchbox', { name: 'Search emotes' })).toBeFocused()
    await waveModifications.click()
    const queriesBefore = emoteQueries
    await rewards.getByRole('button', { name: 'Redeem for 50' }).click()
    // Going back while Twitch answers keeps the emote that was redeemed
    await rewards.getByRole('button', { name: 'Back' }).click()
    await expect(rewards.getByRole('searchbox', { name: 'Search emotes' })).toBeFocused()
    releaseUnlock()
    await expect(chat.getByRole('status')).toHaveText('Unlocked the emote exampleWave_BW')
    await expect(chat.getByRole('button', { name: 'Coins: 150' })).toBeFocused()
    // The account's emotes load again, so the new one can be sent and isn't offered again
    await expect.poll(() => emoteQueries).toBeGreaterThan(queriesBefore)
    await chat.getByRole('button', { name: 'Coins: 150' }).click()
    await rewards.getByRole('button', { name: /Modify a single emote/ }).click()
    await expect(rewards.getByRole('group', { name: 'exampleWave' })).toHaveCount(0)
    await expect(rewards.getByRole('group', { name: 'exampleHug' })).toBeVisible()

    expect(redemptions.map(({ transactionID, ...input }) => input)).toEqual([
      { channelID: '7', rewardID: 'hydrate', cost: 100, title: 'Hydrate', prompt: null, textInput: null },
      { channelID: '7', rewardID: 'song', cost: 1000, title: 'Song request', prompt: 'Name a song', textInput: 'An example song' },
      { channelID: '7', cost: 50, emoteID: '101_BW' }
    ])
  })

  test('plays a Twitch VOD with the account when yt-dlp fails and Twitch has no previews of it', async ({ app, page }) => {
    test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
    const executable = path.join(app.userDataDir, 'twitch-failing-yt-dlp.sh')
    await writeFile(executable, '#!/bin/sh\nif [ "$1" = "--version" ]; then echo 2026.09.01; exit; fi\necho "Unable to download JSON metadata" >&2\nexit 1\n')
    await chmod(executable, 0o755)
    await choosePickerPaths(app, page, { ytDlpPath: executable })
    await page.evaluate(() => window.$store.dispatch('updateYtDlpSource', 'system'))
    await app.electronApp.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('twitch-sub-only-vod')
      ipcMain.handle('twitch-sub-only-vod', () => { throw new Error('Twitch VOD preview is unavailable') })
    })

    const variantUrl = 'https://vod.example.test/chunked/index-dvr.m3u8'
    const initUrl = 'https://vod.example.test/chunked/init.mp4'
    const segmentUrl = 'https://vod.example.test/chunked/0.mp4'
    const fixture = await readFile(path.join(repoRoot, 'e2e/fixtures/media/hls-1080.mp4'))
    const fragmentStart = fixture.indexOf(Buffer.from('moof')) - 4
    const cors = { 'Access-Control-Allow-Origin': '*' }
    await page.route('https://gql.twitch.tv/gql', route => {
      const { query } = route.request().postDataJSON()
      if (query.includes('videoPlaybackAccessToken')) {
        expect(route.request().headers().authorization).toBe(`OAuth ${ACCESS_TOKEN}`)
        return route.fulfill({ json: { data: { videoPlaybackAccessToken: { value: '{}', signature: 'signature' } } } })
      }
      return route.fulfill({ json: { data: { video: { title: 'Account archive', lengthSeconds: 2, owner: { login: 'example', displayName: 'Example' } } } } })
    })
    await page.route(/^https:\/\/usher\.ttvnw\.net\/vod\/123456789\.m3u8\?/, route => route.fulfill({
      contentType: 'application/vnd.apple.mpegurl',
      headers: cors,
      body: `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5040000,CODECS="avc1.64001f",RESOLUTION=1920x1080,FRAME-RATE=30\n${variantUrl}\n`
    }))
    await page.route(variantUrl, route => route.fulfill({
      contentType: 'application/vnd.apple.mpegurl',
      headers: cors,
      body: `#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXT-X-VERSION:7\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXT-X-MAP:URI="${initUrl}"\n#EXTINF:2,\n${segmentUrl}\n#EXT-X-ENDLIST\n`
    }))
    await page.route(initUrl, route => route.fulfill({ contentType: 'video/mp4', headers: cors, body: fixture.subarray(0, fragmentStart) }))
    await page.route(segmentUrl, route => route.fulfill({ contentType: 'video/mp4', headers: cors, body: fixture.subarray(fragmentStart) }))

    await page.locator(sel.searchInput).fill('https://www.twitch.tv/videos/123456789')
    await page.locator(sel.searchInput).press('Enter')
    await expect(page.locator(`${activeTab} .externalMediaDetails`)).toContainText('Account archive')
    await expect.poll(async () => {
      const diagnostic = page.locator(`${activeTab} .externalMediaDiagnostic`)
      if (await diagnostic.count()) return await diagnostic.textContent()
      return await page.locator(`${activeTab} .videoPlayer video`).evaluate(video => video.currentTime > 0.2 ? 'playing' : 'pending')
    }, { timeout: 10_000 }).toBe('playing')
  })
})
