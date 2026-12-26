import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { promisify } from 'node:util'

const TYPES = {
  '.mpd': 'application/dash+xml',
  '.m3u8': 'application/x-mpegurl',
  '.ts': 'video/mp2t',
  '.vtt': 'text/vtt',
}
const CAPTIONS = Buffer.from('WEBVTT\n\n00:00.000 --> 00:10.000\nCast subtitle test\n')

/**
 * Serves the demo video as MP4, DASH, and HLS, and its tracks on their own,
 * to a real Cast or FCast receiver. `requests` lists what was fetched.
 * @param {import('node:test').TestContext} t
 */
export async function serveCastMedia(t) {
  const directory = await mkdtemp(path.join(tmpdir(), 'otx-cast-media-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const file = name => path.join(directory, name)
  const convert = (input, options, output) => promisify(execFile)('ffmpeg', ['-v', 'error', '-i', input, ...options, file(output)])
  await convert(path.resolve('e2e/fixtures/media/demo.webm'), ['-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-movflags', '+faststart'], 'video.mp4')
  for (const [options, output] of [
    [['-map', '0:v:0'], 'video-only.mp4'],
    [['-map', '0:a:0'], 'audio.m4a'],
    [['-f', 'dash', '-seg_duration', '3'], 'manifest.mpd'],
    [['-f', 'hls', '-hls_time', '3', '-hls_list_size', '0'], 'manifest.m3u8'],
  ]) {
    await convert(file('video.mp4'), ['-c', 'copy', ...options], output)
  }

  const requests = []
  const server = createServer(async (request, response) => {
    try {
      const filename = new URL(request.url, 'http://localhost').pathname.slice(1)
      assert.ok(!filename.includes('/') && !filename.includes('..'))
      const data = filename === 'caption.vtt' ? CAPTIONS : await readFile(file(filename))
      requests.push({ filename, range: request.headers.range })
      const match = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '')
      const start = match ? Number(match[1]) : 0
      const end = match && match[2] ? Math.min(Number(match[2]), data.length - 1) : data.length - 1
      response.writeHead(match ? 206 : 200, {
        'content-type': TYPES[path.extname(filename)] ?? 'video/mp4',
        'accept-ranges': 'bytes',
        'content-length': end - start + 1,
        ...(match ? { 'content-range': `bytes ${start}-${end}/${data.length}` } : {})
      })
      response.end(request.method === 'HEAD' ? undefined : data.subarray(start, end + 1))
    } catch { response.writeHead(404).end() }
  })
  const url = await listen(t, server)
  const dash = (await readFile(file('manifest.mpd'), 'utf8')).replace(/(<MPD[^>]*>)/, `$1<BaseURL>${url}/</BaseURL>`)
  return {
    url,
    requests,
    sources: [
      { url: `${url}/video.mp4`, contentType: 'video/mp4' },
      { url: `data:application/dash+xml;charset=UTF-8,${encodeURIComponent(dash)}`, contentType: 'application/dash+xml' },
      { url: `${url}/manifest.m3u8`, contentType: 'application/x-mpegurl' },
    ],
  }
}

/** Starts a local server for the test and returns its origin. */
export async function listen(t, server) {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  return `http://127.0.0.1:${server.address().port}`
}

/** Finds the receiver chosen for the test. */
export async function findReceiver(manager, name) {
  const device = (await manager.discover()).find(device => device.name === name)
  assert.ok(device, `Test receiver ${name} must be discoverable`)
  return device
}

/** Polls the playback state until it fits. */
export async function waitForPlayback(manager, castId, predicate) {
  let state
  for (let attempt = 0; attempt < 75; attempt++) {
    state = await manager.status(1, castId)
    if (predicate(state)) return state
    await setTimeout(200)
  }
  assert.fail(`The receiver did not reach the expected playback state: ${JSON.stringify(state)}`)
}
