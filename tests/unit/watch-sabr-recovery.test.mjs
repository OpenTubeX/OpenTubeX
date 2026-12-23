import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { loadPlayerErrorRecoveryMethods } from '../helpers/watch-player-error-recovery.mjs'
import { createPlaybackRecovery } from '../../src/renderer/views/Watch/playbackRecovery.js'

const watchSource = readFileSync(new URL('../../src/renderer/views/Watch/Watch.js', import.meta.url), 'utf8')
const start = watchSource.indexOf('    isSabrVideoStream() {')
const end = watchSource.indexOf('\n    /**', watchSource.indexOf('    isSabrAudioStream() {'))
const MANIFEST_TYPE_SABR = 'application/sabr+json'
const RELOAD_ERROR = '[PLAYER_ERROR: SABR_RELOAD] Unable to recover the video stream'

/**
 * The watch view's SABR recovery, with reloads and stream switches recorded instead of performed
 * @param {{ format?: 'dash' | 'audio', legacyFormats?: object[], engineFallback?: boolean }} [options]
 */
function createView({ format = 'dash', legacyFormats = [], engineFallback = false } = {}) {
  const streamTypes = vm.runInNewContext(`({${watchSource.slice(start, end)}})`, { MANIFEST_TYPE_SABR })
  const methods = loadPlayerErrorRecoveryMethods({ console: { warn () {}, error () {} } })
  return {
    ...streamTypes,
    ...methods,
    videoId: 'video',
    isLoading: false,
    isPostLiveDvr: false,
    activeFormat: format,
    manifestMimeType: MANIFEST_TYPE_SABR,
    activePlaybackEngine: 'built-in',
    legacyFormats,
    errorMessage: '',
    playbackRecovery: createPlaybackRecovery(),
    reloads: [],
    t: key => key,
    getTimestamp: () => 0,
    showStreamRecoveryNotice () {},
    handleWatchProgressAutoSaveWhenProgressEnabled () {},
    setPlayerHandoffState () {},
    forgetPlayerHandoffState () {},
    enableLegacyFormat () { this.activeFormat = 'legacy' },
    async performSabrReload (_payload, message) { this.reloads.push(message) },
    async tryPlaybackEngineFallback () {
      if (!engineFallback) return false
      this.activePlaybackEngine = 'yt-dlp'
      return true
    },
  }
}

test('SABR media withheld again after a reload falls back instead of reloading', async () => {
  // A session pending attestation only gets media up to the same point in the video
  const view = createView({ engineFallback: true })
  await view.onPlayerReloadRequested({ mediaWithheld: true })
  await view.onPlayerReloadRequested({ mediaWithheld: true })
  assert.equal(view.reloads.length, 1)
  assert.equal(view.activePlaybackEngine, 'yt-dlp')
  assert.equal(view.errorMessage, '')
})

// Audio formats never reload SABR streams, but YouTube stops their audio too
for (const format of ['dash', 'audio']) {
  test(`a SABR session that new PO tokens left unattested switches engines in the ${format} format`, async () => {
    const view = createView({ format, engineFallback: true })
    await view.onSabrAttestationFailed({})
    assert.deepEqual(view.reloads, [])
    assert.equal(view.activePlaybackEngine, 'yt-dlp')
    assert.equal(view.activeFormat, format)
    assert.equal(view.errorMessage, '')
  })
}

test('an unattested SABR video switches to the legacy formats when they are available', async () => {
  const view = createView({ legacyFormats: [{ itag: 18 }], engineFallback: true })
  await view.onSabrAttestationFailed({})
  assert.equal(view.activeFormat, 'legacy')
  assert.equal(view.activePlaybackEngine, 'built-in')
})

test('an unattested SABR session without other streams keeps playing what YouTube still sends', async () => {
  const view = createView()
  await view.onSabrAttestationFailed({})
  assert.deepEqual(view.reloads, [])
  assert.equal(view.activeFormat, 'dash')
  assert.equal(view.errorMessage, '')
})

test('withheld SABR audio without another engine reports the terminal error', async () => {
  const view = createView({ format: 'audio' })
  await view.onPlayerReloadRequested({ mediaWithheld: true })
  assert.deepEqual(view.reloads, [])
  assert.equal(view.activeFormat, 'audio')
  assert.ok(view.errorMessage.startsWith(RELOAD_ERROR))
})
