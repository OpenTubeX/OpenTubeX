import assert from 'node:assert/strict'
import test from 'node:test'
import { MAX_RELOADS_PER_VIDEO, MAX_SABR_RELOADS, createPlaybackRecovery } from '../../src/renderer/views/Watch/playbackRecovery.js'
import { applySource, isSourceUsable } from '../../src/renderer/helpers/player/playbackSource.js'
import { loadWatch } from '../helpers/watch.mjs'

const MANIFEST_TYPE_SABR = 'application/sabr+json'
const logged = []
const { methods } = await loadWatch({
  MANIFEST_TYPE_SABR,
  applySource,
  isSourceUsable,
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
    webStreamsAudioLabels: new Map(),
    shortsPlaybackCache: new Map(),
    getShortsExtractionKey: id => id,
    reloads: [],
    t: key => key,
    getTimestamp: () => 0,
    showStreamRecoveryNotice () {},
    handleWatchProgressAutoSaveWhenProgressEnabled () {},
    setPlayerHandoffState () {},
    forgetPlayerHandoffState () {},
    enableLegacyFormat () { this.activeFormat = 'legacy' },
    async performSabrReload (_payload, message) { return this.reloads.push(message) > 0 },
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

for (const format of ['dash', 'audio']) {
  test(`SABR streams that only play for an audio track in the ${format} format give way to the visionOS ones once`, async () => {
    const view = createView({ format, legacyFormats: [{ itag: 18 }], engineFallback: true })
    view.webStreamsAudioLabels.set(view.videoId, new Set(['Voice Boost']))
    await view.onSabrAttestationFailed({})
    assert.equal(view.reloads.length, 1)
    assert.equal(view.webStreamsAudioLabels.size, 0, 'The reload must request the visionOS streams')
    assert.equal(view.activeFormat, format)
    assert.equal(view.activePlaybackEngine, 'built-in')

    // YouTube may refuse visionOS by then, so the reload can end up with SABR again
    await view.onSabrAttestationFailed({})
    assert.equal(view.reloads.length, 1)
  })
}

test('a failed return to the visionOS streams leaves the other recoveries', async () => {
  const view = createPlayingView({ rejectReload: true })
  view.webStreamsAudioLabels.set(view.videoId, new Set(['Voice Boost']))
  await view.onSabrAttestationFailed({})
  assert.equal(view.activeFormat, 'legacy')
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

/** A view that plays a SABR stream, with the parts of the real one that the recovery uses. */
function createPlayingView({ engineFallback = false, rejectReload = false, ...options } = {}) {
  const view = createView({ legacyFormats: LEGACY_FORMATS, ...options })
  Object.assign(view, {
    $refs: { player: null },
    $store: { getters: { getPlaybackEngineFallback: engineFallback } },
    tabRoute: { params: { id: view.videoId } },
    currentPlaybackRate: 1,
    currentTime: 0,
    playerHandoffState: null,
    pendingPlaybackEngineFallback: null,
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
    view.showTabToast = () => {}
    view.performSabrReload = methods.performSabrReload
    view.reloadViewAtPlaybackPosition = async () => { throw new Error('Synthetic reload failure') }
  }
  return view
}

/** Replays the player's events on a view that plays a SABR stream, and returns the format after each. */
async function replay(steps, options) {
  const view = createPlayingView(options)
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

/** Fails yt-dlp's stream `errors` times while `builtIn` is the source of the built-in engine. */
async function failYtDlpStream(errors, builtIn) {
  const refreshes = []
  const view = createPlayingView({
    engineFallback: true,
    view: {
      activePlaybackEngine: 'yt-dlp',
      activePlaybackEngineVersion: 'test',
      manifestSrc: 'yt-dlp.mpd',
      manifestMimeType: 'application/dash+xml',
      builtInPlaybackSource: { manifestSrc: null, manifestMimeType: 'application/dash+xml', sabrData: null, legacyFormats: [], ...builtIn },
      videoLoadGeneration: 1,
      playbackEngineSwitchGeneration: 1,
      $nextTick: async () => {},
      keepPlaybackPositionForNextPlayer () {},
      extractYtDlpPlaybackSource: async () => refreshes.push('refresh'),
    },
  })
  for (let error = 0; error < errors; error++) {
    await view.handlePlayerError({ code: 1002, data: ['https://example.invalid/video', 500] })
  }
  return { view, refreshes }
}

const soon = () => new Date(Date.now() + 60_000)

test('a failing yt-dlp stream is refreshed once and then replaced by the built-in SABR stream', async () => {
  const sabr = { manifestSrc: 'built-in', manifestMimeType: MANIFEST_TYPE_SABR, sabrData: { scheme: 'sabr-test' }, streamingDataExpiryDate: soon() }
  const { view: refreshed, refreshes } = await failYtDlpStream(1, sabr)
  assert.equal(refreshes.length, 1)
  assert.equal(refreshed.activePlaybackEngine, 'yt-dlp')

  const { view, refreshes: later } = await failYtDlpStream(2, sabr)
  assert.equal(later.length, 1)
  assert.equal(view.activePlaybackEngine, 'built-in')
  assert.equal(view.activePlaybackEngineVersion, null)
  assert.equal(view.playbackEngineFallbackTarget, 'built-in')
  // Not to yt-dlp's 360p format
  assert.equal(view.activeFormat, 'dash')
  assert.equal(view.manifestMimeType, MANIFEST_TYPE_SABR)
  assert.equal(view.sabrData.scheme, 'sabr-test')

  // The switch happens once per video
  view.activePlaybackEngine = 'yt-dlp'
  assert.equal(await view.tryPlaybackEngineFallback({ code: 1002, data: [] }), false)
})

test('a failing yt-dlp stream is replaced by legacy formats when the built-in engine has nothing else', async () => {
  const { view } = await failYtDlpStream(2, { legacyFormats: LEGACY_FORMATS, streamingDataExpiryDate: soon() })
  assert.equal(view.activePlaybackEngine, 'built-in')
  assert.equal(view.activeFormat, 'legacy')
  assert.equal(view.manifestSrc, null)
})

test('a failing yt-dlp stream is not replaced by an expired or empty built-in source', async () => {
  for (const builtIn of [{ manifestSrc: 'built-in', streamingDataExpiryDate: new Date(0) }, { streamingDataExpiryDate: null }]) {
    const { view } = await failYtDlpStream(0, builtIn)
    assert.equal(await view.tryPlaybackEngineFallback({ code: 1002, data: [] }), false)
    assert.equal(view.activePlaybackEngine, 'yt-dlp')
    assert.equal(view.manifestSrc, 'yt-dlp.mpd')
    assert.equal(view.playbackEngineFallbackTarget, undefined)
  }
})
