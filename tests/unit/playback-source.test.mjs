import assert from 'node:assert/strict'
import test from 'node:test'
import { applySource, isSourceUsable, snapshotSource } from '../../src/renderer/helpers/player/playbackSource.js'

test('a saved source is usable until its streams expire, and only with streams', () => {
  const now = new Date(1_000_000)
  const source = { manifestSrc: null, legacyFormats: [{ url: 'https://media.test/legacy.mp4' }], streamingDataExpiryDate: new Date(1_000_001) }
  assert.equal(isSourceUsable(source, now), true)
  assert.equal(isSourceUsable({ ...source, streamingDataExpiryDate: new Date(999_999) }, now), false)
  assert.equal(isSourceUsable({ ...source, legacyFormats: [] }, now), false)
  assert.equal(isSourceUsable(null, now), false)
})

test('applying a partial source keeps the fields it does not have', () => {
  const view = {
    manifestSrc: 'old-manifest',
    manifestMimeType: 'application/dash+xml',
    sabrData: null,
    legacyFormats: [{ url: 'https://media.test/legacy.mp4' }],
    streamingDataExpiryDate: new Date(1),
    vrProjection: 'MESH',
    activePlaybackEngine: 'built-in',
    activePlaybackEngineVersion: null,
    activeFormat: 'dash',
  }
  const saved = snapshotSource(view)
  applySource(view, { manifestSrc: 'fresh-manifest', activeFormat: 'legacy' })
  assert.deepEqual(view, { ...saved, manifestSrc: 'fresh-manifest', activeFormat: 'dash' })
})
