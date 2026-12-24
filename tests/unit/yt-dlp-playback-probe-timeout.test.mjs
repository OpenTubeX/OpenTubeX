import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { compileFunction } from 'node:vm'

import { FormatUtils, Misc } from 'youtubei.js'
import { getCompatibleAdaptiveFormats } from '../../src/renderer/helpers/player/compatibleAdaptiveFormats.js'
import { waitForYtDlpFormatAvailability } from '../../src/renderer/helpers/player/ytDlpFormatAvailability.js'
import { getEarliestYtDlpFormatExpiry, isYtDlpPlaybackSourceCacheable, YtDlpPlaybackSourceCache } from '../../src/renderer/helpers/player/ytDlpPlaybackCache.js'
import { preloadYtDlpPlaybackSources } from '../../src/renderer/helpers/player/ytDlpPlaybackPreload.js'
import { avoidUnreachableGoogleVideoHost, setAlwaysUseGoogleVideoBackupServer } from '../../src/renderer/helpers/player/googleVideoFallback.js'
import { settleRunningTimers } from '../helpers/fake-timers.mjs'

const code = (await readFile(new URL('../../src/renderer/helpers/player/ytDlpPlayback.js', import.meta.url), 'utf8'))
  .replace(/^import .+$/gm, '')
  .replace(/^export /gm, '')

function playbackLoader({ audioSampleRate = 44_100, timeoutAttempts = Infinity, timeoutFormatId = '137', probeError = new DOMException('signal timed out', 'TimeoutError'), panorama = false, hlsProbeResult = () => true, incompleteAfterAttempt = Infinity, legacyProbeGate, legacyUrl, rateLimited = null, ios = false, stored = null, formatQuery = 'expire=4102444800' } = {}) {
  const extractions = []
  const saved = []
  const hlsProbes = []
  const registrations = []
  const dependencies = {
    process: { env: ios ? { IS_CAPACITOR: true, IS_IOS: true } : {} },
    // Like iOS, which derives each URL from its request
    registerIOSMedia: async requests => {
      registrations.push(requests)
      return requests.map(request => `capacitor://localhost/_opentubex_media/${new URL(request.url).pathname.replaceAll('/', '')}`)
    },
    ytDlp: {
      ytDlpPlaybackCacheGet: async () => stored,
      ytDlpPlaybackCacheDelete: async () => {},
      ytDlpPlaybackCacheSet: async (videoId, _key, _expiry, source) => saved.push({ videoId, source }),
      ytDlpGetPlaybackInfo: async videoId => {
        extractions.push(videoId)
        if (rateLimited !== null) {
          // The fallback clients also returned only storyboards
          return { isLive: rateLimited.isLive, liveStatus: rateLimited.isLive ? 'is_live' : 'not_live', duration: 60, storyboardVtt: null, hlsManifestUrl: null, incomplete: false, formats: [], rateLimitFallback: true }
        }
        const incomplete = extractions.filter(id => id === videoId).length > incompleteAfterAttempt
        const info = {
          isLive: false,
          liveStatus: 'not_live',
          duration: 60,
          storyboardVtt: null,
          hlsManifestUrl: panorama ? 'https://media.test/panorama.m3u8?expire=4102444800' : null,
          incomplete,
          formats: [
            { formatId: '18', height: 360, vcodec: 'avc1.42001E', acodec: 'mp4a.40.2' },
            { formatId: '134', height: 360, vcodec: 'avc1.42001E', acodec: 'none' },
            { formatId: '137', height: 1080, vcodec: 'avc1.640028', acodec: 'none' },
            { formatId: '140', height: null, vcodec: 'none', acodec: 'mp4a.40.2' },
          ].filter(format => !incomplete || format.formatId !== '137').map(format => ({
            ...format,
            protocol: 'https',
            ext: 'mp4',
            width: format.height === null ? null : format.height * 16 / 9,
            fps: 30,
            dynamicRange: 'SDR',
            language: null,
            formatNote: panorama && format.height !== null ? 'mesh' : null,
            audioSampleRate,
            audioChannels: 2,
            bitrate: 100_000,
            url: format.formatId === '18' && legacyUrl ? legacyUrl : `https://media.test/${videoId}/${format.formatId}?${formatQuery}`,
          })),
        }
        if (!ios) return info
        // The native scheme serves the HTTPS formats, see ytDlpGetPlaybackInfo
        const mediaRequests = info.formats.map(format => ({ url: format.url, http_headers: { 'User-Agent': 'test' } }))
        const urls = await dependencies.registerIOSMedia(mediaRequests)
        registrations.length = 0
        return { ...info, mediaRequests, formats: info.formats.map((format, index) => ({ ...format, url: urls[index] })) }
      },
    },
    probeStreamByteRanges: async url => {
      checkProbe(url)
      return { initRange: { start: 0, end: 99 }, indexRange: { start: 100, end: 199 } }
    },
    fetchGoogleVideo: async url => {
      await legacyProbeGate
      checkProbe(url)
      return { ok: true, body: { cancel: async () => {} } }
    },
    console: { error() {}, warn() {} },
    FormatUtils,
    Misc,
    MANIFEST_TYPE_DASH: 'application/dash+xml',
    MANIFEST_TYPE_HLS: 'application/x-mpegurl',
    getCompatibleAdaptiveFormats,
    getEarliestYtDlpFormatExpiry,
    YtDlpPlaybackSourceCache,
    waitForYtDlpFormatAvailability,
    probeYtDlpHlsManifest: async url => {
      hlsProbes.push(url)
      return hlsProbeResult(hlsProbes.length)
    },
    probeVrHlsManifest: async url => {
      hlsProbes.push(url)
      return hlsProbeResult(hlsProbes.length) ? 'panorama' : null
    },
  }
  function checkProbe(url) {
    if (url.includes(`/video000001/${timeoutFormatId}?`) && extractions.filter(id => id === 'video000001').length <= timeoutAttempts) {
      throw probeError
    }
  }
  const { getYtDlpPlaybackSource: getSource, forgetYtDlpPlaybackSourcesOfPreviousIpAddress: forgetPreviousIpAddress } = compileFunction(
    `${code}\nreturn { getYtDlpPlaybackSource, forgetYtDlpPlaybackSourcesOfPreviousIpAddress }`,
    Object.keys(dependencies)
  )(...Object.values(dependencies))
  return { getSource, forgetPreviousIpAddress, extractions, saved, hlsProbes, registrations }
}

test('cached progressive formats use the current backup server setting', async t => {
  const legacyUrl = 'https://rr1---sn-assigned-1.googlevideo.com/videoplayback?expire=4102444800&mn=sn-assigned-1%2Csn-backup-2&fvip=4'
  const { getSource, extractions, saved } = playbackLoader({ legacyUrl, timeoutAttempts: 0 })
  setAlwaysUseGoogleVideoBackupServer(true)
  t.after(() => setAlwaysUseGoogleVideoBackupServer(false))

  const source = await getSource('video000001')
  assert.equal(source.legacyFormats[0].url, legacyUrl)
  assert.equal(saved[0].source.legacyFormats[0].url, legacyUrl)
  assert.equal(new URL(avoidUnreachableGoogleVideoHost(source.legacyFormats[0].url)).hostname,
    'rr4---sn-backup-2.googlevideo.com')

  setAlwaysUseGoogleVideoBackupServer(false)
  const cached = await getSource('video000001')
  assert.equal(cached, source)
  assert.deepEqual(extractions, ['video000001'])
  assert.equal(avoidUnreachableGoogleVideoHost(cached.legacyFormats[0].url), legacyUrl)
})

test('iOS reuses a cached source after registering its media requests again', async () => {
  const { getSource, extractions, saved, registrations } = playbackLoader({ ios: true })
  const source = await getSource('video000001')
  assert.match(decodeURIComponent(source.manifestSrc), /capacitor:\/\/localhost\/_opentubex_media\/video000001137/)
  // The registered URLs have no expiry of their own
  assert.deepEqual(source.expiryDate, new Date(4102444800 * 1000))
  assert.equal(saved.length, 1)

  // Such as more than two hours later, when iOS dropped the registrations
  assert.equal(await getSource('video000001'), source)
  assert.deepEqual(registrations, [source.mediaRequests])
  assert.deepEqual(extractions, ['video000001'])

  // After a restart, which drops every registration
  const restarted = playbackLoader({ ios: true, stored: { expiryTime: source.expiryDate.getTime(), source: saved[0].source } })
  assert.equal((await restarted.getSource('video000001')).manifestSrc, source.manifestSrc)
  assert.deepEqual(restarted.registrations, [source.mediaRequests])
  assert.deepEqual(restarted.extractions, [])
})

test('an extraction from before the IP block recovery is neither reused nor cached', async () => {
  let finishProbe
  const { getSource, forgetPreviousIpAddress, extractions, saved } = playbackLoader({
    timeoutAttempts: 0,
    legacyProbeGate: new Promise(resolve => { finishProbe = resolve }),
  })
  // Such as a playlist preload that is still running on the previous route
  const preload = getSource('video000001')
  await new Promise(resolve => setImmediate(resolve))
  forgetPreviousIpAddress()
  const reload = getSource('video000001')
  assert.notEqual(reload, preload)
  finishProbe()
  await Promise.all([preload, reload])
  assert.deepEqual(extractions, ['video000001', 'video000001'])
  assert.equal(saved.length, 1, 'Only the extraction after the recovery is stored')
})

for (const [kind, timeoutFormatId] of [['adaptive', '137'], ['progressive', '18']]) {
  test(`does not cache a partial source after ${kind} format probe timeouts`, async () => {
    const { getSource, saved } = playbackLoader({ timeoutFormatId })
    const source = await getSource('video000001')

    assert.equal(source.incomplete, true)
    assert.equal(isYtDlpPlaybackSourceCacheable(source), false)
    assert.equal(saved.length, 0)
  })
}

for (const isLive of [false, true]) {
  test(`does not extract again after the rate-limit fallback clients returned no ${isLive ? 'live ' : ''}media`, async () => {
    const { getSource, extractions } = playbackLoader({ rateLimited: { isLive } })
    await assert.rejects(getSource('video000001'), /playable formats/)
    assert.deepEqual(extractions, ['video000001'])
  })
}

test('omits unknown audio sample rates from DASH manifests', async () => {
  // ExoPlayer, used by FCast's Android receiver, rejects audioSamplingRate="NaN".
  const { getSource } = playbackLoader({ audioSampleRate: null })
  const manifest = decodeURIComponent((await getSource('video000001')).manifestSrc)
  assert.match(manifest, /<AdaptationSet[^>]*contentType="audio"/)
  assert.doesNotMatch(manifest, /NaN/)
})

test('keeps the stream URLs of other servers in DASH manifests as yt-dlp returned them', async () => {
  // The main process adds the streams' headers, such as Bilibili's Referer, to requests for these exact URLs
  const { getSource } = playbackLoader({ formatQuery: 'expire=4102444800&uparams=e,os' })
  const manifest = decodeURIComponent((await getSource('video000001')).manifestSrc)
  assert.match(manifest, /<BaseURL>https:\/\/media\.test\/video000001\/134\?expire=4102444800&amp;uparams=e,os<\/BaseURL>/)
  assert.doesNotMatch(manifest, /cpn=/)
})

test('keeps usable formats cacheable when another format is rejected without a timeout', async () => {
  const { getSource, extractions, saved } = playbackLoader({ probeError: new Error('403 Forbidden') })
  const source = await getSource('video000001')

  assert.equal(source.incomplete, false)
  assert.equal(isYtDlpPlaybackSourceCacheable(source), true)
  assert.equal(saved.length, 1)
  assert.deepEqual(extractions, ['video000001'])
})

test('recovers timed-out formats after the bulk playlist preload before reporting completion', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { getSource, extractions, saved } = playbackLoader({ timeoutAttempts: 2 })
  const progressUpdates = []
  const result = await settleRunningTimers(t, preloadYtDlpPlaybackSources(['video000001', 'video000002'], {
    concurrency: 1,
    loadSource: getSource,
    onProgress: progress => progressUpdates.push(progress),
  }))

  assert.deepEqual(result, { requested: 2, preloaded: 2, failed: 0 })
  assert.deepEqual(extractions, ['video000001', 'video000001', 'video000002', 'video000001'])
  const recovered = saved.find(entry => entry.videoId === 'video000001').source
  assert.match(decodeURIComponent(recovered.manifestSrc), /height="1080"/)
  assert.equal(recovered.incomplete, false)
  assert.ok(progressUpdates.slice(0, -1).every(progress => progress.completed < 2))
  assert.equal(progressUpdates.at(-1).completed, 2)
})

test('reports persistent format timeouts as a preload failure after bounded retries', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { getSource, extractions, saved } = playbackLoader()
  const result = await settleRunningTimers(t, preloadYtDlpPlaybackSources(['video000001'], { loadSource: getSource }))

  assert.deepEqual(result, { requested: 1, preloaded: 0, failed: 1 })
  assert.equal(extractions.length, 6)
  assert.equal(saved.length, 0)
})

test('keeps a working panoramic HLS source when an unrelated adaptive format probe times out', async () => {
  const { getSource, hlsProbes } = playbackLoader({ panorama: true })
  const source = await getSource('video000001')

  assert.equal(source.vrProjection, 'EQUIRECTANGULAR')
  assert.equal(source.manifestSrc, 'https://media.test/panorama.m3u8?expire=4102444800')
  assert.equal(source.incomplete, false)
  assert.equal(hlsProbes.length, 1)
})

test('preserves a panoramic fallback when legacy format probes keep timing out', async () => {
  const { getSource, saved, hlsProbes } = playbackLoader({ panorama: true, timeoutFormatId: '18' })
  const source = await getSource('video000001')

  assert.equal(source.vrProjection, 'EQUIRECTANGULAR')
  assert.equal(source.manifestSrc, 'https://media.test/panorama.m3u8?expire=4102444800')
  assert.equal(source.incomplete, true)
  assert.equal(saved.length, 0)
  assert.equal(hlsProbes.length, 2)
})

test('returns a recovered complete DASH source when panoramic HLS remains unavailable', async () => {
  const { getSource, extractions, hlsProbes } = playbackLoader({
    panorama: true,
    timeoutAttempts: 1,
    hlsProbeResult: () => false,
  })
  const source = await getSource('video000001')

  assert.equal(source.incomplete, false)
  assert.equal(source.vrProjection, 'MESH')
  assert.match(decodeURIComponent(source.manifestSrc), /height="1080"/)
  assert.equal(extractions.length, 2)
  assert.equal(hlsProbes.length, 2)
})

test('prefers an incomplete panorama to a later complete flat DASH fallback', async () => {
  const { getSource, extractions, hlsProbes } = playbackLoader({
    panorama: true,
    timeoutFormatId: '18',
    timeoutAttempts: 1,
    hlsProbeResult: attempt => attempt === 1,
  })
  const source = await getSource('video000001')

  assert.equal(source.incomplete, true)
  assert.equal(source.vrProjection, 'EQUIRECTANGULAR')
  assert.equal(source.manifestSrc, 'https://media.test/panorama.m3u8?expire=4102444800')
  assert.equal(extractions.length, 2)
  assert.equal(hlsProbes.length, 2)
})

test('keeps complete DASH when extraction becomes incomplete after attempt 1', async () => {
  const { getSource, extractions, hlsProbes } = playbackLoader({
    panorama: true,
    timeoutAttempts: 0,
    incompleteAfterAttempt: 1,
    hlsProbeResult: () => false,
  })
  const source = await getSource('video000001')

  assert.equal(source.incomplete, false)
  assert.equal(source.vrProjection, 'MESH')
  assert.match(decodeURIComponent(source.manifestSrc), /height="1080"/)
  assert.equal(extractions.length, 2)
  assert.equal(hlsProbes.length, 2)
})

test('waits for delayed legacy probes before caching an adaptive source', async () => {
  let releaseProbe
  const legacyProbeGate = new Promise(resolve => { releaseProbe = resolve })
  const { getSource, saved, extractions } = playbackLoader({ legacyProbeGate, timeoutFormatId: '18', timeoutAttempts: 1 })
  let settled = false
  const pendingSource = getSource('video000001').finally(() => { settled = true })

  await new Promise(resolve => setImmediate(resolve))
  assert.equal(settled, false)
  assert.equal(saved.length, 0)
  releaseProbe()
  const source = await pendingSource

  assert.equal(source.incomplete, false)
  assert.equal(saved.length, 1)
  assert.equal(extractions.length, 2)
})

test('plays ongoing streams from their sq segments and falls back to HLS', async () => {
  const { getLiveHeadSegment, toLiveDashManifest } = await import('../../src/renderer/helpers/player/liveManifest.js')
  const load = (headResponse) => {
    const liveFromStartCalls = []
    const dependencies = {
      process: { env: {} },
      ytDlp: {
        ytDlpPlaybackCacheGet: async () => null,
        ytDlpGetPlaybackInfo: async (videoId, _auth, _subtitles, liveFromStart = false) => {
          liveFromStartCalls.push(liveFromStart)
          return {
            isLive: true,
            liveStatus: 'is_live',
            duration: null,
            storyboardVtt: null,
            version: 'test',
            // --live-from-start replaces the HLS formats with segmented ones
            hlsManifestUrl: liveFromStart ? null : 'https://manifest.test/live.m3u8',
            formats: liveFromStart
              ? [
                  { formatId: '315', ext: 'webm', vcodec: 'vp9', acodec: 'none', width: 3840, height: 2160 },
                  { formatId: '140', ext: 'm4a', vcodec: 'none', acodec: 'mp4a.40.2', width: null, height: null }
                ].map(format => ({
                  ...format,
                  protocol: 'http_dash_segments_generator',
                  targetDuration: 5,
                  fps: 60,
                  bitrate: 100_000,
                  audioSampleRate: 44_100,
                  audioChannels: 2,
                  language: null,
                  formatNote: null,
                  dynamicRange: 'SDR',
                  url: `https://rr1---sn-test.googlevideo.com/videoplayback?itag=${format.formatId}&live=1&expire=4102444800`
                }))
              : []
          }
        },
      },
      fetchGoogleVideo: async (_url, init) => {
        assert.equal(init.method, 'HEAD')
        return headResponse
      },
      console: { error() {}, warn() {} },
      FormatUtils,
      Misc,
      MANIFEST_TYPE_DASH: 'application/dash+xml',
      MANIFEST_TYPE_HLS: 'application/x-mpegurl',
      getEarliestYtDlpFormatExpiry,
      YtDlpPlaybackSourceCache,
      waitForYtDlpFormatAvailability,
      getLiveHeadSegment,
      toLiveDashManifest,
      hasLimitedLiveDvrWindow: () => false,
      probeYtDlpHlsManifest: async () => true,
      probeVrHlsManifest: async () => 'panorama',
    }
    const getSource = compileFunction(`${code}\nreturn getYtDlpPlaybackSource`, Object.keys(dependencies))(...Object.values(dependencies))
    return { getSource, liveFromStartCalls }
  }

  const dash = load({ ok: true, headers: new Headers({ 'X-Head-Seqnum': '4100807', 'X-Head-Time-Millis': '20503031733' }) })
  const dashSource = await dash.getSource('live0000001')
  assert.equal(dashSource.manifestMimeType, 'application/dash+xml')
  assert.equal(dashSource.isLive, true)
  const manifest = decodeURIComponent(dashSource.manifestSrc)
  assert.match(manifest, /type="dynamic"/)
  assert.match(manifest, /height="2160"/)
  assert.deepEqual(dash.liveFromStartCalls, [true])

  // Without the head segment, the same attempt is repeated for yt-dlp's HLS formats
  const hls = load({ ok: false, headers: new Headers() })
  const hlsSource = await hls.getSource('live0000002')
  assert.equal(hlsSource.manifestSrc, 'https://manifest.test/live.m3u8')
  assert.deepEqual(hls.liveFromStartCalls, [true, false])
})

test('plays direct radio streams named after their URL as live, and podcast files as recordings', async () => {
  const { mapPlaybackFormat } = await import('../../src/ytDlpMetadata.js')
  const load = (headers) => {
    const dependencies = {
      process: { env: {} },
      ytDlp: {
        // yt-dlp's generic extractor, for a direct link to `stream.audio` served as audio/mpeg
        ytDlpGetPlaybackInfo: async url => ({
          isLive: false,
          liveStatus: null,
          duration: null,
          storyboardVtt: null,
          hlsManifestUrl: null,
          formats: [{ format_id: 'mpeg', url, protocol: 'https', ext: 'audio', vcodec: 'none', acodec: null }].map(mapPlaybackFormat),
        }),
      },
      fetchGoogleVideo: async () => ({ ok: true, status: 200, headers: new Headers(headers), body: { cancel: async () => {} } }),
      parseTwitchChannelLogin: () => null,
      parseTwitchVodId: () => null,
      console: { error() {}, warn() {} },
      MANIFEST_TYPE_DASH: 'application/dash+xml',
      MANIFEST_TYPE_HLS: 'application/x-mpegurl',
      getCompatibleAdaptiveFormats,
      waitForYtDlpFormatAvailability,
      probeYtDlpHlsManifest: async () => false,
      YtDlpPlaybackSourceCache,
    }
    return compileFunction(`${code}\nreturn getExternalYtDlpPlaybackSource`, Object.keys(dependencies))(...Object.values(dependencies))
  }

  for (const headers of [{ 'content-length': '2147483647' }, { 'icy-name': 'Station' }]) {
    const { source } = await load(headers)('https://radio.test/stream.audio')
    assert.equal(source.isLive, true, JSON.stringify(headers))
    assert.equal(source.audioOnly, true)
    assert.equal(source.legacyFormats[0].mimeType, 'audio/mpeg')
  }
  // Recordings, including ones sent in chunks without a length
  for (const headers of [{ 'content-length': '41000000' }, {}]) {
    const { source } = await load(headers)('https://podcast.test/episode.audio')
    assert.equal(source.isLive, false, JSON.stringify(headers))
  }
})
