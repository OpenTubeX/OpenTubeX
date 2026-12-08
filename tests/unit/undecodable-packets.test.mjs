import assert from 'node:assert/strict'
import test from 'node:test'
import { getUndecodablePacketSkip, isRejectedPacketError } from '../../src/renderer/helpers/player/undecodablePackets.js'

/** @param {number} timestamp in microseconds */
function rejected(timestamp, kind = 'audio') {
  return {
    code: 3,
    message: `PipelineStatus::PIPELINE_ERROR_DECODE: Failed to send ${kind} packet for decoding: {timestamp=${timestamp} duration=23220 size=464 is_key_frame=1 encrypted=0}`
  }
}

test('restarts right after the rejected packet', () => {
  const skip = getUndecodablePacketSkip(rejected(19502931), 19.25, null)
  assert.equal(skip.restarts, 1)
  assert.equal(skip.position.toFixed(3), '19.536')
})

test('keeps the default handling for other media errors', () => {
  assert.equal(getUndecodablePacketSkip({ code: 3, message: 'CHUNK_DEMUXER_ERROR_APPEND_FAILED: Failure parsing MP4' }, 5, null), null)
  assert.equal(getUndecodablePacketSkip({ ...rejected(5_000_000), code: 4 }, 5, null), null)
  assert.equal(getUndecodablePacketSkip(null, 5, null), null)
  assert.equal(isRejectedPacketError({ code: 3, message: 'CHUNK_DEMUXER_ERROR_APPEND_FAILED: Failure parsing MP4' }), false)
  assert.equal(isRejectedPacketError(rejected(5_000_000)), true)
})

test('a timestamp far from the playback position restarts from the position instead', () => {
  assert.equal(getUndecodablePacketSkip(rejected(2_299_435_100), 2049.25, null).position, 2049.26)
})

test('restarts further after repeated failures and then reports the error', () => {
  // A video decoder decodes the same packet again from the keyframe before it
  const positions = []
  let skip = null
  for (let i = 0; i < 6; i++) {
    skip = getUndecodablePacketSkip(rejected(10_000_000, 'video'), skip?.position ?? 9.5, skip)
    if (skip === null) break
    positions.push(Math.round(skip.position * 100) / 100)
  }
  assert.deepEqual(positions, [10.03, 11.03, 13.03, 17.03, 25.03])
  assert.equal(skip, null)
})

for (const [label, timestamp] of [['far after', 30_000_000], ['before, such as after seeking back,', 5_000_000]]) {
  test(`a rejected packet ${label} the previous restart is new damage`, () => {
    const first = getUndecodablePacketSkip(rejected(10_000_000), 9.8, null)
    const skip = getUndecodablePacketSkip(rejected(timestamp), timestamp / 1_000_000 - 0.2, { ...first, restarts: 5 })
    assert.equal(skip.restarts, 1)
    assert.equal(skip.position.toFixed(2), (timestamp / 1_000_000 + 0.03).toFixed(2))
  })
}
