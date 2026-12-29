import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { FcastManager } from '../../src/main/fcast.js'
import { findReceiver, serveCastMedia, waitForPlayback } from '../helpers/cast-media.mjs'

const deviceName = process.env.OPENTUBEX_FCAST_TEST_DEVICE

// Run by hand with the receiver's name in OPENTUBEX_FCAST_TEST_DEVICE, which
// prevents taking over another receiver on the LAN. Needs FFmpeg and an E2E build.
test('FCast receiver plays MP4, DASH and HLS through the relay', { skip: !deviceName, timeout: 180_000 }, async t => {
  const { url: upstreamUrl, requests, sources } = await serveCastMedia(t)
  const manager = new FcastManager(path.resolve('dist-e2e/opentubex-cast'))
  t.after(() => manager.stop())
  const device = await findReceiver(manager, deviceName)
  const eventually = (castId, predicate) => waitForPlayback(manager, castId, predicate)

  for (const source of sources) {
    const requestCount = requests.length
    const result = await manager.start(1, { deviceId: device.id, source, title: 'OpenTubeX FCast integration test', startSeconds: 1, paused: false, playbackRate: 1 },
      () => ({}), async url => url.origin === upstreamUrl ? [{ address: '127.0.0.1', family: 4 }] : null, fetch)
    assert.ok(result.castId, JSON.stringify(result))
    const id = result.castId
    await eventually(id, state => state.connected && !state.paused && state.duration >= 29 && state.currentTime >= 1 && state.currentTime <= 6)
    assert.ok(requests.slice(requestCount).some(({ filename }) => source.contentType === 'video/mp4'
      ? filename === 'video.mp4'
      : source.contentType === 'application/dash+xml' ? filename.startsWith('chunk-') : filename.endsWith('.ts')))
    assert.equal((await manager.control(1, id, 'pause')).error, undefined)
    await eventually(id, state => state.paused)
    assert.equal((await manager.control(1, id, 'play')).error, undefined)
    await eventually(id, state => !state.paused)
    assert.equal((await manager.control(1, id, 'seek', 15)).error, undefined)
    await eventually(id, state => !state.paused && state.currentTime >= 14.5 && state.currentTime <= 18)
    assert.ok(Math.abs((await manager.control(1, id, 'volume', 0.4)).volume - 0.4) < 0.0001)
    assert.equal((await manager.control(1, id, 'mute', true)).muted, true)
    assert.equal((await manager.control(1, id, 'mute', false)).volume, 0.4)
    const stopped = await manager.stop(1, id)
    assert.equal(stopped.connected, false)
    assert.ok(stopped.currentTime >= 15)
    console.log(`Verified ${source.contentType}: fetch, playback, pause, resume, seek, volume, mute, stop`)
  }

  // Natural completion is reported separately from a stop.
  const ending = await manager.start(1, { deviceId: device.id, source: { url: `${upstreamUrl}/video.mp4`, contentType: 'video/mp4' }, title: 'OpenTubeX FCast completion test', startSeconds: 25, paused: false, playbackRate: 1 },
    () => ({}), async url => url.origin === upstreamUrl ? [{ address: '127.0.0.1', family: 4 }] : null, fetch)
  assert.ok(ending.castId, JSON.stringify(ending))
  await eventually(ending.castId, state => state.connected && state.ended)
  await manager.stop(1, ending.castId)
  console.log('Verified natural completion')
})
