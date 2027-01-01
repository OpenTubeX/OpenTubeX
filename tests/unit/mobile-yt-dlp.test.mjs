import assert from 'node:assert/strict'
import test from 'node:test'

import { loadModule } from '../helpers/load-module.mjs'

/** The app's yt-dlp bridge on a phone, whose native plugin a test provides */
async function loadBridge(native, { platform = 'IS_IOS', getters = {}, log = console, globals = {} } = {}) {
  const { ytDlp } = await loadModule('src/renderer/helpers/ytDlp.js', {
    process: { env: { IS_CAPACITOR: true, [platform]: true } },
    appFetch: async () => { throw new Error('Unexpected request') },
    console: log,
    registerPluginOnce: () => ({ info: async () => ({ ytDlp: { version: 'fixture' } }), ...native }),
    store: { getters },
    ...globals,
  })
  return ytDlp
}

/** An extraction's output, and native media URLs for the requests in `registered` */
function playbackPlugin(info, registered = []) {
  return {
    extract: async () => ({ stdout: JSON.stringify(info) }),
    registerMedia: async ({ formats }) => {
      registered.push(...formats)
      return { urls: formats.map((_, index) => `capacitor://localhost/_opentubex_media/${index}`) }
    },
  }
}

test('iOS restores arguments for saved paused downloads without changing completed files', async () => {
  const downloads = [
    { id: 1, status: 'paused', retryPayload: { mode: 'video', videoId: 'abcdefghijk', quality: '720' } },
    { id: 2, status: 'completed', retryPayload: { mode: 'audio', videoId: 'abcdefghijk' }, files: [{ path: '/saved.m4a' }] },
    { id: 3, status: 'paused', args: ['existing arguments'], retryPayload: { mode: 'video', videoId: 'abcdefghijk' } }
  ]
  const calls = []
  const ytDlp = await loadBridge({ list: async () => ({ downloads }), configure: async value => calls.push(value) })
  assert.equal(await ytDlp.ytDlpListDownloads(), downloads)
  assert.equal(calls.length, 1)
  assert.deepEqual(Object.keys(calls[0].resumeArguments), ['1'])
  const args = calls[0].resumeArguments[1]
  assert.equal(args[args.indexOf('-S') + 1], 'res:720')
  assert.equal(args.at(-1), 'https://www.youtube.com/watch?v=abcdefghijk')
  assert.equal(downloads[1].files[0].path, '/saved.m4a')
})

test('iOS reports argument restoration failures and returns the updated native status', async () => {
  for (const customArgs of ['', '--exec command']) {
    const downloads = [
      { id: 1, status: 'queued', retryPayload: { mode: 'video', videoId: 'invalid' } },
      { id: 2, status: 'paused', retryPayload: { mode: 'audio', videoId: 'abcdefghijk' } },
      { id: 3, status: 'completed', retryPayload: { mode: 'video', videoId: 'invalid' } },
      { id: 4, status: 'cancelled', retryPayload: { mode: 'video', videoId: 'invalid' } },
    ]
    let updated = downloads
    const calls = []
    const ytDlp = await loadBridge({
      list: async () => ({ downloads: updated }),
      configure: async value => {
        calls.push(value)
        updated = downloads.map(download => value.failedResumeArguments?.[download.id]
          ? { ...download, status: 'failed', errorMessage: value.failedResumeArguments[download.id] }
          : download)
      },
    }, { getters: { getYtDlpDownloadCustomArgs: customArgs }, log: { warn() {} } })
    const result = await ytDlp.ytDlpListDownloads()
    assert.equal(calls.length, 1)
    assert.deepEqual(Object.keys(calls[0].failedResumeArguments), customArgs ? ['1', '2'] : ['1'])
    assert.equal(result[0].status, 'failed')
    assert.equal(result[0].errorMessage, 'invalid-video-id')
    assert.equal(result[1].status, customArgs ? 'failed' : 'paused')
    assert.equal(result[1].errorMessage, customArgs ? 'unsupported-custom-argument' : undefined)
    assert.equal(result[2].status, 'completed')
    assert.equal(result[3].status, 'cancelled')
    assert.deepEqual(Object.keys(calls[0].resumeArguments), customArgs ? [] : ['2'])
  }
})

test('retrying or clearing a canceled download waits until its run has stopped', async () => {
  const downloads = { 1: { status: 'cancelled' }, 2: { status: 'failed' }, 3: { status: 'cancelled' } }
  const getters = { getEnableDownloads: true, getYtDlpDownloads: downloads, getYtDlpMaxConcurrentDownloads: 3, getYtDlpDownloadCustomArgs: '--no-mtime' }
  const running = new Set([1, 3])
  const calls = []
  let whileWaiting = () => {
    getters.getYtDlpMaxConcurrentDownloads = 1
    getters.getYtDlpDownloadCustomArgs = ''
  }
  const ytDlp = await loadBridge({
    download: async ({ retryDownloadId: id, configuration, args }) => {
      calls.push([configuration.concurrency, args.includes('--no-mtime')])
      if (running.has(id)) {
        // The run stops before the next attempt
        running.delete(id)
        setTimeout(whileWaiting)
        return { error: 'download-active' }
      }
      downloads[id] = { status: 'queued' }
      return { id }
    },
    clear: async ({ ids }) => {
      calls.push([...ids])
      for (const id of ids) if (!running.has(id)) delete downloads[id]
      // One is retried while the other one still stops
      if (running.has(3)) downloads[3] = { status: 'queued' }
      running.clear()
      return { ok: true }
    },
  }, { getters })
  const payload = { mode: 'video', videoId: 'abcdefghijk' }

  assert.deepEqual(await ytDlp.ytDlpDownload(payload, 1), { id: 1 })
  assert.deepEqual(calls.splice(0), [[3, true], [1, false]], 'the retry must use the current settings')

  // A download that runs again is refused at once
  running.add(1)
  assert.deepEqual(await ytDlp.ytDlpDownload(payload, 1), { error: 'download-active' })
  assert.equal(calls.splice(0).length, 1)

  // One that is cleared while its retry waits doesn't start again
  downloads[1] = { status: 'cancelled' }
  running.add(1)
  whileWaiting = () => { delete downloads[1] }
  assert.deepEqual(await ytDlp.ytDlpDownload(payload, 1), { error: 'download-active' })
  assert.equal(calls.splice(0).length, 1)

  downloads[1] = { status: 'cancelled' }
  running.add(1)
  assert.equal(await ytDlp.ytDlpClearDownloads([1, 2, 3]), true)
  assert.deepEqual(calls, [[1, 2, 3], [1]], 'only the stopping download is cleared again')
  assert.deepEqual(Object.keys(downloads), ['3'])
})

test('clearing a download whose run does not stop reports a failure after a while', async () => {
  const downloads = { 1: { status: 'cancelled' } }
  let now = 0
  const ytDlp = await loadBridge({ clear: async () => ({ ok: true }) }, {
    getters: { getYtDlpDownloads: downloads },
    globals: { Date: { now: () => { now += 20_000; return now } } },
  })
  assert.equal(await ytDlp.ytDlpClearDownloads([1]), false)
  assert.deepEqual(Object.keys(downloads), ['1'])
})

test('byte-range probes send a Range header through the iOS proxy and to other CDNs than googlevideo', async () => {
  const requests = []
  const { probeStreamByteRanges: probe } = await loadModule('src/renderer/helpers/player/streamByteRanges.js', {
    fetchGoogleVideo: async (url, options) => {
      requests.push({ url, options })
      return { ok: false, status: 416, statusText: 'fixture' }
    },
  })

  const mediaUrl = 'capacitor://localhost/_opentubex_media/fixture'
  await assert.rejects(probe(mediaUrl, false), /416 fixture/)
  assert.equal(requests[0].url, mediaUrl)
  assert.equal(requests[0].options.headers.Range, 'bytes=0-16383')

  await assert.rejects(probe('https://rr.googlevideo.com/videoplayback?token=fixture', false), /416 fixture/)
  assert.equal(requests[1].url, 'https://rr.googlevideo.com/videoplayback?token=fixture&range=0-16383')
  assert.equal(requests[1].options.headers, undefined)

  // Other platforms' CDNs ignore the parameter, and their streams' headers are registered for the unchanged URL
  const cdnUrl = 'https://cdn.example.test/video.m4s?token=fixture'
  await assert.rejects(probe(cdnUrl, false), /416 fixture/)
  assert.equal(requests[2].url, cdnUrl)
  assert.equal(requests[2].options.headers.Range, 'bytes=0-16383')
})

test('iOS does not select an HLS manifest rejected by every probe', async () => {
  const { getExternalYtDlpPlaybackSource } = await loadModule('src/renderer/helpers/player/ytDlpPlayback.js', {
    process: { env: { IS_IOS: true } },
    ytDlp: {
      ytDlpGetPlaybackInfo: async () => ({
        formats: [{ protocol: 'm3u8', url: 'https://example.test/broken.m3u8', manifestUrl: 'https://example.test/broken.m3u8' }],
        hlsManifestUrl: 'https://example.test/broken.m3u8',
        isLive: true,
      }),
    },
    probeYtDlpHlsManifest: async () => false,
  })
  await assert.rejects(getExternalYtDlpPlaybackSource('https://example.test/watch'), /stream URLs could not be accessed/)
})

test('iOS excludes external HLS manifests whose segments cannot use native transport', async () => {
  const manifest = 'https://external.test/master.m3u8'
  const { ytDlpGetPlaybackInfo } = await loadBridge(playbackPlugin({
    manifest_url: manifest,
    formats: [{ protocol: 'm3u8_native', url: manifest, manifest_url: manifest }],
  }))
  const result = await ytDlpGetPlaybackInfo('https://external.test/watch')
  assert.equal(result.error, undefined, result.error)
  assert.equal(result.hlsManifestUrl, null)
  assert.equal(result.formats.length, 0)
  // Kick's segments allow WebKit's origin, and its main playlists load natively
  const kick = await ytDlpGetPlaybackInfo('https://kick.com/example')
  assert.equal(kick.hlsManifestUrl, manifest)
  assert.equal(kick.formats.length, 1)
})

test('iOS native subtitle registration retains translated and authored track identities', async () => {
  const original = 'https://www.youtube.com/api/timedtext?lang=en'
  const translated = `${original}&tlang=de`
  const headers = { Referer: 'https://example.test/' }
  const registered = []
  const { ytDlpGetPlaybackInfo } = await loadBridge(playbackPlugin({
    requested_subtitles: {
      en: { ext: 'vtt', url: original, name: 'English', http_headers: headers },
      de: { ext: 'vtt', url: translated, name: 'German' },
    },
    subtitles: { en: [{ ext: 'vtt', url: original }] },
    formats: [],
  }, registered))
  const result = await ytDlpGetPlaybackInfo('https://example.test/watch')
  assert.equal(result.error, undefined, result.error)
  assert.equal(result.captions[0].isAutoGenerated, false)
  assert.equal(result.captionTranslations[0].language, 'de')
  assert.equal(result.captionTranslations[0].originalLanguage, 'en')
  assert.match(result.captionTranslations[0].url, /^capacitor:\/\/localhost\//)
  // The native proxy needs the headers yt-dlp requires for the subtitle
  assert.deepEqual(registered.find(entry => entry.url === original).http_headers, headers)
})

test('iOS routes YouTube playback formats through the native media bridge', async () => {
  const format = {
    format_id: '140',
    protocol: 'https',
    url: 'https://rr1.googlevideo.com/videoplayback?expire=2000000000',
    http_headers: { 'User-Agent': 'yt-dlp fixture' },
    acodec: 'mp4a.40.2',
    vcodec: 'none',
  }
  const registered = []
  const { ytDlpGetPlaybackInfo } = await loadBridge(playbackPlugin({ formats: [format] }, registered))
  const result = await ytDlpGetPlaybackInfo('jNQXAC9IVRw')
  assert.equal(result.error, undefined, result.error)
  assert.equal(registered.length, 1)
  assert.equal(registered[0].url, format.url)
  assert.equal(registered[0].http_headers['User-Agent'], 'yt-dlp fixture')
  assert.equal(result.formats[0].url, 'capacitor://localhost/_opentubex_media/0')
})

test('mobile playback retries YouTube extractions that YouTube rate-limited with the fallback clients', async () => {
  const rateLimitWarning = 'WARNING: [youtube] jNQXAC9IVRw: Unable to download webpage: HTTP Error 429: Too Many Requests'
  const format = { format_id: '137', protocol: 'https', url: 'https://rr1.googlevideo.com/videoplayback', vcodec: 'avc1.640028', acodec: 'none' }
  let responses
  const extractions = []
  const { ytDlpGetPlaybackInfo } = await loadBridge({
    extract: async ({ args }) => {
      extractions.push(args)
      const response = responses.shift()
      if (response instanceof Error) throw response
      return response
    },
  }, { platform: 'IS_ANDROID' })
  const fallbackClients = ['--extractor-args', 'youtube:player_client=web_embedded,ios_producer']
  const usesFallbackClients = args => args.join('\n').includes(fallbackClients.join('\n'))

  // --ignore-no-formats-error turns the rate limit into an extraction without formats
  responses = [
    { stdout: JSON.stringify({ formats: [{ format_id: 'sb0', protocol: 'mhtml' }] }), stderr: `${rateLimitWarning}\nWARNING: No video formats found!` },
    { stdout: JSON.stringify({ formats: [format] }), stderr: rateLimitWarning },
  ]
  let result = await ytDlpGetPlaybackInfo('jNQXAC9IVRw')
  assert.equal(result.error, undefined, result.error)
  assert.equal(result.rateLimitFallback, true)
  assert.deepEqual(result.formats.map(entry => entry.formatId), ['137'])
  assert.deepEqual(extractions.map(usesFallbackClients), [false, true])

  // A failed fallback is reported as such, so the player does not retry it
  extractions.length = 0
  responses = [new Error(`${rateLimitWarning}\nERROR: [youtube] jNQXAC9IVRw: Requested format is not available`), new Error('ERROR: fallback failed')]
  result = await ytDlpGetPlaybackInfo('jNQXAC9IVRw')
  assert.equal(result.error, 'ERROR: fallback failed')
  assert.equal(result.rateLimitFallback, true)
  assert.deepEqual(extractions.map(usesFallbackClients), [false, true])

  // Formats from the default clients play despite a rate-limited webpage request
  extractions.length = 0
  responses = [{ stdout: JSON.stringify({ formats: [format] }), stderr: rateLimitWarning }]
  result = await ytDlpGetPlaybackInfo('jNQXAC9IVRw')
  assert.equal(result.rateLimitFallback, false)
  assert.equal(extractions.length, 1)

  // Other failures keep their error without another extraction
  extractions.length = 0
  responses = [new Error('ERROR: [youtube] jNQXAC9IVRw: Video unavailable')]
  result = await ytDlpGetPlaybackInfo('jNQXAC9IVRw')
  assert.equal(result.error, 'ERROR: [youtube] jNQXAC9IVRw: Video unavailable')
  assert.equal(result.rateLimitFallback, undefined)
  assert.equal(extractions.length, 1)
})

test('mobile apps ask Bilibili for the other server of each stream, and register its headers', async () => {
  const AKAMAI = 'https://upos-hz-mirrorakam.akamaized.net/upgcxcode/89/45/123'
  const MIRROR = 'https://upos-sz-mirrorcosov.bilivideo.com/upgcxcode/89/45/123'
  const headers = { Referer: 'https://www.bilibili.com/' }
  const info = {
    webpage_url: 'https://www.bilibili.com/video/BV1aaaaaaaaa?p=2',
    formats: [
      { format_id: '30080', url: `${AKAMAI}/123-30080.m4s?upsig=a`, vcodec: 'avc1.640032', acodec: 'none' },
      { format_id: '30280', url: `${MIRROR}/123-30280.m4s?upsig=b`, vcodec: 'none', acodec: 'mp4a.40.2' },
      // Only signed-in users get this one
      { format_id: '30120', url: `${MIRROR}/123-30120.m4s?upsig=c`, vcodec: 'avc1.640034', acodec: 'none' },
    ].map(format => ({ ...format, protocol: 'https', ext: 'mp4', http_headers: headers })),
  }
  const stream = id => ({ baseUrl: `${MIRROR}/123-${id}.m4s?upsig=d`, backupUrl: [`${AKAMAI}/123-${id}.m4s?upsig=e`] })
  // Each server has the same place in every stream, so audio and video switch servers together
  const urls = [`${AKAMAI}/123-30080.m4s?upsig=a`, `${AKAMAI}/123-30280.m4s?upsig=e`, `${MIRROR}/123-30120.m4s?upsig=c`]
  const mirrors = [`${MIRROR}/123-30080.m4s?upsig=d`, `${MIRROR}/123-30280.m4s?upsig=b`, undefined]
  const requests = []
  const appFetch = async url => {
    requests.push(new URL(url))
    return Response.json({ code: 0, data: { dash: { video: [stream(30080)], audio: [stream(30280)] } } })
  }

  const registered = []
  const android = await loadBridge({
    extract: async () => ({ stdout: JSON.stringify(info), streamCookies: false }),
    registerStreamRequests: async ({ requests }) => registered.push(...requests),
  }, { platform: 'IS_ANDROID', globals: { appFetch } })
  const androidInfo = await android.ytDlpGetPlaybackInfo(info.webpage_url)
  assert.equal(androidInfo.error, undefined, androidInfo.error)
  assert.deepEqual([requests[0].searchParams.get('bvid'), requests[0].searchParams.get('cid')], ['BV1aaaaaaaaa', '123'])
  assert.deepEqual(androidInfo.formats.map(format => format.url), urls)
  assert.deepEqual(androidInfo.formats.map(format => format.mirrorUrl), mirrors)
  for (const url of [...urls, mirrors[0], mirrors[1]]) {
    assert.deepEqual(registered.find(request => request.url === url).http_headers, headers)
  }
  // A later session registers them again from the cached metadata
  assert.ok(androidInfo.streamRequests.some(request => request.url === mirrors[1]))

  const iosRegistered = []
  const ios = await loadBridge(playbackPlugin(info, iosRegistered), { globals: { appFetch } })
  const iosInfo = await ios.ytDlpGetPlaybackInfo(info.webpage_url)
  assert.equal(iosInfo.error, undefined, iosInfo.error)
  const index = iosRegistered.findIndex(request => request.url === mirrors[0])
  assert.deepEqual(iosRegistered[index].http_headers, headers)
  assert.equal(iosInfo.formats[0].mirrorUrl, `capacitor://localhost/_opentubex_media/${index}`)

  // The assigned servers still play the video when Bilibili rejects the request
  const rejected = await loadBridge(playbackPlugin(info), { globals: { appFetch: async () => new Response('', { status: 412 }) } })
  const rejectedInfo = await rejected.ytDlpGetPlaybackInfo(info.webpage_url)
  assert.equal(rejectedInfo.error, undefined, rejectedInfo.error)
  assert.equal(rejectedInfo.formats.length, 3)
})
