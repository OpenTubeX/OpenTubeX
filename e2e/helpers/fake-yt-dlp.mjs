import { writeFile } from 'node:fs/promises'
import path from 'node:path'

import { choosePickerPaths, test } from './app.mjs'
import { DEMO_MEDIA_URL, routePostLiveMedia, POST_LIVE_AUDIO_URL, POST_LIVE_VIDEO_URL } from './media.mjs'

/**
 * Shell lines for fake yt-dlp scripts that set `$file_prefix` and
 * `$metadata_prefix` to the file and metadata line prefixes of their `--print`
 * arguments. Each download prints those lines with a token of its own, and
 * ignores lines without it.
 */
/* eslint-disable no-template-curly-in-string -- shell parameter expansions */
export const READ_YT_DLP_LINE_PREFIXES = [
  'file_prefix=; metadata_prefix=',
  'for arg in "$@"; do',
  '  case "$arg" in',
  '    *__OPENTUBEX_FILE_*) rest="${arg#*__OPENTUBEX_FILE_}"; file_prefix="__OPENTUBEX_FILE_${rest%%__:*}__:" ;;',
  '    *__OPENTUBEX_METADATA_*) rest="${arg#*__OPENTUBEX_METADATA_}"; metadata_prefix="__OPENTUBEX_METADATA_${rest%%__:*}__:" ;;',
  '  esac',
  'done',
]

let fakes = 0

/**
 * Writes a fake yt-dlp with version 2026.08.19 and returns its path.
 * @param {{ userDataDir: string }} app
 * @param {string | string[]} script the output to print, or the shell lines to run
 */
export async function writeFakeYtDlp(app, script) {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const executable = path.join(app.userDataDir, `fake-yt-dlp-${++fakes}.sh`)
  await writeFile(executable, [
    '#!/bin/sh',
    'if [ "$1" = "--version" ]; then echo 2026.08.19; exit; fi',
    ...(typeof script === 'string' ? [`printf '%s\\n' '${script}'`] : script),
  ].join('\n'), { mode: 0o755 })
  return executable
}

/**
 * Writes a fake yt-dlp and selects it.
 * @param {Parameters<typeof choosePickerPaths>[2]} [paths] other paths to select
 */
export async function installFakeYtDlp(app, page, script, paths = {}) {
  await choosePickerPaths(app, page, { ytDlpPath: await writeFakeYtDlp(app, script), ...paths })
}

/** A 360p WebM file with sound, as yt-dlp's playback information lists it. */
export const PROGRESSIVE_FORMAT = {
  formatId: '18',
  url: `${DEMO_MEDIA_URL}&expire=4102444800`,
  manifestUrl: null,
  protocol: 'https',
  ext: 'webm',
  container: 'webm',
  vcodec: 'vp9',
  acodec: 'opus',
  width: 640,
  height: 360,
  fps: 30,
  bitrate: 500_000,
  audioSampleRate: 44_100,
  audioChannels: 2,
  language: null,
  formatNote: '360p',
  dynamicRange: 'SDR',
  availableAt: null
}

/** yt-dlp's playback information of a video, with the given parts. */
export const playbackInfo = overrides => ({
  title: 'Example video',
  isLive: false,
  liveStatus: 'not_live',
  hlsManifestUrl: null,
  formats: [],
  duration: 2,
  storyboardVtt: null,
  captions: [],
  captionTranslations: [],
  version: 'test',
  ...overrides
})

/** yt-dlp's playback information of a live stream. */
export const livePlaybackInfo = (hlsManifestUrl, overrides) =>
  playbackInfo({ isLive: true, liveStatus: 'is_live', hlsManifestUrl, duration: null, ...overrides })

/**
 * Answers yt-dlp's playback extractions with the responses in their order, and
 * further ones with the last. {@link playbackExtractions} returns the calls.
 * @param {{ electronApp: import('@playwright/test').ElectronApplication }} app
 * @param {...object} responses from {@link playbackInfo}, or `{ error }`
 */
export async function mockPlaybackExtraction({ electronApp }, ...responses) {
  await electronApp.evaluate(({ ipcMain }, responses) => {
    globalThis.__playbackExtractions = []
    ipcMain.removeHandler('yt-dlp-get-playback-info')
    ipcMain.handle('yt-dlp-get-playback-info', (_event, videoId, useAuthentication, includeSubtitles) => {
      const call = globalThis.__playbackExtractions.push({ videoId, useAuthentication, includeSubtitles })
      return responses[Math.min(call, responses.length) - 1]
    })
  }, responses)
}

export const playbackExtractions = ({ electronApp }) => electronApp.evaluate(() => globalThis.__playbackExtractions)

/**
 * Makes yt-dlp return a live HLS stream that plays the post-live media.
 * @param {{ electronApp: import('@playwright/test').ElectronApplication }} app
 * @param {import('@playwright/test').Page} page
 * @param {string} hlsManifestUrl
 */
export async function mockLiveHls(app, page, hlsManifestUrl) {
  await routePostLiveMedia(page)
  await page.route(hlsManifestUrl, route => route.fulfill({
    contentType: 'application/x-mpegURL',
    body: '#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:0\n' +
      Array.from({ length: 20 }, (_, index) =>
        `${index ? '#EXT-X-DISCONTINUITY\n' : ''}#EXTINF:2,\n${POST_LIVE_VIDEO_URL}&segment=${index}\n`
      ).join('')
  }))
  await mockPlaybackExtraction(app, livePlaybackInfo(hlsManifestUrl))
}

/**
 * Makes yt-dlp return an HLS stream of `https://hls.test/` that plays the post-live media.
 * @param {{ electronApp: import('@playwright/test').ElectronApplication }} app
 * @param {import('@playwright/test').Page} page
 * @param {string} [audioTags] the `#EXT-X-MEDIA` lines of the audio group
 * @param {number[]} [heights] the qualities, whose playlists are `<height>.m3u8`
 */
export async function mockHls(app, page, audioTags = '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="en",NAME="English",DEFAULT=YES,AUTOSELECT=YES,URI="audio.m3u8"', heights = [180]) {
  await routePostLiveMedia(page)
  await page.route('https://hls.test/*.m3u8', route => {
    const { pathname } = new URL(route.request().url())
    const media = /^\/\d+\.m3u8$/.test(pathname) ? POST_LIVE_VIDEO_URL : POST_LIVE_AUDIO_URL
    return route.fulfill({
      contentType: 'application/x-mpegurl',
      body: pathname === '/master.m3u8'
        ? `#EXTM3U\n${audioTags}\n` + heights.map(height =>
          `#EXT-X-STREAM-INF:BANDWIDTH=${height * 500},CODECS="avc1.42c00d,mp4a.40.2",RESOLUTION=${height * 16 / 9}x${height},AUDIO="audio"\n${height}.m3u8\n`
      ).join('')
        : '#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXT-X-VERSION:7\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-PLAYLIST-TYPE:VOD\n' +
          `#EXT-X-MAP:URI="${media}"\n#EXTINF:2,\n${media}\n#EXT-X-ENDLIST\n`
    })
  })
  await mockPlaybackExtraction(app, playbackInfo({ hlsManifestUrl: 'https://hls.test/master.m3u8' }))
}
