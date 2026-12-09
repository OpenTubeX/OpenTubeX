import crypto from 'node:crypto'
import { chmod, readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'

import { choosePickerPaths, abortUnmockedRequest, goTo, repoRoot, sel, test, expect } from '../../helpers/app.mjs'
import { fixtureKey } from '../../helpers/innertube.mjs'
import { demoPlayerResponse, routeWatchPageHtml } from '../../helpers/media.mjs'
import { waitForPlayback } from '../../helpers/player.mjs'
import { mockUnplayableWatchPage, watchViewHandle } from '../../helpers/watch.mjs'

const fixtureDir = path.join(repoRoot, 'e2e', 'fixtures', 'innertube', 'watch', 'shows-video-metadata')
const sharedDir = path.join(repoRoot, 'e2e', 'fixtures', 'innertube', 'shared')
test.use({
  seed: {
    history: [{
      _id: 'jNQXAC9IVRw',
      videoId: 'jNQXAC9IVRw',
      title: 'Blocked test video',
      author: 'Test Channel',
      authorId: 'UC-test-channel-id',
      published: Date.now() - 86_400_000,
      description: '',
      viewCount: 1234,
      lengthSeconds: 60,
      watchProgress: 10,
      isWatched: false,
      timeWatched: Date.now(),
      isLive: false,
      type: 'video'
    }]
  }
})

async function fixture(dir, name) {
  try {
    return gunzipSync(await readFile(path.join(dir, name)))
  } catch {
    return null
  }
}

async function mockBlockedVideo({
  app,
  page,
  beforePlayerResponse,
  beforeNextResponse,
  omitVideoMetadata = false
}) {
  await app.electronApp.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('generate-po-token')
    ipcMain.handle('generate-po-token', () => 'test-po-token')
  })

  await page.route(/^https?:\/\//, abortUnmockedRequest)
  await routeWatchPageHtml(page)
  await page.route(/^https?:\/\//, async (route, request) => {
    const url = request.url()

    if (url === 'https://www.youtube.com/iframe_api') {
      return route.fulfill({ status: 200, contentType: 'text/javascript', body: 'player\\/test-player\\/' })
    }

    if (url.includes('/img/desktop/unavailable/')) {
      return route.fulfill({ status: 200, contentType: 'image/png', body: '' })
    }

    if (/\/s\/player\//.test(url) || /\/sw\.js_data/.test(url)) {
      const { pathname } = new URL(url)
      const name = `shared-${crypto.createHash('sha1').update(pathname).digest('hex').slice(0, 12)}.gz`
      const body = await fixture(sharedDir, name) ??
        (url.includes('/s/player/') ? await fixture(sharedDir, 'shared-99c4a5c04897.gz') : null)
      if (body) {
        return route.fulfill({
          status: 200,
          contentType: url.includes('/s/player/') ? 'text/javascript' : 'application/json',
          body
        })
      }
      return route.abort()
    }

    if (url.includes('/youtubei/v1/player')) {
      await beforePlayerResponse?.()
      const json = demoPlayerResponse(JSON.parse(request.postData() ?? '{}').videoId ?? 'jNQXAC9IVRw')
      if (omitVideoMetadata) {
        // No title anywhere, so the watch page has to fall back to the route.
        delete json.videoDetails
        delete json.microformat
      }
      json.playabilityStatus = {
        status: 'LOGIN_REQUIRED',
        reason: 'Sign in to confirm you’re not a bot'
      }
      delete json.streamingData
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(json) })
    }

    if (url.includes('/youtubei/v1/')) {
      if (url.includes('/youtubei/v1/next')) {
        await beforeNextResponse?.()
      }
      const key = fixtureKey(url, request.postData())
      let body = await fixture(fixtureDir, `${key}.0.json.gz`)
      if (!body) {
        const endpoint = key.replace(/-[0-9a-f]{12}$/, '')
        const files = (await readdir(fixtureDir)).filter((file) => file.startsWith(`${endpoint}-`))
        if (files.length > 0) body = await fixture(fixtureDir, files[0])
      }
      if (body) {
        if (omitVideoMetadata && url.includes('/youtubei/v1/next')) {
          const json = JSON.parse(body.toString())
          const primaryInfo = json.contents?.twoColumnWatchNextResults?.results?.results?.contents
            ?.find((entry) => entry.videoPrimaryInfoRenderer)?.videoPrimaryInfoRenderer
          if (primaryInfo) {
            delete primaryInfo.title
            delete primaryInfo.dateText
            delete primaryInfo.relativeDateText
          }
          delete json.playerOverlays?.playerOverlayRenderer?.videoDetails?.playerOverlayVideoDetailsRenderer?.title
          // The watch page also reads titles from the structured description.
          for (const panel of json.engagementPanels ?? []) {
            const items = panel.engagementPanelSectionListRenderer?.content
              ?.structuredDescriptionContentRenderer?.items ?? []
            for (const item of items) {
              delete item.videoDescriptionHeaderRenderer?.title
              delete item.videoTitleHeaderViewModel?.videoTitle
            }
          }
          body = Buffer.from(JSON.stringify(json))
        }
        return route.fulfill({ status: 200, contentType: 'application/json', body })
      }
      return route.abort()
    }

    return route.fallback()
  })
}

function captureRenderErrors(page) {
  const errors = []
  page.on('pageerror', (error) => errors.push(`pageerror: ${error}`))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console: ${msg.text()}`)
  })
  return errors
}

function expectNoRenderErrors(errors) {
  const renderErrors = errors.filter((error) =>
    error.includes('emitsOptions') ||
    error.includes('failed to render') ||
    error.includes('Invalid time value')
  )
  expect(renderErrors, `Renderer errors:\n${errors.join('\n')}`).toEqual([])
}

test('disabled playback-engine fallback keeps an IP-blocked watch page on built-in playback', async ({ app, page }) => {
  await mockBlockedVideo({ app, page })
  await page.route(/^https:\/\/www\.youtube\.com\/(?:watch)?(?:\?.*)?$/, route => route.fulfill({
    status: 429,
    contentType: 'text/html',
    body: '<html><body>Too many requests</body></html>'
  }))
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateVideoPlaybackEngine', 'built-in')
    await store.dispatch('updatePlaybackEngineFallback', false)
    await store.dispatch('updateBackendFallback', false)
  })
  await app.electronApp.evaluate(({ ipcMain }) => {
    globalThis.__disabledIpBlockExtractions = 0
    ipcMain.removeHandler('yt-dlp-get-playback-info')
    ipcMain.handle('yt-dlp-get-playback-info', () => {
      globalThis.__disabledIpBlockExtractions++
      return { error: 'Unexpected extraction' }
    })
  })
  await goTo(page, 'history')
  await page.getByText('Blocked test video').click()
  await expect(page.locator('.errorMessage')).toContainText('blocked')
  const watch = await watchViewHandle(page)
  expect(await watch.evaluate(view => ({
    ipBlocked: view.ipBlockDetectedInCurrentChain,
    engine: view.activePlaybackEngine,
    fallback: view.playbackEngineFallbackTarget
  }))).toEqual({ ipBlocked: true, engine: 'built-in', fallback: null })
  expect(await app.electronApp.evaluate(() => globalThis.__disabledIpBlockExtractions)).toBe(0)
})

test('an IP-blocked response retries a timed-out yt-dlp extraction and recovers the title', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')

  const executable = path.join(app.userDataDir, 'timeout-yt-dlp.sh')
  const callsFile = path.join(app.userDataDir, 'timeout-yt-dlp-calls.txt')
  const metadata = {
    is_live: false,
    live_status: 'not_live',
    manifest_url: 'https://example.invalid/recovered.m3u8',
    formats: [],
    duration: 60
  }
  await writeFile(executable, [
    '#!/bin/sh',
    'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
    `count=$(cat '${callsFile}' 2>/dev/null || printf 0)`,
    'count=$((count + 1))',
    `printf '%s' "$count" > '${callsFile}'`,
    `if [ "$count" -eq 1 ]; then printf '%s\\n' 'WARNING: [youtube] The read operation timed out' >&2; printf '%s\\n' '${JSON.stringify({ ...metadata, title: 'Partial yt-dlp title' })}'; else printf '%s\\n' '${JSON.stringify({ ...metadata, title: 'Title recovered by yt-dlp' })}'; fi`
  ].join('\n'))
  await chmod(executable, 0o755)

  await mockBlockedVideo({
    app,
    page,
    omitVideoMetadata: true
  })
  await page.route('https://example.invalid/recovered.m3u8', route => route.fulfill({
    contentType: 'application/x-mpegURL',
    body: '#EXTM3U\n'
  }))
  await choosePickerPaths(app, page, { ytDlpPath: executable })
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateYtDlpSource', 'system')
    await store.dispatch('updateVideoPlaybackEngine', 'yt-dlp')
  })

  await page.locator(sel.searchInput).fill('https://www.youtube.com/watch?v=jNQXAC9IVRw')
  await page.locator(sel.searchInput).press('Enter')
  await expect(page).toHaveURL(/#\/watch\/jNQXAC9IVRw/)

  await expect.poll(async () => Number(await readFile(callsFile, 'utf8').catch(() => '0'))).toBeGreaterThan(1)
  const watchView = await watchViewHandle(page)
  await expect.poll(() => watchView.evaluate(view => ({
    title: view.videoTitle,
    titleResolved: view.hasResolvedVideoTitle
  }))).toEqual({
    title: 'Title recovered by yt-dlp',
    titleResolved: true
  })
  expect(await watchView.evaluate(view => view.errorMessage ?? '')).not.toContain('blocked')
  await expect(page.locator('.infoArea .videoTitle')).toHaveText('Title recovered by yt-dlp')
  await expect(page.locator('.tabBar .tab.active')).toContainText('Title recovered by yt-dlp')
})

test('a rate-limited yt-dlp extraction plays with the fallback clients', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')

  const executable = path.join(app.userDataDir, 'rate-limited-yt-dlp.sh')
  const callsFile = path.join(app.userDataDir, 'rate-limited-yt-dlp-calls.txt')
  const metadata = {
    title: 'Title from the fallback clients',
    is_live: false,
    live_status: 'not_live',
    manifest_url: 'https://example.invalid/fallback.m3u8',
    formats: [],
    duration: 60
  }
  // YouTube's default clients return no formats while it answers with HTTP 429
  await writeFile(executable, [
    '#!/bin/sh',
    'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
    `printf '%s\\n' "$*" >> '${callsFile}'`,
    'printf \'%s\\n\' \'WARNING: [youtube] jNQXAC9IVRw: Unable to download webpage: HTTP Error 429: Too Many Requests\' >&2',
    'case "$*" in',
    `  *player_client=web_embedded,ios_producer*) printf '%s\\n' '${JSON.stringify(metadata)}' ;;`,
    `  *) printf '%s\\n' 'WARNING: No video formats found!' >&2; printf '%s\\n' '${JSON.stringify({ ...metadata, manifest_url: null })}' ;;`,
    'esac'
  ].join('\n'))
  await chmod(executable, 0o755)

  await mockBlockedVideo({ app, page, omitVideoMetadata: true })
  // A playable stream, as the player's recovery extracts an unplayable one again
  const fixture = await readFile(path.join(repoRoot, 'e2e/fixtures/media/hls-1080.mp4'))
  const fragmentStart = fixture.indexOf(Buffer.from('moof')) - 4
  await page.route('https://example.invalid/fallback/init.mp4', route => route.fulfill({
    contentType: 'video/mp4',
    body: fixture.subarray(0, fragmentStart)
  }))
  await page.route('https://example.invalid/fallback/segment.mp4', route => route.fulfill({
    contentType: 'video/mp4',
    body: fixture.subarray(fragmentStart)
  }))
  await page.route('https://example.invalid/fallback.m3u8', route => route.fulfill({
    contentType: 'application/x-mpegURL',
    body: '#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:2\n#EXT-X-PLAYLIST-TYPE:VOD\n' +
      '#EXT-X-MAP:URI="https://example.invalid/fallback/init.mp4"\n#EXTINF:2,\nhttps://example.invalid/fallback/segment.mp4\n#EXT-X-ENDLIST\n'
  }))
  await choosePickerPaths(app, page, { ytDlpPath: executable })
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateYtDlpSource', 'system')
    await store.dispatch('updateVideoPlaybackEngine', 'yt-dlp')
  })

  await page.locator(sel.searchInput).fill('https://www.youtube.com/watch?v=jNQXAC9IVRw')
  await page.locator(sel.searchInput).press('Enter')
  await expect(page).toHaveURL(/#\/watch\/jNQXAC9IVRw/)

  await waitForPlayback(page)
  await expect(page.locator('.toast', { hasText: 'YouTube is limiting requests' })).toHaveCount(1)
  const calls = (await readFile(callsFile, 'utf8')).trim().split('\n')
  expect(calls.map(call => call.includes('player_client=web_embedded,ios_producer'))).toEqual([false, true])
})

for (const { name, firstManifest, secondManifest, firstFormats } of [
  {
    name: 'selects playable formats when comparing incomplete sources',
    firstManifest: 'https://example.invalid/first.m3u8',
    secondManifest: 'https://example.invalid/second.m3u8',
    firstFormats: [
      { height: 360, url: 'https://example.invalid/first.m3u8', manifestUrl: 'https://example.invalid/first.m3u8' },
      { height: 2160, url: null, manifestUrl: null }
    ]
  },
  {
    name: 'prefers an incomplete full live window over an incomplete limited window',
    firstManifest: 'https://example.invalid/manifest_duration/30/first.m3u8',
    secondManifest: 'https://example.invalid/playlist_type/DVR/second.m3u8',
    firstFormats: [{ height: 360, url: 'https://example.invalid/manifest_duration/30/first.m3u8', manifestUrl: 'https://example.invalid/manifest_duration/30/first.m3u8' }]
  }
]) {
  test(`an IP-blocked live stream ${name}`, async ({ app, page }) => {
    const info = (hlsManifestUrl, formats) => ({
      version: 'test',
      title: 'Live video',
      isLive: true,
      liveStatus: 'is_live',
      hlsManifestUrl,
      formats: formats.map(format => ({ protocol: 'm3u8', ...format })),
      duration: null,
      storyboardVtt: null,
      captions: [],
      captionTranslations: [],
      incomplete: true
    })
    const responses = [
      info(firstManifest, firstFormats),
      info(secondManifest, [{ height: 720, url: secondManifest, manifestUrl: secondManifest }]),
      { error: 'yt-dlp timed out' }
    ]

    await mockBlockedVideo({ app, page })
    await page.route('https://example.invalid/**', route => route.fulfill({
      contentType: 'application/x-mpegURL',
      body: '#EXTM3U\n'
    }))
    await app.electronApp.evaluate(({ ipcMain }, values) => {
      let calls = 0
      ipcMain.removeHandler('yt-dlp-get-playback-info')
      ipcMain.handle('yt-dlp-get-playback-info', () => values[Math.min(calls++, values.length - 1)])
    }, responses)
    await page.evaluate(async () => {
      const store = window.$store
      await store.dispatch('updateVideoPlaybackEngine', 'yt-dlp')
    })

    await page.locator(sel.searchInput).fill('https://www.youtube.com/watch?v=jNQXAC9IVRw')
    await page.locator(sel.searchInput).press('Enter')
    await expect(page).toHaveURL(/#\/watch\/jNQXAC9IVRw/)
    await expect(page.locator('.videoLayout')).toBeAttached()
    const watchView = await watchViewHandle(page)
    await expect.poll(() => watchView.evaluate(view => view.manifestSrc)).toBe(secondManifest)
  })
}

test('watch page IP-block error does not break later navigation', async ({ app, page }) => {
  const errors = captureRenderErrors(page)
  let pausePlayerResponses = false
  let releasePlayerResponse
  let notifyPlayerRequested
  const playerResponseReleased = new Promise((resolve) => { releasePlayerResponse = resolve })
  const playerRequested = new Promise((resolve) => { notifyPlayerRequested = resolve })
  await mockBlockedVideo({
    app,
    page,
    omitVideoMetadata: true,
    beforePlayerResponse: async () => {
      if (pausePlayerResponses) {
        notifyPlayerRequested()
        await playerResponseReleased
      }
    }
  })

  try {
    await goTo(page, 'history')
    await page.getByText('Blocked test video').click()
    await expect(page).toHaveURL(/#\/watch\/jNQXAC9IVRw/)
    await expect(page.locator('.errorMessage')).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('.errorMessage')).toContainText('blocked')
    await expect(page.locator('.errorActions').getByRole('button')).toHaveText(
      /Retry with (?:built-in|yt-dlp) extraction/
    )

    const tabs = page.locator('.tabBar .tab')
    await page.locator('.newTabButton').click()
    await expect(tabs).toHaveCount(2)
    await tabs.first().click()
    await expect(page).toHaveURL(/#\/watch\/jNQXAC9IVRw/)

    pausePlayerResponses = true
    await page.keyboard.press('Control+R')
    await playerRequested
    await tabs.nth(1).click()
    releasePlayerResponse()

    await expect(tabs.nth(1)).toHaveClass(/active/)
    await expect(page.locator('.tabContent[aria-hidden="false"] .subscriptionsPage')).toBeVisible()
    await page.waitForTimeout(100)
    expectNoRenderErrors(errors)
  } finally {
    releasePlayerResponse()
  }
})

test('a late video response cannot replace the title after going back', async ({ app, page }) => {
  let releaseMetadataResponse
  let notifyMetadataRequested
  const metadataResponseReleased = new Promise((resolve) => { releaseMetadataResponse = resolve })
  const metadataRequested = new Promise((resolve) => { notifyMetadataRequested = resolve })
  await mockBlockedVideo({
    app,
    page,
    beforeNextResponse: async () => {
      notifyMetadataRequested()
      await metadataResponseReleased
    }
  })

  try {
    await goTo(page, 'history')
    await page.getByText('Blocked test video').click()
    await expect(page).toHaveURL(/#\/watch\/jNQXAC9IVRw/)
    await metadataRequested

    await page.locator(sel.backButton).click()
    await expect(page).toHaveURL(/#\/history/)
    await expect(page.locator('.tabBar .tab.active')).toContainText('History')

    const metadataResponse = page.waitForResponse((response) =>
      response.url().includes('/youtubei/v1/next')
    )
    releaseMetadataResponse()
    await metadataResponse
    await expect(page.locator('.tabBar .tab.active')).toContainText('History')
    await expect(page.locator('.tabBar .tab.active')).not.toContainText('Me at the zoo')
  } finally {
    releaseMetadataResponse()
  }
})

test('a late refusal does not show its error over a video that yt-dlp already plays', async ({ app, page }) => {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')

  const executable = path.join(app.userDataDir, 'late-refusal-yt-dlp.sh')
  const metadata = {
    title: 'Title from yt-dlp',
    is_live: false,
    live_status: 'not_live',
    manifest_url: 'https://example.invalid/late-refusal.m3u8',
    formats: [],
    duration: 60
  }
  await writeFile(executable, [
    '#!/bin/sh',
    'if [ "$1" = "--version" ]; then printf "%s\\n" "2026.09.01"; exit; fi',
    `printf '%s\\n' '${JSON.stringify(metadata)}'`
  ].join('\n'))
  await chmod(executable, 0o755)

  await mockUnplayableWatchPage(app, page)
  let playerRequests = 0
  let releasePlayerResponse
  const playerResponseReleased = new Promise(resolve => { releasePlayerResponse = resolve })
  await page.route('**/youtubei/v1/player*', async route => {
    playerRequests++
    await playerResponseReleased
    const json = demoPlayerResponse('jNQXAC9IVRw')
    json.playabilityStatus = { status: 'ERROR', reason: 'Video unavailable' }
    delete json.streamingData
    await route.fulfill({ json }).catch(() => {})
  })
  await page.route('https://example.invalid/late-refusal.m3u8', route => route.fulfill({
    contentType: 'application/x-mpegURL',
    body: '#EXTM3U\n'
  }))
  await choosePickerPaths(app, page, { ytDlpPath: executable })
  await page.evaluate(() => window.$store.dispatch('updateYtDlpSource', 'system'))

  try {
    await page.locator(sel.searchInput).fill('https://www.youtube.com/watch?v=jNQXAC9IVRw')
    await page.locator(sel.searchInput).press('Enter')
    await expect.poll(() => playerRequests).toBeGreaterThan(0)

    // The user switches to yt-dlp while the built-in extraction still waits for YouTube
    const watchView = await watchViewHandle(page)
    await watchView.evaluate(view => view.handlePlaybackEngineChange('yt-dlp'))
    await expect.poll(() => watchView.evaluate(view => view.activePlaybackEngine)).toBe('yt-dlp')

    releasePlayerResponse()
    await expect.poll(() => watchView.evaluate(view => view.isLoading)).toBe(false)
    expect(await watchView.evaluate(view => ({ error: view.errorMessage, status: view.playabilityStatus })))
      .toEqual({ error: null, status: '' })
    // The empty test manifest can fail playback later with an unrelated player error
    await expect(page.locator('.errorMessage', { hasText: 'Video unavailable' })).toHaveCount(0)
  } finally {
    releasePlayerResponse()
  }
})
