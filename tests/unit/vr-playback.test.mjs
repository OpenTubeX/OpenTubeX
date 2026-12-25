import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { compileFunction } from 'node:vm'
import { captureLoad } from '../helpers/watch-capture-load.mjs'
import { loadVideoInfoLoadMethods } from '../helpers/watch-video-info-load.mjs'
import { applySource, snapshotSource } from '../../src/renderer/helpers/player/playbackSource.js'
import { watchSource as watchCode } from '../helpers/watch-source.mjs'

const code = await readFile(new URL('../../src/renderer/helpers/player/ytDlpPlayback.js', import.meta.url), 'utf8')
const loaderCode = code.slice(code.indexOf('async function loadYtDlpPlaybackSource('))

function loader({ mesh = true, flatVideo = false, flatHls = false, cached = null, panorama = true, incomplete = false, unavailable = false, combinedOnly = false, probePlayable = true, cacheExpiresDuringExtraction = false, firstManifest = null } = {}) {
  const attempts = []
  const probed = []
  const preferHls = []
  const adaptiveUrls = []
  const info = {
    isLive: false,
    liveStatus: 'not_live',
    duration: 47,
    storyboardVtt: null,
    incomplete,
    formats: combinedOnly
      ? [
          { protocol: 'https', url: 'https://media.test/combined', vcodec: 'avc1', acodec: 'mp4a', formatNote: '360s, mesh' }
        ]
      : [
          { protocol: 'https', url: 'https://media.test/video', vcodec: 'avc1', acodec: 'none', formatNote: mesh ? '1080s60, mesh' : '1080p60' },
          ...(flatVideo ? [{ protocol: 'https', url: 'https://media.test/flat', vcodec: 'avc1', acodec: 'none', formatNote: '720p' }] : []),
          { protocol: 'https', url: 'https://media.test/audio', vcodec: 'none', acodec: 'mp4a' }
        ]
  }
  const dependencies = {
    effectivePlaybackSourceCacheKey: () => 'key',
    playbackSourceCache: { get: () => cacheExpiresDuringExtraction && attempts.length > 0 ? null : cached, set: () => true },
    ytDlp: {
      ytDlpPlaybackCacheGet: async () => null,
      ytDlpGetPlaybackInfo: async (_id, _authentication, _subtitles, _liveFromStart, preferHlsFlag) => {
        // Only the retry finds the panoramic HLS rendition
        const retry = attempts.length > 0
        attempts.push(attempts.length)
        preferHls.push(preferHlsFlag)
        if (unavailable) return { error: 'extraction failed' }
        return { ...info, hlsManifestUrl: retry ? panorama ? 'https://media.test/panorama.m3u8' : null : firstManifest }
      }
    },
    isVideoFormat: format => format.vcodec !== 'none',
    isMeshFormat: format => format.vcodec !== 'none' && /\bmesh\b/.test(format.formatNote ?? ''),
    isAudioFormat: format => format.acodec !== 'none',
    convertLegacyFormats: async formats => formats.map(format => ({ url: format.url })),
    convertAdaptiveFormats: async formats => {
      adaptiveUrls.push(...formats.map(format => format.url))
      return formats.map(format => ({ has_video: format.vcodec !== 'none', has_audio: format.acodec !== 'none' }))
    },
    getCompatibleAdaptiveFormats: formats => formats,
    FormatUtils: { toDash: async () => '<MPD/>' },
    getEarliestYtDlpFormatExpiry: () => new Date(Date.now() + 3600_000),
    cacheYtDlpPlaybackSource: async () => {},
    probeYtDlpHlsManifest: async () => probePlayable,
    probeVrHlsManifest: async url => {
      probed.push(url)
      return probePlayable ? flatHls ? 'flat' : 'panorama' : null
    },
    MANIFEST_TYPE_DASH: 'application/dash+xml',
    MANIFEST_TYPE_HLS: 'application/x-mpegurl',
    console,
  }
  const load = compileFunction(`${loaderCode}\nreturn loadYtDlpPlaybackSource`, Object.keys(dependencies))(...Object.values(dependencies))
  return { load: (preferVrHls, cachedOnly = false, vr180 = false) => load('vjBrN18wiuE', '', false, cachedOnly, true, preferVrHls, vr180), attempts, probed, preferHls, adaptiveUrls }
}

const localCode = await readFile(new URL('../../src/renderer/helpers/api/local.js', import.meta.url), 'utf8')
const localStart = localCode.indexOf('async function getLocalVrHlsManifest(')
const localEnd = localCode.indexOf('\n}\n', localStart) + 2

test('built-in panorama extraction uses an isolated VR client and deciphers its HLS URL', async () => {
  let requestedContext
  let requestedOptions
  const context = { client: { clientName: 'WEB', clientVersion: 'current', browserName: 'Chrome', visitorData: 'visitor' } }
  const session = { context, api_key: 'key', api_version: 'v1', player: { signature_timestamp: 123 } }
  const dependencies = {
    deepCopy: structuredClone,
    Session: class {
      constructor(context) {
        requestedContext = context
        this.actions = {
          execute: async (_endpoint, options) => {
            requestedOptions = options
            return { data: { streamingData: { hlsManifestUrl: 'https://media.test/panorama.m3u8' } } }
          }
        }
      }
    },
    decipherManifestUrl: async (url, player, token, isDash) => {
      assert.equal(player, session.player)
      assert.equal(token, 'token')
      assert.equal(isDash, false)
      return `${url}?deciphered=1`
    },
    console,
  }
  const getManifest = compileFunction(`${localCode.slice(localStart, localEnd)}\nreturn getLocalVrHlsManifest`, Object.keys(dependencies))(...Object.values(dependencies))
  assert.equal(await getManifest('vjBrN18wiuE', session, 'token'), 'https://media.test/panorama.m3u8?deciphered=1')
  assert.notEqual(requestedContext, context)
  assert.equal(context.client.browserName, 'Chrome')
  assert.equal(requestedContext.client.visitorData, 'visitor')
  assert.equal(requestedOptions.videoId, 'vjBrN18wiuE')
  assert.equal(requestedOptions.client, 'VISIONOS')
  assert.equal(requestedOptions.serviceIntegrityDimensions.poToken, 'token')
})

test('mesh playback retries yt-dlp when the first extraction omits panoramic HLS', async () => {
  const { load, attempts } = loader()
  const source = await load(true)
  assert.equal(source.vrProjection, 'EQUIRECTANGULAR')
  assert.equal(source.manifestSrc, 'https://media.test/panorama.m3u8')
  assert.deepEqual(attempts, [0, 1])
})

test('yt-dlp detects mesh playback even when backend projection metadata is missing', async () => {
  const { load, preferHls } = loader()
  assert.equal((await load(false)).vrProjection, 'EQUIRECTANGULAR')
  // Signed-in retries request the HLS manifest that yt-dlp's defaults omit
  assert.deepEqual(preferHls, [false, true])
})

test('a cached flat source cannot suppress an explicitly requested panorama', async () => {
  const { load, attempts } = loader({ cached: { subtitlesIncluded: true, vrProjection: null } })
  assert.equal((await load(true)).vrProjection, 'EQUIRECTANGULAR')
  assert.deepEqual(attempts, [0, 1])
})

test('a cache-only panorama request ignores a cached flat source without extracting', async () => {
  const { load, attempts } = loader({ cached: { subtitlesIncluded: true, vrProjection: null } })
  assert.equal(await load(true, true), null)
  assert.deepEqual(attempts, [])
})

test('VR180 videos play the flat formats instead of the panorama or the side-by-side mesh streams', async () => {
  const { load, attempts, adaptiveUrls } = loader({ flatVideo: true })
  const source = await load(true, false, true)
  assert.equal(source.manifestMimeType, 'application/dash+xml')
  assert.equal(source.vrProjection, null)
  assert.deepEqual(adaptiveUrls, ['https://media.test/flat', 'https://media.test/audio'])
  assert.deepEqual(attempts, [0])
})

test('yt-dlp plays the flat HLS view of a mesh video that the backend could not identify as VR180', async () => {
  const { load, attempts } = loader({ flatHls: true })
  const source = await load(true)
  assert.equal(source.manifestSrc, 'https://media.test/panorama.m3u8')
  assert.equal(source.vrProjection, null)
  assert.deepEqual(attempts, [0, 1])
})

test('a cached flat HLS view of a VR180 video satisfies a panorama request', async () => {
  const cached = { subtitlesIncluded: true, vrProjection: null, manifestMimeType: 'application/x-mpegurl' }
  const { load, attempts } = loader({ cached })
  assert.equal(await load(true), cached)
  assert.deepEqual(attempts, [])
})

test('ordinary videos keep the first playable DASH source', async () => {
  const { load, attempts } = loader({ mesh: false })
  const source = await load(false)
  assert.equal(source.manifestMimeType, 'application/dash+xml')
  assert.equal(source.vrProjection, null)
  assert.deepEqual(attempts, [0])
})

const { resolveVrProjection } = loadVideoInfoLoadMethods()
const LOCAL_VR_START = '            vrHlsManifestUrl = await this.resolveVrProjection({'
const INVIDIOUS_VR_START = '              const vrHlsManifestUrl = await this.resolveVrProjection({'
const VR_END = 'if (vrHlsManifestUrl === undefined) return'
/** The VR projection detection of a loader, which sets `vrHlsManifestUrl` */
function vrSelection(start) {
  const startIndex = watchCode.indexOf(start)
  return watchCode.slice(startIndex, watchCode.indexOf(VR_END, startIndex) + VR_END.length)
    .replace('const vrHlsManifestUrl =', 'vrHlsManifestUrl =')
}
const extractionStart = watchCode.indexOf('    extractYtDlpPlaybackSource: async function (')
const extractionEnd = watchCode.indexOf('\n    /**', watchCode.indexOf('    setYtDlpPlaybackSource: function ('))
/** Compiles yt-dlp's extraction, which fetches and sets the source, as a method of the view it is called on */
function compileExtraction (getYtDlpPlaybackSource) {
  const methods = compileFunction(`return ({${watchCode.slice(extractionStart, extractionEnd)}})`, ['getYtDlpPlaybackSource', 'MANIFEST_TYPE_HLS', 'applySource', 'snapshotSource'])(
    getYtDlpPlaybackSource, 'application/x-mpegurl', applySource, snapshotSource
  )
  return function (...args) {
    Object.assign(this, methods)
    return methods.extractYtDlpPlaybackSource.apply(this, args)
  }
}
test('a rejected supplied panorama retries the built-in VR client', async () => {
  const probed = []
  let lookups = 0
  const dependencies = {
    result: { streaming_data: { hls_manifest_url: 'https://media.test/stale.m3u8' } },
    videoInfo: { getVrHlsManifest: async () => { lookups++; return 'https://media.test/fresh.m3u8' } },
    probeHlsManifest: async url => { probed.push(url); return url.endsWith('/fresh.m3u8') },
  }
  const select = compileFunction(`return async function () {
    let vrHlsManifestUrl = null
    const loadGeneration = 1
    const videoId = 'vjBrN18wiuE'
    ${vrSelection(LOCAL_VR_START)}
    return vrHlsManifestUrl
  }`, Object.keys(dependencies))(...Object.values(dependencies))
  const watch = {
    vrProjection: 'MESH',
    playbackEngineSwitchGeneration: 1,
    captureLoad,
    resolveVrProjection,
    isCurrentVideoLoad: () => true,
    isYtDlpPlaybackRequested: () => false,
    updateTitle: () => {},
  }
  assert.equal(await select.call(watch), 'https://media.test/fresh.m3u8')
  assert.equal(watch.vrProjection, 'EQUIRECTANGULAR')
  assert.equal(lookups, 1)
  assert.deepEqual(probed, ['https://media.test/stale.m3u8', 'https://media.test/fresh.m3u8'])
})

test('built-in VR180 playback keeps the mesh streams instead of the flat panoramic HLS', async () => {
  const start = watchCode.indexOf("            if (this.vrProjection === 'MESH' && videoInfo.isVr180) {")
  const end = watchCode.indexOf(VR_END, start) + VR_END.length
  let probes = 0
  const dependencies = {
    result: { streaming_data: { hls_manifest_url: 'https://media.test/flat.m3u8' } },
    videoInfo: { isVr180: true, getVrHlsManifest: async () => 'https://media.test/flat.m3u8' },
    probeHlsManifest: async () => { probes++; return true },
  }
  const select = compileFunction(`return async function () {
    let vrHlsManifestUrl = null
    const loadGeneration = 1
    const videoId = 'vjBrN18wiuE'
    ${watchCode.slice(start, end)}
    return vrHlsManifestUrl
  }`, Object.keys(dependencies))(...Object.values(dependencies))
  const watch = {
    vrProjection: 'MESH',
    playbackEngineSwitchGeneration: 1,
    captureLoad,
    resolveVrProjection,
    isCurrentVideoLoad: () => true,
    isYtDlpPlaybackRequested: () => false,
    updateTitle: () => {},
  }
  assert.equal(await select.call(watch), null)
  assert.equal(watch.vrProjection, 'VR180')
  assert.equal(probes, 0)
})

test('yt-dlp replaces built-in VR180 playback with its flat view', async () => {
  const { load } = loader({ flatVideo: true })
  const extract = compileExtraction(
    (_id, _key, _authentication, _cachedOnly, _subtitles, preferVrHls, vr180) => load(preferVrHls, false, vr180)
  )
  const watch = {
    vrProjection: 'VR180',
    manifestMimeType: 'application/dash+xml',
    builtInPlaybackSource: null,
    activePlaybackEngine: 'built-in',
    playbackEngineSwitchGeneration: 1,
    playbackEngineFallbackTarget: null,
    captions: [],
    videoStoryboardSrc: '',
    hasResolvedVideoTitle: true,
    captureLoad,
    isCurrentVideoLoad: () => true,
    alignActiveFormatWithAvailableSources: () => {},
  }
  assert.equal(await extract.call(watch, watch.captureLoad({ videoId: 'vjBrN18wiuE' })), true)
  assert.equal(watch.manifestMimeType, 'application/dash+xml')
  assert.equal(watch.vrProjection, null)
  assert.equal(watch.builtInPlaybackSource.vrProjection, 'VR180')
})

test('yt-dlp replaces an unidentified mesh video with the flat HLS view it found', async () => {
  const { load } = loader({ flatHls: true })
  const extract = compileExtraction(
    (_id, _key, _authentication, _cachedOnly, _subtitles, preferVrHls, vr180) => load(preferVrHls, false, vr180)
  )
  const watch = {
    vrProjection: 'MESH',
    manifestMimeType: 'application/dash+xml',
    builtInPlaybackSource: null,
    activePlaybackEngine: 'built-in',
    playbackEngineSwitchGeneration: 1,
    playbackEngineFallbackTarget: null,
    captions: [],
    videoStoryboardSrc: '',
    hasResolvedVideoTitle: true,
    captureLoad,
    isCurrentVideoLoad: () => true,
    alignActiveFormatWithAvailableSources: () => {},
  }
  assert.equal(await extract.call(watch, watch.captureLoad({ videoId: 'vjBrN18wiuE' })), true)
  assert.equal(watch.manifestMimeType, 'application/x-mpegurl')
  assert.equal(watch.vrProjection, null)
})

test('failed extraction keeps a cached flat HLS view unmarked', async () => {
  const cached = { subtitlesIncluded: false, vrProjection: null, manifestMimeType: 'application/x-mpegurl' }
  const { load } = loader({ unavailable: true, cached })
  assert.equal(await load(true), cached)
})

test('Invidious VR180 playback keeps the mesh streams instead of the flat panoramic HLS', async () => {
  const select = compileFunction(`return async function () {
    let vrHlsManifestUrl = null
    const loadGeneration = 1
    const videoId = 'vjBrN18wiuE'
    ${vrSelection(INVIDIOUS_VR_START)}
    return vrHlsManifestUrl
  }`, ['result', 'probeVrHlsManifest', 'isYattee'])({ hlsUrl: 'https://media.test/flat.m3u8' }, async () => 'flat', false)
  const watch = {
    vrProjection: 'MESH',
    playbackEngineSwitchGeneration: 1,
    proxyVideos: false,
    currentInvidiousInstanceUrl: 'https://invidious.test',
    captureLoad,
    resolveVrProjection,
    isCurrentVideoLoad: () => true,
    isYtDlpPlaybackRequested: () => false,
  }
  assert.equal(await select.call(watch), null)
  assert.equal(watch.vrProjection, 'VR180')
})

for (const savedPanorama of [false, true]) {
  test(`switching a ${savedPanorama ? 'saved' : 'current'} built-in panorama to yt-dlp ignores cached flat streams`, async () => {
    const { load, attempts } = loader({
      cached: {
        subtitlesIncluded: true,
        vrProjection: null,
        captions: [],
        captionTranslations: [],
        manifestSrc: 'data:application/dash+xml,<MPD/>',
        legacyFormats: [],
        expiryDate: null,
      }
    })
    const extract = compileExtraction(
      (_id, _key, _authentication, _cachedOnly, _subtitles, preferVrHls) => load(preferVrHls)
    )
    const watch = {
      vrProjection: savedPanorama ? null : 'EQUIRECTANGULAR',
      manifestMimeType: 'application/x-mpegurl',
      builtInPlaybackSource: savedPanorama ? { vrProjection: 'EQUIRECTANGULAR', manifestMimeType: 'application/x-mpegurl' } : null,
      activePlaybackEngine: savedPanorama ? 'yt-dlp' : 'built-in',
      playbackEngineSwitchGeneration: 1,
      playbackEngineFallbackTarget: null,
      captions: [],
      videoStoryboardSrc: '',
      hasResolvedVideoTitle: true,
      captureLoad,
      isCurrentVideoLoad: () => true,
      alignActiveFormatWithAvailableSources: () => {},
    }
    assert.equal(await extract.call(watch, watch.captureLoad({ videoId: 'vjBrN18wiuE' })), true)
    assert.equal(watch.manifestSrc, 'https://media.test/panorama.m3u8')
    assert.equal(watch.vrProjection, 'EQUIRECTANGULAR')
    assert.deepEqual(attempts, [0, 1])
  })
}

for (const savedPanorama of [false, true]) {
  test(`yt-dlp preserves ${savedPanorama ? 'saved' : 'current'} native equirectangular DASH without probing its HLS manifest`, async () => {
    const { load, attempts, probed } = loader({ mesh: false, probePlayable: false, firstManifest: 'https://media.test/flat.m3u8' })
    const extract = compileExtraction(
      (_id, _key, _authentication, _cachedOnly, _subtitles, preferVrHls) => load(preferVrHls)
    )
    const watch = {
      vrProjection: 'EQUIRECTANGULAR',
      manifestMimeType: 'application/dash+xml',
      builtInPlaybackSource: savedPanorama ? { vrProjection: 'EQUIRECTANGULAR', manifestMimeType: 'application/dash+xml' } : null,
      activePlaybackEngine: savedPanorama ? 'yt-dlp' : 'built-in',
      playbackEngineSwitchGeneration: 1,
      playbackEngineFallbackTarget: null,
      captions: [],
      videoStoryboardSrc: '',
      hasResolvedVideoTitle: true,
      captureLoad,
      isCurrentVideoLoad: () => true,
      alignActiveFormatWithAvailableSources: () => {},
    }
    assert.equal(await extract.call(watch, watch.captureLoad({ videoId: 'vjBrN18wiuE' })), true)
    assert.equal(watch.manifestMimeType, 'application/dash+xml')
    assert.equal(watch.vrProjection, 'EQUIRECTANGULAR')
    assert.deepEqual(attempts, [0])
    assert.deepEqual(probed, [])
  })
}

test('an unavailable panorama returns mesh projection for the flat fallback', async () => {
  const { load, attempts } = loader({ panorama: false })
  assert.equal((await load(true)).vrProjection, 'MESH')
  assert.deepEqual(attempts, [0, 1])
})

test('an incomplete flat fallback retains mesh projection', async () => {
  const { load } = loader({ panorama: false, incomplete: true })
  assert.equal((await load(true)).vrProjection, 'MESH')
})

test('combined-only mesh streams remain playable when panoramic HLS is missing', async () => {
  const { load, attempts } = loader({ combinedOnly: true, panorama: false, probePlayable: false })
  const source = await load(true)
  assert.equal(source.manifestSrc, null)
  assert.equal(source.vrProjection, 'MESH')
  assert.deepEqual(source.legacyFormats, [{ url: 'https://media.test/combined' }])
  assert.deepEqual(attempts, [0, 1])
})

test('a combined-only mesh stream still retries and prefers a recovered panorama', async () => {
  const { load, attempts } = loader({ combinedOnly: true })
  const source = await load(true)
  assert.equal(source.vrProjection, 'EQUIRECTANGULAR')
  assert.equal(source.manifestSrc, 'https://media.test/panorama.m3u8')
  assert.deepEqual(attempts, [0, 1])
})

test('failed panorama extraction uses a cached flat source only as the final fallback', async () => {
  const cached = {
    subtitlesIncluded: true,
    vrProjection: null,
    manifestSrc: 'data:application/dash+xml,<MPD/>',
    legacyFormats: [{ url: 'https://media.test/combined' }],
  }
  const { load, attempts } = loader({ unavailable: true, cached })
  const source = await load(true)
  assert.deepEqual(attempts, [0, 1])
  assert.deepEqual(source, { ...cached, vrProjection: 'MESH' })
  assert.equal(cached.vrProjection, null)
})

test('failed panorama extraction does not reuse a flat cache that expires during retries', async () => {
  const { load } = loader({ unavailable: true, cacheExpiresDuringExtraction: true, cached: { subtitlesIncluded: true, vrProjection: null } })
  await assert.rejects(load(true), /extraction failed/)
})

for (const backend of ['Local', 'Invidious']) {
  for (const playable of [true, false]) {
    test(`a late ${backend} panorama probe (${playable}) cannot change a newer video`, async () => {
      let resolveProbe
      const probe = new Promise(resolve => { resolveProbe = resolve })
      const dependencies = {
        result: { streaming_data: { hls_manifest_url: 'https://media.test/panorama.m3u8' }, hlsUrl: 'https://media.test/panorama.m3u8' },
        probeHlsManifest: () => probe,
        probeVrHlsManifest: () => probe.then(playable => playable ? 'panorama' : null),
        isYattee: false,
      }
      const select = compileFunction(`return async function () {
        let vrHlsManifestUrl = null
        const loadGeneration = 1
        const videoId = 'vjBrN18wiuE'
        ${vrSelection(backend === 'Local' ? LOCAL_VR_START : INVIDIOUS_VR_START)}
        this.completed = true
      }`, Object.keys(dependencies))(...Object.values(dependencies))
      let current = true
      const watch = {
        vrProjection: 'MESH',
        playbackEngineSwitchGeneration: 1,
        proxyVideos: false,
        captureLoad,
        resolveVrProjection,
        isCurrentVideoLoad: () => current,
        isYtDlpPlaybackRequested: () => false,
        updateTitle: () => {},
      }
      const pending = select.call(watch)
      current = false
      watch.vrProjection = null
      resolveProbe(playable)
      await pending
      assert.equal(watch.vrProjection, null)
      assert.equal(watch.completed, undefined)
    })
  }
}
