import assert from 'node:assert/strict'
import test from 'node:test'

import {
  clearMediaPrefixCache,
  createCachedMediaTransport,
  findMp4SegmentRangeAtTime,
  getGoogleVideoStreamKey,
  parseByteRange,
  prefetchVisionOsMedia,
  selectPrefetchFormats,
} from '../../src/renderer/helpers/player/mediaPrefixCache.js'

const fakeShaka = {
  util: {
    Error: class FakeShakaError extends Error {
      constructor(severity, category, code) {
        super(`ShakaError(${code})`)
        this.severity = severity
        this.category = category
        this.code = code
      }

      static Severity = { RECOVERABLE: 1, CRITICAL: 2 }
      static Category = { NETWORK: 1 }
      static Code = { OPERATION_ABORTED: 1004 }
    },
    AbortableOperation: class FakeAbortableOperation {
      constructor(promise, onAbort) {
        this.promise = promise
        this._onAbort = onAbort
      }

      abort() {
        return Promise.resolve(this._onAbort?.())
      }
    }
  }
}

test('getGoogleVideoStreamKey matches identical encodes across mirrors and expiries', () => {
  const a = getGoogleVideoStreamKey('https://rr1---sn-a.googlevideo.com/videoplayback?id=abc123&itag=248&lmt=1700&clen=9999&expire=100&range=0-100')
  const b = getGoogleVideoStreamKey('https://rr5---sn-b.googlevideo.com/videoplayback?id=abc123&itag=248&lmt=1700&clen=9999&expire=200&alr=yes')
  assert.equal(a, 'gv:abc123:248:1700:9999')
  assert.equal(a, b)
  assert.equal(getGoogleVideoStreamKey('https://example.com/videoplayback?id=abc&itag=248&lmt=1700'), null)
  assert.equal(getGoogleVideoStreamKey('https://rr1---sn-a.googlevideo.com/videoplayback?id=abc&itag=248'), null)
})

test('parseByteRange reads query parameters and Range headers', () => {
  assert.deepEqual(parseByteRange('https://rr1---sn-a.googlevideo.com/videoplayback?range=0-699'), { start: 0, end: 699 })
  assert.deepEqual(parseByteRange('https://rr1---sn-a.googlevideo.com/videoplayback?range=131602-'), { start: 131602, end: null })
  assert.deepEqual(parseByteRange('https://rr1---sn-a.googlevideo.com/videoplayback', { Range: 'bytes=700-2207' }), { start: 700, end: 2207 })
  assert.equal(parseByteRange('https://rr1---sn-a.googlevideo.com/videoplayback'), null)
})

test('findMp4SegmentRangeAtTime locates the exact segment for a resumed playback position', () => {
  // Build a valid 3-segment version-0 MP4 sidx box at offset 700
  const boxSize = 32 + 3 * 12
  const buf = new ArrayBuffer(boxSize)
  const view = new DataView(buf)
  view.setUint32(0, boxSize)
  view.setUint32(4, 0x73696478) // 'sidx'
  view.setUint32(8, 0) // version 0 + flags
  view.setUint32(12, 1) // reference_ID
  view.setUint32(16, 1000) // timescale = 1000 ticks/sec
  view.setUint32(20, 0) // earliest_presentation_time = 0
  view.setUint32(24, 0) // first_offset = 0
  view.setUint16(28, 0) // reserved
  view.setUint16(30, 3) // 3 segments
  // Seg 0: [0s, 5s) size 10000
  view.setUint32(32, 10000)
  view.setUint32(36, 5000)
  // Seg 1: [5s, 10s) size 20000
  view.setUint32(44, 20000)
  view.setUint32(48, 5000)
  // Seg 2: [10s, 15s) size 15000
  view.setUint32(56, 15000)
  view.setUint32(60, 5000)

  const sidxOffset = 700
  const dataStart = sidxOffset + boxSize
  assert.deepEqual(findMp4SegmentRangeAtTime(new Uint8Array(buf), sidxOffset, 7.2), {
    start: dataStart + 10000,
    end: dataStart + 10000 + 20000 - 1,
  })
})

test('selectPrefetchFormats skips DRC audio in URL xtags and prefers Opus + target quality', async () => {
  const formats = [
    {
      itag: 251,
      url: 'https://rr1---sn-a.googlevideo.com/videoplayback?id=v1&itag=251&lmt=2&xtags=drc%3D1',
      mimeType: 'audio/webm; codecs="opus"',
      bitrate: 150_000,
    },
    {
      itag: 251,
      url: 'https://rr1---sn-a.googlevideo.com/videoplayback?id=v1&itag=251&lmt=1',
      mimeType: 'audio/webm; codecs="opus"',
      bitrate: 128_000,
    },
    {
      itag: 140,
      url: 'https://rr1---sn-a.googlevideo.com/videoplayback?id=v1&itag=140&lmt=1',
      mimeType: 'audio/mp4; codecs="mp4a.40.2"',
      bitrate: 130_000,
    },
    {
      itag: 248,
      url: 'https://rr1---sn-a.googlevideo.com/videoplayback?id=v1&itag=248&lmt=1',
      mimeType: 'video/webm; codecs="vp9"',
      bitrate: 1_200_000,
      width: 1920,
      height: 1080,
      fps: 30,
    },
    {
      itag: 247,
      url: 'https://rr1---sn-a.googlevideo.com/videoplayback?id=v1&itag=247&lmt=1',
      mimeType: 'video/webm; codecs="vp9"',
      bitrate: 600_000,
      width: 1280,
      height: 720,
      fps: 30,
    },
  ]

  const picked = await selectPrefetchFormats(formats, {
    defaultQuality: '1080',
    defaultVideoFormat: 'dash',
    preferredVideoCodec: 'auto',
    networkQualityLimit: 'none',
  })
  assert.equal(picked.audio?.url, 'https://rr1---sn-a.googlevideo.com/videoplayback?id=v1&itag=251&lmt=1')
  assert.equal(picked.video?.itag, 248)
})

test('selectPrefetchFormats prefetches the lowest auto quality when none meets the network quality limit, like the player', async () => {
  const video = (itag, width, height, bitrate) => ({
    itag,
    url: `https://rr1---sn-a.googlevideo.com/videoplayback?id=v1&itag=${itag}&lmt=1`,
    mimeType: 'video/webm; codecs="vp9"',
    bitrate,
    width,
    height,
    fps: 30,
  })
  const formats = [
    {
      itag: 251,
      url: 'https://rr1---sn-a.googlevideo.com/videoplayback?id=v1&itag=251&lmt=1',
      mimeType: 'audio/webm; codecs="opus"',
      bitrate: 128_000,
    },
    // Both fit the default bandwidth estimate, so only the limit keeps the higher one out
    video(248, 1920, 1080, 500_000),
    video(247, 1280, 720, 300_000),
  ]

  const picked = await selectPrefetchFormats(formats, {
    defaultQuality: 'auto',
    defaultVideoFormat: 'dash',
    preferredVideoCodec: 'auto',
    networkQualityLimit: '144',
  })
  assert.equal(picked.video?.itag, 247)
})

test('createCachedMediaTransport fulfills init/index progressively while Segment 0 is still streaming and sets fromCache', async () => {
  clearMediaPrefixCache()
  const baseUrl = 'https://rr1---sn-a.googlevideo.com/videoplayback?id=stream1&itag=248&lmt=100&clen=400000'
  const fullData = new Uint8Array(300_000)
  for (let i = 0; i < fullData.length; i++) fullData[i] = i & 0xff

  let enqueueChunk
  let closeStream
  const stream = new ReadableStream({
    start(controller) {
      enqueueChunk = chunk => controller.enqueue(chunk)
      closeStream = () => controller.close()
    }
  })

  const origWindow = globalThis.window
  globalThis.window = /** @type {any} */ ({
    fetch: async () => new Response(stream, { status: 200, headers: { 'content-type': 'video/webm' } })
  })

  try {
    await prefetchVisionOsMedia('vid00000001', {
      streamingData: {
        adaptiveFormats: [{
          itag: 248,
          url: baseUrl,
          mimeType: 'video/webm; codecs="vp9"',
          bitrate: 500_000,
          width: 1280,
          height: 720,
          fps: 30,
          initRange: { start: '0', end: '219' },
          indexRange: { start: '220', end: '874' },
          contentLength: '400000',
        }]
      }
    }, {
      defaultQuality: '720',
      defaultVideoFormat: 'dash',
      preferredVideoCodec: 'auto',
      networkQualityLimit: 'none',
    })

    let baseCalls = 0
    const transport = createCachedMediaTransport(fakeShaka, () => {
      baseCalls++
      throw new Error('basePlugin should not have been called for cached ranges')
    })

    // Request init (0-219) and index (220-874) BEFORE the stream finishes
    const initOp = transport(`${baseUrl}&range=0-219`, { headers: {} })
    const indexOp = transport(`${baseUrl}&range=220-874`, { headers: {} })

    // Deliver only the first 1024 bytes — init and index must resolve immediately!
    enqueueChunk(fullData.subarray(0, 1024))
    const [initRes, indexRes] = await Promise.all([initOp.promise, indexOp.promise])
    assert.equal(initRes.fromCache, true)
    assert.equal(indexRes.fromCache, true)
    assert.deepEqual(new Uint8Array(initRes.data), fullData.subarray(0, 220))
    assert.deepEqual(new Uint8Array(indexRes.data), fullData.subarray(220, 875))

    // Now request Segment 0 (875-200000) and duplicate init (0-219)
    const dupInitRes = await transport(`${baseUrl}&range=0-219`, { headers: {} }).promise
    assert.equal(dupInitRes.fromCache, true)
    assert.deepEqual(new Uint8Array(dupInitRes.data), fullData.subarray(0, 220))

    const seg0Op = transport(`${baseUrl}&range=875-200000`, { headers: {} })
    enqueueChunk(fullData.subarray(1024))
    closeStream()
    const seg0Res = await seg0Op.promise
    assert.equal(seg0Res.fromCache, true)
    assert.deepEqual(new Uint8Array(seg0Res.data), fullData.subarray(875, 200001))
    assert.equal(baseCalls, 0)
  } finally {
    globalThis.window = origWindow
    clearMediaPrefixCache()
  }
})

test('prefetches through the native plugin on iOS', { timeout: 10_000 }, async () => {
  clearMediaPrefixCache()
  const baseUrl = 'https://rr1---sn-a.googlevideo.com/videoplayback?id=ios&itag=248&lmt=1&clen=400000'
  const { Capacitor, webkit, window: origWindow } = globalThis
  const { PluginHeaders, nativePromise } = Capacitor
  const requests = []
  process.env.IS_IOS = 'true'
  process.env.IS_CAPACITOR = 'true'
  globalThis.webkit = { messageHandlers: { bridge: {} } }
  Capacitor.PluginHeaders = [{ name: 'SabrHttp', methods: ['prepare', 'abort'].map(name => ({ name, rtype: 'promise' })) }]
  Capacitor.nativePromise = async (_plugin, method, options) => {
    requests.push([method, new URL(options.url).searchParams.get('range')])
    return { requestId: 1 }
  }
  globalThis.window = /** @type {any} */ ({
    fetch: async url => {
      requests.push(url)
      return new Response(new Uint8Array(1000), { headers: { 'content-length': '1000' } })
    }
  })

  try {
    await prefetchVisionOsMedia('vid-ios', {
      streamingData: {
        adaptiveFormats: [{
          itag: 248,
          url: baseUrl,
          mimeType: 'video/webm; codecs="vp9"',
          bitrate: 500_000,
          width: 1280,
          height: 720,
          fps: 30,
          initRange: { start: '0', end: '219' },
          indexRange: { start: '220', end: '874' },
          contentLength: '400000',
        }]
      }
    }, { defaultQuality: '720', defaultVideoFormat: 'dash', preferredVideoCodec: 'auto', networkQualityLimit: 'none' })
    const transport = createCachedMediaTransport(fakeShaka, () => { throw new Error('The prefetched range was not used') })
    const { fromCache } = await transport(`${baseUrl}&range=0-219`, { headers: {} }).promise
    assert.equal(fromCache, true)
    assert.deepEqual(requests, [['prepare', requests[0][1]], '/_opentubex_sabr/1'])
  } finally {
    delete process.env.IS_IOS
    delete process.env.IS_CAPACITOR
    Object.assign(Capacitor, { PluginHeaders, nativePromise })
    globalThis.webkit = webkit
    globalThis.window = origWindow
    clearMediaPrefixCache()
  }
})

test('createCachedMediaTransport falls back cleanly to basePlugin when prefetch gets 403', async () => {
  clearMediaPrefixCache()
  const baseUrl = 'https://rr1---sn-a.googlevideo.com/videoplayback?id=refused1&itag=248&lmt=100&clen=400000'
  const origWindow = globalThis.window
  globalThis.window = /** @type {any} */ ({
    // Enough bytes to cover the request, so only the refusal itself makes the player fall back
    fetch: async () => new Response(new Uint8Array(1000).fill(1), { status: 403 })
  })

  try {
    await prefetchVisionOsMedia('vid00000002', {
      streamingData: {
        adaptiveFormats: [{
          itag: 248,
          url: baseUrl,
          mimeType: 'video/webm; codecs="vp9"',
          bitrate: 500_000,
          width: 1280,
          height: 720,
          fps: 30,
          initRange: { start: '0', end: '219' },
          indexRange: { start: '220', end: '874' },
          contentLength: '400000',
        }]
      }
    }, {
      defaultQuality: '720',
      defaultVideoFormat: 'dash',
      preferredVideoCodec: 'auto',
      networkQualityLimit: 'none',
    })

    let baseCalled = 0
    const transport = createCachedMediaTransport(fakeShaka, (uri, req) => {
      baseCalled++
      return new fakeShaka.util.AbortableOperation(Promise.resolve({
        uri,
        originalUri: uri,
        data: new Uint8Array([1, 2, 3]).buffer,
        status: 200,
        headers: {},
        originalRequest: req,
      }))
    })

    const res = await transport(`${baseUrl}&range=0-219`, { headers: {} }).promise
    assert.equal(baseCalled, 1)
    assert.deepEqual(new Uint8Array(res.data), new Uint8Array([1, 2, 3]))
  } finally {
    globalThis.window = origWindow
    clearMediaPrefixCache()
  }
})

test('createCachedMediaTransport falls back when the prefetch returned fewer bytes than the player asks for', async () => {
  clearMediaPrefixCache()
  const baseUrl = 'https://rr1---sn-a.googlevideo.com/videoplayback?id=short001&itag=248&lmt=100&clen=400000'
  const origWindow = globalThis.window
  globalThis.window = /** @type {any} */ ({
    fetch: async () => new Response(new Uint8Array(100), { status: 200 })
  })

  try {
    await prefetchVisionOsMedia('vid00000003', {
      streamingData: {
        adaptiveFormats: [{
          itag: 248,
          url: baseUrl,
          mimeType: 'video/webm; codecs="vp9"',
          bitrate: 500_000,
          width: 1280,
          height: 720,
          fps: 30,
          initRange: { start: '0', end: '219' },
          indexRange: { start: '220', end: '874' },
          contentLength: '400000',
        }]
      }
    }, {
      defaultQuality: '720',
      defaultVideoFormat: 'dash',
      preferredVideoCodec: 'auto',
      networkQualityLimit: 'none',
    })

    const network = new Uint8Array(220).fill(7)
    let baseCalls = 0
    const transport = createCachedMediaTransport(fakeShaka, () => {
      baseCalls++
      return new fakeShaka.util.AbortableOperation(Promise.resolve({ data: network.buffer, fromCache: false }))
    })
    const response = await transport(`${baseUrl}&range=0-219`, { headers: {} }).promise
    assert.equal(baseCalls, 1)
    assert.equal(response.fromCache, false)
    assert.equal(response.data.byteLength, 220)
  } finally {
    globalThis.window = origWindow
    clearMediaPrefixCache()
  }
})

test('createCachedMediaTransport falls back when the server ignored the requested range', async () => {
  clearMediaPrefixCache()
  const baseUrl = 'https://rr1---sn-a.googlevideo.com/videoplayback?id=whole001&itag=248&lmt=100&clen=4000000'
  const origWindow = globalThis.window
  globalThis.window = /** @type {any} */ ({
    // The whole file instead of the requested prefix
    fetch: async () => new Response(new Uint8Array(4_000_000).fill(9), { status: 200, headers: { 'content-length': '4000000' } })
  })

  try {
    await prefetchVisionOsMedia('vid00000004', {
      streamingData: {
        adaptiveFormats: [{
          itag: 248,
          url: baseUrl,
          mimeType: 'video/webm; codecs="vp9"',
          bitrate: 500_000,
          width: 1280,
          height: 720,
          fps: 30,
          initRange: { start: '0', end: '219' },
          indexRange: { start: '220', end: '874' },
          contentLength: '4000000',
        }]
      }
    }, {
      defaultQuality: '720',
      defaultVideoFormat: 'dash',
      preferredVideoCodec: 'auto',
      networkQualityLimit: 'none',
    })

    let baseCalls = 0
    const transport = createCachedMediaTransport(fakeShaka, () => {
      baseCalls++
      return new fakeShaka.util.AbortableOperation(Promise.resolve({ data: new ArrayBuffer(220), fromCache: false }))
    })
    const response = await transport(`${baseUrl}&range=0-219`, { headers: {} }).promise
    assert.equal(baseCalls, 1)
    assert.equal(response.fromCache, false)
  } finally {
    globalThis.window = origWindow
    clearMediaPrefixCache()
  }
})

test('createCachedMediaTransport falls back when a small response ignored the requested range', async () => {
  clearMediaPrefixCache()
  const baseUrl = 'https://rr1---sn-a.googlevideo.com/videoplayback?id=small001&itag=248&lmt=100&clen=2000'
  const origWindow = globalThis.window
  globalThis.window = /** @type {any} */ ({
    // The whole 2,000-byte file instead of the requested 875-byte index prefix
    fetch: async () => new Response(new Uint8Array(2000).fill(9), { status: 200, headers: { 'content-length': '2000' } })
  })

  try {
    await prefetchVisionOsMedia('vid00000005', {
      streamingData: {
        adaptiveFormats: [{
          itag: 248,
          url: baseUrl,
          mimeType: 'video/webm; codecs="vp9"',
          bitrate: 500_000,
          width: 1280,
          height: 720,
          fps: 30,
          initRange: { start: '0', end: '219' },
          indexRange: { start: '220', end: '874' },
          contentLength: '2000',
        }]
      }
    }, {
      indexOnly: true,
      defaultQuality: '720',
      defaultVideoFormat: 'dash',
      preferredVideoCodec: 'auto',
      networkQualityLimit: 'none',
    })

    let baseCalls = 0
    const transport = createCachedMediaTransport(fakeShaka, () => {
      baseCalls++
      return new fakeShaka.util.AbortableOperation(Promise.resolve({ data: new ArrayBuffer(220), fromCache: false }))
    })
    const response = await transport(`${baseUrl}&range=0-219`, { headers: {} }).promise
    assert.equal(baseCalls, 1)
    assert.equal(response.fromCache, false)
  } finally {
    globalThis.window = origWindow
    clearMediaPrefixCache()
  }
})

test('createCachedMediaTransport falls back when a resumed segment arrives without a declared length', async () => {
  clearMediaPrefixCache()
  const baseUrl = 'https://rr1---sn-a.googlevideo.com/videoplayback?id=resume01&itag=136&lmt=100&clen=60000'
  // A 3-segment sidx box at offset 700: [0s, 5s) 10,000 bytes, [5s, 10s) 20,000 bytes, [10s, 15s) 15,000 bytes
  const sidxOffset = 700
  const boxSize = 32 + 3 * 12
  const prefix = new Uint8Array(sidxOffset + boxSize)
  const view = new DataView(prefix.buffer, sidxOffset)
  view.setUint32(0, boxSize)
  view.setUint32(4, 0x73696478) // 'sidx'
  view.setUint32(12, 1) // reference_ID
  view.setUint32(16, 1000) // timescale
  view.setUint16(30, 3) // 3 segments
  for (const [i, size] of [10000, 20000, 15000].entries()) {
    view.setUint32(32 + i * 12, size)
    view.setUint32(36 + i * 12, 5000)
  }
  const segmentStart = sidxOffset + boxSize + 10000
  const segmentEnd = segmentStart + 20000 - 1

  let segmentRequested
  const segmentFetched = new Promise(resolve => { segmentRequested = resolve })
  const origWindow = globalThis.window
  globalThis.window = /** @type {any} */ ({
    fetch: async (url) => {
      if (new URL(url).searchParams.get('range') === `0-${prefix.byteLength - 1}`) {
        return new Response(prefix, { status: 200, headers: { 'content-length': String(prefix.byteLength) } })
      }
      segmentRequested()
      // The file from its start, without a length that would show it ignored the range
      return new Response(new Uint8Array(20000).fill(7), { status: 200 })
    }
  })

  try {
    await prefetchVisionOsMedia('vid00000006', {
      streamingData: {
        adaptiveFormats: [{
          itag: 136,
          url: baseUrl,
          mimeType: 'video/mp4; codecs="avc1.64001f"',
          bitrate: 500_000,
          width: 1280,
          height: 720,
          fps: 30,
          initRange: { start: '0', end: '699' },
          indexRange: { start: String(sidxOffset), end: String(sidxOffset + boxSize - 1) },
          contentLength: '60000',
        }]
      }
    }, {
      startTime: 7.2,
      defaultQuality: '720',
      defaultVideoFormat: 'dash',
      preferredVideoCodec: 'auto',
      networkQualityLimit: 'none',
    })
    await segmentFetched
    await new Promise(resolve => setTimeout(resolve, 10))

    let baseCalls = 0
    const transport = createCachedMediaTransport(fakeShaka, () => {
      baseCalls++
      return new fakeShaka.util.AbortableOperation(Promise.resolve({ data: new ArrayBuffer(20000), fromCache: false }))
    })
    const response = await transport(`${baseUrl}&range=${segmentStart}-${segmentEnd}`, { headers: {} }).promise
    assert.equal(baseCalls, 1)
    assert.equal(response.fromCache, false)
  } finally {
    globalThis.window = origWindow
    clearMediaPrefixCache()
  }
})

test('prefetches the codec that the player will choose, unless the video was left meanwhile', async () => {
  // A GPU that decodes AV1 up to 1440p, on a device without 10-bit AV1. Queries for the last video wait.
  let answerQueries = () => {}
  const queriesAnswered = new Promise(resolve => { answerQueries = resolve })
  Object.defineProperty(globalThis.navigator, 'mediaCapabilities', {
    configurable: true,
    value: {
      decodingInfo: async config => {
        if (config.video?.framerate === 24) await queriesAnswered
        return {
          supported: !config.video?.contentType.includes('.10'),
          smooth: true,
          powerEfficient: !(config.video?.height > 1440)
        }
      }
    }
  })
  const video = (itag, codecs, width, height, bitrate) => ({
    itag,
    url: `https://rr1---sn-a.googlevideo.com/videoplayback?id=v1&itag=${itag}&lmt=1`,
    mimeType: `video/mp4; codecs="${codecs}"`,
    bitrate,
    width,
    height,
    fps: 30,
  })
  const formats = [
    video(401, 'av01.0.12M.08', 3840, 2160, 9_000_000),
    video(400, 'av01.0.12M.08', 2560, 1440, 5_000_000),
    video(399, 'av01.0.08M.08', 1920, 1080, 1_700_000),
    video(137, 'avc1.640028', 1920, 1080, 4_000_000),
    video(134, 'avc1.4d401e', 640, 360, 500_000),
  ]
  const vp9 = video(248, 'vp9', 1920, 1080, 2_500_000)
  const pick = async (available, defaultQuality, fallbackVideoCodec) => (await selectPrefetchFormats(available, {
    defaultQuality,
    defaultVideoFormat: 'dash',
    preferredVideoCodec: 'vp9',
    fallbackVideoCodec,
    networkQualityLimit: 'none',
  })).video?.itag

  try {
    assert.equal(await pick([...formats, vp9], '2160', 'auto'), 248)
    assert.equal(await pick([...formats, vp9], '2160', 'av1'), 400)
    assert.equal(await pick([...formats, vp9], '1080', 'av1'), 248)
    assert.equal(await pick(formats, '1080', 'h264'), 137)
    // Without the preferred codec, resolutions that the fallback lacks stay available in the others
    assert.equal(await pick(formats, '360', 'av1'), 134)
    // The player drops codecs that the device can't decode before it chooses one
    const av1Unsupported = [video(699, 'av01.0.09M.10', 1920, 1080, 1_900_000), formats[3]]
    assert.equal(await pick(av1Unsupported, '1080', 'av1'), 137)
    assert.equal(await pick(av1Unsupported, 'auto', 'av1'), 137)
    // It then plays a lower resolution of the preferred codec
    const vp9Hdr = video(335, 'vp09.02.41.10', 1920, 1080, 3_000_000)
    assert.equal(await pick([vp9Hdr, video(334, 'vp09.02.31.08', 1280, 720, 1_500_000), formats[3]], '1080', 'auto'), 334)
    // The fallback only plays resolutions above all of the preferred codec's
    const vp9WithGap = [video(243, 'vp9', 640, 360, 400_000), video(313, 'vp9', 3840, 2160, 15_000_000)]
    assert.equal(await pick([...vp9WithGap, formats[2]], '1080', 'av1'), 243)
    const unsupportedVp9 = video(337, 'vp09.02.51.10', 3840, 2160, 16_000_000)
    assert.equal(await pick([video(243, 'vp09.00.21.08', 640, 360, 400_000), unsupportedVp9, formats[2]], '1080', 'av1'), 399)
    // Ultrawide videos count as the quality of their 16:9 equivalent
    assert.equal(await pick([video(271, 'vp9', 2560, 1080, 6_000_000), video(247, 'vp9', 1280, 720, 1_400_000)], '1080', 'auto'), 247)

    // Leaving a video while its queries are pending keeps its prefetch from starting
    const requests = []
    const origWindow = globalThis.window
    globalThis.window = /** @type {any} */ ({
      fetch: async url => {
        requests.push(new URL(url).searchParams.get('id'))
        return new Response(new Uint8Array(1), { status: 200 })
      }
    })
    try {
      const prefetch = (id, kind) => prefetchVisionOsMedia(id, {
        streamingData: {
          adaptiveFormats: [{
            ...video(399, 'av01.0.08M.08', 1920, 1080, 1_700_000),
            url: `https://rr1---sn-a.googlevideo.com/videoplayback?id=${id}&itag=399&lmt=1`,
            fps: id === 'left' ? 24 : 30,
            indexRange: { start: 100, end: 200 },
          }]
        }
      }, { kind, defaultQuality: '1080', defaultVideoFormat: 'dash', preferredVideoCodec: 'auto', fallbackVideoCodec: 'auto', networkQualityLimit: 'none' })
      const pending = [prefetch('left', 'upcoming'), prefetch('left', 'intent')]
      await prefetch('opened', 'intent')
      answerQueries()
      await Promise.all(pending)
      assert.deepEqual([...new Set(requests)], ['opened'])
    } finally {
      globalThis.window = origWindow
    }
  } finally {
    delete globalThis.navigator.mediaCapabilities
  }
})
