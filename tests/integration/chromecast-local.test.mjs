import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { ChromecastManager } from '../../src/main/chromecast.js'
import { createMuxedMediaServer } from '../../src/main/dlnaMux.js'
import { findReceiver, listen, serveCastMedia, waitForPlayback } from '../helpers/cast-media.mjs'

const deviceName = process.env.OPENTUBEX_CAST_TEST_DEVICE

// Run by hand with the receiver's name in OPENTUBEX_CAST_TEST_DEVICE, which
// prevents taking over another receiver on the LAN. Needs FFmpeg, an E2E build,
// and a Google-authenticated receiver; uncertified emulators are rejected.
test('authenticated Cast receiver plays MP4, DASH, HLS and shared merged tracks', { skip: !deviceName, timeout: 90_000 }, async t => {
  const { url: upstreamUrl, requests, sources } = await serveCastMedia(t)
  const merged = await createMuxedMediaServer(`${upstreamUrl}/video-only.mp4`, `${upstreamUrl}/audio.m4a`, '127.0.0.1', 'merged', {
    startSeconds: 0, ffmpegPath: 'ffmpeg'
  })
  const mergedOrigin = await listen(t, merged)
  const mergedUrl = `${mergedOrigin}/merged/video.mp4`
  const manager = new ChromecastManager(path.resolve('dist-e2e/opentubex-cast'))
  t.after(() => manager.stop())
  const device = await findReceiver(manager, deviceName)
  const eventually = (castId, predicate) => waitForPlayback(manager, castId, predicate)

  for (const source of [...sources, { url: mergedUrl, contentType: 'video/mp4' }]) {
    const requestCount = requests.length
    const result = await manager.start(1, {
      deviceId: device.id,
      source,
      title: 'OpenTubeX Cast integration test',
      startSeconds: 1,
      paused: false,
      playbackRate: 1,
      captions: [{ url: `${upstreamUrl}/caption.vtt`, label: 'English', language: 'en' }],
      captionIndex: null
    }, () => ({}), url => [upstreamUrl, mergedOrigin].includes(url.origin))
    assert.ok(result.castId, JSON.stringify(result))
    const id = result.castId
    await eventually(id, state => state.connected && !state.paused && state.duration >= 29 && state.currentTime >= 1 && state.currentTime <= 4 &&
      requests.slice(requestCount).some(request => source.url === mergedUrl
        ? request.filename === 'video-only.mp4'
        : source.contentType === 'video/mp4'
          ? request.filename === 'video.mp4'
          : source.contentType === 'application/dash+xml' ? request.filename.startsWith('chunk-') : request.filename.endsWith('.ts')))
    assert.equal((await manager.control(1, id, 'pause')).error, undefined)
    await eventually(id, state => state.paused)
    // Verify pause/resume before seeking; bridge unit tests separately cover
    // preserving a paused receiver's seek state.
    assert.equal((await manager.control(1, id, 'play')).error, undefined)
    await eventually(id, state => !state.paused)
    if (source.url !== mergedUrl) {
      assert.equal((await manager.control(1, id, 'seek', 15)).error, undefined)
      await eventually(id, state => !state.paused && state.currentTime >= 14.5 && state.currentTime <= 16)
    } else {
      // The shared merger streams fragmented MP4 without arbitrary byte ranges.
      // It is interoperable with Cast, while DASH/HLS remain the normal seekable path.
      assert.ok(requests.slice(requestCount).some(request => request.filename === 'audio.m4a'))
    }
    assert.ok(Math.abs((await manager.control(1, id, 'volume', 0.4)).volume - 0.4) < 0.0001)
    assert.equal((await manager.control(1, id, 'mute', true)).muted, true)
    const stopped = await manager.stop(1, id)
    assert.equal(stopped.connected, false)
    assert.ok(stopped.currentTime >= (source.url === mergedUrl ? 1 : 15))
    console.log(`Verified ${source.url === mergedUrl ? 'shared merged MP4' : source.contentType}: fetch, playback, pause, volume, mute, resume, stop${source.url === mergedUrl ? '' : ', seek'}`)
  }
  assert.ok(requests.some(request => request.filename === 'video.mp4' && request.range))
  assert.ok(requests.some(request => request.filename.startsWith('chunk-')))
  assert.ok(requests.some(request => request.filename.endsWith('.ts')))
})
