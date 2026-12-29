import assert from 'node:assert/strict'
import test from 'node:test'
import { YT } from 'youtubei.js'

import { getVideoPopularity } from '../../src/renderer/helpers/player/videoPopularity.js'
import { loadLocalApi } from '../helpers/local-api.mjs'

const { extractTotalAdTimeMilliseconds, getPlayabilitySubreason } = await loadLocalApi()

async function loader({ android = Promise.resolve({ data: {} }), token = Promise.resolve('token'), next = Promise.resolve({ data: {} }), createPlayer = async () => ({ signature_timestamp: 1, decipher: async url => url }), details = {}, embeddedNext = false, embeddedPlayer = true, playability = { status: 'OK' }, microformat = undefined, direct = null, visionOs = null, builtInStreams = 'auto', visionOsHeadStartMs = 1500, adTimeMs = () => 0, watchPage = null, musicMediaType = async () => 'unknown', familyFriendlyOnly = false, account = null, ipBlockedWatchPage = false, decipherManifestUrl = async url => url, formats = [], webStreams = {}, playerConfig = undefined, pageSignatureTimestamp, embeddedInfo = null } = {}) {
  const requests = []
  const playerRequests = []
  const directPlayerFallbacks = []
  const watchPageLoads = { count: 0 }
  const playerResponse = {
    playabilityStatus: playability,
    videoDetails: { videoId: 'testVideo01', title: 'Ready video', lengthSeconds: '30', ...details },
    streamingData: { formats, adaptiveFormats: [], ...webStreams },
    playerConfig,
    microformat,
  }
  const session = {
    context: { client: { clientName: 'WEB', clientVersion: 'test', osName: 'Linux', osVersion: 'test' } },
    actions: {
      execute(endpoint, options) {
        requests.push(options.client ?? endpoint)
        if (options.client === 'ANDROID') return android
        if (endpoint === '/player') playerRequests.push(options)
        if (endpoint === '/player') return Promise.resolve({ data: playerResponse })
        return typeof next === 'function' ? next() : next
      }
    }
  }
  const warmedConnections = []
  const { getLocalVideoInfo: load } = await loadLocalApi({
    getWatchHTMLWatchPage: async () => {
      watchPageLoads.count++
      await watchPage
      if (ipBlockedWatchPage) throw Object.assign(new Error('blocked'), { isIpBlock: true })
      return {
        session,
        // The page's player script, which can be a variant of the loaded one
        ytConfig: pageSignatureTimestamp === undefined ? undefined : { STS: pageSignatureTimestamp },
        playerResponse: embeddedPlayer ? playerResponse : undefined,
        nextResponse: embeddedNext ? {} : undefined,
        fromWatchPage: true
      }
    },
    // None of these video IDs belongs to a post
    getLocalPostIdOfVideoId: async () => null,
    isDirectPlayerEnabled: () => true,
    // The setting that plays every such video with the account is off
    store: { getters: { getBuiltInStreams: builtInStreams, getShowFamilyFriendlyOnly: familyFriendlyOnly, getYouTubeAccountPlayback: false } },
    isVisionOsStreamsEnabled: () => true,
    VISIONOS_STREAMS_HEAD_START_MS: visionOsHeadStartMs,
    setMediaIntent: () => {},
    wantsVisionOsStreams: () => builtInStreams !== 'sabr',
    getVisionOsStreams: async () => {
      requests.push('VISIONOS')
      const data = await visionOs
      return data && { data, session, receivedAt: Date.now() }
    },
    warmGoogleVideoConnection: data => warmedConnections.push(data),
    refreshVisionOsVideoInfo: async () => null,
    requestDirectPlayer: async () => direct?.({ session, playerResponse }) ?? null,
    recordDirectPlayerRefusal: (videoId, reason) => directPlayerFallbacks.push(reason),
    localApiFetch: () => assert.fail('Unexpected network request'),
    loadPlayerScript: createPlayer,
    isSignedInToYouTube: () => true,
    requestAccountPlayerResponse: async () => {
      if (!account) return null
      requests.push('account')
      return { data: account, client: { clientName: 'TVHTML5', clientVersion: '5.test', osName: 'Tizen', osVersion: '2.4.0' } }
    },
    generateContentPoToken: (videoId) => { requests.push('token'); return typeof token === 'function' ? token(videoId) : token },
    mintContentPoTokenFromAttestation: async () => null,
    prewarmPlayerScriptEvaluator: () => {},
    process: { env: { IS_ELECTRON: true, IS_NATIVE: true } },
    resolveMusicMediaType: musicMediaType,
    decipherManifestUrl,
    decipherFormats: async formats => {
      for (const format of formats ?? []) format.freeTubeUrl ??= format.url
    },
    extractTotalAdTimeMilliseconds: adTimeMs,
    createInnertube: async () => {
      if (embeddedInfo) {
        return {
          session: { ...session, context: { client: { clientName: 'WEB_EMBEDDED_PLAYER', clientVersion: 'test', osName: 'Linux', osVersion: 'test' } } },
          getBasicInfo: async () => embeddedInfo,
        }
      }
      return ipBlockedWatchPage
        ? { session: { ...session, player: await createPlayer() } }
        : assert.fail('Unexpected fallback')
    },
  })
  return { load, requests, session, playerRequests, directPlayerFallbacks, watchPageLoads, warmedConnections }
}

test('SABR reloads bypass the embedded player response and return the server context', async () => {
  const reloadPlaybackContext = { reloadPlaybackParams: { token: 'reload-token' } }
  const playbackMetadata = new Map()
  await (await loader({
    details: { shortDescription: 'Original description' },
    microformat: { playerMicroformatRenderer: { category: 'Gaming' } }
  })).load('testVideo01', { playbackMetadata })
  // YouTube's answer to the reload has the new streams, but not the video's description and category
  const { load, playerRequests } = await loader()
  const { info, metadataFromPlayback } = await load('testVideo01', { reloadPlaybackContext, playbackMetadata })
  assert.equal(playerRequests.length, 1)
  assert.deepEqual(playerRequests[0].playbackContext.reloadPlaybackContext, reloadPlaybackContext)
  assert.equal(playerRequests[0].playbackContext.contentPlaybackContext.signatureTimestamp, 1)
  assert.equal(playerRequests[0].serviceIntegrityDimensions.poToken, 'token')
  assert.equal(info.basic_info.short_description, 'Original description')
  assert.equal(info.basic_info.category, 'Gaming')
  // The metadata history only records what YouTube sent
  assert.equal(metadataFromPlayback, true)
})

test('requests watch metadata while the player script is pending', async () => {
  const script = Promise.withResolvers()
  const { load, requests } = await loader({ createPlayer: () => script.promise, embeddedPlayer: false })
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
  const script = Promise.withResolvers()
  const token = Promise.withResolvers()
  const { load, requests, session } = await loader({ createPlayer: () => script.promise, token: token.promise, embeddedPlayer: false })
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
  const script = Promise.withResolvers()
  const { load, requests } = await loader({ createPlayer: () => script.promise })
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
  const token = Promise.withResolvers()
  const { load, requests } = await loader({ token: token.promise, embeddedPlayer: false })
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
    const script = Promise.withResolvers()
    const token = Promise.withResolvers()
    const next = Promise.withResolvers()
    const { load } = await loader({ createPlayer: () => script.promise, token: token.promise, next: next.promise })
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
  const android = Promise.withResolvers()
  const { load } = await loader({ android: android.promise })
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
  const next = Promise.withResolvers()
  const { load, requests } = await loader({ next: next.promise, embeddedPlayer: false })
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
    const android = Promise.withResolvers()
    const { load } = await loader({ android: android.promise, details })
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
  const android = Promise.withResolvers()
  const { load } = await loader({ android: android.promise })
  const result = await load('testVideo01')
  android.reject(new Error('Promotion lookup unavailable'))
  assert.equal(await result.paidPromotionPromise, null)
})

test('reuses embedded watch metadata and honors skipped token generation', async () => {
  const { load, requests } = await loader({ embeddedNext: true })
  const result = await load('testVideo01', { shouldGeneratePoToken: () => false })
  assert.deepEqual(requests, ['ANDROID'])
  assert.equal(result.poToken, undefined)
})

test('normalizes legacy popularity markers before parsing watch metadata', async () => {
  const { load } = await loader({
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
  const next = Promise.withResolvers()
  const { load, requests, watchPageLoads } = await loader({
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

test('a refused /next does not stop playback, and is retried once playback starts', async () => {
  const started = Promise.withResolvers()
  let nextRequests = 0
  const { load } = await loader({
    next: () => nextRequests++ === 0
      ? Promise.reject(new Error('Request to /next failed with status code 403'))
      : Promise.resolve({ data: {} }),
  })
  const result = await load('testVideo01', { lateWatchNext: true, afterPlaybackStarts: () => started.promise })
  assert.equal(result.info.playability_status.status, 'OK')
  assert.equal(result.info.page[1], undefined)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(nextRequests, 1, 'The retry must not compete with the first media requests')

  started.resolve()
  const late = await result.watchNextPromise
  assert.equal(nextRequests, 2)
  assert.notEqual(late.info.page[1], undefined)
  assert.equal(late.info.streaming_data, result.info.streaming_data)
})

for (const [name, fallback, watchPagePlays, records] of [
  ['YouTube refuses it and the watch page plays', { fallbackReason: 'playability status LOGIN_REQUIRED', refused: true }, true, true],
  ['the video is unavailable either way', { fallbackReason: 'playability status UNPLAYABLE', refused: true }, false, false],
  ['the connection drops', { fallbackReason: 'Failed to fetch', refused: false }, true, false],
]) {
  test(`a direct request falls back to the watch page when ${name}${records ? ', and records the refusal' : ''}`, async () => {
    const { load, requests, directPlayerFallbacks, watchPageLoads } = await loader({
      direct: () => fallback,
      playability: watchPagePlays ? { status: 'OK' } : { status: 'UNPLAYABLE', reason: 'Video unavailable' },
    })
    const result = await load('testVideo01', { lateWatchNext: true })
    assert.equal(watchPageLoads.count, 1)
    assert.ok(requests.includes('token'))
    assert.equal(result.watchNextPromise, undefined)
    assert.deepEqual(directPlayerFallbacks, records ? [fallback.fallbackReason] : [])
  })
}

test('loads without lateWatchNext keep using the watch page', async () => {
  const { load, watchPageLoads } = await loader({ direct: () => assert.fail('Unexpected direct request') })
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
  const token = Promise.withResolvers()
  const { load, requests } = await loader({
    token: token.promise,
    visionOs: visionOsResponse,
    adTimeMs: response => response === visionOsResponse ? 0 : 15_000,
  })
  const result = await load('testVideo01', { lateWatchNext: true })
  assert.ok(result.adEndTimeUnixMs <= Date.now(), 'The WEB preroll must not delay the visionOS streams')
  assert.equal(result.poToken, undefined)
  assert.equal(result.info.streaming_data.adaptive_formats[0].url, visionOsResponse.streamingData.adaptiveFormats[0].url)
  assert.equal(result.info.streaming_data.server_abr_streaming_url, undefined)
  const captionUrl = new URL(result.info.captions.caption_tracks[0].base_url)
  assert.equal(captionUrl.searchParams.get('c'), 'VISIONOS')
  assert.equal(captionUrl.searchParams.has('pot'), false)
  const late = await result.watchNextPromise
  assert.ok(requests.includes('token'), 'Later videos need the attestation for their direct /player request')
  assert.equal(late.poToken, undefined)

  const second = await load('testVideo01', { lateWatchNext: true })
  await second.watchNextPromise
  assert.equal(requests.filter(request => request === 'token').length, 1, 'Loads during BotGuard share its run')
  token.resolve('late-token')
})

test('a warm load keeps the minted token off the visionOS streams', async () => {
  const player = { signature_timestamp: 1, decipher: async url => url, po_token: undefined }
  const { load } = await loader({
    visionOs: visionOsResponse,
    direct: ({ session, playerResponse }) => ({ session, player, playerResponse, poToken: 'minted-token', nextRequest: Promise.resolve({ data: {} }) })
  })
  const result = await load('testVideo01', { lateWatchNext: true })
  assert.equal(result.poToken, undefined)
  assert.equal(result.info.streaming_data.adaptive_formats[0].itag, 137)
  const late = await result.watchNextPromise
  assert.equal(late.poToken, undefined)
  assert.equal(player.po_token, undefined)
})

test('visionOS playback reports a /next that YouTube kept refusing', async () => {
  let nextRequests = 0
  const { load } = await loader({
    visionOs: visionOsResponse,
    next: () => { nextRequests++; return Promise.reject(new Error('Request to /next failed with status code 403')) },
  })
  const result = await load('testVideo01', { lateWatchNext: true })
  const late = await result.watchNextPromise
  assert.equal(nextRequests, 3)
  // The cache must not keep the /player metadata as if it were complete
  assert.equal(late.watchNextFailed, true)
  assert.equal(late.info.page[1], undefined)
})

const BOT_CHECK = { status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm you’re not a bot' }
const accountResponse = {
  ...visionOsResponse,
  streamingData: {
    ...visionOsResponse.streamingData,
    adaptiveFormats: [{ ...visionOsResponse.streamingData.adaptiveFormats[0], url: 'https://rr1---sn-test.googlevideo.com/videoplayback?itag=137&c=TVHTML5' }],
    serverAbrStreamingUrl: 'https://rr1---sn-test.googlevideo.com/videoplayback?sabr=1',
  },
}

// A page made for another variant of the player script still tells that YouTube asks to sign in
for (const pageSignatureTimestamp of [undefined, 2]) {
  test(`a bot-checked watch page plays the account streams without minting a token ${JSON.stringify({ pageSignatureTimestamp })}`, async () => {
    const { load, requests } = await loader({ playability: BOT_CHECK, account: accountResponse, pageSignatureTimestamp })
    const result = await load('testVideo01', { useYouTubeAccount: true })
    assert.equal(result.info.playability_status.status, 'OK')
    assert.equal(result.info.streaming_data.adaptive_formats[0].url, accountResponse.streamingData.adaptiveFormats[0].url)
    assert.ok(!requests.includes('token'), 'The account streams need no token')
    assert.ok(!requests.includes('/player'), 'The watch page already told that YouTube asks to sign in')
    assert.equal(requests.filter(request => request === 'account').length, 1)
    assert.equal(result.poToken, undefined)
    // A SABR stream would need the WEB token
    assert.equal(result.info.streaming_data.server_abr_streaming_url, undefined)
    const captionUrl = new URL(result.info.captions.caption_tracks[0].base_url)
    assert.equal(captionUrl.searchParams.get('c'), 'TVHTML5')
    assert.equal(captionUrl.searchParams.has('pot'), false)
  })
}

test('a bot-checked /player response keeps its token off the account streams', async () => {
  const player = { signature_timestamp: 1, decipher: async url => url, po_token: undefined }
  const { load, requests } = await loader({ playability: BOT_CHECK, account: accountResponse, embeddedPlayer: false, createPlayer: async () => player })
  const result = await load('testVideo01', { useYouTubeAccount: true })
  assert.deepEqual(requests.filter(request => ['token', '/player', 'account'].includes(request)), ['token', '/player', 'account'])
  assert.equal(result.info.playability_status.status, 'OK')
  assert.equal(result.poToken, undefined)
  assert.equal(player.po_token, undefined)
})

test('the account streams of a blocked watch page need no other engine', async () => {
  for (const [account, ipBlocked] of [[accountResponse, false], [null, true]]) {
    const { load } = await loader({ playability: BOT_CHECK, account, ipBlockedWatchPage: true, embeddedPlayer: false })
    const result = await load('testVideo01', { useYouTubeAccount: true })
    assert.equal(result.watchPageIpBlocked, ipBlocked)
  }
})

test('a bot check stays unplayable unless the account is asked to play the video and can', async () => {
  for (const [account, options, tried] of [[accountResponse, {}, false], [null, { useYouTubeAccount: true }, true]]) {
    const { load, requests } = await loader({ playability: BOT_CHECK, account })
    const result = await load('testVideo01', options)
    assert.equal(result.info.playability_status.status, 'LOGIN_REQUIRED')
    assert.ok(!requests.includes('account'))
    assert.equal(result.triedYouTubeAccount, tried)
  }
})

test('a video blocked in the viewer\'s country says so, with the countries that can play it', async () => {
  // YouTube's current error screen, which has the restriction in its description
  const regionBlock = {
    status: 'UNPLAYABLE',
    reason: 'Video unavailable',
    errorScreen: {
      playerInterstitialRenderer: {
        content: {
          interstitialViewModel: {
            title: { content: 'Video unavailable' },
            description: { content: 'The uploader has not made this video available in your country' }
          }
        }
      }
    }
  }
  const { load } = await loader({ playability: regionBlock, microformat: { playerMicroformatRenderer: { availableCountries: ['FR', 'BE'] } } })
  const result = await load('testVideo01')
  assert.equal(result.isRegionRestricted, true)
  assert.deepEqual(result.availableCountries, ['FR', 'BE'])
  assert.equal(getPlayabilitySubreason(result.info.playability_status), 'The uploader has not made this video available in your country')

  const other = await (await loader({ playability: { status: 'UNPLAYABLE', reason: 'Video unavailable' } })).load('testVideo01')
  assert.equal(other.isRegionRestricted, false)
  assert.deepEqual(other.availableCountries, [])
})

test('a paid video says whether YouTube offers it in the viewer\'s country', async () => {
  const microformat = { playerMicroformatRenderer: { hasYpcMetadata: true, availableCountries: ['FR'] } }
  // Outside the countries it is offered in, YouTube only calls a paid video unavailable
  const notOffered = {
    status: 'UNPLAYABLE',
    reason: 'Video unavailable',
    errorScreen: {
      playerInterstitialRenderer: {
        content: { interstitialViewModel: { title: { content: 'Video unavailable' }, description: { content: 'This video is not available' } } }
      }
    }
  }
  const elsewhere = await (await loader({ playability: notOffered, microformat })).load('testVideo01')
  assert.equal(elsewhere.paidContent, 'not-offered')
  assert.equal(elsewhere.isRegionRestricted, false)
  assert.deepEqual(elsewhere.availableCountries, ['FR'])

  const offered = await (await loader({ playability: { status: 'UNPLAYABLE', reason: 'This video requires payment to watch' }, microformat })).load('testVideo01')
  assert.equal(offered.paidContent, 'offered')

  // Where YouTube offers it, it can send a trailer, which plays in place of the video
  const trailer = {
    playabilityStatus: { status: 'OK' },
    videoDetails: { videoId: 'trailer0001', lengthSeconds: '90' },
    streamingData: { formats: [], adaptiveFormats: [] },
  }
  const withTrailer = await (await loader({
    playability: { status: 'UNPLAYABLE', reason: 'This video requires payment to watch', errorScreen: { ypcTrailerRenderer: { unserializedPlayerResponse: trailer } } },
    microformat,
    token: async videoId => `token-${videoId}`,
  })).load('testVideo01')
  assert.equal(withTrailer.info.playability_status.status, 'OK')
  // Tokens are bound to the video ID, so the trailer's streams need one of their own
  assert.equal(withTrailer.poToken, 'token-trailer0001')
  assert.equal(await withTrailer.mintPoToken(), 'token-trailer0001')
  assert.equal(withTrailer.info.basic_info.duration, 90)
  assert.equal(withTrailer.paidTrailer, 'offered')
  assert.deepEqual(withTrailer.availableCountries, ['FR'])

  // An age-restricted trailer plays through the embedded player, and is still the trailer
  const embeddedTrailer = new YT.VideoInfo([{ data: trailer }], {}, 'cpn')
  const ageRestrictedTrailer = await (await loader({
    playability: { status: 'UNPLAYABLE', reason: 'This video requires payment to watch', errorScreen: { ypcTrailerRenderer: {} } },
    microformat,
    embeddedInfo: embeddedTrailer,
  })).load('testVideo01')
  assert.equal(ageRestrictedTrailer.info.playability_status.status, 'OK')
  assert.equal(ageRestrictedTrailer.paidTrailer, 'offered')

  const free = await (await loader({ playability: notOffered, microformat: { playerMicroformatRenderer: { availableCountries: ['FR'] } } })).load('testVideo01')
  assert.equal(free.paidContent, null)
})

test('a retry asks the account for an unplayable video whose reason is in another language', async () => {
  const localizedBlock = { status: 'UNPLAYABLE', reason: 'Bitte melde dich an' }
  for (const [options, played] of [[{}, false], [{ useYouTubeAccount: true }, true]]) {
    const { load } = await loader({ playability: localizedBlock, account: accountResponse })
    const result = await load('testVideo01', options)
    assert.equal(result.info.playability_status.status, played ? 'OK' : 'UNPLAYABLE')
  }
})

test('playback starts from the visionOS streams while the watch page and player script still load', async () => {
  const watchPage = Promise.withResolvers()
  const script = Promise.withResolvers()
  let decipherManifestCalls = 0
  const { load, warmedConnections } = await loader({
    visionOs: {
      ...visionOsResponse,
      streamingData: {
        ...visionOsResponse.streamingData,
        hlsManifestUrl: 'https://manifest.googlevideo.com/api/manifest/hls_variant/id/1',
      }
    },
    watchPage: watchPage.promise,
    createPlayer: () => script.promise,
    embeddedNext: true,
    decipherManifestUrl: async url => {
      decipherManifestCalls++
      return url
    },
  })
  const result = await load('testVideo01', { lateWatchNext: true })
  assert.equal(result.info.basic_info.title, 'Ready video')
  assert.equal(result.info.page[1], undefined, 'The /next data comes later')
  assert.deepEqual(warmedConnections.length, 1, 'The connection to the streams opens with the first response')

  // Watch-page metadata arrives without waiting for the player script or deciphering visionOS's HLS URL
  watchPage.resolve()
  const late = await result.watchNextPromise
  assert.notEqual(late.info.page[1], undefined)
  assert.equal(late.watchPageIpBlocked, false)
  assert.equal(decipherManifestCalls, 0)
  // The late metadata keeps the streams that already play
  assert.equal(late.info.streaming_data, result.info.streaming_data)
  assert.equal(late.info.captions, result.info.captions)
  assert.equal(late.watchNextPromise, undefined)
  script.resolve({ signature_timestamp: 1, decipher: async url => url })
})

test('retries player script setup after a failed background load, and skips the panoramic manifest while it fails', async () => {
  let scriptAttempts = 0
  const started = Promise.withResolvers()
  const { load } = await loader({
    visionOs: visionOsResponse,
    embeddedNext: true,
    formats: [{
      itag: 18,
      url: 'https://rr1---sn-test.googlevideo.com/videoplayback?itag=18',
      mimeType: 'video/mp4; codecs="avc1.42001E, mp4a.40.2"',
      bitrate: 500_000,
      width: 640,
      height: 360,
      fps: 30,
      quality: 'medium',
      qualityLabel: '360p',
    }],
    createPlayer: async () => {
      scriptAttempts++
      if (scriptAttempts <= 3) throw new Error('transient script error')
      return { signature_timestamp: 1, decipher: async url => url }
    },
  })
  const result = await load('testVideo01', { lateWatchNext: true, afterPlaybackStarts: () => started.promise })
  assert.equal(scriptAttempts, 0, 'The watch page and player script must wait until playback starts')
  started.resolve()
  const late = await result.watchNextPromise
  // The background load and the promotion lookup that follows playback each try once
  assert.equal(scriptAttempts, 2)
  assert.equal(late.watchNextPromise, undefined)
  // The regular manifests stay usable when the retry fails too
  assert.equal(await late.getVrHlsManifest(), null)
  assert.equal(scriptAttempts, 3)
  const legacyFormats = await late.loadLegacyFormats()
  assert.equal(scriptAttempts, 4)
  assert.equal(legacyFormats.length, 1)
})

test('offers the audio tracks that only the WEB streams have, and loads those streams with a token', async () => {
  const audio = (itag, client, options) => ({
    itag,
    mimeType: 'audio/webm; codecs="opus"',
    bitrate: 128_000,
    audioQuality: 'AUDIO_QUALITY_MEDIUM',
    audioSampleRate: '48000',
    approxDurationMs: '30000',
    ...(client === 'VISIONOS' && { url: 'https://rr1---sn-test.googlevideo.com/videoplayback?c=VISIONOS' }),
    ...options,
  })
  const english = { audioTrack: { id: 'en.4', displayName: 'English original', audioIsDefault: true } }
  const load = async (webFormats, visionOsFormats, options = {}) => {
    const { load, requests, playerRequests } = await loader({
      visionOs: {
        ...visionOsResponse,
        streamingData: {
          ...visionOsResponse.streamingData,
          adaptiveFormats: [...visionOsResponse.streamingData.adaptiveFormats, ...visionOsFormats],
        },
      },
      embeddedNext: true,
      webStreams: {
        adaptiveFormats: webFormats,
        expiresInSeconds: '21540',
        serverAbrStreamingUrl: 'https://rr1---sn-test.googlevideo.com/videoplayback?sabr=1',
      },
      playerConfig: {
        audioConfig: {},
        mediaCommonConfig: { mediaUstreamerRequestConfig: { videoPlaybackUstreamerConfig: 'config' } },
      },
      createPlayer: async () => ({ signature_timestamp: 1, decipher: async url => `${url}&deciphered=1` }),
      ...options,
    })
    const result = await load('testVideo01', { lateWatchNext: true })
    const { webAudio } = await result.watchNextPromise
    return { webAudio, requests, playerRequests }
  }

  // visionOS leaves out Voice Boost, and Stable Volume too when there are dubs
  const { webAudio, playerRequests } = await load(
    [audio(251, 'WEB'), audio(251, 'WEB', { isDrc: true }), audio(251, 'WEB', { isVb: true }), audio(250, 'WEB', { isVb: true })],
    [audio(251, 'VISIONOS'), audio(251, 'VISIONOS', { isDrc: true })]
  )
  assert.deepEqual(webAudio.tracks.map(({ label }) => label), ['Voice Boost'])
  const { info, poToken, clientInfo } = await webAudio.load()
  assert.equal(poToken, 'token')
  assert.equal(clientInfo.clientVersion, 'test')
  assert.equal(info.streaming_data.server_abr_streaming_url, 'https://rr1---sn-test.googlevideo.com/videoplayback?sabr=1&deciphered=1')
  assert.equal(info.streaming_data.adaptive_formats.filter(format => format.is_vb).length, 2)
  assert.deepEqual(playerRequests, [], 'The watch page already has the streams')

  const dubbed = await load(
    [audio(251, 'WEB', english), audio(251, 'WEB', { ...english, isDrc: true }), audio(251, 'WEB', { ...english, isVb: true })],
    [audio(251, 'VISIONOS', english)]
  )
  assert.deepEqual(dubbed.webAudio.tracks.map(({ label }) => label), ['English original (Stable Volume)', 'English original (Voice Boost)'])

  // A page made for another variant of the player script, or whose streams expired, needs new ones
  for (const options of [
    { pageSignatureTimestamp: 2 },
    {
      webStreams: {
        adaptiveFormats: [audio(251, 'WEB', { isVb: true })],
        expiresInSeconds: '-1',
        serverAbrStreamingUrl: 'https://rr1---sn-test.googlevideo.com/videoplayback?sabr=1',
      }
    },
  ]) {
    const { webAudio, playerRequests } = await load([audio(251, 'WEB', { isVb: true })], [audio(251, 'VISIONOS')], options)
    await webAudio.load()
    assert.equal(playerRequests.length, 1)
    assert.equal(playerRequests[0].serviceIntegrityDimensions.poToken, 'token')
  }

  // Nothing to offer when visionOS has the same tracks
  const same = await load(
    [audio(251, 'WEB'), audio(251, 'WEB', { isDrc: true })],
    [audio(251, 'VISIONOS'), audio(251, 'VISIONOS', { isDrc: true })]
  )
  assert.equal(same.webAudio, null)
})

test('defers the watch page until playback starts', async () => {
  const started = Promise.withResolvers()
  const { load, watchPageLoads } = await loader({ visionOs: visionOsResponse, embeddedNext: true })
  const result = await load('testVideo01', { lateWatchNext: true, afterPlaybackStarts: () => started.promise })
  assert.equal(result.info.basic_info.title, 'Ready video')
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(watchPageLoads.count, 0, 'Watch page must not compete with first media segments')

  started.resolve()
  await result.watchNextPromise
  assert.equal(watchPageLoads.count, 1)
})

test('a slow visionOS answer does not hold up the watch page', async () => {
  const visionOs = Promise.withResolvers()
  const { load, watchPageLoads } = await loader({ visionOs: visionOs.promise, embeddedNext: true, visionOsHeadStartMs: 0 })
  const loading = load('testVideo01', { lateWatchNext: true, afterPlaybackStarts: () => new Promise(() => {}) })
  await new Promise(resolve => setTimeout(resolve, 0))
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(watchPageLoads.count, 1, 'The watch page loads while visionOS has not answered')
  visionOs.resolve(null)
  const result = await loading
  assert.notEqual(result.info.page[1], undefined)
})

test('playback waits for the WEB metadata when the visionOS streams cannot start it', async (t) => {
  const panoramic = {
    ...visionOsResponse,
    streamingData: {
      ...visionOsResponse.streamingData,
      adaptiveFormats: [{ ...visionOsResponse.streamingData.adaptiveFormats[0], projectionType: 'MESH' }]
    }
  }
  for (const [name, options] of [
    ['for a panoramic video', { visionOs: panoramic }],
    ['without them', { visionOs: null }],
    ['while only family friendly videos are shown', { visionOs: visionOsResponse, familyFriendlyOnly: true }],
  ]) {
    await t.test(name, async () => {
      const { load, watchPageLoads } = await loader({ ...options, embeddedNext: true })
      const result = await load('testVideo01', { lateWatchNext: true })
      assert.equal(watchPageLoads.count, 1)
      assert.notEqual(result.info.page[1], undefined)
      assert.equal(result.watchNextPromise, undefined)
    })
  }
})

test('a late WEB metadata failure keeps the visionOS playback', async () => {
  const watchPage = Promise.withResolvers()
  const { load } = await loader({ visionOs: visionOsResponse, watchPage: watchPage.promise })
  const result = await load('testVideo01', { lateWatchNext: true })
  watchPage.reject(new Error('watch page unavailable'))
  await assert.rejects(result.watchNextPromise, /watch page unavailable/)
  assert.equal(await result.paidPromotionPromise, null)
})

test('the promotion lookup of a video waits until playback has started', async () => {
  const started = Promise.withResolvers()
  const { load, requests } = await loader()
  const result = await load('testVideo01', { afterPlaybackStarts: () => started.promise })
  await new Promise(resolve => setImmediate(resolve))
  assert.ok(!requests.includes('ANDROID'), 'The lookup must not compete with the first media requests')
  started.resolve()
  assert.equal(await result.paidPromotionPromise, null)
  assert.ok(requests.includes('ANDROID'))
})

test('live streams request their Android manifest without waiting for playback', async () => {
  const { load, requests } = await loader({
    details: { isLive: true },
    android: Promise.resolve({ data: { streamingData: { hlsManifestUrl: 'https://example.com/live.m3u8' } } }),
  })
  const result = await load('testVideo01', { afterPlaybackStarts: () => new Promise(() => {}) })
  assert.ok(requests.includes('ANDROID'))
  assert.equal(result.androidLiveHlsManifestUrl, 'https://example.com/live.m3u8')
})

test('the YouTube Music lookup does not hold up playback', async () => {
  const lookup = Promise.withResolvers()
  const { load } = await loader({ musicMediaType: () => lookup.promise })
  const result = await load('testVideo01')
  assert.equal(result.musicMediaType, 'unknown')
  lookup.resolve('audioTrack')
  assert.equal(await result.musicMediaTypePromise, 'audioTrack')
})

test('only playback loads without a SABR reload, a WEB audio track or the SABR only setting request the visionOS streams', async () => {
  for (const [options, builtInStreams] of [
    [{}, 'auto'],
    [{ lateWatchNext: true, reloadPlaybackContext: { reloadPlaybackParams: { token: 'reload-token' } } }, 'auto'],
    [{ lateWatchNext: true }, 'sabr'],
    // For an audio track that visionOS lacks
    [{ lateWatchNext: true, useWebStreams: true }, 'auto'],
  ]) {
    const { load, requests } = await loader({ visionOs: visionOsResponse, builtInStreams })
    const result = await load('testVideo01', options)
    assert.ok(!requests.includes('VISIONOS'))
    assert.equal(result.poToken, 'token')
  }
})

async function appleTvLoader(visionOs, { webPlayer = { data: {} }, paidCheckMs = 0 } = {}) {
  const requests = []
  const next = Promise.withResolvers()
  const session = {
    actions: {
      execute(endpoint) {
        requests.push(endpoint)
        return endpoint === '/player' ? Promise.resolve(webPlayer) : next.promise
      }
    }
  }
  const { getLocalAppleTvVideoInfo: load } = await loadLocalApi({
    requestVisionOsStreams: async (id, fallbackReason) => {
      requests.push('VISIONOS')
      const data = await visionOs
      return data && fallbackReason(data, id) === null ? { data, session, receivedAt: Date.now() } : null
    },
    createInnertube: async () => ({ session }),
    APPLE_TV_PAID_CHECK_MS: paidCheckMs,
  })
  return { load, requests, next }
}

test('the Apple TV loads the visionOS HLS manifest and captions with /next, without the watch page', async () => {
  const visionOs = Promise.withResolvers()
  const { load, requests, next } = await appleTvLoader(visionOs.promise)
  const loading = load('testVideo01')
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(requests.sort(), ['/next', 'VISIONOS'], '/next must not wait for the streams')
  visionOs.resolve({
    playabilityStatus: { status: 'OK' },
    videoDetails: { videoId: 'testVideo01', title: 'Ready video', lengthSeconds: '30' },
    streamingData: { hlsManifestUrl: 'https://manifest.googlevideo.com/api/manifest/hls_variant/id/1', formats: [], adaptiveFormats: [] },
    captions: { playerCaptionsTracklistRenderer: { captionTracks: [{ baseUrl: 'https://www.youtube.com/api/timedtext?v=testVideo01&lang=en&xosf=1', name: { simpleText: 'English' }, languageCode: 'en' }] } },
  })
  next.resolve({ data: {} })
  const info = await loading
  assert.equal(info.streaming_data.hls_manifest_url, 'https://manifest.googlevideo.com/api/manifest/hls_variant/id/1')
  const caption = new URL(info.captions.caption_tracks[0].base_url)
  assert.equal(caption.searchParams.get('c'), 'VISIONOS')
  assert.equal(caption.searchParams.has('xosf'), false)
})

test('the Apple TV gets the reason when visionOS refuses a video, without waiting for /next', async () => {
  const { load, next } = await appleTvLoader({ playabilityStatus: { status: 'UNPLAYABLE', reason: 'Not available' }, videoDetails: { videoId: 'testVideo01' } })
  const info = await load('testVideo01')
  assert.equal(info.playability_status.status, 'UNPLAYABLE')
  assert.equal(info.playability_status.reason, 'Not available')
  next.reject(new Error('offline'))

  const failed = await appleTvLoader({ playabilityStatus: { status: 'ERROR', reason: 'Video unavailable here' } })
  await assert.rejects(failed.load('testVideo01'), { message: 'Video unavailable here' })
  failed.next.reject(new Error('offline'))

  // YouTube's current error screen has the explanation in its description
  const explained = await appleTvLoader({
    playabilityStatus: {
      status: 'ERROR',
      reason: 'Video unavailable',
      errorScreen: { playerInterstitialRenderer: { content: { interstitialViewModel: { description: { content: 'The account was terminated' } } } } }
    }
  })
  await assert.rejects(explained.load('testVideo01'), { message: 'Video unavailable: The account was terminated' })
  explained.next.reject(new Error('offline'))
})

test('the Apple TV says that a paid video, which visionOS calls blocked, requires payment', async t => {
  // The check's deadline must not outlive the answer
  const deadlines = new Set()
  const { setTimeout: set, clearTimeout: clear } = globalThis
  t.mock.method(globalThis, 'setTimeout', (callback, ms, ...args) => {
    const timer = set(callback, ms, ...args)
    if (ms === 1000) deadlines.add(timer)
    return timer
  })
  t.mock.method(globalThis, 'clearTimeout', timer => {
    deadlines.delete(timer)
    clear(timer)
  })
  const refusal = { playabilityStatus: { status: 'UNPLAYABLE', reason: 'This video is not available in your country' }, videoDetails: { videoId: 'testVideo01' } }
  const webPlayer = (hasYpcMetadata) => ({
    data: {
      playabilityStatus: { status: 'UNPLAYABLE', reason: 'Video unavailable' },
      microformat: { playerMicroformatRenderer: { hasYpcMetadata, availableCountries: ['FR'] } }
    }
  })
  const paid = await appleTvLoader(refusal, { webPlayer: webPlayer(true), paidCheckMs: 1000 })
  assert.equal((await paid.load('testVideo01')).playability_status.reason, 'This video requires payment to watch')

  // Free movies have the same badge in /next, but no paid content metadata
  const free = await appleTvLoader(refusal, { webPlayer: webPlayer(false), paidCheckMs: 1000 })
  assert.equal((await free.load('testVideo01')).playability_status.reason, 'This video is not available in your country')
  for (const { next } of [paid, free]) next.reject(new Error('offline'))
  assert.equal(deadlines.size, 0)
})

test('the Apple TV gets no video info when the request fails', async () => {
  const { load, next } = await appleTvLoader(null)
  next.resolve({ data: {} })
  assert.equal(await load('testVideo01'), null)
})

test('the Apple TV plays live streams from the visionOS HLS manifest', async () => {
  const { load, next } = await appleTvLoader({
    playabilityStatus: { status: 'OK' },
    videoDetails: { videoId: 'testVideo01', title: 'Live video', isLive: true, isLiveContent: true },
    streamingData: { hlsManifestUrl: 'https://manifest.googlevideo.com/api/manifest/hls_variant/live/1' },
  })
  next.resolve({ data: {} })
  const info = await load('testVideo01')
  assert.equal(info.basic_info.is_live, true)
  assert.equal(info.streaming_data.hls_manifest_url, 'https://manifest.googlevideo.com/api/manifest/hls_variant/live/1')
})

test('asks as further visitors while visionOS streams would stop without a PO token', async () => {
  const response = fexp => ({
    ...visionOsResponse,
    streamingData: {
      ...visionOsResponse.streamingData,
      adaptiveFormats: [{ ...visionOsResponse.streamingData.adaptiveFormats[0], url: `https://rr1---sn-test.googlevideo.com/videoplayback?c=VISIONOS&fexp=${fexp}` }],
    },
  })
  const load = async refusals => {
    const visitors = []
    let issued = 0
    const { requestVisionOsStreams } = await loadLocalApi({
      takeVisitorData: async () => `visitor${++issued}`,
      requestVisionOsPlayer: async (videoId, visitor) => {
        visitors.push(await visitor)
        return { data: response(visitors.length <= refusals ? '1,52227522' : '1'), session: {} }
      },
    })
    return { streams: await requestVisionOsStreams('testVideo01'), visitors }
  }

  const { streams, visitors } = await load(2)
  assert.notEqual(streams, null, 'Two refused visitors in a row must not leave the video without streams')
  assert.deepEqual(visitors, ['visitor1', 'visitor2', 'visitor3'])

  const refused = await load(Infinity)
  assert.equal(refused.streams, null)
  assert.equal(refused.visitors.length, 4, 'It must stop asking')
})

test('reuses a recent visionOS response with the validity its streams have left', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 })
  const requested = []
  const { getVisionOsStreams, getVisionOsStreamsData, forgetLocalApiIpAddressState } = await loadLocalApi({
    sessionStorage: { removeItem() {} },
    store: { getters: { getDefaultPlayback: 1 } },
    isVisionOsStreamsEnabled: () => true,
    requestVisionOsStreams: async videoId => {
      requested.push(videoId)
      return videoId === 'refusedVid1' ? null : { data: visionOsResponse, session: {}, receivedAt: Date.now() }
    },
  })

  const first = await getVisionOsStreams('testVideo01')
  t.mock.timers.tick(60_000)
  assert.equal(await getVisionOsStreams('testVideo01'), first)
  assert.equal(getVisionOsStreamsData(first).streamingData.expiresInSeconds, '21480', 'Its streams expire as they would have')
  assert.equal(visionOsResponse.streamingData.expiresInSeconds, '21540')

  await getVisionOsStreams('refusedVid1')
  await getVisionOsStreams('refusedVid1')
  assert.deepEqual(requested, ['testVideo01', 'refusedVid1', 'refusedVid1'], 'A video without streams asks again')

  t.mock.timers.tick(10 * 60 * 1000)
  await getVisionOsStreams('testVideo01')
  assert.equal(requested.filter(videoId => videoId === 'testVideo01').length, 2)

  const preview = getVisionOsStreams('previewVid1', new AbortController().signal)
  forgetLocalApiIpAddressState()
  await preview
  await getVisionOsStreams('previewVid1')
  assert.equal(requested.filter(id => id === 'previewVid1').length, 2, 'Watch requests fresh streams after IP recovery')
})

test('holds the streams back for the prerolls of the WEB ad slots and the TV ad placements', () => {
  const preroll = instreamVideoAdRenderer => ({ instreamVideoAdRenderer })
  const response = {
    adSlots: [{
      adSlotRenderer: {
        adSlotMetadata: { triggerEvent: 'SLOT_TRIGGER_EVENT_BEFORE_CONTENT' },
        fulfillmentContent: { fulfilledLayout: { playerBytesAdLayoutRenderer: { renderingContent: preroll({ skipOffsetMilliseconds: 5000 }) } } }
      }
    }],
    adPlacements: [
      { adPlacementRenderer: { config: { adPlacementConfig: { kind: 'AD_PLACEMENT_KIND_START' } }, renderer: preroll({ playerVars: 'length_seconds=12&foo=bar' }) } },
      // Midrolls do not hold back the start
      { adPlacementRenderer: { config: { adPlacementConfig: { kind: 'AD_PLACEMENT_KIND_MILLISECONDS' } }, renderer: preroll({ skipOffsetMilliseconds: 5000 }) } },
    ]
  }
  assert.equal(extractTotalAdTimeMilliseconds(response), 17_000)
  assert.equal(extractTotalAdTimeMilliseconds({}), 0)
})
