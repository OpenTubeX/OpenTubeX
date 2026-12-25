import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { after } from 'node:test'
import { setImmediate as nextTurn, setTimeout } from 'node:timers/promises'
import { createMuxedMediaServer } from '../../src/main/dlnaMux.js'

const ffmpeg = process.env.FFMPEG_PATH ?? 'ffmpeg'
const available = spawnSync(ffmpeg, ['-version'], { stdio: 'ignore' }).status === 0 &&
  spawnSync('ffprobe', ['-version'], { stdio: 'ignore' }).status === 0
const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const close = server => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)) }

async function encodeTracks(size, seconds) {
  const directory = await mkdtemp(join(tmpdir(), 'otx-dlna-mux-'))
  after(() => rm(directory, { recursive: true, force: true }))
  const encode = async (input, codec, name) => {
    const file = join(directory, name)
    execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', input, '-t', String(seconds), ...codec,
      '-movflags', '+frag_keyframe+empty_moov+default_base_moof', file])
    return readFile(file)
  }
  return {
    directory,
    video: await encode(`testsrc2=size=${size}:rate=30`, ['-c:v', 'libx264', '-preset', 'ultrafast', '-g', '30'], 'video.mp4'),
    audio: await encode('sine=frequency=440', ['-c:a', 'aac'], 'audio.m4a'),
  }
}
const smallTracks = available && await encodeTracks('160x90', 20)

/** Serves the tracks through `answer` and merges them. Returns the merged stream's URL and its server. */
async function startMux(t, answer, options) {
  const upstream = createServer(answer)
  await listen(upstream)
  t.after(() => close(upstream))
  const base = `http://127.0.0.1:${upstream.address().port}`
  const relay = await createMuxedMediaServer(`${base}/video`, `${base}/audio`, '127.0.0.1', 'secret', {
    ffmpegPath: ffmpeg, resolveAddresses: async () => [{ address: '127.0.0.1', family: 4 }], ...options
  })
  await listen(relay)
  t.after(() => close(relay))
  return { relay, url: `http://127.0.0.1:${relay.address().port}/secret/video.mp4` }
}

test('streams a playable H.264/AAC merge before the source downloads finish', { skip: !available }, async t => {
  const { directory, video, audio } = smallTracks
  const playbackStarted = Promise.withResolvers()
  const { url } = await startMux(t, async (request, response) => {
    const bytes = request.url === '/video' ? video : audio
    const half = Math.floor(bytes.length / 2)
    response.writeHead(200, { 'content-length': bytes.length })
    response.write(bytes.subarray(0, half))
    await playbackStarted.promise
    response.end(bytes.subarray(half))
  }, { durationSeconds: 600 })
  assert.equal((await fetch(url.replace('secret', 'wrong'))).status, 404)
  assert.equal((await fetch(url, { headers: { Range: 'bytes=100-' } })).status, 416)
  const head = await fetch(url, { method: 'HEAD' })
  assert.equal(head.status, 200)
  assert.equal(head.headers.get('accept-ranges'), 'none')
  assert.equal(head.headers.get('content-length'), null)
  // Neither source can finish before this response arrives.
  const response = await fetch(url)
  assert.equal(response.status, 200)
  playbackStarted.resolve()
  const merged = Buffer.from(await response.arrayBuffer())
  assert.match(merged.subarray(0, 32).toString('ascii'), /ftyp/)
  await writeFile(join(directory, 'merged.mp4'), merged)
  const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', join(directory, 'merged.mp4')]))
  assert.deepEqual(probe.streams.map(stream => stream.codec_name).sort(), ['aac', 'h264'])
  // Renderers that read the header, such as Kodi, show the video's length instead of the fragments received so far.
  assert.equal(Math.round(Number(probe.format.duration)), 600)
  for (const stream of probe.streams) assert.equal(Math.round(Number(stream.duration)), 600)
  // GStreamer-based renderers read a fragmented movie's length from mehd instead.
  const mvhd = merged.indexOf('mvhd')
  const mehd = merged.indexOf('mehd')
  assert.ok(mehd > mvhd && mvhd > 0)
  assert.equal(Number(merged.readBigUInt64BE(mehd + 8)) / merged.readUInt32BE(mvhd + 16), 600)
  assert.equal(probe.streams.find(stream => stream.codec_name === 'h264').height, 90)
  execFileSync(ffmpeg, ['-v', 'error', '-i', join(directory, 'merged.mp4'), '-map', '0:v:0', '-map', '0:a:0', '-f', 'null', '-'])
})

test('a merged stream that stalls after its first output reports failure and closes', { skip: !available }, async t => {
  const { video, audio } = smallTracks
  const { relay, url } = await startMux(t, (request, response) => {
    const bytes = request.url === '/video' ? video : audio
    response.writeHead(200, { 'content-length': bytes.length })
    response.write(bytes.subarray(0, Math.floor(bytes.length / 2)))
    // Both tracks stop delivering data after enough fragments to begin playback.
  })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let resumeRenderer
  relay.on('request', (request, response) => {
    // Other local clients can probe the port; hold back only the stream request.
    if (request.url !== '/secret/video.mp4') return
    const write = response.write.bind(response)
    let backedUp = true
    // Deliver the initial bytes, then hold the pipe's drain event as a paused TV would.
    response.write = (...args) => {
      const written = write(...args)
      return backedUp ? false : written
    }
    resumeRenderer = () => { backedUp = false; response.emit('drain') }
  })
  const response = await fetch(url)
  assert.equal(response.status, 200)
  const reader = response.body.getReader()
  assert.ok((await reader.read()).value.length > 0)
  await nextTurn()
  t.mock.timers.tick(30_000)
  assert.equal(relay.muxFailed, false, 'Renderer backpressure must not trigger upstream recovery')
  resumeRenderer()
  await nextTurn()
  t.mock.timers.tick(14_999)
  assert.equal(relay.muxFailed, false)
  t.mock.timers.tick(1)
  assert.equal(relay.muxFailed, true, 'An idle mux requests complete-source recovery after initial playback')
  await assert.rejects(async () => {
    while (!(await reader.read()).done) { /* Drain bytes received before the timeout. */ }
  })
})

test('renderers that disconnect while paused free their merge slots', { skip: !available }, async t => {
  // More output than the pipe and stream buffers hold
  const { video, audio } = await encodeTracks('1280x720', 5)
  const { relay, url } = await startMux(t, (request, response) => { response.end(request.url === '/video' ? video : audio) }, { durationSeconds: 600 })
  // A paused TV never drains its socket.
  relay.prependListener('request', (_request, response) => {
    const write = response.write.bind(response)
    response.write = (...args) => { write(...args); return false }
  })
  // Two disconnected renderers would otherwise fill both slots.
  const deadline = AbortSignal.timeout(30_000)
  for (let attempt = 0; attempt < 3; attempt++) {
    const controller = new AbortController()
    let response
    do {
      response = await fetch(url, { signal: AbortSignal.any([controller.signal, deadline]) })
      // The FFmpeg process of an earlier renderer is still exiting.
      if (response.status === 503) await setTimeout(20, undefined, { signal: deadline })
    } while (response.status === 503)
    assert.equal(response.status, 200)
    controller.abort()
    await response.body.cancel().catch(() => {})
  }
})

test('a source that serves a manifest cannot make FFmpeg fetch the addresses in it', { skip: !available }, async t => {
  let canaryRequests = 0
  const canary = createServer((_request, response) => { canaryRequests++; response.writeHead(404).end() })
  await listen(canary)
  t.after(() => close(canary))
  const manifest = '<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT1S" ' +
    'minBufferTime="PT1S" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011"><Period><AdaptationSet mimeType="video/mp4">' +
    `<Representation id="1" bandwidth="1000"><BaseURL>http://127.0.0.1:${canary.address().port}/internal.mp4</BaseURL>` +
    '</Representation></AdaptationSet></Period></MPD>'
  const { url } = await startMux(t, (request, response) => {
    response.end(request.url === '/video' ? manifest : smallTracks.audio)
  })
  const response = await fetch(url)
  assert.equal(response.status, 502)
  assert.equal(canaryRequests, 0)
})

test('a missing mux executable produces an HTTP error and can be stopped', async t => {
  const relay = await createMuxedMediaServer('https://media.test/video', 'https://media.test/audio', '127.0.0.1', 'secret', { ffmpegPath: '/nonexistent/otx-ffmpeg' })
  await listen(relay)
  t.after(() => close(relay))
  assert.equal(relay.muxFailed, false)
  const response = await fetch(`http://127.0.0.1:${relay.address().port}/secret/video.mp4`)
  assert.equal(response.status, 502)
  assert.equal(relay.muxFailed, true)
})
