import { chmod, copyFile, mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'

import {
  choosePickerPaths,
  test,
  expect,
  goTo,
  goToSettingsSection,
  openNewWindowFromTabBar,
  setWindowSize,
  waitForAppReady,
  readDatastore,
} from '../../helpers/app.mjs'
import { DEMO_MEDIA_LENGTH, DEMO_MEDIA_PATH } from '../../helpers/media.mjs'
import { READ_YT_DLP_LINE_PREFIXES } from '../../helpers/fake-yt-dlp.mjs'
import { fulfillVisualFixture } from '../../helpers/visual-fixtures.mjs'
import { openMockedVideo } from '../../helpers/player.mjs'
import { mockPlayableWatchPage } from '../../helpers/watch.mjs'
import { DBActions, PlaylistVideoAddResult } from '../../../src/constants.js'

/** How the downloads page shows the demo video's size, which is above 10 KiB. */
const demoMediaSize = `${Math.round(DEMO_MEDIA_LENGTH / 1024)} KiB`

function historyEntry(videoId, title) {
  return {
    _id: videoId,
    videoId,
    title,
    author: 'Test Channel',
    authorId: 'UC-test-channel-id',
    published: Date.now() - 86_400_000,
    description: '',
    viewCount: 1234,
    lengthSeconds: 60,
    watchProgress: 10,
    isWatched: false,
    timeWatched: Date.now() - 1000,
    isLive: false,
    type: 'video'
  }
}

const SEED = {
  settings: { quickBookmarkTargetPlaylistId: 'favorites' },
  playlists: [
    {
      _id: 'favorites',
      playlistName: 'Favorites',
      protected: true,
      description: '',
      quickBookmarkIcon: 'clock',
      videos: [],
      createdAt: Date.now() - 86_400_000,
      lastUpdatedAt: Date.now() - 86_400_000
    },
    {
      _id: 'saved-videos',
      playlistName: 'Saved videos',
      protected: false,
      description: '',
      videos: [historyEntry('eeeeeeeeeee', 'Bookmarkable video')],
      createdAt: Date.now() - 86_400_000,
      lastUpdatedAt: Date.now() - 86_400_000
    }
  ],
  history: [historyEntry('eeeeeeeeeee', 'Bookmarkable video')]
}

function silentWav(duration, sampleRate = 8_000) {
  const samples = sampleRate * duration
  const wav = Buffer.alloc(44 + samples * 2)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(sampleRate, 24)
  wav.writeUInt32LE(sampleRate * 2, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(samples * 2, 40)
  return wav
}

test.use({ seed: SEED })

test('marks progress fully seen from the menu and the configurable thumbnail action', async ({ app, page }) => {
  await goTo(page, 'history')
  const video = page.locator('.ft-list-video').filter({ hasText: 'Bookmarkable video' })
  const persistedProgress = async () => {
    const contents = readDatastore(app.userDataDir, 'history')
    const records = contents.trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
    const latest = records.filter(record => record.videoId === 'eeeeeeeeeee').at(-1)
    return { watchProgress: latest.watchProgress, isWatched: latest.isWatched }
  }

  await video.hover()
  await video.locator('.title').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Mark As Watched', exact: true }).click()
  await expect.poll(persistedProgress).toEqual({ watchProgress: 10, isWatched: true })

  await video.locator('.title').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Mark As Fully Watched', exact: true }).click()
  await expect.poll(persistedProgress).toEqual({ watchProgress: 60, isWatched: true })

  const videoListsSection = await goToSettingsSection(page, 'content-appearance')
  await videoListsSection.getByRole('combobox', { name: 'Extra button on thumbnails' }).click()
  await page.getByRole('option', { name: 'Mark As Fully Watched', exact: true }).click()
  await page.locator('.settingsCloseButton').click()

  await page.evaluate(async () => {
    const store = window.$store
    const entry = store.getters.getHistoryCacheById.eeeeeeeeeee
    await store.dispatch('updateHistory', { ...entry, watchProgress: 15, isWatched: false })
  })
  await expect.poll(persistedProgress).toEqual({ watchProgress: 15, isWatched: false })
  await video.hover()
  await video.locator('.extraThumbnailActionIcon .iconButton').click()
  await expect.poll(persistedProgress).toEqual({ watchProgress: 60, isWatched: true })
})

test('persists the yt-dlp playback cache across app restarts', async ({ app, page }) => {
  const expiryTime = Date.now() + 60 * 60 * 1000
  const source = {
    manifestSrc: 'data:application/dash+xml;charset=UTF-8,manifest',
    manifestMimeType: 'application/dash+xml',
    legacyFormats: [],
    title: 'Cached video title',
    isLive: false,
    version: '2026.08.13'
  }

  expect(await page.evaluate(({ expiryTime, source }) => {
    return window.ftElectron.ytDlpPlaybackCacheSet('eeeeeeeeeee', 'settings', expiryTime, source)
  }, { expiryTime, source })).toBe(true)

  ;({ page } = await app.relaunch())

  expect(await page.evaluate(() => {
    return window.ftElectron.ytDlpPlaybackCacheGet('eeeeeeeeeee', 'settings')
  })).toEqual({ expiryTime, source })
  expect(await page.evaluate(() => {
    return window.ftElectron.ytDlpPlaybackCacheGet('eeeeeeeeeee', 'other-settings')
  })).toBeNull()
})

test('persists an authenticated HLS playback source across app restarts', async ({ app, page }) => {
  const expiryTime = Date.now() + 60 * 60 * 1000
  const source = {
    manifestSrc: 'https://example.invalid/api/manifest/hls_playlist/expire/4102444800/master.m3u8',
    manifestMimeType: 'application/x-mpegurl',
    legacyFormats: [],
    captions: [{
      url: 'https://example.invalid/restricted-en.vtt',
      language: 'en',
      label: 'English',
      mimeType: 'text/vtt',
      isAutoGenerated: true
    }],
    captionTranslations: [{
      url: 'https://example.invalid/restricted-de.vtt',
      language: 'de',
      label: 'German from English',
      translationName: 'German',
      originalLanguage: 'en',
      mimeType: 'text/vtt',
      id: 'yt-dlp:de'
    }],
    title: 'Cached restricted video',
    isLive: false,
    vrProjection: 'EQUIRECTANGULAR',
    version: '2026.08.19'
  }

  expect(await page.evaluate(({ expiryTime, source }) => {
    return window.ftElectron.ytDlpPlaybackCacheSet('rrrrrrrrrrr', 'authenticated-settings', expiryTime, source)
  }, { expiryTime, source })).toBe(true)

  ;({ page } = await app.relaunch())

  expect(await page.evaluate(() => {
    return window.ftElectron.ytDlpPlaybackCacheGet('rrrrrrrrrrr', 'authenticated-settings')
  })).toEqual({ expiryTime, source })
})

test('a zero size limit disables and clears the persistent yt-dlp playback cache', async ({ app, page }) => {
  const source = {
    manifestSrc: 'data:application/dash+xml;charset=UTF-8,manifest',
    manifestMimeType: 'application/dash+xml',
    legacyFormats: [],
    title: 'Cached video title',
    isLive: false,
    version: '2026.08.13'
  }
  const expiryTime = Date.now() + 60 * 60 * 1000

  expect(await page.evaluate(({ expiryTime, source }) => {
    return window.ftElectron.ytDlpPlaybackCacheSet('eeeeeeeeeee', 'settings', expiryTime, source)
  }, { expiryTime, source })).toBe(true)

  await page.evaluate(() => {
    const store = window.$store
    return store.dispatch('updateYtDlpPlaybackCacheMaxEntrySize', 0)
  })

  expect(await page.evaluate(({ expiryTime, source }) => Promise.all([
    window.ftElectron.ytDlpPlaybackCacheGet('eeeeeeeeeee', 'settings'),
    window.ftElectron.ytDlpPlaybackCacheSet('fffffffffff', 'settings', expiryTime, source)
  ]), { expiryTime, source })).toEqual([null, false])
  await expect(readdir(path.join(app.userDataDir, 'yt-dlp-playback-cache')))
    .rejects.toMatchObject({ code: 'ENOENT' })
})

async function readPlaylist(app, id) {
  const contents = readDatastore(app.userDataDir, 'playlists')
  const records = contents.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line))
  return records.filter((record) => record._id === id).at(-1)
}

test.describe('video downloads', () => {
  test.use({
    seed: {
      ...SEED,
      settings: {
        ...SEED.settings,
        externalLinkHandling: '',
        ytDlpSource: 'system',
        ytDlpPath: '/bin/false',
        ytDlpFfmpegSource: 'system',
        ytDlpFfmpegPath: '/bin/false'
      }
    }
  })

  test('sends plain download options over IPC', async ({ app, page }) => {
    await app.electronApp.evaluate(({ shell }) => {
      globalThis.downloadHintExternalUrls = []
      shell.openExternal = async url => {
        globalThis.downloadHintExternalUrls.push(url)
      }
    })
    // /bin/false does not exist on macOS and a missing binary takes the slow
    // "yt-dlp was not found" path, so use a stub that fails immediately.
    const failingYtDlp = path.join(app.userDataDir, 'failing-yt-dlp.sh')
    await writeFile(failingYtDlp, [
      '#!/bin/sh',
      'if [ "$1" = "--version" ]; then printf \'%s\\n\' \'2026.08.19\'; exit; fi',
      'echo "simulated download failure" >&2',
      'exit 1'
    ].join('\n'))
    await chmod(failingYtDlp, 0o755)
    await choosePickerPaths(app, page, { ytDlpPath: failingYtDlp })
    await goTo(page, 'history')

    const video = page.locator('.ft-list-video').first()
    await video.hover()
    await video.locator('.title').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Download', exact: true }).click()
    // Downloads only start from a focused window
    if (!await app.electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isFocused())) {
      await app.electronApp.evaluate(({ app, BrowserWindow }) => {
        app.focus({ steal: true })
        BrowserWindow.getAllWindows()[0].focus()
      })
    }
    await page.getByRole('button', { name: 'Download', exact: true }).click()

    await expect(page.getByText('Download failed', { exact: true })).toBeVisible()
    const failureHintLink = page.getByRole('link', { name: 'recent yt-dlp issues for YouTube' })
    await expect(failureHintLink).toHaveAttribute(
      'href',
      'https://github.com/yt-dlp/yt-dlp/issues?q=is%3Aissue%20sort%3Acreated-desc%20YouTube'
    )
    await expect(page.getByText(/then try switching the yt-dlp channel to Nightly or Master/)).toBeVisible()
    await expect(page.locator('.downloadProgressBar')).toHaveCount(0)
    const separatorSpacing = await page.locator('.downloadPromptCard').evaluate(prompt => ({
      above: Number.parseFloat(getComputedStyle(prompt.querySelector('.downloadProgress')).paddingBottom),
      below: Number.parseFloat(getComputedStyle(prompt.querySelector('.downloadFooter')).paddingTop)
    }))
    expect(separatorSpacing.below).toBe(separatorSpacing.above)

    // The hint is inside an FtPrompt, which stops clicks before they reach the
    // document, so the prompt has to pass them to the link handler itself.
    const appUrl = page.url()
    await failureHintLink.click()
    await expect.poll(() => app.electronApp.evaluate(() => globalThis.downloadHintExternalUrls))
      .toEqual(['https://github.com/yt-dlp/yt-dlp/issues?q=is%3Aissue%20sort%3Acreated-desc%20YouTube'])
    await expect(page).toHaveURL(appUrl)
    await expect(page.getByText('Download failed', { exact: true })).toBeVisible()
    // Prompts let middle clicks through to the document link handler.
    await failureHintLink.click({ button: 'middle' })
    await expect.poll(() => app.electronApp.evaluate(() => globalThis.downloadHintExternalUrls))
      .toHaveLength(2)
    await expect(page).toHaveURL(appUrl)
  })

  test('shortens overly long generated file names and warns when it happens', async ({ app, page }) => {
    const downloadedFile = path.join(app.userDataDir, 'shortened-title.webm')
    const executable = path.join(app.userDataDir, 'long-title-yt-dlp.sh')
    const capturedArgs = path.join(app.userDataDir, 'long-title-yt-dlp-args.txt')
    const longTitle = '界'.repeat(80)
    const metadataLine = `${JSON.stringify('eeeeeeeeeee')}\t${JSON.stringify(longTitle)}\tnull\tnull\tnull`
    await writeFile(downloadedFile, '')
    await writeFile(executable, [
      '#!/bin/sh',
      'if [ "$1" = "--version" ]; then printf \'%s\\n\' \'2026.08.19\'; exit; fi',
      ...READ_YT_DLP_LINE_PREFIXES,
      `printf '%s\\n' "$@" > '${capturedArgs}'`,
      `printf '%s%s\\n' "$metadata_prefix" '${metadataLine}'`,
      `printf '%s"eeeeeeeeeee"\\t1\\t640\\t360\\t"${downloadedFile}"\\n' "$file_prefix"`
    ].join('\n'))
    await chmod(executable, 0o755)
    await choosePickerPaths(app, page, { ytDlpPath: executable, ytDlpDownloadFolderPath: app.userDataDir })

    await goTo(page, 'history')
    const video = page.locator('.ft-list-video').first()
    await video.hover()
    await video.locator('.title').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Download', exact: true }).click()
    await page.getByRole('button', { name: 'Download', exact: true }).click()

    await expect(page.getByText('Download complete', { exact: true })).toBeVisible()
    await expect(page.getByText('The file name was shortened because the video title was too long.')).toBeVisible()
    const passedArguments = (await readFile(capturedArgs, 'utf8')).trim().split('\n')
    expect(passedArguments[passedArguments.indexOf('--output') + 1]).toBe('%(title).200B [%(id)s].%(ext)s')

    await page.getByRole('button', { name: 'Close', exact: true }).click()
    await goTo(page, 'downloads')
    const downloadRow = page.locator('.downloadRow').filter({ hasText: longTitle })
    await expect(downloadRow.getByText('The file name was shortened because the video title was too long.')).toBeVisible()
  })

  test('starts a template download from the context menu without the prompt', async ({ app, page }) => {
    const downloadedFile = path.join(app.userDataDir, 'template-download.mp3')
    const executable = path.join(app.userDataDir, 'template-yt-dlp.sh')
    const capturedArgs = path.join(app.userDataDir, 'template-yt-dlp-args.txt')
    await writeFile(downloadedFile, '')
    await writeFile(executable, [
      '#!/bin/sh',
      'if [ "$1" = "--version" ]; then printf \'%s\\n\' \'2026.08.19\'; exit; fi',
      ...READ_YT_DLP_LINE_PREFIXES,
      `printf '%s\\n' "$@" > '${capturedArgs}'`,
      `printf '%s"eeeeeeeeeee"\\t1\\t0\\t0\\t"${downloadedFile}"\\n' "$file_prefix"`
    ].join('\n'))
    await chmod(executable, 0o755)
    await choosePickerPaths(app, page, { ytDlpPath: executable, ytDlpDownloadFolderPath: app.userDataDir })

    await goTo(page, 'history')
    const video = page.locator('.ft-list-video').first()
    await video.hover()
    await video.locator('.title').click({ button: 'right' })
    // Clicking the entry opens the prompt, hovering it the templates
    await page.getByRole('menuitem', { name: 'Download', exact: true }).hover()
    await page.getByRole('menuitemradio', { name: 'Audio - MP3', exact: true }).click()

    await expect(page.getByText(/^Started downloading ".+"$/)).toBeVisible()
    await expect(page.locator('.downloadPromptCard')).toHaveCount(0)
    await expect.poll(() => readFile(capturedArgs, 'utf8').catch(() => '')).toContain('--extract-audio')
    const passedArguments = (await readFile(capturedArgs, 'utf8')).trim().split('\n')
    expect(passedArguments[passedArguments.indexOf('--audio-format') + 1]).toBe('mp3')
    expect(passedArguments).toContain('--embed-thumbnail')
    await expect.poll(() => page.evaluate(() => Object.values(window.$store.getters.getYtDlpDownloads)
      .map(download => [download.status, download.template]))).toEqual([['completed', 'audio:mp3']])

    // The download button under a video lists the same templates, with Customize…
    // closest to the button whether the menu opens below or above it.
    await writeFile(capturedArgs, '')
    await mockPlayableWatchPage(app, page)
    await openMockedVideo(page, 'jNQXAC9IVRw', { waitForPlayback: false })
    const downloadButton = page.locator('.videoOptions').getByRole('button', { name: 'Download', exact: true })
    const menu = page.locator('.contextMenu')

    // At the default window height, the menu fits below the button.
    await downloadButton.click()
    await expect(menu).toBeVisible()
    const [belowMenuBox, topButtonBox] = await Promise.all([menu.boundingBox(), downloadButton.boundingBox()])
    expect(belowMenuBox.y).toBeGreaterThanOrEqual(topButtonBox.y + topButtonBox.height - 2)
    await expect(menu.getByRole('menuitem').first()).toHaveText('Customize…')
    await expect(menu.getByRole('menuitem', { name: 'Customize…', exact: true })).toBeFocused()
    // The menus check the template the last download started with.
    await expect(menu.getByRole('menuitemradio', { checked: true })).toHaveAccessibleName('Audio - MP3')
    await page.keyboard.press('Escape')

    // In a shorter window, the menu opens above the button so Customize… moves to the bottom.
    await setWindowSize(app, page, { width: 1200, height: 720 })
    await downloadButton.click()
    await expect(menu).toBeVisible()
    const [aboveMenuBox, bottomButtonBox] = await Promise.all([menu.boundingBox(), downloadButton.boundingBox()])
    expect(aboveMenuBox.y + aboveMenuBox.height).toBeLessThanOrEqual(bottomButtonBox.y + 2)
    await expect(menu.getByRole('menuitem').last()).toHaveText('Customize…')
    await expect(menu.getByRole('menuitem', { name: 'Customize…', exact: true })).toBeFocused()
    await page.getByRole('menuitemradio', { name: 'Video - 720p', exact: true }).click()

    await expect.poll(() => readFile(capturedArgs, 'utf8')).toContain('jNQXAC9IVRw')
    await expect(page.locator('.downloadPromptCard')).toHaveCount(0)
    await expect.poll(() => page.evaluate(() => Object.values(window.$store.getters.getYtDlpDownloads)
      .map(download => [download.videoId, download.status, download.template]))).toContainEqual(['jNQXAC9IVRw', 'completed', 'video:720'])

    // A deleted custom template can leave its name behind, for example when a download stored it as the last used one during the deletion.
    await page.evaluate(() => window.$store.dispatch('updateYtDlpSelectedTemplate', 'template:Deleted elsewhere'))
    await downloadButton.click()
    await expect(menu).toBeVisible()
    await expect(menu.getByRole('menuitemradio', { checked: true })).toHaveCount(0)
    await menu.getByRole('menuitem', { name: 'Customize…', exact: true }).click()
    await expect(page.locator('.downloadPromptCard .templateSection select')).toHaveValue('video:best')
  })

  test('requests automatic subtitles only when needed and keeps yt-dlp\'s default clients', async ({ app, page }) => {
    const executable = path.join(app.userDataDir, 'capture-yt-dlp-playback-args.sh')
    const capturedArgs = path.join(app.userDataDir, 'captured-yt-dlp-playback-args.txt')
    await writeFile(executable, [
      '#!/bin/sh',
      'if [ "$1" = "--version" ]; then printf \'%s\\n\' \'2026.08.19\'; exit; fi',
      `printf '%s\\n' "$@" > "${capturedArgs}"`,
      'printf \'%s\\n\' \'{"title":"Playback title","requested_subtitles":{"en":{"ext":"vtt","url":"https://example.invalid/subtitles.vtt?lang=en","name":"English"},"de":{"ext":"vtt","url":"https://example.invalid/subtitles.vtt?lang=en&tlang=de","name":"German from English"}},"formats":[{"format_id":"140","available_at":123,"target_duration":5,"fragments":[{"url":"first"},{"url":"second"}]}]}\''
    ].join('\n'))
    await chmod(executable, 0o755)
    await choosePickerPaths(app, page, { ytDlpPath: executable })

    await page.bringToFront()
    await page.evaluate(() => window.ftElectron.ytDlpGetPlaybackInfo('eeeeeeeeeee', false, false))

    let passedArguments = (await readFile(capturedArgs, 'utf8')).trim().split('\n')
    expect(passedArguments).not.toContain('--write-auto-subs')
    expect(passedArguments).not.toContain('--sub-langs')
    expect(passedArguments).not.toContain('--sub-format')
    expect(passedArguments).not.toContain('--extractor-args')

    const info = await page.evaluate(() => window.ftElectron.ytDlpGetPlaybackInfo('eeeeeeeeeee', false, true))

    passedArguments = (await readFile(capturedArgs, 'utf8')).trim().split('\n')
    expect(passedArguments).toContain('--write-auto-subs')
    expect(passedArguments.slice(passedArguments.indexOf('--sub-langs'), passedArguments.indexOf('--sub-langs') + 2))
      .toEqual(['--sub-langs', 'all'])
    expect(passedArguments.slice(passedArguments.indexOf('--sub-format'), passedArguments.indexOf('--sub-format') + 2))
      .toEqual(['--sub-format', 'vtt'])
    expect(passedArguments).not.toContain('--extractor-args')
    expect(info.title).toBe('Playback title')
    expect(info.formats[0].availableAt).toBe(123)
    expect(info.formats[0].targetDuration).toBe(5)
    expect(info.formats[0].fragmentCount).toBe(2)
    expect(info.captions).toEqual([{
      url: 'https://example.invalid/subtitles.vtt?lang=en',
      language: 'en',
      label: 'English',
      mimeType: 'text/vtt',
      isAutoGenerated: true
    }])
    expect(info.captionTranslations).toEqual([{
      url: 'https://example.invalid/subtitles.vtt?lang=en&tlang=de',
      language: 'de',
      label: 'German from English',
      mimeType: 'text/vtt',
      id: 'yt-dlp:de',
      translationName: 'German from English',
      originalLanguage: 'en'
    }])
  })

  test('projects large yt-dlp metadata from segmented streams', async ({ app, page }) => {
    const executable = path.join(app.userDataDir, 'large-yt-dlp-playback-response.sh')
    const capturedArgs = path.join(app.userDataDir, 'large-yt-dlp-playback-args.txt')
    const projectedInfo = JSON.stringify({
      title: 'Large playback response',
      duration: 10,
      formats: [{ format_id: '140', 'fragments.0.fragment_count': 1212 }],
      storyboard: {
        protocol: 'mhtml',
        width: 320,
        height: 180,
        fps: 1,
        rows: 2,
        columns: 2,
        fragments: [{ url: 'https://example.invalid/storyboard.jpg', duration: 10 }]
      }
    })
    await writeFile(executable, [
      '#!/bin/sh',
      'if [ "$1" = "--version" ]; then',
      '  printf \'%s\\n\' \'2026.08.19\'',
      '  exit',
      'fi',
      `printf '%s\\n' "$@" > "${capturedArgs}"`,
      'for argument in "$@"; do',
      '  if [ "$argument" = "--dump-single-json" ]; then',
      '    printf \'{"title":"Large playback response","padding":"\'',
      '    head -c 34603008 /dev/zero | tr \'\\000\' x',
      '    printf \'","formats":[]}\\n\'',
      '    exit',
      '  fi',
      'done',
      `printf '%s\\n' '${projectedInfo}'`
    ].join('\n'))
    await chmod(executable, 0o755)
    await choosePickerPaths(app, page, { ytDlpPath: executable })

    const info = await page.evaluate(() => window.ftElectron.ytDlpGetPlaybackInfo('eeeeeeeeeee'))

    expect(info.title).toBe('Large playback response')
    expect(info.version).toBe('2026.08.19')
    expect(info.formats[0].fragmentCount).toBe(1212)
    expect(info.storyboardVtt).toContain('https://example.invalid/storyboard.jpg#xywh=0,0,320,180')
    const passedArguments = (await readFile(capturedArgs, 'utf8')).trim().split('\n')
    expect(passedArguments).not.toContain('--dump-single-json')
    const formatIndex = passedArguments.indexOf('--format')
    expect(passedArguments.slice(formatIndex, formatIndex + 2)).toEqual(['--format', 'sb0/sb1/sb2/sb3'])
    const printIndex = passedArguments.indexOf('--print')
    expect(passedArguments[printIndex + 1]).toContain('fragments.0.fragment_count')
    expect(passedArguments[printIndex + 1]).toContain(
      '"storyboard":%(.{protocol,width,height,fps,rows,columns,fragments,http_headers})j'
    )
  })

  test('passes configured cookies only for explicit restricted playback retries', async ({ app, page }) => {
    const executable = path.join(app.userDataDir, 'capture-yt-dlp-cookie-args.sh')
    const capturedArgs = path.join(app.userDataDir, 'captured-yt-dlp-cookie-args.txt')
    await writeFile(executable, [
      '#!/bin/sh',
      'if [ "$1" = "--version" ]; then printf \'%s\\n\' \'2026.08.19\'; exit; fi',
      `printf '%s\\n' "$@" > "${capturedArgs}"`,
      'printf \'%s\\n\' \'{"formats":[{"format_id":"140"}]}\''
    ].join('\n'))
    await chmod(executable, 0o755)
    await choosePickerPaths(app, page, { ytDlpPath: executable, ytDlpPlaybackCookiesBrowserProfile: '/tmp/restricted-profile' })
    await page.evaluate(async () => {
      const store = window.$store
      await store.dispatch('updateYtDlpPlaybackAuthMode', 'browser')
      await store.dispatch('updateYtDlpPlaybackCookiesBrowser', 'firefox')
    })

    // Signed out, yt-dlp's defaults already include HLS manifests
    await page.evaluate(() => window.ftElectron.ytDlpGetPlaybackInfo('eeeeeeeeeee', false, true, false, true))
    let passedArguments = (await readFile(capturedArgs, 'utf8')).trim().split('\n')
    expect(passedArguments).not.toContain('--cookies')
    expect(passedArguments).not.toContain('--cookies-from-browser')
    expect(passedArguments).not.toContain('--extractor-args')

    await page.evaluate(() => window.ftElectron.ytDlpGetPlaybackInfo('eeeeeeeeeee', true))
    passedArguments = (await readFile(capturedArgs, 'utf8')).trim().split('\n')
    // yt-dlp picks its own clients for signed-in sessions
    expect(passedArguments).not.toContain('--extractor-args')
    let cookiesIndex = passedArguments.indexOf('--cookies-from-browser')
    expect(cookiesIndex).toBeGreaterThanOrEqual(0)
    expect(passedArguments[cookiesIndex + 1]).toBe('firefox:/tmp/restricted-profile')

    // except for mesh videos, whose flat view needs an HLS manifest
    await page.evaluate(() => window.ftElectron.ytDlpGetPlaybackInfo('eeeeeeeeeee', true, true, false, true))
    passedArguments = (await readFile(capturedArgs, 'utf8')).trim().split('\n')
    const extractorArgsIndex = passedArguments.indexOf('--extractor-args')
    expect(passedArguments.slice(extractorArgsIndex, extractorArgsIndex + 2))
      .toEqual(['--extractor-args', 'youtube:player_client=default,web_safari'])

    await choosePickerPaths(app, page, { ytDlpPlaybackCookiesPath: '/tmp/restricted-cookies.txt' })
    await page.evaluate(async () => {
      const store = window.$store
      await store.dispatch('updateYtDlpPlaybackAuthMode', 'file')
    })
    await page.evaluate(() => window.ftElectron.ytDlpGetPlaybackInfo('eeeeeeeeeee', true))
    passedArguments = (await readFile(capturedArgs, 'utf8')).trim().split('\n')
    cookiesIndex = passedArguments.indexOf('--cookies')
    expect(cookiesIndex).toBeGreaterThanOrEqual(0)
    expect(passedArguments[cookiesIndex + 1]).toBe('/tmp/restricted-cookies.txt')
    expect(passedArguments).not.toContain('--cookies-from-browser')
  })

  test('disables media download actions and rejects direct requests', async ({ page }) => {
    await page.evaluate(async () => {
      const store = window.$store
      await store.dispatch('updateExtraThumbnailAction', 'download')
    })

    await goTo(page, 'history')
    const video = page.locator('.ft-list-video').first()
    await video.hover()
    await video.locator('.title').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Download', exact: true }).click()
    await expect(page.locator('.downloadPromptCard')).toBeVisible()
    await page.evaluate(async () => {
      const store = window.$store
      await store.dispatch('updateEnableDownloads', false)
    })
    await expect(page.locator('.downloadPromptCard')).toHaveCount(0)
    await page.evaluate(async () => {
      const store = window.$store
      await store.dispatch('updateEnableDownloads', true)
    })
    await expect(page.locator('.downloadPromptCard')).toHaveCount(0)

    const downloadSection = await goToSettingsSection(page, 'download')
    const toggle = downloadSection.getByRole('checkbox', { name: 'Enable downloads' })
    await expect(toggle).toBeChecked()
    await downloadSection.locator('label.switch-label').filter({ hasText: 'Enable downloads' }).click()
    await expect(toggle).not.toBeChecked()
    await expect(downloadSection.getByLabel('Download folder')).toHaveCount(0)

    const videoListsSection = await goToSettingsSection(page, 'content-appearance')
    await expect(videoListsSection.getByRole('combobox', { name: 'Extra button on thumbnails' })).toHaveText('None')
    await page.locator('.settingsCloseButton').click()

    await expect(page.locator('.topNav .downloadsButton')).toHaveCount(0)
    await video.hover()
    await expect(video.locator('.extraThumbnailActionIcon')).toHaveCount(0)
    await video.locator('.title').click({ button: 'right' })
    await expect(page.getByRole('menuitem', { name: 'Download', exact: true })).toHaveCount(0)

    await page.bringToFront()
    const result = await page.evaluate(() => window.ftElectron.ytDlpDownload({
      videoId: 'eeeeeeeeeee',
      mode: 'video'
    }))
    expect(result).toEqual({ error: 'downloads-disabled' })
  })

  test('rejects custom arguments that can execute external code', async ({ page }) => {
    const customArguments = [
      '--exec "echo unsafe"',
      '--config-location=/tmp/yt-dlp.conf',
      '--external-downloader custom-binary',
      '--plugin-dirs /tmp/plugins',
      '--remote-components ejs:github'
    ]
    await page.bringToFront()
    const results = await page.evaluate((args) => Promise.all(args.map(customArgs => window.ftElectron.ytDlpDownload({
      videoId: 'eeeeeeeeeee',
      mode: 'video',
      customArgs
    }))), customArguments)
    expect(results).toEqual(customArguments.map(() => ({ error: 'unsupported-custom-argument' })))
  })

  test('applies global custom arguments before download-specific arguments', async ({ app, page }) => {
    const executable = path.join(app.userDataDir, 'capture-global-yt-dlp-args.sh')
    const capturedArgs = path.join(app.userDataDir, 'captured-global-yt-dlp-args.txt')
    await writeFile(executable, `#!/bin/sh\nif [ "$1" = "--version" ]; then echo 2026.08.19; exit; fi\nprintf '%s\\n' "$@" > "${capturedArgs}"\n`)
    await chmod(executable, 0o755)
    await choosePickerPaths(app, page, { ytDlpPath: executable })
    await page.evaluate(async (globalArgs) => {
      const store = window.$store
      await store.dispatch('updateYtDlpDownloadCustomArgs', globalArgs)
    }, '--cookies-from-browser "firefox:default-release" --merge-output-format webm --format webm')

    await page.bringToFront()
    await page.evaluate(() => window.ftElectron.ytDlpDownload({
      videoId: 'eeeeeeeeeee',
      mode: 'video',
      videoFormat: 'mp4',
      customArgs: '--format mp4'
    }))

    await expect.poll(async () => readFile(capturedArgs, 'utf8').catch(() => '')).toContain('--cookies-from-browser')
    const passedArguments = (await readFile(capturedArgs, 'utf8')).trim().split('\n')
    const formatIndexes = passedArguments
      .map((argument, index) => argument === '--format' ? index : -1)
      .filter(index => index >= 0)
    expect(passedArguments[passedArguments.indexOf('--cookies-from-browser') + 1]).toBe('firefox:default-release')
    const mergeFormatIndexes = passedArguments
      .map((argument, index) => argument === '--merge-output-format' ? index : -1)
      .filter(index => index >= 0)
    expect(passedArguments[mergeFormatIndexes[0] + 1]).toBe('webm')
    expect(passedArguments[mergeFormatIndexes[1] + 1]).toBe('mp4')
    expect(mergeFormatIndexes[1]).toBeGreaterThan(mergeFormatIndexes[0])
    expect(passedArguments[formatIndexes[0] + 1]).toBe('webm')
    expect(passedArguments[formatIndexes[1] + 1]).toBe('mp4')
    expect(formatIndexes[1]).toBeGreaterThan(formatIndexes[0])

    await page.evaluate(async () => {
      const store = window.$store
      await store.dispatch('updateYtDlpDownloadCustomArgs', '--exec "echo unsafe"')
    })
    await page.bringToFront()
    expect(await page.evaluate(() => window.ftElectron.ytDlpDownload({
      videoId: 'eeeeeeeeeee',
      mode: 'video'
    }))).toEqual({ error: 'unsupported-custom-argument' })
  })

  test('escapes percent signs in local playlist folder names', async ({ app, page }) => {
    const executable = path.join(app.userDataDir, 'capture-yt-dlp-args.sh')
    const capturedArgs = path.join(app.userDataDir, 'captured-yt-dlp-args.txt')
    await writeFile(executable, `#!/bin/sh\nif [ "$1" = "--version" ]; then echo 2026.08.19; exit; fi\nprintf '%s\\n' "$@" > "${capturedArgs}"\n`)
    await chmod(executable, 0o755)
    await choosePickerPaths(app, page, { ytDlpPath: executable })

    await page.bringToFront()
    await page.evaluate(() => window.ftElectron.ytDlpDownload({
      videoIds: ['eeeeeeeeeee'],
      isPlaylist: true,
      title: 'Top 100%(title)s',
      mode: 'video'
    }))

    await expect.poll(async () => readFile(capturedArgs, 'utf8').catch(() => '')).toContain('Top 100%%(title)s')
  })

  test('prefixes Windows reserved local playlist folder names', async ({ app, page }) => {
    const executable = path.join(app.userDataDir, 'capture-yt-dlp-args.sh')
    const capturedArgs = path.join(app.userDataDir, 'captured-yt-dlp-args.txt')
    await writeFile(executable, `#!/bin/sh\nif [ "$1" = "--version" ]; then echo 2026.08.19; exit; fi\nprintf '%s\\n' "$@" > "${capturedArgs}"\n`)
    await chmod(executable, 0o755)
    await choosePickerPaths(app, page, { ytDlpPath: executable })

    await page.bringToFront()
    await page.evaluate(() => window.ftElectron.ytDlpDownload({
      videoIds: ['eeeeeeeeeee'],
      isPlaylist: true,
      title: 'CON.txt',
      mode: 'video'
    }))

    await expect.poll(async () => readFile(capturedArgs, 'utf8').catch(() => '')).toContain('_CON.txt/%(opentubex_playlist_index)03d')
  })

  test('rejects invalid and oversized local playlist video lists', async ({ page }) => {
    await page.bringToFront()
    const results = await page.evaluate(() => Promise.all([
      window.ftElectron.ytDlpDownload({
        videoIds: ['eeeeeeeeeee', 'invalid', 'fffffffffff'],
        isPlaylist: true,
        mode: 'video'
      }),
      window.ftElectron.ytDlpDownload({
        videoIds: Array.from({ length: 501 }, () => 'eeeeeeeeeee'),
        isPlaylist: true,
        mode: 'video'
      })
    ]))

    expect(results).toEqual([
      { error: 'invalid-video-ids' },
      { error: 'too-many-videos' }
    ])
  })

  test('uses yt-dlp metadata for a completed single-video download', async ({ app, page }) => {
    const downloadedFile = path.join(app.userDataDir, 'metadata-demo.webm')
    const executable = path.join(app.userDataDir, 'metadata-yt-dlp.sh')
    const currentTitle = 'Current video title'
    const currentThumbnail = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4='
    const metadataLine = `${JSON.stringify('eeeeeeeeeee')}\t${JSON.stringify(currentTitle)}\t${JSON.stringify(currentThumbnail)}\tnull\tnull`
    await writeFile(downloadedFile, '')
    await writeFile(executable, [
      '#!/bin/sh',
      'if [ "$1" = "--version" ]; then printf \'%s\\n\' \'2026.08.19\'; exit; fi',
      ...READ_YT_DLP_LINE_PREFIXES,
      `printf '%s%s\\n' "$metadata_prefix" '${metadataLine}'`,
      `printf '%s"eeeeeeeeeee"\\t1\\t640\\t360\\t"${downloadedFile}"\\n' "$file_prefix"`
    ].join('\n'))
    await chmod(executable, 0o755)
    await choosePickerPaths(app, page, { ytDlpPath: executable, ytDlpDownloadFolderPath: app.userDataDir })

    await page.bringToFront()
    await page.locator('body').click({ position: { x: 1, y: 1 } })
    const result = await page.evaluate(() => window.ftElectron.ytDlpDownload({
      videoId: 'eeeeeeeeeee',
      title: 'Translated feed title',
      thumbnail: '',
      mode: 'video'
    }))
    await expect.poll(() => page.evaluate(async (id) => {
      return (await window.ftElectron.ytDlpListDownloads()).find(download => download.id === id)
    }, result.id)).toMatchObject({
      title: currentTitle,
      thumbnail: currentThumbnail,
      status: 'completed'
    })

    await goTo(page, 'downloads')
    const downloadRow = page.locator('.downloadRow').filter({ hasText: currentTitle })
    await expect(downloadRow).toBeVisible()
    await expect(downloadRow.locator('.downloadWarning')).toHaveCount(0)
    await expect(downloadRow.locator('.downloadThumbnail:not(.retryImagePlaceholder)')).toHaveAttribute('src', currentThumbnail)
  })

  test('plays a downloaded video locally and reconciles it after external deletion', async ({ app, page }) => {
    const downloadFolder = path.join(app.userDataDir, 'downloads')
    const downloadedFile = path.join(downloadFolder, 'downloaded-demo.webm')
    const downloadedAudioFile = path.join(downloadFolder, 'downloaded-audio-alternative.wav')
    const downloadThumbnail = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="640" height="360"%3E%3Cpath fill="%23b00020" d="M0 0h640v360H0z"/%3E%3C/svg%3E'
    const executable = path.join(app.userDataDir, 'fake-yt-dlp.sh')
    const argumentsFile = path.join(app.userDataDir, 'yt-dlp-arguments.txt')
    await mkdir(downloadFolder)
    await copyFile(DEMO_MEDIA_PATH, downloadedFile)
    await writeFile(downloadedAudioFile, silentWav(2))
    await writeFile(executable, [
      '#!/bin/sh',
      'if [ "$1" = "--version" ]; then printf \'%s\\n\' \'2026.08.19\'; exit; fi',
      ...READ_YT_DLP_LINE_PREFIXES,
      `printf '%s\\n' "$@" >> '${argumentsFile}'`,
      'if printf \'%s\\n\' "$@" | grep -q -- \'--extract-audio\'; then',
      `  printf '%s"eeeeeeeeeee"\\t2\\tNA\\tNA\\t"${downloadedAudioFile}"\\n' "$file_prefix"`,
      'else',
      `  printf '%s"eeeeeeeeeee"\\t30\\t640\\t360\\t"${downloadedFile}"\\n' "$file_prefix"`,
      'fi'
    ].join('\n'))
    await chmod(executable, 0o755)
    await choosePickerPaths(app, page, { ytDlpPath: executable, ytDlpDownloadFolderPath: downloadFolder })

    const result = await page.evaluate((thumbnail) => window.ftElectron.ytDlpDownload({
      videoId: 'eeeeeeeeeee',
      title: 'Downloaded demo',
      thumbnail,
      mode: 'video'
    }), downloadThumbnail)
    await expect.poll(() => page.evaluate(async (id) => {
      const downloads = await window.ftElectron.ytDlpListDownloads()
      return downloads.find(download => download.id === id)
    }, result.id)).toMatchObject({
      status: 'completed',
      availability: 'available',
      files: [{
        videoId: 'eeeeeeeeeee',
        path: downloadedFile,
        duration: 30,
        width: 640,
        height: 360,
        available: true
      }]
    })

    await page.evaluate(() => {
      localStorage.setItem('opentubex-settings-window-bounds', JSON.stringify({
        x: 12,
        y: 12,
        width: 400,
        height: 650
      }))
    })
    await goTo(page, 'downloads')
    await expect(page.getByText(`Total size: ${demoMediaSize}`, { exact: true })).toBeVisible()
    expect(await page.evaluate(async (id) => {
      const download = (await window.ftElectron.ytDlpListDownloads()).find(record => record.id === id)
      return download.sizeBytes
    }, result.id)).toBe(DEMO_MEDIA_LENGTH)
    const audioResult = await page.evaluate((thumbnail) => window.ftElectron.ytDlpDownload({
      videoId: 'eeeeeeeeeee',
      title: 'Downloaded audio alternative',
      thumbnail,
      mode: 'audio'
    }), downloadThumbnail)
    await expect.poll(() => page.evaluate(async (id) => {
      return (await window.ftElectron.ytDlpListDownloads()).find(download => download.id === id)?.status
    }, audioResult.id)).toBe('completed')
    const temporaryPaths = (await readFile(argumentsFile, 'utf8'))
      .split('\n')
      .filter(argument => argument.startsWith('temp:'))
    expect(temporaryPaths).toHaveLength(2)
    expect(new Set(temporaryPaths).size).toBe(2)
    expect(temporaryPaths.every(temporaryPath => (
      path.dirname(temporaryPath.slice('temp:'.length)) === downloadFolder
    ))).toBe(true)
    const downloadRow = page.locator('.downloadRow').filter({ hasText: 'Downloaded demo' })
    await expect(downloadRow.locator('.downloadSummary')).toContainText(demoMediaSize)
    await expect(page.locator('.settingsBackButton')).toHaveCount(0)
    await expect(downloadRow).toHaveCSS('flex-direction', 'column')
    await expect(downloadRow.locator('.downloadMain')).toHaveCSS('flex-direction', 'column')
    await expect.poll(async () => {
      const [mainBounds, thumbnailBounds] = await Promise.all([
        downloadRow.locator('.downloadMain').boundingBox(),
        downloadRow.locator('.downloadThumbnail:not(.retryImagePlaceholder)').boundingBox()
      ])
      return thumbnailBounds.x + thumbnailBounds.width / 2 - (mainBounds.x + mainBounds.width / 2)
    }).toBeCloseTo(0, 0)
    await downloadRow.getByTitle('Play download').click()
    await expect(page).toHaveURL(new RegExp(`/watch/eeeeeeeeeee\\?downloadId=${result.id}`))
    await expect(page.locator('.infoArea .videoTitle')).toContainText('Downloaded demo')
    await expect.poll(() => page.locator('video.player').evaluate(video => video.currentTime), {
      timeout: 30_000
    }).toBeGreaterThan(0)
    await expect.poll(() => page.locator('video.player').evaluate(video => video.duration)).toBeGreaterThan(30)
    await expect(page.locator('.legacy-quality-button')).toHaveAttribute('shaka-status', '640×360 • Local file')
    const sourceSwitchLoadGeneration = await page.evaluate(() => {
      const findWatchView = (vnode) => {
        if (vnode?.component?.type?.name === 'Watch') return vnode.component.proxy
        if (vnode?.component?.subTree) {
          const match = findWatchView(vnode.component.subTree)
          if (match) return match
        }
        if (Array.isArray(vnode?.children)) {
          for (const child of vnode.children) {
            const match = findWatchView(child)
            if (match) return match
          }
        }
        return null
      }
      const watchView = findWatchView(document.querySelector('#app').__vue_app__._container._vnode)
      // This offline fixture cannot fetch an online source. Preserve a known
      // playable source so this test isolates in-place source routing instead
      // of exercising the separate unavailable-online fallback.
      watchView.onlinePlaybackSource = {
        manifestSrc: watchView.manifestSrc,
        manifestMimeType: watchView.manifestMimeType,
        sabrData: watchView.sabrData,
        legacyFormats: watchView.legacyFormats,
        streamingDataExpiryDate: watchView.streamingDataExpiryDate,
        activeFormat: watchView.activeFormat,
        activePlaybackEngine: watchView.activePlaybackEngine,
        activePlaybackEngineVersion: watchView.activePlaybackEngineVersion,
        hasBeenLoaded: true
      }
      return watchView.videoLoadGeneration
    })
    await page.getByRole('button', { name: 'Change Media Formats' }).click()
    const formatPrompt = page.getByRole('dialog', { name: 'Change Media Formats' })
    await expect(formatPrompt.locator('.engineBadge')).toHaveText('Local file')
    await expect(formatPrompt.getByText('Stream extraction method', { exact: true })).toHaveCount(0)
    await expect(formatPrompt.getByRole('button', { name: /Local video file/ })).toHaveAttribute('aria-pressed', 'true')
    await expect(formatPrompt.getByText('Use Legacy Formats', { exact: true })).toHaveCount(0)
    await formatPrompt.getByRole('button', { name: /Local video file/ }).click()
    await page.locator('video.player').evaluate(video => { video.currentTime = 15 })
    await expect.poll(() => page.locator('video.player').evaluate(video => video.currentTime)).toBeGreaterThan(14)

    await page.getByRole('button', { name: 'Change Media Formats' }).click()
    await formatPrompt.getByRole('button', { name: /Online video/ }).click()
    await expect(page).not.toHaveURL(/downloadId=/)
    await expect(page).not.toHaveURL(/downloadFilePath=/)
    await page.getByRole('button', { name: 'Change Media Formats' }).click()
    await expect(formatPrompt.locator('.engineBadge')).not.toHaveText('Local file')
    await expect(formatPrompt.getByRole('button', { name: /Local video file/ })).toBeVisible()
    await expect(formatPrompt.getByRole('button', { name: /Local audio file/ })).toBeVisible()
    await formatPrompt.getByRole('button', { name: /Local audio file/ }).click()
    await expect(page).toHaveURL(new RegExp(`downloadId=${audioResult.id}`))
    await expect(page.locator('.musicAudioPlayer .musicAudioSurface')).toBeVisible()
    await page.getByRole('button', { name: 'Change Media Formats' }).click()
    await expect(formatPrompt.getByRole('button', { name: /Local audio file/ })).toHaveAttribute('aria-pressed', 'true')
    await formatPrompt.getByRole('button', { name: /Online video/ }).click()
    await expect(page).not.toHaveURL(/downloadId=/)
    await expect(page).not.toHaveURL(/downloadFilePath=/)
    expect(await page.evaluate(() => {
      const findWatchView = (vnode) => {
        if (vnode?.component?.type?.name === 'Watch') return vnode.component.proxy
        if (vnode?.component?.subTree) {
          const match = findWatchView(vnode.component.subTree)
          if (match) return match
        }
        if (Array.isArray(vnode?.children)) {
          for (const child of vnode.children) {
            const match = findWatchView(child)
            if (match) return match
          }
        }
        return null
      }
      return findWatchView(document.querySelector('#app').__vue_app__._container._vnode).videoLoadGeneration
    })).toBe(sourceSwitchLoadGeneration)
    await expect(page.locator('.videoPlayerPlaceholder.ft-shimmer')).toHaveCount(0)
    await expect(page.locator('.tab.active .tabTitleText')).toHaveText('Downloaded demo')

    await Promise.all([
      unlink(downloadedFile),
      unlink(downloadedAudioFile)
    ])
    await goTo(page, 'downloads')
    await expect(page.getByRole('dialog', { name: 'Downloads', exact: true })).toBeVisible()
    await expect(downloadRow).not.toContainText('Download unavailable')
    await expect(downloadRow).toContainText('The downloaded file is no longer available on the filesystem.')
    await expect(downloadRow.getByTitle('Play download')).toHaveCount(0)
    await expect(downloadRow.getByTitle('Show in Folder')).toHaveCount(0)
    await expect(downloadRow.getByTitle('Remove File')).toHaveCount(0)
    // the narrow downloads window moves the bulk actions into a menu
    await expect(page.getByRole('button', { name: 'Clear failed, canceled, skipped, and missing' })).toBeHidden()
    await page.locator('.downloadHeaderActions').getByRole('button', { name: 'More options' }).click()
    await page.getByRole('menuitem', { name: 'Clear failed, canceled, skipped, and missing' }).click()
    await expect(downloadRow).toHaveCount(0)
    await expect(page.locator('.downloadRow').filter({ hasText: 'Downloaded audio alternative' })).toHaveCount(0)
  })

  test('tracks a download when its configured folder is unavailable', async ({ app, page }) => {
    const executable = path.join(app.userDataDir, 'failing-yt-dlp.sh')
    const argumentsFile = path.join(app.userDataDir, 'failing-yt-dlp-arguments.txt')
    const unavailableDownloadFolder = path.join(app.userDataDir, 'missing', 'downloads')
    const fallbackDownloadFolder = await app.electronApp.evaluate(({ app }) => app.getPath('temp'))
    await writeFile(executable, [
      '#!/bin/sh',
      'if [ "$1" = "--version" ]; then printf \'%s\\n\' \'2026.08.19\'; exit; fi',
      `printf '%s\\n' "$@" > '${argumentsFile}'`,
      'exit 1'
    ].join('\n'))
    await chmod(executable, 0o755)
    await choosePickerPaths(app, page, { ytDlpPath: executable, ytDlpDownloadFolderPath: unavailableDownloadFolder })

    const result = await page.evaluate(() => window.ftElectron.ytDlpDownload({
      videoId: 'eeeeeeeeeee',
      title: 'Unavailable download folder',
      thumbnail: '',
      mode: 'video'
    }))
    expect(result.id).toBeGreaterThan(0)
    await expect.poll(() => page.evaluate(async (id) => {
      return (await window.ftElectron.ytDlpListDownloads()).find(download => download.id === id)?.status
    }, result.id)).toBe('failed')
    const temporaryPath = (await readFile(argumentsFile, 'utf8'))
      .split('\n')
      .find(argument => argument.startsWith('temp:'))
    expect(temporaryPath).toBeDefined()
    expect(path.dirname(temporaryPath.slice('temp:'.length))).toBe(fallbackDownloadFolder)
    expect(temporaryPath.startsWith(`temp:${unavailableDownloadFolder}`)).toBe(false)
  })

  test('plays an audio download in the normal player', async ({ app, page }) => {
    const downloadedFile = path.join(app.userDataDir, 'downloaded-audio.wav')
    const executable = path.join(app.userDataDir, 'fake-audio-yt-dlp.sh')
    const duration = 2
    await writeFile(downloadedFile, silentWav(duration))
    await writeFile(executable, [
      '#!/bin/sh',
      'if [ "$1" = "--version" ]; then printf \'%s\\n\' \'2026.08.19\'; exit; fi',
      ...READ_YT_DLP_LINE_PREFIXES,
      `printf '%s"eeeeeeeeeee"\\t${duration}\\tNA\\tNA\\t"${downloadedFile}"\\n' "$file_prefix"`
    ].join('\n'))
    await chmod(executable, 0o755)
    await choosePickerPaths(app, page, { ytDlpPath: executable, ytDlpDownloadFolderPath: app.userDataDir })

    const result = await page.evaluate(() => window.ftElectron.ytDlpDownload({
      videoId: 'eeeeeeeeeee',
      title: 'Downloaded audio',
      mode: 'audio'
    }))
    await expect.poll(() => page.evaluate(async (id) => {
      const downloads = await window.ftElectron.ytDlpListDownloads()
      return downloads.find(download => download.id === id)
    }, result.id)).toMatchObject({
      status: 'completed',
      files: [{ videoId: 'eeeeeeeeeee', duration, available: true }]
    })

    await goTo(page, 'downloads')
    const downloadRow = page.locator('.downloadRow').filter({ hasText: 'Downloaded audio' })
    await expect(downloadRow.locator('.downloadSummary')).toContainText('31 KiB')
    await downloadRow.getByTitle('Play download').click()
    await expect(page).toHaveURL(new RegExp(`/watch/eeeeeeeeeee\\?downloadId=${result.id}`))
    await expect.poll(() => page.locator('video.player').evaluate(video => video.currentTime), {
      timeout: 30_000
    }).toBeGreaterThan(0)
    await expect.poll(() => page.locator('video.player').evaluate(video => video.duration)).toBe(duration)
  })

  test('rejects a downloaded media path that is not a file', async ({ app, page }) => {
    const downloadedDirectory = path.join(app.userDataDir, 'download-directory.webm')
    const executable = path.join(app.userDataDir, 'fake-directory-yt-dlp.sh')
    await mkdir(downloadedDirectory)
    await writeFile(executable, [
      '#!/bin/sh',
      'if [ "$1" = "--version" ]; then printf \'%s\\n\' \'2026.08.19\'; exit; fi',
      ...READ_YT_DLP_LINE_PREFIXES,
      `printf '%s"eeeeeeeeeee"\\t1\\tNA\\tNA\\t"${downloadedDirectory}"\\n' "$file_prefix"`
    ].join('\n'))
    await chmod(executable, 0o755)
    await choosePickerPaths(app, page, { ytDlpPath: executable, ytDlpDownloadFolderPath: app.userDataDir })

    const result = await page.evaluate(() => window.ftElectron.ytDlpDownload({
      videoId: 'eeeeeeeeeee',
      title: 'Directory download',
      mode: 'video'
    }))
    await expect.poll(() => page.evaluate(async (id) => {
      return (await window.ftElectron.ytDlpListDownloads()).find(download => download.id === id)?.status
    }, result.id)).toBe('completed')

    expect(await page.evaluate(async (id) => {
      return (await fetch(`downloadmedia://file/${id}/eeeeeeeeeee`)).status
    }, result.id)).toBe(404)
  })

  test('maps playlist files to video IDs and reports partial availability', async ({ app, page }) => {
    const availableFile = path.join(app.userDataDir, 'available.webm')
    const missingFile = path.join(app.userDataDir, 'missing.webm')
    const executable = path.join(app.userDataDir, 'fake-playlist-yt-dlp.sh')
    await copyFile(DEMO_MEDIA_PATH, availableFile)
    await writeFile(executable, [
      '#!/bin/sh',
      'if [ "$1" = "--version" ]; then printf \'%s\\n\' \'2026.08.19\'; exit; fi',
      ...READ_YT_DLP_LINE_PREFIXES,
      `printf '%s"eeeeeeeeeee"\\tNA\\tNA\\tNA\\t"${availableFile}"\\n' "$file_prefix"`,
      `printf '%s"fffffffffff"\\tNA\\tNA\\tNA\\t"${missingFile}"\\n' "$file_prefix"`
    ].join('\n'))
    await chmod(executable, 0o755)
    await choosePickerPaths(app, page, { ytDlpPath: executable, ytDlpDownloadFolderPath: app.userDataDir })

    const result = await page.evaluate(() => window.ftElectron.ytDlpDownload({
      playlistId: 'PL1234567890',
      playlistKey: 'PL1234567890',
      isPlaylist: true,
      title: 'Partially available playlist',
      mode: 'video'
    }))
    await expect.poll(() => page.evaluate(async (id) => {
      const downloads = await window.ftElectron.ytDlpListDownloads()
      return downloads.find(download => download.id === id)
    }, result.id)).toMatchObject({
      status: 'completed',
      availability: 'partial',
      availableDestinationCount: 1,
      destinationCount: 2,
      files: [
        { videoId: 'eeeeeeeeeee', path: availableFile, available: true },
        { videoId: 'fffffffffff', path: missingFile, available: false }
      ]
    })

    await goTo(page, 'downloads')
    const downloadRow = page.locator('.downloadRow').filter({ hasText: 'Partially available playlist' })
    await expect(downloadRow).toContainText('1 of 2 downloaded files are available.')
    await expect(downloadRow.getByTitle('Play download')).toBeVisible()
    await expect(downloadRow.getByTitle('Show in Folder')).toBeVisible()
    await expect(downloadRow.getByTitle('Remove File')).toBeVisible()
  })

  test('broadcasts active downloads to other windows', async ({ app, page }) => {
    const executable = path.join(app.userDataDir, 'fake-yt-dlp.sh')
    await writeFile(executable, '#!/bin/sh\nif [ "$1" = "--version" ]; then echo 2026.08.19; exit; fi\nprintf "[download] 10.0%% at 1MiB/s ETA 00:10\\n"\nexec sleep 30\n')
    await chmod(executable, 0o755)
    await choosePickerPaths(app, page, { ytDlpPath: executable })

    const otherWindow = await openNewWindowFromTabBar(app, page)
    await waitForAppReady(otherWindow)
    await goTo(otherWindow, 'downloads')

    await page.bringToFront()
    await goTo(page, 'history')
    const video = page.locator('.ft-list-video').first()
    await video.hover()
    await video.locator('.title').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Download', exact: true }).click()
    await page.getByRole('button', { name: 'Download', exact: true }).click()

    const otherDownload = otherWindow.locator('.downloadRow').filter({ hasText: 'Bookmarkable video' })
    await expect(otherDownload).toContainText('0.0%')

    const lateWindow = await openNewWindowFromTabBar(app, otherWindow)
    await waitForAppReady(lateWindow)
    await goTo(lateWindow, 'downloads')
    const hydratedDownload = lateWindow.locator('.downloadRow').filter({ hasText: 'Bookmarkable video' })
    await expect(hydratedDownload).toContainText('0.0%')

    await hydratedDownload.getByTitle('Cancel Download').click()
    await expect(otherWindow.getByRole('heading', { name: 'Canceled', exact: true })).toBeVisible()
    await expect(otherDownload.getByTitle('Retry download')).toBeVisible()
    await expect(otherDownload).not.toContainText('Download canceled')

    // Deliver retry broadcasts separately, as can happen on a busy renderer.
    await app.electronApp.evaluate(({ webContents }) => {
      for (const contents of webContents.getAllWebContents()) {
        const send = contents.send.bind(contents)
        contents.send = (channel, ...args) => {
          if (channel === 'yt-dlp-download-status' || channel === 'yt-dlp-downloads-removed') {
            const delay = channel === 'yt-dlp-download-status' ? 200 : 800
            setTimeout(() => { if (!contents.isDestroyed()) send(channel, ...args) }, delay)
          } else {
            send(channel, ...args)
          }
        }
      }
    })

    await hydratedDownload.getByTitle('Retry download').click()
    // Wait for the replacement and removal together; the old row also has count one.
    await expect(otherDownload).toHaveText([/0\.0%/])
    await expect(hydratedDownload.getByTitle('Cancel Download')).toBeVisible()
    await hydratedDownload.getByTitle('Cancel Download').click()
    await expect(otherDownload.getByTitle('Retry download')).toBeVisible()

    await lateWindow.getByRole('button', { name: 'Clear failed, canceled, skipped, and missing' }).click()
    await expect(otherDownload).toHaveCount(0)
  })

  test('flushes completed download history before quitting', async ({ app, page }) => {
    const executable = path.join(app.userDataDir, 'fake-yt-dlp.sh')
    await writeFile(executable, '#!/bin/sh\nif [ "$1" = "--version" ]; then echo 2026.08.19; exit; fi\nprintf "[download] 100.0%% at 1MiB/s ETA 00:00\\n"\nsleep 0.2\n')
    await chmod(executable, 0o755)
    await choosePickerPaths(app, page, { ytDlpPath: executable })

    await goTo(page, 'history')
    const video = page.locator('.ft-list-video').first()
    await video.hover()
    await video.locator('.title').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Download', exact: true }).click()
    await page.getByRole('button', { name: 'Download', exact: true }).click()
    await expect(page.getByText('Download complete', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Open Downloads', exact: true }).click()
    await expect(page.getByRole('dialog', { name: 'Downloads', exact: true })).toBeVisible()
    await expect(page.locator('.downloadRow').filter({ hasText: 'Bookmarkable video' })).toBeVisible()

    const { page: relaunchedPage } = await app.relaunch()
    await goTo(relaunchedPage, 'downloads')
    await expect(relaunchedPage.locator('.downloadRow').filter({ hasText: 'Bookmarkable video' })).toBeVisible()
  })

  test('downloads the audio tracks picked from the video into one file', async ({ app, page }) => {
    const executable = path.join(app.userDataDir, 'fake-yt-dlp.sh')
    const argumentsFile = path.join(app.userDataDir, 'yt-dlp-arguments.txt')
    const playbackInfo = path.join(app.userDataDir, 'yt-dlp-playback-info.json')
    const audio = (language, note) => ({ format_id: `251-${language}`, vcodec: 'none', acodec: 'opus', language, format_note: note, filesize: 1000000 })
    // yt-dlp lists the default track last
    await writeFile(playbackInfo, `${JSON.stringify({
      title: 'Playback title',
      formats: [
        audio('de-DE', 'German (Germany), medium'),
        audio('ja', 'Japanese dubbed-auto, medium'),
        audio('en-US', 'English (United States) original (default), medium'),
        { format_id: '303', vcodec: 'vp9', acodec: 'none', width: 1920, height: 1080, filesize: 10000000 }
      ]
    })}\n`)
    await writeFile(executable, [
      '#!/bin/sh',
      'if [ "$1" = "--version" ]; then printf \'%s\\n\' \'2026.08.19\'; exit; fi',
      // The prompt looks up the video's formats and subtitles
      `case " $* " in *" sb0/sb1/sb2/sb3 "*) cat "${playbackInfo}"; exit;; esac`,
      `printf '%s\\n' "$@" > ${argumentsFile}`
    ].join('\n'))
    await chmod(executable, 0o755)
    await choosePickerPaths(app, page, { ytDlpPath: executable, ytDlpDownloadFolderPath: app.userDataDir })

    await goTo(page, 'history')
    const video = page.locator('.ft-list-video').first()
    await video.hover()
    await video.locator('.title').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Download', exact: true }).click()

    // Until others are picked, the download gets the original track
    const audioTracks = page.getByRole('combobox', { name: 'Audio Tracks' })
    await expect(audioTracks).toHaveText('American English (original)')
    await audioTracks.click()
    const trackList = page.getByRole('listbox', { name: 'Audio Tracks' })
    await expect(trackList.getByRole('option')).toHaveText(['American English (original)', 'German (Germany)', 'Japanese (dubbed)'])
    await trackList.getByRole('option', { name: 'German (Germany)', exact: true }).click()
    await page.keyboard.press('Escape')
    await expect(trackList).toBeHidden()
    await expect(audioTracks).toHaveText('American English (original), German (Germany)')

    await page.getByRole('button', { name: 'Download', exact: true }).click()
    await expect.poll(() => readFile(argumentsFile, 'utf8').catch(() => '')).toContain('--audio-multistreams')
    const passedArguments = (await readFile(argumentsFile, 'utf8')).trim().split('\n')
    expect(passedArguments[passedArguments.indexOf('-f') + 1]).toBe('bv*+ba[language=en-US]+ba[language=de-DE]/bv*+ba/b')
    // The metadata step tags each track with its language
    expect(passedArguments).toContain('--embed-metadata')
  })

  test('downloads subtitles on their own in the languages picked from the video and lists the files they wrote', async ({ app, page }) => {
    const executable = path.join(app.userDataDir, 'fake-yt-dlp.sh')
    const argumentsFile = path.join(app.userDataDir, 'yt-dlp-arguments.txt')
    const playbackInfo = path.join(app.userDataDir, 'yt-dlp-playback-info.json')
    const subtitleUrl = query => `https://www.youtube.com/api/timedtext?v=eeeeeeeeeee&${query}`
    await writeFile(playbackInfo, `${JSON.stringify({
      title: 'Playback title',
      formats: [],
      requested_subtitles: {
        en: { ext: 'vtt', name: 'English', url: subtitleUrl('lang=en') },
        'de-en': { ext: 'vtt', name: 'German from English', url: subtitleUrl('lang=en&tlang=de-en') },
        'en-orig': { ext: 'vtt', name: 'English (Original)', url: subtitleUrl('lang=en&kind=asr') },
        de: { ext: 'vtt', name: 'German', url: subtitleUrl('lang=en&kind=asr&tlang=de') },
        fr: { ext: 'vtt', name: 'French', url: subtitleUrl('lang=en&kind=asr&tlang=fr') }
      }
    })}\n`)
    // yt-dlp announces subtitle files on stdout instead of the `--print` output
    await writeFile(executable, [
      '#!/bin/sh',
      'if [ "$1" = "--version" ]; then printf \'%s\\n\' \'2026.08.19\'; exit; fi',
      // The prompt looks up the video's formats and subtitles
      `case " $* " in *" sb0/sb1/sb2/sb3 "*) cat "${playbackInfo}"; exit;; esac`,
      `printf '%s\\n' "$@" > ${argumentsFile}`,
      `printf "[info] Writing video subtitles to: ${path.join(app.userDataDir, 'subtitles.en.srt')}\\n"`,
      `printf "[info] Writing video subtitles to: ${path.join(app.userDataDir, 'subtitles.de.srt')}\\n"`
    ].join('\n'))
    await chmod(executable, 0o755)
    await choosePickerPaths(app, page, { ytDlpPath: executable, ytDlpDownloadFolderPath: app.userDataDir })

    await goTo(page, 'history')
    const video = page.locator('.ft-list-video').first()
    await video.hover()
    await video.locator('.title').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Download', exact: true }).click()

    // the prompt animates in with a scale transform, so measure the layout box
    const promptCard = page.locator('.downloadPromptCard')
    const heightWithVideoOptions = await promptCard.evaluate(card => card.offsetHeight)

    const templateSelect = page.getByRole('combobox', { name: 'Template' })
    await templateSelect.click()
    await page.getByRole('listbox', { name: 'Template' })
      .getByRole('option', { name: 'Subtitles - SRT', exact: true }).click()
    await expect(page.getByRole('combobox', { name: 'Subtitle Format' })).toContainText('SRT')
    // hiding the options that don't apply to subtitles would resize the modal
    expect(await promptCard.evaluate(card => card.offsetHeight)).toBe(heightWithVideoOptions)

    // The default `en.*` selects the English tracks. Downloads skip translations of manual tracks.
    const subtitleLanguages = page.getByRole('combobox', { name: 'Subtitle Languages' })
    await expect(subtitleLanguages).toContainText('English, English (auto-generated)')
    await subtitleLanguages.click()
    const languageList = page.getByRole('listbox', { name: 'Subtitle Languages' })
    await expect(languageList.getByRole('option')).toHaveText(['English', 'English (auto-generated)', 'French', 'German'])
    await languageList.getByRole('option', { name: 'English (auto-generated)', exact: true }).click()
    await languageList.getByRole('option', { name: 'German', exact: true }).click()
    await page.keyboard.press('Escape')
    await expect(languageList).toBeHidden()
    await expect(subtitleLanguages).toContainText('English, German')

    await page.getByRole('button', { name: 'Download', exact: true }).click()
    await expect(page.getByText('Download complete', { exact: true })).toBeVisible()

    const passedArguments = (await readFile(argumentsFile, 'utf8')).split('\n')
    expect(passedArguments).toContain('--skip-download')
    // `--print` implies quiet mode, which would hide the written subtitle files
    expect(passedArguments).toContain('--no-quiet')
    expect(passedArguments).toContain('srt/best')
    expect(passedArguments.slice(passedArguments.indexOf('--sub-langs'), passedArguments.indexOf('--sub-langs') + 2))
      .toEqual(['--sub-langs', 'en,de'])
    expect(passedArguments).toContain('youtube:player_client=default,ios_producer;skip=translated_subs')
    expect(passedArguments).not.toContain('--embed-subs')

    await page.getByRole('button', { name: 'Close', exact: true }).click()
    await goTo(page, 'downloads')
    const downloadRow = page.locator('.downloadRow').filter({ hasText: 'Bookmarkable video' })
    // The picked languages no longer match the template
    await expect(downloadRow.locator('.downloadSummary')).toHaveText('Subtitles')
    await expect(downloadRow.locator('.destination')).toHaveText([
      path.join(app.userDataDir, 'subtitles.en.srt'),
      path.join(app.userDataDir, 'subtitles.de.srt')
    ])
  })

  test('keeps the source subtitle destination when conversion fails', async ({ app, page }) => {
    const executable = path.join(app.userDataDir, 'fake-yt-dlp.sh')
    const attemptMarker = path.join(app.userDataDir, 'subtitle-retry-attempted')
    await writeFile(executable, [
      '#!/bin/sh',
      'if [ "$1" = "--version" ]; then printf \'%s\\n\' \'2026.08.19\'; exit; fi',
      // The download dialog looks up the video's formats for size estimates
      'case " $* " in *" sb0/sb1/sb2/sb3 "*) exit 1;; esac',
      `printf "[info] Writing video subtitles to: ${path.join(app.userDataDir, 'subtitles.en.vtt')}\\n"`,
      `if [ -f ${attemptMarker} ]; then exit 0; fi`,
      `printf retried > ${attemptMarker}`,
      'printf "Subtitle conversion failed\\n" >&2',
      'sleep 0.2',
      'exit 1'
    ].join('\n'))
    await chmod(executable, 0o755)
    await choosePickerPaths(app, page, { ytDlpPath: executable, ytDlpDownloadFolderPath: app.userDataDir })

    await goTo(page, 'history')
    const video = page.locator('.ft-list-video').first()
    await video.hover()
    await video.locator('.title').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Download', exact: true }).click()
    await page.getByRole('combobox', { name: 'Template' }).click()
    await page.getByRole('listbox', { name: 'Template' })
      .getByRole('option', { name: 'Subtitles - SRT', exact: true }).click()
    await page.getByRole('button', { name: 'Download', exact: true }).click()
    await expect(page.getByText('Download failed', { exact: true })).toBeVisible()

    await page.getByRole('button', { name: 'Close', exact: true }).click()
    await goTo(page, 'downloads')
    const downloadRow = page.locator('.downloadRow').filter({ hasText: 'Bookmarkable video' })
    await expect(downloadRow.locator('.destination')).toHaveText(path.join(app.userDataDir, 'subtitles.en.vtt'))
    await expect(downloadRow.locator('.downloadError')).toContainText('Subtitle conversion failed')
    await expect(downloadRow.getByRole('link', { name: 'recent yt-dlp issues for YouTube' })).toBeVisible()
    await expect(downloadRow).toContainText('then try switching the yt-dlp channel to Nightly or Master')
    await downloadRow.getByTitle('Retry download').click()
    await expect.poll(() => page.evaluate(async () => {
      return (await window.ftElectron.ytDlpListDownloads())
        .filter(download => download.title === 'Bookmarkable video')
        .map(download => download.status)
    })).toEqual(['completed'])
    await expect(downloadRow.getByTitle('Retry download')).toHaveCount(0)
  })

  test('serializes retry requests in the main process', async ({ app, page }) => {
    const executable = path.join(app.userDataDir, 'concurrent-retry-yt-dlp.sh')
    const attemptsFile = path.join(app.userDataDir, 'concurrent-retry-attempts.txt')
    await writeFile(executable, [
      '#!/bin/sh',
      'if [ "$1" = "--version" ]; then printf \'%s\\n\' \'2026.08.19\'; exit; fi',
      `printf 'retry\\n' >> '${attemptsFile}'`,
      'sleep 0.5',
      'exit 1'
    ].join('\n'))
    await chmod(executable, 0o755)
    await choosePickerPaths(app, page, { ytDlpPath: executable })

    const original = await page.evaluate(() => window.ftElectron.ytDlpDownload({
      videoId: 'ffffffffffg',
      title: 'Concurrent retry',
      mode: 'video'
    }))
    await expect.poll(() => page.evaluate(async (id) => {
      return (await window.ftElectron.ytDlpListDownloads()).find(download => download.id === id)?.status
    }, original.id)).toBe('failed')
    await writeFile(attemptsFile, '')

    const results = await page.evaluate(async (id) => {
      const record = (await window.ftElectron.ytDlpListDownloads()).find(download => download.id === id)
      return Promise.all([
        window.ftElectron.ytDlpDownload(record.retryPayload, id),
        window.ftElectron.ytDlpDownload(record.retryPayload, id)
      ])
    }, original.id)

    expect(results.filter(result => result && 'id' in result)).toHaveLength(1)
    expect(results.filter(result => result?.error === 'download-already-retrying')).toHaveLength(1)
    await expect.poll(() => readFile(attemptsFile, 'utf8')).toBe('retry\n')
  })
})

test('asks for confirmation before removing a downloaded file', async ({ page }) => {
  // The row upgrades its thumbnail to full resolution and steps down when that
  // fails to load, as YouTube's would for this fake ID.
  await page.route('https://i.ytimg.com/**', route => fulfillVisualFixture(route, 'video-thumbnail'))
  await goTo(page, 'downloads')
  await page.evaluate(() => {
    const store = window.$store
    store.commit('upsertYtDlpDownload', {
      id: 42,
      title: 'Finished download',
      status: 'completed',
      percent: 100,
      thumbnail: 'https://i.ytimg.com/vi/eeeeeeeeeee/mqdefault.jpg',
      destination: '/tmp/finished-download.mp4'
    })
  })

  const downloadRow = page.locator('.downloadRow').filter({ hasText: 'Finished download' })
  await expect(downloadRow.locator('.downloadThumbnail:not(.retryImagePlaceholder)')).toHaveAttribute(
    'src',
    'https://i.ytimg.com/vi/eeeeeeeeeee/maxresdefault.jpg'
  )
  const rowLayout = await downloadRow.evaluate((row) => ({
    thumbnailRight: row.querySelector('.downloadThumbnail:not(.retryImagePlaceholder)').getBoundingClientRect().right,
    detailsLeft: row.querySelector('.downloadDetails').getBoundingClientRect().left
  }))
  expect(rowLayout.thumbnailRight).toBeLessThanOrEqual(rowLayout.detailsLeft)

  await page.getByTitle('Remove File').click()
  const removePrompt = page.getByRole('dialog', { name: 'Remove downloaded file?' })
  await expect(removePrompt).toContainText('Remove downloaded file?')
  await expect(removePrompt).toContainText('Finished download')
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(removePrompt).toHaveCount(0)
  await expect(downloadRow).toBeVisible()
})

test.describe('list video actions', () => {
  test('does not attach to an unrelated active download with the same title', async ({ page }) => {
    await goTo(page, 'history')
    await page.evaluate(() => {
      const store = window.$store
      store.commit('upsertYtDlpDownload', {
        id: 41,
        videoId: 'differentId',
        title: 'Bookmarkable video',
        status: 'downloading',
        percent: 50
      })
    })

    const video = page.locator('.ft-list-video').first()
    await video.hover()
    await video.locator('.title').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Download', exact: true }).click()

    await expect(page.getByText('Media Type', { exact: true })).toBeVisible()
    await expect(page.getByText('50.0%', { exact: true })).toHaveCount(0)
  })

  test('does not attach to an unrelated active playlist with the same title', async ({ page }) => {
    await goTo(page, 'userplaylists')
    await page.getByText('Saved videos', { exact: true }).click()
    await page.evaluate(() => {
      const store = window.$store
      store.commit('upsertYtDlpDownload', {
        id: 43,
        playlistKey: 'different-playlist',
        title: 'Saved videos',
        status: 'downloading',
        percent: 50
      })
    })

    await page.getByTitle('Download Playlist').click()
    await page.getByRole('menuitem', { name: 'Customize…', exact: true }).click()

    await expect(page.getByText('Media Type', { exact: true })).toBeVisible()
    await expect(page.getByText('50.0%', { exact: true })).toHaveCount(0)
  })

  test('reattaches to a changed local playlist by its stable id', async ({ page }) => {
    await goTo(page, 'userplaylists')
    await page.getByText('Saved videos', { exact: true }).click()
    await page.evaluate(() => {
      const store = window.$store
      store.commit('upsertYtDlpDownload', {
        id: 44,
        playlistKey: 'saved-videos',
        title: 'Old playlist title',
        status: 'downloading',
        percent: 50
      })
    })

    await page.getByTitle('Download Playlist').click()
    await page.getByRole('menuitem', { name: 'Customize…', exact: true }).click()

    await expect(page.getByText('50.0%', { exact: true })).toBeVisible()
    await expect(page.getByText('Media Type', { exact: true })).toHaveCount(0)
  })

  test('does not overflow horizontally in a narrow download modal', async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 940 })
    await goTo(page, 'history')

    const video = page.locator('.ft-list-video').first()
    await video.hover()
    await video.locator('.title').click({ button: 'right' })
    // At this width, hovering the entry expands its templates inline. The menu
    // must not move up to fit them, which would take the entry from under the pointer.
    const downloadEntry = page.getByRole('menuitem', { name: 'Download', exact: true })
    const entryBox = await downloadEntry.boundingBox()
    await downloadEntry.hover()
    await expect(page.getByRole('menuitemradio', { name: 'Video - Best Quality', exact: true })).toBeVisible()
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    expect(await downloadEntry.boundingBox()).toEqual(entryBox)
    await downloadEntry.click()

    for (const locator of [page.locator('.downloadPromptCard'), page.locator('.downloadOptions')]) {
      await expect.poll(() => locator.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0)
    }

    await page.locator('.advancedDownloadOptions > summary').click()
    const templateSection = page.locator('.fixedTemplateSection')
    await page.waitForTimeout(200)
    const templateTop = await templateSection.evaluate(element => element.getBoundingClientRect().top)
    await page.locator('.downloadOptions').evaluate((element) => {
      element.scrollTop = element.scrollHeight
    })
    await expect.poll(() => page.locator('.downloadOptions').evaluate(element => element.scrollTop)).toBeGreaterThan(0)
    await expect.poll(() => templateSection.evaluate(element => element.getBoundingClientRect().top)).toBe(templateTop)
  })

  test('the video context menu and playlist dropdown work with vertical tabs', async ({ page }) => {
    await goTo(page, 'history')
    await page.evaluate(() => {
      const store = window.$store
      store.commit('setTabBarPosition', 'left')
    })

    const video = page.locator('.ft-list-video').first()
    await video.hover()
    await video.locator('.title').click({ button: 'right' })

    await expect(page.locator('.contextMenu')).toBeVisible()
    expect(await video.evaluate(element => getComputedStyle(element).zIndex)).toBe('auto')
    await page.keyboard.press('Escape')
    await video.locator('.addToPlaylistIcon .iconButton').click()
    const thumbnailDropdown = video.locator('.addToPlaylistIcon .iconDropdown')
    await expect(thumbnailDropdown).toBeVisible()
    // A mid-flight opacity fade on the icon would make it a stacking context and
    // trap the dropdown below the tab bar, so let the hover transition settle first
    await expect(video.locator('.addToPlaylistIcon')).toHaveCSS('opacity', '1')
    const dropdownCoversVerticalTabs = await thumbnailDropdown.evaluate((dropdown) => {
      // Stretch the (fixed, so reflow-free) tab bar over the dropdown instead of
      // moving the dropdown: its inline transform belongs to FtIconButton's
      // viewport keeping, which would overwrite ours on its next frame
      const tabBar = document.querySelector('.tabBar.vertical')
      const dropdownRect = dropdown.getBoundingClientRect()
      const previousInlineSize = tabBar.style.inlineSize
      tabBar.style.inlineSize = `${dropdownRect.left + dropdownRect.width / 2}px`

      try {
        const tabBarRect = tabBar.getBoundingClientRect()
        const overlapLeft = Math.max(tabBarRect.left, dropdownRect.left)
        const overlapRight = Math.min(tabBarRect.right, dropdownRect.right)
        if (overlapLeft >= overlapRight) {
          return false
        }

        const elementAtOverlap = document.elementFromPoint(
          overlapLeft + (overlapRight - overlapLeft) / 2,
          Math.max(tabBarRect.top, dropdownRect.top) + 10
        )
        return dropdown.contains(elementAtOverlap)
      } finally {
        tabBar.style.inlineSize = previousInlineSize
      }
    })
    expect(dropdownCoversVerticalTabs).toBe(true)
  })

  test('add to playlist dropdown shows membership and toggles it', async ({ app, page }) => {
    await goTo(page, 'history')

    const video = page.locator('.ft-list-video').first()
    await video.hover()
    await video.locator('.addToPlaylistIcon .iconButton').click()

    const dropdown = video.locator('.addToPlaylistIcon .iconDropdown')
    const favoritesRow = dropdown.locator('.playlistRow', { hasText: 'Favorites' })
    const savedVideosRow = dropdown.locator('.playlistRow', { hasText: 'Saved videos' })

    // The video is seeded into "Saved videos" but not "Favorites"
    await expect(savedVideosRow.locator('[data-prefix="fas"][data-icon="bookmark"]')).toBeVisible()
    await expect(favoritesRow.locator('[data-prefix="far"][data-icon="bookmark"]')).toBeVisible()
    await expect(favoritesRow.locator('.playlistThumbnail')).toBeVisible()

    // Clicking a row adds the video, keeps the dropdown open and names the playlist in the toast
    await favoritesRow.click()
    await expect(favoritesRow.locator('[data-prefix="fas"][data-icon="bookmark"]')).toBeVisible()
    await expect(page.locator('.toast .message', { hasText: 'Video has been saved to Favorites' })).toBeVisible()

    // The toast shows the video's thumbnail, not just the message
    await expect(page.locator('.toast.hasImage .image:not(.retryImagePlaceholder)')).toHaveAttribute('src', /eeeeeeeeeee/)
    await expect.poll(async () => {
      const favorites = await readPlaylist(app, 'favorites')
      return favorites?.videos?.map((entry) => entry.videoId)
    }).toEqual(['eeeeeeeeeee'])

    // Save available view counts while omitting descriptions.
    const saved = (await readPlaylist(app, 'favorites')).videos[0]
    expect(saved).not.toHaveProperty('description')
    expect(saved).toHaveProperty('viewCount', 1234)

    // Clicking it again removes the video
    await favoritesRow.click()
    await expect(favoritesRow.locator('[data-prefix="far"][data-icon="bookmark"]')).toBeVisible()
    await expect(page.locator('.toast .message', { hasText: 'Video has been removed from Favorites' })).toBeVisible()
    await expect.poll(async () => {
      const favorites = await readPlaylist(app, 'favorites')
      return favorites?.videos?.length
    }).toBe(0)
  })

  test('rapidly clicking a playlist row does not add duplicate entries', async ({ app, page }) => {
    await goTo(page, 'history')

    const video = page.locator('.ft-list-video').first()
    await video.hover()
    await video.locator('.addToPlaylistIcon .iconButton').click()

    const favoritesRow = video.locator('.addToPlaylistIcon .iconDropdown .playlistRow', { hasText: 'Favorites' })

    // Two activations before the first write can commit must still only add one entry
    await favoritesRow.dblclick()

    await expect(favoritesRow.locator('[data-prefix="fas"][data-icon="bookmark"]')).toBeVisible()
    await expect.poll(async () => {
      const favorites = await readPlaylist(app, 'favorites')
      return favorites?.videos?.length
    }).toBe(1)
  })

  test('the dropdown and quick bookmark cannot both add the same video', async ({ app, page }) => {
    await goTo(page, 'history')

    const video = page.locator('.ft-list-video').first()
    await video.hover()
    await video.locator('.addToPlaylistIcon .iconButton').click()

    const favoritesRow = video.locator('.addToPlaylistIcon .iconDropdown .playlistRow', { hasText: 'Favorites' })
    await expect(favoritesRow).toBeVisible()

    // "Favorites" is also the quick bookmark target, so activating both controls
    // in the same tick races two adds against the same playlist
    await page.evaluate(() => {
      const listVideo = document.querySelector('.ft-list-video')
      const row = [...listVideo.querySelectorAll('.addToPlaylistIcon .iconDropdown .playlistRow')]
        .find((element) => element.textContent.includes('Favorites'))

      row.click()
      listVideo.querySelector('.quickBookmarkVideoIcon .iconButton').click()
    })

    await expect(video.locator('.quickBookmarkVideoIcon.bookmarked')).toBeVisible()
    await expect.poll(async () => {
      const favorites = await readPlaylist(app, 'favorites')
      return favorites?.videos?.length
    }).toBe(1)
  })

  test('two windows adding the same video only store it once', async ({ app, page }) => {
    const secondWindow = await openNewWindowFromTabBar(app, page)
    await waitForAppReady(secondWindow)

    // Issue the add both windows' playlist controls make, rather than clicking
    // them: a click is a toggle, so whichever window has already been told about
    // the other's write would remove the video instead of racing to add it.
    const addFromWindow = (window, playlistItemId) => window.evaluate(
      ([action, playlistItemId]) => window.ftElectron.dbPlaylists(action, {
        _id: 'favorites',
        lastUpdatedAt: Date.now(),
        videoData: {
          videoId: 'eeeeeeeeeee',
          playlistItemId,
          title: 'Bookmarkable video',
          author: 'Test Channel',
          authorId: 'UC-test-channel-id',
          lengthSeconds: 60,
          published: Date.now(),
          timeAdded: Date.now(),
          type: 'video'
        }
      }),
      [DBActions.PLAYLISTS.UPSERT_VIDEO, playlistItemId]
    )

    const written = await Promise.all([
      addFromWindow(page, 'from-first-window'),
      addFromWindow(secondWindow, 'from-second-window')
    ])

    // Exactly one of them wrote, and the other was told the video was already there
    expect(written.filter((result) => result.status === PlaylistVideoAddResult.ADDED)).toHaveLength(1)
    expect(written.filter((result) => result.status === PlaylistVideoAddResult.ALREADY_PRESENT)).toHaveLength(1)

    const favorites = await readPlaylist(app, 'favorites')
    expect(favorites.videos.map((entry) => entry.videoId)).toEqual(['eeeeeeeeeee'])
  })

  test('adding to a playlist that no longer exists is not reported as saved', async ({ page }) => {
    await goTo(page, 'history')

    // A write that changes nothing is ambiguous, so a deleted playlist has to be
    // told apart from the video already being there
    const result = await page.evaluate((action) => window.ftElectron.dbPlaylists(action, {
      _id: 'playlist-deleted-in-another-window',
      lastUpdatedAt: Date.now(),
      videoData: {
        videoId: 'eeeeeeeeeee',
        playlistItemId: 'orphaned',
        title: 'Bookmarkable video',
        author: 'Test Channel',
        authorId: 'UC-test-channel-id',
        lengthSeconds: 60,
        published: Date.now(),
        timeAdded: Date.now(),
        type: 'video'
      }
    }), DBActions.PLAYLISTS.UPSERT_VIDEO)

    expect(result).toEqual({ status: PlaylistVideoAddResult.PLAYLIST_MISSING })
  })

  test('creating a playlist from the dropdown puts the video in it', async ({ app, page }) => {
    await goTo(page, 'history')

    const video = page.locator('.ft-list-video').first()
    await video.hover()
    await video.locator('.addToPlaylistIcon .iconButton').click()
    await video.locator('.addToPlaylistIcon .createRow').click()

    await page.locator('.playlistNameInput input').fill('Cool clips')
    await page.getByRole('button', { name: 'Create', exact: true }).click()

    await expect.poll(async () => {
      const contents = readDatastore(app.userDataDir, 'playlists')
      const records = contents.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line))
      const created = records.filter((record) => record.playlistName === 'Cool clips').at(-1)
      return created?.videos?.map((entry) => entry.videoId)
    }).toEqual(['eeeeeeeeeee'])
  })

  test.describe('members-only quick bookmarks', () => {
    test.use({
      seed: {
        ...SEED,
        history: [{ ...historyEntry('eeeeeeeeeee', 'Bookmarkable video'), isMembersOnly: true }]
      }
    })

    test('quick bookmark saves the video to the target playlist', async ({ app, page }) => {
      await goTo(page, 'history')

      const video = page.locator('.ft-list-video').first()
      await video.hover()
      await expect(video.locator('.quickBookmarkVideoIcon [data-icon="clock"]')).toBeVisible()
      await video.locator('.quickBookmarkVideoIcon').click()

      // Once saved, the button keeps the configured icon and indicates state with color.
      await expect(video.locator('.quickBookmarkVideoIcon.bookmarked')).toBeVisible()
      await expect(video.locator('.quickBookmarkVideoIcon [data-icon="clock"]')).toBeVisible()
      await expect(video.locator('.quickBookmarkVideoIcon .overlayIcon')).toHaveCount(0)
      await expect.poll(() => video.locator('.quickBookmarkVideoIcon .iconButton').evaluate(button => {
        const favorite = document.createElement('span')
        favorite.style.color = 'var(--favorite-icon-color)'
        button.append(favorite)
        const matches = getComputedStyle(button).color === getComputedStyle(favorite).color
        favorite.remove()
        return matches
      })).toBe(true)
      await expect(page.locator('.toast .message', { hasText: 'Video has been saved to Favorites' })).toBeVisible()

      await expect.poll(async () => {
        const favorites = await readPlaylist(app, 'favorites')
        const entry = favorites?.videos?.[0]
        return { videoId: entry?.videoId, isMembersOnly: entry?.isMembersOnly }
      }).toEqual({ videoId: 'eeeeeeeeeee', isMembersOnly: true })
    })
  })

  test('the options dropdown toggles watched status separately from removing history', async ({ app, page }) => {
    await goTo(page, 'history')

    const video = page.locator('.ft-list-video').first()
    await video.hover()
    await video.locator('.title').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Mark As Watched' }).click()

    // The watched action changes independently and keeps the history entry.
    await video.hover()
    await video.locator('.title').click({ button: 'right' })
    await expect(page.getByRole('menuitem', { name: 'Unmark As Watched' })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'Remove From History' })).toBeVisible()
    await page.getByRole('menuitem', { name: 'Unmark As Watched' }).click()

    await expect(page.getByText('Bookmarkable video')).toBeVisible()
    await expect.poll(async () => {
      const contents = readDatastore(app.userDataDir, 'history')
      const records = contents.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line))
      return records.filter((record) => record._id === 'eeeeeeeeeee').at(-1)?.isWatched
    }).toBe(false)

    await video.hover()
    await video.locator('.title').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Remove From History' }).click()

    await expect(page.getByText('Bookmarkable video')).toBeHidden()
    await expect(page.getByText('Your history list is currently empty.')).toBeVisible()

    await expect.poll(async () => {
      const contents = readDatastore(app.userDataDir, 'history')
      const records = contents.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line))
      return records.some(record => record._id === 'eeeeeeeeeee')
    }).toBe(false)
  })
})
