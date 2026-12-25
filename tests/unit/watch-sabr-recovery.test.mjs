import assert from 'node:assert/strict'
import test from 'node:test'
import { MAX_RELOADS_PER_VIDEO, MAX_SABR_RELOADS, createPlaybackRecovery } from '../../src/renderer/views/Watch/playbackRecovery.js'
import { loadWatch } from '../helpers/watch.mjs'

const MANIFEST_TYPE_SABR = 'application/sabr+json'
const logged = []
const { methods } = await loadWatch({
  MANIFEST_TYPE_SABR,
  console: { warn: message => logged.push(message), error () {} },
  getShortsCompletionState: () => ({}),
  navigator: { onLine: true },
  supportsYtDlp: true,
})
const RELOAD_ERROR = '[PLAYER_ERROR: SABR_RELOAD] Unable to recover the video stream'

/**
 * The watch view's SABR recovery, with reloads and stream switches recorded instead of performed
 * @param {{ format?: 'dash' | 'audio', legacyFormats?: object[], engineFallback?: boolean }} [options]
 */
function createView({ format = 'dash', legacyFormats = [], engineFallback = false } = {}) {
  return {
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

const LEGACY_FORMATS = [{ itag: 18 }]
const FAILURE = 'Refreshing SABR stream after playback error: [PLAYER_ERROR: 1002]'

/** Replays the player's events on a view that plays a SABR stream, and returns the format after each. */
async function replay(steps, { engineFallback = false, rejectReload = false, ...options } = {}) {
  const view = createView({ legacyFormats: LEGACY_FORMATS, ...options })
  Object.assign(view, {
    $refs: { player: null },
    $store: { getters: { getPlaybackEngineFallback: engineFallback } },
    tabRoute: { params: { id: view.videoId } },
    currentPlaybackRate: 1,
    currentTime: 0,
    playerHandoffState: null,
    preparingVideoLoadGeneration: null,
    refreshVisionOsStreams: null,
    streamRecoveryNotice: null,
    isAndroidTransientHttpRecoveryEnabled: () => false,
    isPlaybackPaused: () => false,
    prepareLegacyFormats: async () => view.legacyFormats.length > 0,
    preloadNextVideoStreams () {},
    updateCurrentChapter () {},
    tryPlaybackEngineFallback: methods.tryPlaybackEngineFallback,
    switchToYtDlpPlaybackSource: async () => {
      view.activePlaybackEngine = 'yt-dlp'
      return true
    },
    ...options.view,
  })
  if (rejectReload) {
    view.performSabrReload = async () => { throw new Error('Synthetic reload failure') }
  }
  const formats = []
  for (const step of steps) {
    if (step === 'error') {
      await view.handlePlayerError({ severity: 2, category: 1, code: 1002, data: ['https://example.invalid/sabr', 500] })
    } else if (step === 'reload request') {
      await view.onPlayerReloadRequested({ wasPlaying: true })
    } else if (step.seekTo !== undefined) {
      // As the player's seeking event does
      view.skipNextPlaybackTick = true
      view.handleTimeUpdate(step.seekTo)
    } else {
      for (let played = 0; played < step.playFor; played += 0.25) view.handleTimeUpdate(view.currentTime + 0.25)
    }
    formats.push(view.activeFormat)
  }
  return { view, formats }
}

const times = (count, step) => Array.from({ length: count }, () => step)

for (const step of ['error', 'reload request']) {
  test(`SABR recovery stops after the reload limit when each ${step} follows the last`, async () => {
    const { view, formats } = await replay(times(MAX_SABR_RELOADS + 1, step))
    assert.equal(view.reloads.length, MAX_SABR_RELOADS)
    assert.deepEqual(formats, [...times(MAX_SABR_RELOADS, 'dash'), 'legacy'])
    if (step !== 'error') return
    // Another failure tries the other engine, and never switches to audio
    const failure = { code: 1002, data: [] }
    await view.handlePlayerError(failure)
    assert.equal(view.activeFormat, 'legacy')
    assert.ok(view.errorMessage.startsWith('[PLAYER_ERROR: 1002] Unable to recover the video stream'))
    view.$store.getters.getPlaybackEngineFallback = true
    await view.handlePlayerError(failure)
    assert.equal(view.activePlaybackEngine, 'yt-dlp')
  })

  test(`without legacy formats, an exhausted SABR ${step} never switches to audio`, async () => {
    const { view, formats } = await replay(times(MAX_SABR_RELOADS + 1, step), { legacyFormats: [] })
    assert.equal(view.reloads.length, MAX_SABR_RELOADS)
    assert.deepEqual(formats, times(MAX_SABR_RELOADS + 1, 'dash'))
    assert.match(view.errorMessage, /Unable to recover the video stream/)
    assert.equal(view.activePlaybackEngine, 'built-in')
  })

  test(`an exhausted SABR ${step} switches to yt-dlp once`, async () => {
    const { view } = await replay(times(MAX_SABR_RELOADS + 1, step), { engineFallback: true, legacyFormats: [] })
    assert.equal(view.reloads.length, MAX_SABR_RELOADS)
    assert.equal(view.activePlaybackEngine, 'yt-dlp')
    assert.equal(view.playbackRecovery.engineFallback.available, false)
    assert.equal(view.errorMessage, '')
  })

  test(`a SABR ${step} of the outgoing player is ignored while the view reloads`, async () => {
    const { view, formats } = await replay([step], { legacyFormats: [], view: { isLoading: true } })
    assert.deepEqual(view.reloads, [])
    assert.deepEqual(formats, ['dash'])
    assert.equal(view.errorMessage, '')
  })
}

test('a SABR failure after the reloaded stream settled reloads again', async () => {
  const { view, formats } = await replay([...times(MAX_SABR_RELOADS, 'error'), { playFor: 60 }, 'error'])
  assert.deepEqual(view.reloads, times(MAX_SABR_RELOADS + 1, FAILURE))
  assert.equal(formats.at(-1), 'dash')
})

test('seeking around a SABR stream that never plays does not refill its reloads', async () => {
  // Small steps too, which could pass for playback
  const seeks = [{ seekTo: 300 }, ...Array.from({ length: 60 }, (_, index) => ({ seekTo: 301 + index })), { seekTo: 60 }]
  const { view, formats } = await replay(times(MAX_SABR_RELOADS + 1, ['error', ...seeks]).flat())
  assert.equal(view.reloads.length, MAX_SABR_RELOADS)
  assert.equal(formats.at(-1), 'legacy')
})

test('a video whose SABR stream keeps breaking after it settled stops reloading at the limit per video', async () => {
  const { view, formats } = await replay(times(MAX_RELOADS_PER_VIDEO + 1, ['error', { playFor: 60 }]).flat())
  assert.equal(view.reloads.length, MAX_RELOADS_PER_VIDEO)
  assert.equal(formats.at(-1), 'legacy')
})

test('a SABR reload request whose reload or engine switch fails reports the terminal error', async () => {
  const { view: failedReload } = await replay(['reload request'], { legacyFormats: [], rejectReload: true })
  assert.ok(failedReload.errorMessage.startsWith(RELOAD_ERROR))

  const { view: failedSwitch } = await replay(times(MAX_SABR_RELOADS + 1, 'reload request'), {
    legacyFormats: [],
    engineFallback: true,
    view: { switchToYtDlpPlaybackSource: async () => { throw new Error('Synthetic teardown failure') } },
  })
  assert.ok(failedSwitch.errorMessage.startsWith(RELOAD_ERROR))
})

test('diagnostic reports show each SABR reload against the limits and why recovery stopped', async () => {
  logged.length = 0
  await replay(times(MAX_SABR_RELOADS + 1, 'reload request'), { legacyFormats: [] })
  assert.deepEqual(logged, [
    ...Array.from({ length: MAX_SABR_RELOADS }, (_, index) =>
      `Reloading player according to SABR request for video at 0s and 1x speed. Reload ${index + 1} of ${MAX_SABR_RELOADS} ` +
      `since playback last settled, ${index + 1} of ${MAX_RELOADS_PER_VIDEO} for this video`),
    `Not reloading the SABR stream for video after ${MAX_SABR_RELOADS} reloads since playback last settled and ${MAX_SABR_RELOADS} for this video`,
  ])
})
