import assert from 'node:assert/strict'
import test from 'node:test'
import { applySource, snapshotSource } from '../../src/renderer/helpers/player/playbackSource.js'
import { loadModule } from '../helpers/load-module.mjs'
import { loadInvidiousVideo } from '../helpers/watch-invidious-load.mjs'
import { loadLocalVideo } from '../helpers/watch-local-load.mjs'
import { loadWatch } from '../helpers/watch.mjs'

async function loader({ mesh = true, flatVideo = false, flatHls = false, cached = null, panorama = true, incomplete = false, unavailable = false, combinedOnly = false, probePlayable = true, cacheExpiresDuringExtraction = false, firstManifest = null } = {}) {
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
  const { loadYtDlpPlaybackSource: load } = await loadModule('src/renderer/helpers/player/ytDlpPlayback.js', {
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
    convertLegacyFormats: async formats => formats.map(format => ({ url: format.url })),
    convertAdaptiveFormats: async formats => {
      adaptiveUrls.push(...formats.map(format => format.url))
      return formats.map(format => ({ has_video: format.vcodec !== 'none', has_audio: format.acodec !== 'none' }))
    },
    getCompatibleAdaptiveFormats: formats => formats,
    createDashManifest: async () => '<MPD/>',
    getEarliestYtDlpFormatExpiry: () => new Date(Date.now() + 3600_000),
    probeYtDlpHlsManifest: async () => probePlayable,
    probeVrHlsManifest: async url => {
      probed.push(url)
      return probePlayable ? flatHls ? 'flat' : 'panorama' : null
    },
    MANIFEST_TYPE_DASH: 'application/dash+xml',
    MANIFEST_TYPE_HLS: 'application/x-mpegurl',
  }, { shallow: true })
  return { load: (preferVrHls, cachedOnly = false, vr180 = false) => load('vjBrN18wiuE', '', false, cachedOnly, true, preferVrHls, vr180), attempts, probed, preferHls, adaptiveUrls }
}

test('built-in panorama extraction uses an isolated VR client and deciphers its HLS URL', async () => {
  let requestedContext
  let requestedOptions
  const context = { client: { clientName: 'WEB', clientVersion: 'current', browserName: 'Chrome', visitorData: 'visitor' } }
  const session = { context, api_key: 'key', api_version: 'v1', player: { signature_timestamp: 123 } }
  const { getLocalVrHlsManifest: getManifest } = await loadModule('src/renderer/helpers/api/local.js', {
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
  }, { shallow: true })
  assert.equal(await getManifest('vjBrN18wiuE', session, 'token'), 'https://media.test/panorama.m3u8?deciphered=1')
  assert.notEqual(requestedContext, context)
  assert.equal(context.client.browserName, 'Chrome')
  assert.equal(requestedContext.client.visitorData, 'visitor')
  assert.equal(requestedOptions.videoId, 'vjBrN18wiuE')
  assert.equal(requestedOptions.client, 'VISIONOS')
  assert.equal(requestedOptions.serviceIntegrityDimensions.poToken, 'token')
})

test('mesh playback retries yt-dlp when the first extraction omits panoramic HLS', async () => {
  const { load, attempts } = await loader()
  const source = await load(true)
  assert.equal(source.vrProjection, 'EQUIRECTANGULAR')
  assert.equal(source.manifestSrc, 'https://media.test/panorama.m3u8')
  assert.deepEqual(attempts, [0, 1])
})

test('yt-dlp detects mesh playback even when backend projection metadata is missing', async () => {
  const { load, preferHls } = await loader()
  assert.equal((await load(false)).vrProjection, 'EQUIRECTANGULAR')
  // Signed-in retries request the HLS manifest that yt-dlp's defaults omit
  assert.deepEqual(preferHls, [false, true])
})

test('a cached flat source cannot suppress an explicitly requested panorama', async () => {
  const { load, attempts } = await loader({ cached: { subtitlesIncluded: true, vrProjection: null } })
  assert.equal((await load(true)).vrProjection, 'EQUIRECTANGULAR')
  assert.deepEqual(attempts, [0, 1])
})

test('a cache-only panorama request ignores a cached flat source without extracting', async () => {
  const { load, attempts } = await loader({ cached: { subtitlesIncluded: true, vrProjection: null } })
  assert.equal(await load(true, true), null)
  assert.deepEqual(attempts, [])
})

test('VR180 videos play the flat formats instead of the panorama or the side-by-side mesh streams', async () => {
  const { load, attempts, adaptiveUrls } = await loader({ flatVideo: true })
  const source = await load(true, false, true)
  assert.equal(source.manifestMimeType, 'application/dash+xml')
  assert.equal(source.vrProjection, null)
  assert.deepEqual(adaptiveUrls, ['https://media.test/flat', 'https://media.test/audio'])
  assert.deepEqual(attempts, [0])
})

test('yt-dlp plays the flat HLS view of a mesh video that the backend could not identify as VR180', async () => {
  const { load, attempts } = await loader({ flatHls: true })
  const source = await load(true)
  assert.equal(source.manifestSrc, 'https://media.test/panorama.m3u8')
  assert.equal(source.vrProjection, null)
  assert.deepEqual(attempts, [0, 1])
})

test('a cached flat HLS view of a VR180 video satisfies a panorama request', async () => {
  const cached = { subtitlesIncluded: true, vrProjection: null, manifestMimeType: 'application/x-mpegurl' }
  const { load, attempts } = await loader({ cached })
  assert.equal(await load(true), cached)
  assert.deepEqual(attempts, [])
})

test('ordinary videos keep the first playable DASH source', async () => {
  const { load, attempts } = await loader({ mesh: false })
  const source = await load(false)
  assert.equal(source.manifestMimeType, 'application/dash+xml')
  assert.equal(source.vrProjection, null)
  assert.deepEqual(attempts, [0])
})

const mesh = { adaptive_formats: [{ url: 'https://media.test/video', has_video: true, projection_type: 'MESH' }], formats: [] }

/** Loads a mesh video with the local API. `options` are those of `loadLocalVideo`. */
async function loadLocalMeshVideo (hlsManifestUrl, { watch: view = {}, ...options }) {
  const { methods } = await loadWatch()
  const { watch, errors } = await loadLocalVideo({
    playability_status: { status: 'OK' },
    basic_info: { title: 'Video', duration: 42 },
    page: [],
    streaming_data: { ...mesh, hls_manifest_url: hlsManifestUrl },
  }, { ...options, watch: Object.assign(view, { ...methods, isYtDlpPlaybackRequested: () => false, playbackEngineSwitchGeneration: 1 }) })
  assert.deepEqual(errors, [])
  return watch
}

/** Loads a mesh video with Invidious. */
function loadInvidiousMeshVideo (probeVrHlsManifest, view = {}) {
  return loadInvidiousVideo({
    adaptiveFormats: [{ url: 'https://media.test/video?expire=1', projectionType: 'MESH' }],
    hlsUrl: 'https://media.test/hls.m3u8',
  }, Object.assign(view, {
    isCurrentVideoLoad: () => true,
    isYtDlpPlaybackRequested: () => false,
    playbackEngineSwitchGeneration: 1,
    createInvidiousDashManifest: async () => 'mesh streams',
    ...view,
  }), { probeVrHlsManifest })
}

/** A Watch view whose yt-dlp extraction uses `load` of a `loader()`. */
async function createYtDlpWatch (load, view) {
  const { methods } = await loadWatch({
    getYtDlpPlaybackSource: (_id, _key, _authentication, _cachedOnly, _subtitles, preferVrHls, vr180) => load(preferVrHls, false, vr180),
    MANIFEST_TYPE_HLS: 'application/x-mpegurl',
    applySource,
    snapshotSource,
  })
  return {
    ...methods,
    manifestMimeType: 'application/dash+xml',
    builtInPlaybackSource: null,
    activePlaybackEngine: 'built-in',
    playbackEngineSwitchGeneration: 1,
    playbackEngineFallbackTarget: null,
    captions: [],
    videoStoryboardSrc: '',
    hasResolvedVideoTitle: true,
    isCurrentVideoLoad: () => true,
    alignActiveFormatWithAvailableSources: () => {},
    ...view,
  }
}

test('a rejected supplied panorama retries the built-in VR client', async () => {
  const probed = []
  let lookups = 0
  const watch = await loadLocalMeshVideo('https://media.test/stale.m3u8', {
    videoInfo: { getVrHlsManifest: async () => { lookups++; return 'https://media.test/fresh.m3u8' } },
    probeHlsManifest: async url => { probed.push(url); return url.endsWith('/fresh.m3u8') },
  })
  assert.equal(watch.manifestSrc, 'https://media.test/fresh.m3u8')
  assert.equal(watch.vrProjection, 'EQUIRECTANGULAR')
  assert.equal(lookups, 1)
  assert.deepEqual(probed, ['https://media.test/stale.m3u8', 'https://media.test/fresh.m3u8'])
})

test('built-in VR180 playback keeps the mesh streams instead of the flat panoramic HLS', async () => {
  let probes = 0
  const watch = await loadLocalMeshVideo('https://media.test/flat.m3u8', {
    videoInfo: { isVr180: true, getVrHlsManifest: async () => 'https://media.test/flat.m3u8' },
    probeHlsManifest: async () => { probes++; return true },
  })
  assert.equal(watch.manifestSrc, 'manifest')
  assert.equal(watch.vrProjection, 'VR180')
  assert.equal(probes, 0)
})

test('yt-dlp replaces built-in VR180 playback with its flat view', async () => {
  const { load } = await loader({ flatVideo: true })
  const watch = await createYtDlpWatch(load, { vrProjection: 'VR180' })
  assert.equal(await watch.extractYtDlpPlaybackSource(watch.captureLoad({ videoId: 'vjBrN18wiuE' })), true)
  assert.equal(watch.manifestMimeType, 'application/dash+xml')
  assert.equal(watch.vrProjection, null)
  assert.equal(watch.builtInPlaybackSource.vrProjection, 'VR180')
})

test('yt-dlp replaces an unidentified mesh video with the flat HLS view it found', async () => {
  const { load } = await loader({ flatHls: true })
  const watch = await createYtDlpWatch(load, { vrProjection: 'MESH' })
  assert.equal(await watch.extractYtDlpPlaybackSource(watch.captureLoad({ videoId: 'vjBrN18wiuE' })), true)
  assert.equal(watch.manifestMimeType, 'application/x-mpegurl')
  assert.equal(watch.vrProjection, null)
})

test('failed extraction keeps a cached flat HLS view unmarked', async () => {
  const cached = { subtitlesIncluded: false, vrProjection: null, manifestMimeType: 'application/x-mpegurl' }
  const { load } = await loader({ unavailable: true, cached })
  assert.equal(await load(true), cached)
})

test('Invidious VR180 playback keeps the mesh streams instead of the flat panoramic HLS', async () => {
  const watch = await loadInvidiousMeshVideo(async () => 'flat')
  assert.equal(watch.manifestSrc, 'mesh streams')
  assert.equal(watch.vrProjection, 'VR180')
})

for (const savedPanorama of [false, true]) {
  test(`switching a ${savedPanorama ? 'saved' : 'current'} built-in panorama to yt-dlp ignores cached flat streams`, async () => {
    const { load, attempts } = await loader({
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
    const watch = await createYtDlpWatch(load, {
      vrProjection: savedPanorama ? null : 'EQUIRECTANGULAR',
      manifestMimeType: 'application/x-mpegurl',
      builtInPlaybackSource: savedPanorama ? { vrProjection: 'EQUIRECTANGULAR', manifestMimeType: 'application/x-mpegurl' } : null,
      activePlaybackEngine: savedPanorama ? 'yt-dlp' : 'built-in',
    })
    assert.equal(await watch.extractYtDlpPlaybackSource(watch.captureLoad({ videoId: 'vjBrN18wiuE' })), true)
    assert.equal(watch.manifestSrc, 'https://media.test/panorama.m3u8')
    assert.equal(watch.vrProjection, 'EQUIRECTANGULAR')
    assert.deepEqual(attempts, [0, 1])
  })
}

for (const savedPanorama of [false, true]) {
  test(`yt-dlp preserves ${savedPanorama ? 'saved' : 'current'} native equirectangular DASH without probing its HLS manifest`, async () => {
    const { load, attempts, probed } = await loader({ mesh: false, probePlayable: false, firstManifest: 'https://media.test/flat.m3u8' })
    const watch = await createYtDlpWatch(load, {
      vrProjection: 'EQUIRECTANGULAR',
      builtInPlaybackSource: savedPanorama ? { vrProjection: 'EQUIRECTANGULAR', manifestMimeType: 'application/dash+xml' } : null,
      activePlaybackEngine: savedPanorama ? 'yt-dlp' : 'built-in',
    })
    assert.equal(await watch.extractYtDlpPlaybackSource(watch.captureLoad({ videoId: 'vjBrN18wiuE' })), true)
    assert.equal(watch.manifestMimeType, 'application/dash+xml')
    assert.equal(watch.vrProjection, 'EQUIRECTANGULAR')
    assert.deepEqual(attempts, [0])
    assert.deepEqual(probed, [])
  })
}

test('an unavailable panorama returns mesh projection for the flat fallback', async () => {
  const { load, attempts } = await loader({ panorama: false })
  assert.equal((await load(true)).vrProjection, 'MESH')
  assert.deepEqual(attempts, [0, 1])
})

test('an incomplete flat fallback retains mesh projection', async () => {
  const { load } = await loader({ panorama: false, incomplete: true })
  assert.equal((await load(true)).vrProjection, 'MESH')
})

test('combined-only mesh streams remain playable when panoramic HLS is missing', async () => {
  const { load, attempts } = await loader({ combinedOnly: true, panorama: false, probePlayable: false })
  const source = await load(true)
  assert.equal(source.manifestSrc, null)
  assert.equal(source.vrProjection, 'MESH')
  assert.deepEqual(source.legacyFormats, [{ url: 'https://media.test/combined' }])
  assert.deepEqual(attempts, [0, 1])
})

test('a combined-only mesh stream still retries and prefers a recovered panorama', async () => {
  const { load, attempts } = await loader({ combinedOnly: true })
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
  const { load, attempts } = await loader({ unavailable: true, cached })
  const source = await load(true)
  assert.deepEqual(attempts, [0, 1])
  assert.deepEqual(source, { ...cached, vrProjection: 'MESH' })
  assert.equal(cached.vrProjection, null)
})

test('failed panorama extraction does not reuse a flat cache that expires during retries', async () => {
  const { load } = await loader({ unavailable: true, cacheExpiresDuringExtraction: true, cached: { subtitlesIncluded: true, vrProjection: null } })
  await assert.rejects(load(true), /extraction failed/)
})

for (const backend of ['Local', 'Invidious']) {
  for (const playable of [true, false]) {
    test(`a late ${backend} panorama probe (${playable}) cannot change a newer video`, async () => {
      let resolveProbe
      let current = true
      let manifests = 0
      const createManifest = async () => { manifests++; return 'a late manifest' }
      const watch = { isCurrentVideoLoad: () => current, createInvidiousDashManifest: createManifest }
      const probing = Promise.withResolvers()
      const probe = () => new Promise(resolve => { resolveProbe = resolve; probing.resolve() })
      const pending = backend === 'Local'
        ? loadLocalMeshVideo('https://media.test/panorama.m3u8', { probeHlsManifest: probe, isCurrentVideoLoad: () => current, createLocalDashManifest: createManifest, watch })
        : loadInvidiousMeshVideo(probe, watch)
      await probing.promise
      current = false
      Object.assign(watch, { vrProjection: null, manifestSrc: 'the newer video' })
      resolveProbe(playable && (backend === 'Local' || 'panorama'))
      await pending
      assert.equal(watch.vrProjection, null)
      assert.equal(watch.manifestSrc, 'the newer video')
      assert.equal(manifests, 0)
    })
  }
}
