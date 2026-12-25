import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'

import { choosePickerPaths, test, expect } from '../../helpers/app.mjs'
import { activeTab, openMockedVideo, openCaptionLanguages, openPlayerOptions } from '../../helpers/player.mjs'
import { mockPlayableWatchPage } from '../../helpers/watch.mjs'
import { installFakeYtDlp } from '../../helpers/fake-yt-dlp.mjs'

test.use({ seed: { settings: { videoPlaybackEngine: 'built-in', ytDlpPlaybackEngineDefaultMigration: true } } })

const subtitleUrl = 'https://www.youtube.com/api/timedtext?v=eeeeeeeeeee&lang=en&tlang=de&fmt=vtt&pot=test-token'
const srt = '1\n00:00:00,000 --> 00:00:10,000\nCookie-authenticated subtitle\n'
const vtt = 'WEBVTT\n\n00:00:00.000 --> 00:00:10.000\nCookie-authenticated subtitle\n'

test('downloads only opted-in YouTube subtitles with the selected cookie source', async ({ app, page }) => {
  const capturedArgs = path.join(app.userDataDir, 'subtitle-args.txt')
  const capturedInfo = path.join(app.userDataDir, 'subtitle-info.json')
  await installFakeYtDlp(app, page, [
    `printf '%s\\n' "$@" > '${capturedArgs}'`,
    'while [ "$#" -gt 0 ]; do',
    '  case "$1" in',
    `    --load-info-json) shift; cp "$1" '${capturedInfo}';;`,
    '    --output) shift; output="$1";;',
    '    --sub-format) shift; format="$1";;',
    '  esac',
    '  shift',
    'done',
    'if [ "$format" = srt ]; then',
    `  printf '%s' '${srt}' > "$output.caption.srt"`,
    'else',
    `  printf '%s' '${vtt}' > "$output.caption.vtt"`,
    'fi',
  ], { ytDlpPlaybackCookiesBrowserProfile: '/tmp/test-profile' })
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateYtDlpPlaybackAuthMode', 'browser')
    await store.dispatch('updateYtDlpPlaybackCookiesBrowser', 'firefox')
  })
  expect(await page.evaluate(url => window.ftElectron.ytDlpGetSubtitle(url), subtitleUrl)).toBeNull()
  await expect(readFile(capturedArgs)).rejects.toThrow()

  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateYtDlpCookieUses', ['subtitles'])
  })
  expect(await page.evaluate(url => window.ftElectron.ytDlpGetSubtitle(url), subtitleUrl)).toBe(vtt)
  let args = (await readFile(capturedArgs, 'utf8')).trim().split('\n')
  expect(args[args.indexOf('--cookies-from-browser') + 1]).toBe('firefox:/tmp/test-profile')
  expect(args).toContain('--ignore-config')
  expect(args).toContain('--skip-download')
  expect(JSON.parse(await readFile(capturedInfo, 'utf8')).subtitles.caption).toEqual([{ url: subtitleUrl, ext: 'vtt' }])
  await expect(readdir(path.dirname(args[args.indexOf('--load-info-json') + 1]))).rejects.toThrow()

  await choosePickerPaths(app, page, { ytDlpPlaybackCookiesPath: '/tmp/test-cookies.txt' })
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateYtDlpPlaybackAuthMode', 'file')
  })
  expect(await page.evaluate(url => window.ftElectron.ytDlpGetSubtitle(url), subtitleUrl)).toBe(vtt)
  expect(await page.evaluate(url => window.ftElectron.ytDlpGetSubtitle(url), subtitleUrl.replace('fmt=vtt', 'fmt=srt'))).toBe(srt)
  args = (await readFile(capturedArgs, 'utf8')).trim().split('\n')
  expect(args[args.indexOf('--cookies') + 1]).toBe('/tmp/test-cookies.txt')
  expect(args).not.toContain('--cookies-from-browser')
  for (const invalid of [subtitleUrl.replace('www.youtube.com', 'example.com'), 'file:///tmp/test-cookies.txt']) {
    expect(await page.evaluate(url => window.ftElectron.ytDlpGetSubtitle(url), invalid)).toBeNull()
  }

  await installFakeYtDlp(app, page, ['echo "Cookie: private-value" >&2', 'exit 1'])
  expect(await page.evaluate(url => window.ftElectron.ytDlpGetSubtitle(url), subtitleUrl)).toEqual({
    error: 'Unable to load subtitle with configured cookies'
  })
})

test('uses cookies for player translations and transcripts', async ({ app, page }) => {
  await mockPlayableWatchPage(app, page, { captionTranslations: true })
  await app.electronApp.evaluate(({ ipcMain }, { vtt, srt }) => {
    globalThis.subtitleCookieRequests = []
    ipcMain.removeHandler('yt-dlp-get-subtitle')
    ipcMain.handle('yt-dlp-get-subtitle', (_event, url) => {
      globalThis.subtitleCookieRequests.push(url)
      return new URL(url).searchParams.get('fmt') === 'srt' ? srt : vtt
    })
  }, { vtt, srt })
  await page.evaluate(async () => {
    const store = window.$store
    await store.dispatch('updateYtDlpCookieUses', ['subtitles'])
  })
  await openMockedVideo(page)
  const player = page.locator(`${activeTab} .ftVideoPlayer`)
  await expect(player).toBeVisible()
  await expect.poll(() => player.evaluate(element => element.ui?.getControls().getPlayer().getTextTracks().length ?? 0)).toBeGreaterThan(0)
  await player.hover()
  await openPlayerOptions(player)
  await openCaptionLanguages(player)
  await player.locator('.shaka-text-languages').getByRole('button', { name: 'Auto-translate' }).click()
  await player.locator('.ft-caption-translation-options').getByRole('menuitemradio', { name: 'German', exact: true }).click()
  await expect.poll(() => app.electronApp.evaluate(() => globalThis.subtitleCookieRequests.some(url => new URL(url).searchParams.get('tlang') === 'de'))).toBe(true)
  await expect.poll(() => player.evaluate(element => element.ui.getControls().getPlayer().getTextTracks().some(track => track.active && track.language === 'de'))).toBe(true)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Show transcript', exact: true }).click()
  await expect(page.locator('.watchVideoTranscript')).toContainText('Cookie-authenticated subtitle')
})
