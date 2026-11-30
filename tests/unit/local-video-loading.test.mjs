import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { compileFunction } from 'node:vm'
import { isAgeRestrictedPlayability } from '../../src/renderer/helpers/api/direct-player.js'
import { ClientType, Constants, Utils, YT } from 'youtubei.js'

import { getPaidPromotionDurationMs } from '../../src/renderer/helpers/player/paidPromotion.js'
import { getLocalPremiereState } from '../../src/renderer/helpers/premiere.js'
import { getVideoPopularity, normalizeVideoPopularityResponse } from '../../src/renderer/helpers/player/videoPopularity.js'
import { getAndroidLiveDashManifestUrl, getAndroidLiveHlsManifestUrl, getLiveDvrEnabled } from '../../src/renderer/helpers/player/liveManifest.js'

const source = await readFile(new URL('../../src/renderer/helpers/api/local.js', import.meta.url), 'utf8')
const start = source.indexOf('export async function getLocalVideoInfo(')
const end = source.indexOf('\n}\n', start) + 2
const mergeStart = source.indexOf('export function mergeLateWatchNext(')
const mergeEnd = source.indexOf('\n}\n', mergeStart) + 2
const mergeLateWatchNext = compileFunction(
  `${source.slice(mergeStart, mergeEnd).replace('export ', '')}\nreturn mergeLateWatchNext`,
  ['normalizeVideoPopularityResponse', 'YT', 'extractLocalContentDisclosures', 'extractLocalInfoPanels']
)(normalizeVideoPopularityResponse, YT, () => null, () => null)
const captionStart = source.indexOf('function prepareCaptionUrls(')
const captionEnd = source.indexOf('\n}\n', captionStart) + 2
const prepareCaptionUrls = compileFunction(`${source.slice(captionStart, captionEnd)}\nreturn prepareCaptionUrls`)()

function deferred() {
  let resolve
  let reject
  const promise = new Promise((_resolve, _reject) => { resolve = _resolve; reject = _reject })
  return { promise, resolve, reject }
}

function loader({ android = Promise.resolve({ data: {} }), token = Promise.resolve('token'), next = Promise.resolve({ data: {} }), createPlayer = async () => ({ signature_timestamp: 1, decipher: async url => url }), details = {}, embeddedNext = false, embeddedPlayer = true, playability = { status: 'OK' }, direct = null, visionOs = null, builtInStreams = 'auto', adTimeMs = () => 0 } = {}) {
  const requests = []
  const playerRequests = []
  const directPlayerFallbacks = []
  const watchPageLoads = { count: 0 }
  const playerResponse = {
    playabilityStatus: playability,
    videoDetails: { videoId: 'testVideo01', title: 'Ready video', lengthSeconds: '30', ...details },
    streamingData: { formats: [], adaptiveFormats: [] },
  }
  const session = {
    context: { client: { clientName: 'WEB', clientVersion: 'test', osName: 'Linux', osVersion: 'test' } },
    actions: {
      execute(endpoint, options) {
        requests.push(options.client ?? endpoint)
        if (options.client === 'ANDROID') return android
        if (endpoint === '/player') playerRequests.push(options)
        return endpoint === '/player' ? Promise.resolve({ data: playerResponse }) : next
      }
    }
  }
  const dependencies = {
    getWatchHTMLWatchPage: async () => {
      watchPageLoads.count++
      return { session, playerResponse: embeddedPlayer ? playerResponse : undefined, nextResponse: embeddedNext ? {} : undefined }
    },
    isDirectPlayerEnabled: () => true,
    store: { getters: { getBuiltInStreams: builtInStreams } },
    isVisionOsStreamsEnabled: () => true,
    requestVisionOsStreams: async () => { requests.push('VISIONOS'); return visionOs },
    backgroundAttestation: null,
    requestDirectPlayer: async () => direct?.({ session, playerResponse }) ?? null,
    disableDirectPlayer: reason => directPlayerFallbacks.push(reason),
    isAgeRestrictedPlayability,
    mergeLateWatchNext,
    prepareCaptionUrls,
    localApiFetch: () => assert.fail('Unexpected network request'),
    Player: { create: createPlayer },
    createBackgroundPlayer: createPlayer,
    runBackgroundJob: () => assert.fail('Unexpected background job'),
    PlayerCache: class {},
    UniversalCache: class {},
    generateContentPoToken: () => { requests.push('token'); return token },
    prewarmPlayerScriptEvaluator: () => {},
    process: { env: { IS_ELECTRON: true } },
    getPaidPromotionDurationMs,
    normalizeVideoPopularityResponse,
    getLocalPremiereState,
    getLiveDvrEnabled,
    getAndroidLiveHlsManifestUrl,
    getAndroidLiveDashManifestUrl,
    resolveMusicMediaType: async () => 'unknown',
    decipherManifestUrl: async url => url,
    decipherFormats: async () => {},
    extractTotalAdTimeMilliseconds: adTimeMs,
    extractLocalContentDisclosures: () => null,
    extractLocalInfoPanels: () => null,
    Constants,
    Utils,
    YT,
    ClientType,
    createInnertube: () => assert.fail('Unexpected fallback'),
    Response,
    console,
  }
  const load = compileFunction(`${source.slice(start, end).replace('export ', '')}\nreturn getLocalVideoInfo`, Object.keys(dependencies))(...Object.values(dependencies))
  return { load, requests, session, playerRequests, directPlayerFallbacks, watchPageLoads }
}

test('SABR reloads bypass the embedded player response and return the server context', async () => {
  const reloadPlaybackContext = { reloadPlaybackParams: { token: 'reload-token' } }
  const { load, playerRequests } = loader()
  await load('testVideo01', { reloadPlaybackContext })
  assert.equal(playerRequests.length, 1)
  assert.deepEqual(playerRequests[0].playbackContext.reloadPlaybackContext, reloadPlaybackContext)
  assert.equal(playerRequests[0].playbackContext.contentPlaybackContext.signatureTimestamp, 1)
  assert.equal(playerRequests[0].serviceIntegrityDimensions.poToken, 'token')
})

test('requests watch metadata while the player script is pending', async () => {
  const script = deferred()
  const { load, requests } = loader({ createPlayer: () => script.promise, embeddedPlayer: false })
  const loading = load('testVideo01')
  await new Promise(resolve => setImmediate(resolve))
  try {
    assert.ok(!requests.includes('token'), 'Token generation must recheck load validity after player-script setup')
    assert.ok(requests.includes('/next'), 'Player-script setup must not delay watch metadata')
    assert.ok(!requests.includes('/player'), 'The player request still needs the script signature timestamp')
    assert.ok(!requests.includes('ANDROID'), 'Promotion lookup still needs the script signature timestamp')
  } finally {
    script.resolve({ signature_timestamp: 1, decipher: async url => url })
    await loading
  }
})

test('attaches the playback token only after the player script and token are ready', async () => {
  const script = deferred()
  const token = deferred()
  const { load, requests, session } = loader({ createPlayer: () => script.promise, token: token.promise, embeddedPlayer: false })
  const loading = load('testVideo01')
  token.resolve('ready-token')
  await new Promise(resolve => setImmediate(resolve))
  assert.ok(!requests.includes('/player'))
  script.resolve({ signature_timestamp: 123, decipher: async url => url })
  const result = await loading
  assert.equal(result.poToken, 'ready-token')
  assert.equal(session.player.po_token, 'ready-token')
})

test('does not enqueue a token for a load superseded during player-script setup', async () => {
  const script = deferred()
  const { load, requests } = loader({ createPlayer: () => script.promise })
  let currentLoad = true
  const loading = load('testVideo01', { shouldGeneratePoToken: () => currentLoad })
  await new Promise(resolve => setImmediate(resolve))
  currentLoad = false
  script.resolve({ signature_timestamp: 1, decipher: async url => url })
  const result = await loading
  assert.ok(!requests.includes('token'), 'A superseded load must not occupy the shared token queue')
  assert.equal(result.poToken, undefined)
})

test('waits for the playback token before requesting streams after the script is ready', async () => {
  const token = deferred()
  const { load, requests } = loader({ token: token.promise, embeddedPlayer: false })
  const loading = load('testVideo01')
  await new Promise(resolve => setImmediate(resolve))
  try {
    assert.ok(requests.includes('ANDROID'), 'Promotion lookup only needs the player script')
    assert.ok(!requests.includes('/player'), 'The streaming request still needs the playback token')
  } finally {
    token.resolve('token')
    await loading
  }
})

for (const failingStage of ['script', 'token', 'metadata']) {
  test(`propagates a ${failingStage} failure while other startup stages are pending`, async () => {
    const script = deferred()
    const token = deferred()
    const next = deferred()
    const { load } = loader({ createPlayer: () => script.promise, token: token.promise, next: next.promise })
    const loading = load('testVideo01')
    const rejected = assert.rejects(loading, new RegExp(`${failingStage} unavailable`))
    await new Promise(resolve => setImmediate(resolve))
    if (failingStage === 'token') {
      script.resolve({ signature_timestamp: 1, decipher: async url => url })
      await new Promise(resolve => setImmediate(resolve))
    }
    const stage = { script, token, metadata: next }[failingStage]
    stage.reject(new Error(`${failingStage} unavailable`))
    try {
      await rejected
    } finally {
      script.resolve({ signature_timestamp: 1, decipher: async url => url })
      token.resolve('token')
      next.resolve({ data: {} })
    }
  })
}

test('returns regular video data while promotion details are still pending', async () => {
  const android = deferred()
  const { load } = loader({ android: android.promise })
  let completed = false
  const loading = load('testVideo01').then(result => { completed = true; return result })
  await new Promise(resolve => setImmediate(resolve))
  try {
    assert.equal(completed, true, 'Promotion metadata must not hold up the watch page')
  } finally {
    android.resolve({ data: {} })
    await loading
  }
})

test('requests the player response while watch metadata is still pending', async () => {
  const next = deferred()
  const { load, requests } = loader({ next: next.promise, embeddedPlayer: false })
  const loading = load('testVideo01')
  await new Promise(resolve => setImmediate(resolve))
  try {
    assert.ok(requests.includes('/player'), 'A slow /next response must not delay the player request')
  } finally {
    next.resolve({ data: {} })
    await loading
  }
})

for (const details of [{ isLive: true }, { isPostLiveDvr: true }]) {
  test(`waits for live manifest fallback ${JSON.stringify(details)}`, async () => {
    const android = deferred()
    const { load } = loader({ android: android.promise, details })
    let completed = false
    const loading = load('testVideo01').then(result => { completed = true; return result })
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(completed, false)
    android.resolve({
      data: {
        streamingData: {
          hlsManifestUrl: 'https://example.com/live.m3u8',
          dashManifestUrl: 'https://example.com/post-live.mpd',
        }
      }
    })
    const result = await loading
    assert.equal(result.androidLiveHlsManifestUrl, 'https://example.com/live.m3u8')
    assert.equal(result.androidLiveDashManifestUrl, details.isPostLiveDvr ? 'https://example.com/post-live.mpd' : null)
  })
}

test('ignores a failed promotion request', async () => {
  const android = deferred()
  const { load } = loader({ android: android.promise })
  const result = await load('testVideo01')
  android.reject(new Error('Promotion lookup unavailable'))
  assert.equal(await result.paidPromotionPromise, null)
})

test('reuses embedded watch metadata and honors skipped token generation', async () => {
  const { load, requests } = loader({ embeddedNext: true })
  const result = await load('testVideo01', { shouldGeneratePoToken: () => false })
  assert.deepEqual(requests, ['ANDROID'])
  assert.equal(result.poToken, undefined)
})

test('normalizes legacy popularity markers before parsing watch metadata', async () => {
  const { load } = loader({
    next: Promise.resolve({
      data: {
        contents: {
          twoColumnWatchNextResults: {
            results: { results: { contents: [] } }, secondaryResults: { secondaryResults: { results: [] } }
          }
        },
        playerOverlays: {
          playerOverlayRenderer: {
            decoratedPlayerBarRenderer: {
              decoratedPlayerBarRenderer: {
                playerBar: {
                  multiMarkersPlayerBarRenderer: {
                    markersMap: [{
                      key: 'HEATSEEKER',
                      value: {
                        heatmap: {
                          heatmapRenderer: {
                            heatMarkers: [{
                              heatMarkerRenderer: {
                                timeRangeStartMillis: 1000, markerDurationMillis: 1000, heatMarkerIntensityScoreNormalized: 1
                              }
                            }]
                          }
                        }
                      }
                    }]
                  }
                }
              }
            }
          }
        }
      }
    })
  })
  const result = await load('testVideo01')
  assert.deepEqual(getVideoPopularity(result.info), [{ startSeconds: 1, endSeconds: 2, intensity: 1 }])
})

test('a warm load plays before /next arrives and merges it into the processed playback data', async () => {
  const next = deferred()
  const { load, requests, watchPageLoads } = loader({
    direct: ({ session, playerResponse }) => ({
      session,
      player: { signature_timestamp: 1, decipher: async url => url },
      playerResponse,
      poToken: 'minted-token',
      nextRequest: next.promise,
    })
  })
  const result = await load('testVideo01', { lateWatchNext: true })
  assert.equal(watchPageLoads.count, 0)
  assert.ok(!requests.includes('token'), 'The attestation mints the token without BotGuard')
  assert.ok(!requests.includes('/next'), 'The direct request already asked for /next')
  assert.equal(result.poToken, 'minted-token')
  assert.equal(result.info.page[1], undefined)

  next.resolve({ data: {} })
  const late = await result.watchNextPromise
  assert.notEqual(late.info.page[1], undefined)
  // Deciphered streams and caption URLs with the token must survive the merge
  assert.equal(late.info.streaming_data, result.info.streaming_data)
  assert.equal(late.info.playability_status, result.info.playability_status)
})

for (const [name, fallback, watchPagePlays, disables] of [
  ['YouTube refuses it and the watch page plays', { fallbackReason: 'playability status LOGIN_REQUIRED', sessionWide: true }, true, true],
  ['the video is unavailable either way', { fallbackReason: 'playability status UNPLAYABLE', sessionWide: true }, false, false],
  ['the connection drops', { fallbackReason: 'Failed to fetch', sessionWide: false }, true, false],
]) {
  test(`a direct request falls back to the watch page when ${name}${disables ? ', for the rest of the session' : ''}`, async () => {
    const { load, requests, directPlayerFallbacks, watchPageLoads } = loader({
      direct: () => fallback,
      playability: watchPagePlays ? { status: 'OK' } : { status: 'UNPLAYABLE', reason: 'Video unavailable' },
    })
    const result = await load('testVideo01', { lateWatchNext: true })
    assert.equal(watchPageLoads.count, 1)
    assert.ok(requests.includes('token'))
    assert.equal(result.watchNextPromise, undefined)
    assert.deepEqual(directPlayerFallbacks, disables ? [fallback.fallbackReason] : [])
  })
}

test('loads without lateWatchNext keep using the watch page', async () => {
  const { load, watchPageLoads } = loader({ direct: () => assert.fail('Unexpected direct request') })
  const result = await load('testVideo01')
  assert.equal(watchPageLoads.count, 1)
  assert.equal(result.watchNextPromise, undefined)
})

const visionOsResponse = {
  playabilityStatus: { status: 'OK' },
  videoDetails: { videoId: 'testVideo01', title: 'Ready video', lengthSeconds: '30' },
  streamingData: {
    expiresInSeconds: '21540',
    adaptiveFormats: [{
      itag: 137,
      url: 'https://rr1---sn-test.googlevideo.com/videoplayback?itag=137&c=VISIONOS',
      mimeType: 'video/mp4; codecs="avc1.640028"',
      bitrate: 4000000,
      width: 1920,
      height: 1080,
      contentLength: '1000',
      approxDurationMs: '30000',
    }],
  },
  captions: {
    playerCaptionsTracklistRenderer: {
      captionTracks: [{ baseUrl: 'https://www.youtube.com/api/timedtext?v=testVideo01&xosf=1', name: { simpleText: 'English' }, languageCode: 'en', vssId: '.en' }],
    },
  },
}

test('a cold load plays the visionOS streams without waiting for BotGuard', async () => {
  const token = deferred()
  const { load, requests } = loader({
    token: token.promise,
    visionOs: visionOsResponse,
    adTimeMs: response => response === visionOsResponse ? 0 : 15_000,
  })
  const result = await load('testVideo01', { lateWatchNext: true })
  assert.ok(result.adEndTimeUnixMs <= Date.now(), 'The WEB preroll must not delay the visionOS streams')
  assert.ok(requests.includes('token'), 'Later videos need the attestation for their direct /player request')
  assert.equal(result.poToken, undefined)
  assert.equal(result.info.streaming_data.adaptive_formats[0].url, visionOsResponse.streamingData.adaptiveFormats[0].url)
  assert.equal(result.info.streaming_data.server_abr_streaming_url, undefined)
  const captionUrl = new URL(result.info.captions.caption_tracks[0].base_url)
  assert.equal(captionUrl.searchParams.get('c'), 'VISIONOS')
  assert.equal(captionUrl.searchParams.has('pot'), false)

  await load('testVideo01', { lateWatchNext: true })
  assert.equal(requests.filter(request => request === 'token').length, 1, 'Loads during BotGuard share its run')
  token.resolve('late-token')
})

test('a warm load keeps the minted token off the visionOS streams', async () => {
  const player = { signature_timestamp: 1, decipher: async url => url, po_token: undefined }
  const { load } = loader({
    visionOs: visionOsResponse,
    direct: ({ session, playerResponse }) => ({ session, player, playerResponse, poToken: 'minted-token', nextRequest: Promise.resolve({ data: {} }) })
  })
  const result = await load('testVideo01', { lateWatchNext: true })
  assert.equal(result.poToken, undefined)
  assert.equal(player.po_token, undefined)
  assert.equal(result.info.streaming_data.adaptive_formats[0].itag, 137)
})

test('only playback loads without a SABR reload or the SABR only setting request the visionOS streams', async () => {
  for (const [options, builtInStreams] of [
    [{}, 'auto'],
    [{ lateWatchNext: true, reloadPlaybackContext: { reloadPlaybackParams: { token: 'reload-token' } } }, 'auto'],
    [{ lateWatchNext: true }, 'sabr'],
  ]) {
    const { load, requests } = loader({ visionOs: visionOsResponse, builtInStreams })
    const result = await load('testVideo01', options)
    assert.ok(!requests.includes('VISIONOS'))
    assert.equal(result.poToken, 'token')
  }
})

const appleTvStart = source.indexOf('export async function getLocalAppleTvVideoInfo(')
const appleTvEnd = source.indexOf('\n}\n', appleTvStart) + 2

function appleTvLoader(visionOs) {
  const requests = []
  const next = deferred()
  const session = {
    actions: {
      execute(endpoint) {
        requests.push(endpoint)
        return next.promise
      }
    }
  }
  const dependencies = {
    requestVisionOsStreams: async (id, fallbackReason) => {
      requests.push('VISIONOS')
      return visionOs && fallbackReason(visionOs, id) === null ? visionOs : null
    },
    createInnertube: async () => ({ session }),
    normalizeVideoPopularityResponse,
    prepareCaptionUrls,
    YT,
    Utils,
  }
  const load = compileFunction(`${source.slice(appleTvStart, appleTvEnd).replace('export ', '')}\nreturn getLocalAppleTvVideoInfo`, Object.keys(dependencies))(...Object.values(dependencies))
  return { load, requests, next }
}

test('the Apple TV loads the visionOS HLS manifest and captions with /next, without the watch page', async () => {
  const { load, requests, next } = appleTvLoader({
    playabilityStatus: { status: 'OK' },
    videoDetails: { videoId: 'testVideo01', title: 'Ready video', lengthSeconds: '30' },
    streamingData: { hlsManifestUrl: 'https://manifest.googlevideo.com/api/manifest/hls_variant/id/1', formats: [], adaptiveFormats: [] },
    captions: { playerCaptionsTracklistRenderer: { captionTracks: [{ baseUrl: 'https://www.youtube.com/api/timedtext?v=testVideo01&lang=en&xosf=1', name: { simpleText: 'English' }, languageCode: 'en' }] } },
  })
  const loading = load('testVideo01')
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(requests.sort(), ['/next', 'VISIONOS'], '/next must not wait for the streams')
  next.resolve({ data: {} })
  const info = await loading
  assert.equal(info.streaming_data.hls_manifest_url, 'https://manifest.googlevideo.com/api/manifest/hls_variant/id/1')
  const caption = new URL(info.captions.caption_tracks[0].base_url)
  assert.equal(caption.searchParams.get('c'), 'VISIONOS')
  assert.equal(caption.searchParams.has('xosf'), false)
})

test('the Apple TV gets the reason when visionOS refuses a video', async () => {
  const { load, next } = appleTvLoader({ playabilityStatus: { status: 'UNPLAYABLE', reason: 'Not available' }, videoDetails: { videoId: 'testVideo01' } })
  next.resolve({ data: {} })
  const info = await load('testVideo01')
  assert.equal(info.playability_status.status, 'UNPLAYABLE')
  assert.equal(info.playability_status.reason, 'Not available')
})

test('the Apple TV gets no video info when the request fails', async () => {
  const { load, next } = appleTvLoader(null)
  next.resolve({ data: {} })
  assert.equal(await load('testVideo01'), null)
})

test('the Apple TV plays live streams from the visionOS HLS manifest', async () => {
  const { load, next } = appleTvLoader({
    playabilityStatus: { status: 'OK' },
    videoDetails: { videoId: 'testVideo01', title: 'Live video', isLive: true, isLiveContent: true },
    streamingData: { hlsManifestUrl: 'https://manifest.googlevideo.com/api/manifest/hls_variant/live/1' },
  })
  next.resolve({ data: {} })
  const info = await load('testVideo01')
  assert.equal(info.basic_info.is_live, true)
  assert.equal(info.streaming_data.hls_manifest_url, 'https://manifest.googlevideo.com/api/manifest/hls_variant/live/1')
})
