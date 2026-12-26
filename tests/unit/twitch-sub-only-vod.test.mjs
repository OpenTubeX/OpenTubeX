import assert from 'node:assert/strict'
import test from 'node:test'

import { fetchTwitchLiveVod, fetchTwitchSubOnlyVod } from '../../src/twitchSubOnlyVod.js'

const ARCHIVE = 'https://example.cloudfront.net/archive-key'
const PLAYLIST = '#EXTM3U\n#EXTINF:10,\nsegment-1.ts\n'

/** A transport stream packet whose H.264 parameters give the codec. */
function segment(header = 0x67, profile = 0x64, constraints = 0, level = 0x28) {
  const bytes = Buffer.alloc(188)
  bytes[0] = 0x47
  Buffer.from([0, 0, 1, header, profile, constraints, level]).copy(bytes, 24)
  return bytes
}

/**
 * Answers the query for a video and requests for its files, and refuses all others.
 * @param {object} video what Twitch tells about the video
 * @param {Record<string, BodyInit | ((options: RequestInit) => Response | Promise<Response>)>} files by the end of their URL
 */
function vodFetcher(video, files) {
  const requests = []
  const fetcher = async (url, options) => {
    requests.push(url)
    if (url === 'https://gql.twitch.tv/gql') {
      return Response.json({ data: { video: { seekPreviewsURL: `${ARCHIVE}/storyboards/1.jpg`, ...video } } })
    }
    const file = Object.entries(files).find(([name]) => url.endsWith(name))?.[1]
    if (file === undefined) return new Response('', { status: 403 })
    return typeof file === 'function' ? file(options) : new Response(file)
  }
  return { fetcher, requests }
}

test('builds a playable HLS master from accessible Twitch VOD qualities', async () => {
  const { fetcher, requests } = vodFetcher({
    title: 'Subscriber archive',
    lengthSeconds: 10,
    broadcastType: 'ARCHIVE',
    seekPreviewsURL: 'https://example.cloudfront.net/cf_vods/archive-key/storyboards/metadata.json',
    owner: { login: 'example' },
  }, {
    '/storyboards/metadata.json': () => Response.json([
      { width: 80, height: 45, rows: 2, cols: 2, count: 5, images: ['low-0.jpg', 'low-1.jpg'] },
      { width: 160, height: 90, rows: 2, cols: 2, count: 5, images: ['0.jpg', '1.jpg'] },
    ]),
    '/720p60/index-dvr.m3u8': PLAYLIST,
    '/720p60/segment-1.ts': segment(),
  })

  const result = await fetchTwitchSubOnlyVod('12345', fetcher)
  assert.equal(result.video.title, 'Subscriber archive')
  assert.match(result.playlist, /#EXT-X-STREAM-INF:BANDWIDTH=5040000,CODECS="avc1\.640028,mp4a\.40\.2",RESOLUTION=1280x720,FRAME-RATE=60/)
  assert.match(result.playlist, /https:\/\/example\.cloudfront\.net\/archive-key\/720p60\/index-dvr\.m3u8/)
  assert.equal((result.playlist.match(/#EXT-X-STREAM-INF/g) ?? []).length, 1)
  assert.match(result.storyboardVtt, /00:00:00\.000 --> 00:00:02\.000\nhttps:\/\/example\.cloudfront\.net\/cf_vods\/archive-key\/storyboards\/0\.jpg#xywh=0,0,160,90/)
  assert.match(result.storyboardVtt, /00:00:02\.000 --> 00:00:04\.000\n.*0\.jpg#xywh=160,0,160,90/)
  assert.match(result.storyboardVtt, /00:00:08\.000 --> 00:00:10\.000\n.*1\.jpg#xywh=0,0,160,90/)
  assert.equal((result.storyboardVtt.match(/ --> /g) ?? []).length, 5)
  assert.doesNotMatch(result.storyboardVtt, /low-/)
  assert.equal(requests.length, 10)
})

test('unavailable or invalid seekbar previews do not prevent Twitch VOD playback', async t => {
  const valid = { width: 160, height: 90, rows: 2, cols: 2, count: 5, images: ['0.jpg', '1.jpg'] }
  const scenarios = [
    ['network error', () => { throw new Error('preview request failed') }],
    ['HTTP error', () => new Response('', { status: 403 })],
    ['invalid JSON', () => new Response('not JSON')],
    ['invalid metadata', () => Response.json({})],
    ['invalid dimensions', () => Response.json([{ ...valid, cols: 0 }])],
    ['unsafe image URL', () => Response.json([{ ...valid, images: ['http://localhost/private.jpg'] }])]
  ]
  for (const [name, previewResponse] of scenarios) {
    await t.test(name, async () => {
      const { fetcher } = vodFetcher({ lengthSeconds: 10, seekPreviewsURL: `${ARCHIVE}/storyboards/metadata.json` }, {
        '/storyboards/metadata.json': previewResponse,
        '/720p60/index-dvr.m3u8': PLAYLIST,
        '/720p60/segment-1.ts': segment(),
      })
      const result = await fetchTwitchSubOnlyVod('12345', fetcher)
      assert.equal(result.storyboardVtt, null)
      assert.match(result.playlist, /#EXT-X-STREAM-INF/)
    })
  }
})

test('stalled seekbar previews have a short deadline without preventing Twitch VOD playback', async t => {
  for (const stage of ['request', 'body']) {
    await t.test(stage, async t => {
      // Expire deadlines on demand instead of waiting for them.
      const deadlines = new Map()
      t.mock.method(AbortSignal, 'timeout', milliseconds => {
        const controller = new AbortController()
        deadlines.set(controller.signal, { milliseconds, expire: () => controller.abort(new DOMException('The operation timed out.', 'TimeoutError')) })
        return controller.signal
      })
      let previewSignal
      const { fetcher } = vodFetcher({ lengthSeconds: 10, seekPreviewsURL: `${ARCHIVE}/storyboards/metadata.json` }, {
        '/storyboards/metadata.json': options => {
          previewSignal = options.signal
          const stalled = () => new Promise((resolve, reject) => {
            previewSignal.addEventListener('abort', () => reject(previewSignal.reason), { once: true })
            deadlines.get(previewSignal).expire()
          })
          return stage === 'request' ? stalled() : { ok: true, json: stalled }
        },
        '/720p60/index-dvr.m3u8': PLAYLIST,
        '/720p60/segment-1.ts': segment(),
      })
      const result = await fetchTwitchSubOnlyVod('12345', fetcher)
      assert.ok(deadlines.get(previewSignal).milliseconds < 2000, 'Optional previews may delay playback for two seconds')
      assert.equal(previewSignal.aborted, true)
      assert.equal(result.storyboardVtt, null)
      assert.match(result.playlist, /#EXT-X-STREAM-INF/)
    })
  }
})

test('uses each Twitch transport stream quality’s declared H.264 codec', async () => {
  const firstPart = bytes => options => {
    assert.equal(options.headers.Range, 'bytes=0-65535')
    return new Response(bytes)
  }
  // A start code can end a packet, right before the 0x47 that starts the next one
  const packet = Buffer.alloc(188)
  packet[0] = 0x47
  packet[187] = 1
  const { fetcher } = vodFetcher({}, {
    '/chunked/index-dvr.m3u8': PLAYLIST,
    '/480p30/index-dvr.m3u8': PLAYLIST,
    // Encoders set the priority bits of the header differently
    '/chunked/segment-1.ts': firstPart(segment(0x27, 0x64, 0, 0x28)),
    '/480p30/segment-1.ts': firstPart(Buffer.concat([packet, segment(0x67, 0x4d, 0x40, 0x1f)])),
  })

  const result = await fetchTwitchSubOnlyVod('12345', fetcher)
  assert.match(result.playlist, /CODECS="avc1\.640028,mp4a\.40\.2"/)
  assert.match(result.playlist, /CODECS="avc1\.4D401F,mp4a\.40\.2"/)
})

test('keeps a Twitch VOD quality playable when its first segment is muted', async () => {
  const { fetcher, requests } = vodFetcher({}, {
    '/720p60/index-dvr.m3u8': '#EXTM3U\n#EXTINF:10,\n0-unmuted.ts\n',
    '/720p60/0-muted.ts': segment(),
  })

  const result = await fetchTwitchSubOnlyVod('12345', fetcher)
  assert.match(result.playlist, /CODECS="avc1\.640028,mp4a\.40\.2"/)
  assert.match(result.playlist, /\/720p60\/index-dvr\.m3u8/)
  assert.ok(requests.includes('https://example.cloudfront.net/archive-key/720p60/0-muted.ts'))
  assert.ok(!requests.some(url => url.endsWith('0-unmuted.ts')))
})

test('muted segment probing preserves directory names and signed query strings', async () => {
  const path = '/720p60/parts-unmuted/0-muted.ts?token=keep-unmuted'
  const { fetcher, requests } = vodFetcher({}, {
    '/720p60/index-dvr.m3u8': '#EXTM3U\n#EXTINF:10,\nparts-unmuted/0-unmuted.ts?token=keep-unmuted\n',
    [path]: segment(),
  })

  const result = await fetchTwitchSubOnlyVod('12345', fetcher)
  assert.match(result.playlist, /CODECS="avc1\.640028,mp4a\.40\.2"/)
  assert.ok(requests.includes(`${ARCHIVE}${path}`))
})

test('rejects an unsafe preview URL before fetching a quality', async () => {
  const { fetcher, requests } = vodFetcher({ seekPreviewsURL: 'https://localhost/private/storyboards/1.jpg' }, {})
  await assert.rejects(fetchTwitchSubOnlyVod('12345', fetcher), /preview host is invalid/)
  assert.equal(requests.length, 1)
})

test('reads an MP4 highlight codec from its playlist init segment', async () => {
  const box = (type, data) => {
    const result = Buffer.alloc(8 + data.length)
    result.writeUInt32BE(result.length)
    result.write(type, 4, 4, 'ascii')
    data.copy(result, 8)
    return result
  }
  const init = (type, profile, compatibility, level) => {
    const config = Buffer.from([1, profile, compatibility, 0, 0, 0, 0xb0, 0, 0, 0, 0, 0, level])
    const sample = box(type, Buffer.concat([Buffer.alloc(78), box('hvcC', config)]))
    return box('stsd', Buffer.concat([Buffer.alloc(4), Buffer.from([0, 0, 0, 1]), sample]))
  }
  const playlist = '#EXTM3U\n#EXT-X-MAP:URI="init-0.mp4"\n#EXTINF:4,\nsegment-0.mp4\n'
  const { fetcher, requests } = vodFetcher({ broadcastType: 'HIGHLIGHT' }, {
    '/360p30/highlight-12345.m3u8': playlist,
    '/720p60/highlight-12345.m3u8': playlist,
    '/360p30/init-0.mp4': init('hvc1', 1, 0x60, 93),
    '/720p60/init-0.mp4': init('hev1', 2, 0x40, 120),
  })

  const result = await fetchTwitchSubOnlyVod('12345', fetcher)
  assert.match(result.playlist, /CODECS="hvc1\.1\.6\.L93\.B0,mp4a\.40\.2"/)
  assert.match(result.playlist, /CODECS="hev1\.2\.2\.L120\.B0,mp4a\.40\.2"/)
  assert.match(result.playlist, /\/360p30\/highlight-12345\.m3u8/)
  assert.ok(requests.includes(`${ARCHIVE}/360p30/init-0.mp4`))
})

test('finds the recording of an ongoing broadcast, which keeps every segment since its start', async () => {
  let archiveVideo = null
  const fetcher = async (url, options) => {
    if (url === 'https://gql.twitch.tv/gql') {
      assert.match(JSON.parse(options.body).query, /user\(login: "example"\)/)
      return Response.json({ data: { user: { stream: { createdAt: '2026-01-01T00:00:00Z', archiveVideo } } } })
    }
    if (url.endsWith('/chunked/index-dvr.m3u8')) {
      return new Response('#EXTM3U\n#EXT-X-PLAYLIST-TYPE:EVENT\n#EXT-X-MAP:URI="init-0.mp4"\n#EXTINF:10,\n0.mp4\n')
    }
    if (url.endsWith('/chunked/init-0.mp4')) {
      const avcC = Buffer.from([0, 0, 0, 12, ...Buffer.from('avcC'), 1, 0x64, 0, 0x28])
      const sample = Buffer.concat([Buffer.from([0, 0, 0, 98, ...Buffer.from('avc1')]), Buffer.alloc(78), avcC])
      return new Response(Buffer.concat([Buffer.from([0, 0, 0, 114, ...Buffer.from('stsd'), 0, 0, 0, 0, 0, 0, 0, 1]), sample]))
    }
    return new Response('', { status: 404 })
  }

  assert.equal(await fetchTwitchLiveVod('example', fetcher), null)

  archiveVideo = {
    id: '12345',
    status: 'RECORDED',
    broadcastType: 'ARCHIVE',
    seekPreviewsURL: 'https://example.cloudfront.net/archive-key/storyboards/12345-info.json'
  }
  assert.equal(await fetchTwitchLiveVod('example', fetcher), null)

  archiveVideo.status = 'RECORDING'
  assert.deepEqual(await fetchTwitchLiveVod('example', fetcher), {
    playlist: '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=8534000,CODECS="avc1.640028,mp4a.40.2",FRAME-RATE=60\nhttps://example.cloudfront.net/archive-key/chunked/index-dvr.m3u8\n',
    startedAt: Date.parse('2026-01-01T00:00:00Z')
  })
})

test('stops loading a Twitch VOD when the caller gives up', async () => {
  const controller = new AbortController()
  const signals = []
  const fetcher = (url, options) => {
    signals.push(options.signal)
    if (url === 'https://gql.twitch.tv/gql') {
      return Promise.resolve(Response.json({ data: { video: { lengthSeconds: 10, seekPreviewsURL: 'https://example.cloudfront.net/archive-key/storyboards/metadata.json' } } }))
    }
    // The previews and qualities stall until their request is aborted
    if (signals.length === 9) queueMicrotask(() => controller.abort())
    return new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true }))
  }

  await assert.rejects(fetchTwitchSubOnlyVod('12345', fetcher, controller.signal), { name: 'AbortError' })
  assert.equal(signals.length, 9)
  assert.ok(signals.every(signal => signal.aborted))
})
