import assert from 'node:assert/strict'
import test from 'node:test'

import { inert } from '../helpers/load-module.mjs'
import { mountComponent } from '../helpers/mount-component.mjs'
import { runPlayerComposables } from '../helpers/player-composables.mjs'

const MANIFEST_TYPE_SABR = 'application/sabr+json'

/**
 * A player that loads a source. A test can change `appActive`, whether Android shows the app, and
 * `waitForApp`, which waits for that.
 * @param {'desktop' | 'android' | 'ios'} [platform]
 */
async function fixture(platform = 'desktop') {
  const intervals = new Set()
  const playbackStates = []
  const f = {
    playbackStates,
    intervals,
    appActive: true,
    video: { value: { ended: false, played: { length: 0 }, pause() {}, addEventListener() {}, removeEventListener() {} } },
    props: { manifestMimeType: MANIFEST_TYPE_SABR, captions: [] },
    mediaSession: {},
  }
  f.context = await runPlayerComposables(['usePlaybackIntent', 'useWaitCountdown', 'usePlaybackSource', 'useMediaEvents', 'useMediaSession'], {
    process: { env: { IS_CAPACITOR: platform !== 'desktop', IS_IOS: platform === 'ios', IS_ANDROID: platform === 'android' } },
    console: { warn() {} },
    document: inert,
    onMounted() {},
    retainIosMediaSources() {},
    video: f.video,
    props: f.props,
    hasPlaybackPosition: { value: false },
    isActiveTab: { value: true },
    presentedOutsideTab: { value: false },
    store: { getters: { getContinuePlaybackWhenScreenIsLocked: true } },
    getAndroidAppActive: () => f.appActive,
    waitForAndroidAppState: signal => f.waitForApp(signal),
    setInterval: callback => { intervals.add(callback); return callback },
    clearInterval: id => intervals.delete(id),
    tabMediaCoordinator: {
      setPlaybackState: (_id, state) => playbackStates.push(state),
      endPlayback: () => playbackStates.push('none'),
      holdsPlaybackService: () => false,
      // Android's playback service shows a video that loads as playing
      holdPlaybackStart: () => playbackStates.push('playing'),
      setActionHandlers: (_id, _source, handlers) => { f.mediaSession = handlers },
    },
    handlePause: () => playbackStates.push('paused'),
    player: { addEventListener() {}, removeEventListener() {}, configure() {}, load: async () => {} },
  })
  return f
}

for (const sought of [false, true]) {
  test(`Android starts its playback service before SABR loading${sought ? ' after a startup seek' : ''}`, async () => {
    const f = await fixture('android')
    f.video.value.autoplay = true
    f.video.value.paused = true
    f.context.hasPlaybackPosition.value = sought
    await f.context.loadPlaybackSource('fixture', null, MANIFEST_TYPE_SABR)
    assert.deepEqual(f.playbackStates, ['playing'], 'background support must start before the first SABR response')
    f.context.startSabrBackoffTimer(20000)
    assert.deepEqual(f.playbackStates, ['playing'], 'background support must start before Android leaves the foreground')
  })
}

test('Android defers an already-hidden autoplay load until it can establish foreground protection', async () => {
  const f = await fixture('android')
  f.appActive = false
  const visible = Promise.withResolvers()
  f.waitForApp = () => visible.promise
  const loads = []
  f.context.player.load = async () => { loads.push(f.playbackStates.at(-1)) }
  f.video.value.autoplay = true
  const loading = f.context.loadPlaybackSource('fixture', null, 'application/dash+xml')
  assert.deepEqual(loads, [], 'no unprotected request may start while hidden')
  assert.deepEqual(f.playbackStates, [])
  f.appActive = true
  visible.resolve(true)
  await loading
  assert.deepEqual(loads, ['playing'], 'protection must precede loading after returning')
})

for (const [player, isActiveTab, mimeType] of [['Watch page', true, MANIFEST_TYPE_SABR], ['mini player', false, 'application/dash+xml']]) {
  test(`Android loads the next video of the ${player} while hidden when its playback service is held`, async () => {
    const f = await fixture('android')
    f.context.isActiveTab.value = isActiveTab
    f.context.presentedOutsideTab.value = !isActiveTab
    f.appActive = false
    f.context.tabMediaCoordinator.holdsPlaybackService = () => true
    f.waitForApp = () => assert.fail('a locked screen must not wait for the app')
    const loads = []
    f.context.player.load = async () => { loads.push(f.playbackStates.at(-1)) }
    f.video.value.autoplay = true
    await f.context.loadPlaybackSource('fixture', null, mimeType)
    assert.deepEqual(loads, ['playing'])
  })
}

test('Play in Background does not start in a hidden app that pauses in the background', async () => {
  const f = await fixture('android')
  f.context.isActiveTab.value = false
  f.context.presentedOutsideTab.value = true
  f.appActive = false
  f.context.store.getters.getContinuePlaybackWhenScreenIsLocked = false
  f.video.value.autoplay = true
  await f.context.loadPlaybackSource('fixture', null, 'application/dash+xml')
  assert.deepEqual(f.playbackStates, [])
  assert.equal(f.video.value.autoplay, false)
})

test('Android switches the format of SABR playback while hidden without waiting for the app', async () => {
  const f = await fixture('android')
  f.appActive = false
  f.context.pendingFormatSwitchState = { wasPaused: false, awaitingAutoplay: false }
  f.waitForApp = () => assert.fail('playback that keeps its service must not wait for the app')
  let loads = 0
  f.context.player.load = async () => { loads++ }
  f.video.value.autoplay = true
  await f.context.loadPlaybackSource('fixture', null, MANIFEST_TYPE_SABR)
  assert.equal(loads, 1)
  assert.equal(f.video.value.autoplay, true)
})

test('Android defers SABR autoplay during the visibility grace period', async () => {
  const f = await fixture('android')
  // The UI remains visible during the grace period
  f.appActive = false
  const foreground = Promise.withResolvers()
  f.waitForApp = () => foreground.promise
  const loads = []
  f.context.player.load = async () => { loads.push(f.playbackStates.at(-1)) }
  f.video.value.autoplay = true
  const loading = f.context.loadPlaybackSource('fixture', null, MANIFEST_TYPE_SABR)
  assert.deepEqual(loads, [], 'a background activity must not load or start a service during the grace period')
  assert.deepEqual(f.playbackStates, [])
  f.appActive = true
  foreground.resolve(true)
  await loading
  assert.deepEqual(loads, ['playing'])
})

test('Android cancels disabled background autoplay when loading starts hidden', async () => {
  const f = await fixture('android')
  f.appActive = false
  f.context.store.getters.getContinuePlaybackWhenScreenIsLocked = false
  f.video.value.autoplay = true
  f.video.value.paused = true
  await f.context.loadPlaybackSource('fixture', null, MANIFEST_TYPE_SABR)
  f.context.startSabrBackoffTimer(20000)
  assert.deepEqual(f.playbackStates, [], 'a hidden activity must keep the pending media session idle')
  assert.equal(f.video.value.autoplay, false, 'disabled background playback must cancel pending native autoplay')
  assert.equal(f.context.initialAutoplayCanceled, true)
})

for (const continuePlayback of [true, false]) {
  test(`an unknown Android startup state preserves foreground autoplay with background playback ${continuePlayback ? 'enabled' : 'disabled'}`, async () => {
    const f = await fixture('android')
    f.context.store.getters.getContinuePlaybackWhenScreenIsLocked = continuePlayback
    f.appActive = null
    const snapshot = Promise.withResolvers()
    f.waitForApp = () => snapshot.promise
    let loads = 0
    f.context.player.load = async () => { loads++ }
    f.video.value.autoplay = true
    const loading = f.context.loadPlaybackSource('fixture', null, MANIFEST_TYPE_SABR)
    assert.equal(loads, 0)
    assert.equal(f.video.value.autoplay, true, 'an unknown snapshot must not be treated as an inactive activity')
    f.appActive = true
    snapshot.resolve(true)
    await loading
    assert.equal(loads, 1)
    assert.deepEqual(f.playbackStates, ['playing'])
  })
}

for (const cancellation of ['abort', 'source replacement', 'player replacement', 'pause']) {
  test(`a deferred Android load respects ${cancellation}`, async () => {
    const f = await fixture('android')
    f.appActive = false
    const visible = Promise.withResolvers()
    f.waitForApp = signal => {
      signal.addEventListener('abort', () => visible.resolve(false), { once: true })
      return visible.promise
    }
    let loads = 0
    f.context.player.load = async () => { loads++ }
    f.video.value.autoplay = true
    f.video.value.paused = true
    const loading = f.context.loadPlaybackSource('fixture', null, MANIFEST_TYPE_SABR)
    if (cancellation === 'abort') f.context.foregroundLoadAbortController.abort()
    if (cancellation === 'source replacement') f.context.formatSwitchGeneration++
    if (cancellation === 'player replacement') f.context.player = null
    if (cancellation === 'pause') f.context.pause()
    f.appActive = true
    visible.resolve(true)
    await loading
    assert.equal(loads, cancellation === 'pause' ? 1 : 0)
    assert.ok(!f.playbackStates.includes('playing'), 'a canceled or superseded load must not reactivate playback')
  })
}

test('pending SABR loading protects enabled playback before a late background backoff', async () => {
  const f = await fixture('android')
  f.video.value.autoplay = true
  f.video.value.paused = true
  let finishLoad
  f.context.player.load = () => new Promise(resolve => { finishLoad = resolve })
  const loading = f.context.loadPlaybackSource('fixture', null, MANIFEST_TYPE_SABR)
  assert.deepEqual(f.playbackStates, ['playing'], 'the asynchronous load must begin with background protection already requested')
  f.appActive = false
  f.context.startSabrBackoffTimer(20000)
  assert.deepEqual(f.playbackStates, ['playing'], 'a late backoff must preserve the existing session')
  finishLoad()
  await loading
})

for (const sought of [false, true]) {
  test(`pausing pending SABR autoplay${sought ? ' after a startup seek' : ''} updates the session even without a native pause event`, async () => {
    const f = await fixture('android')
    f.video.value.autoplay = true
    f.video.value.paused = true
    await f.context.loadPlaybackSource('fixture', null, MANIFEST_TYPE_SABR)
    f.context.startSabrBackoffTimer(20000)
    f.context.hasPlaybackPosition.value = sought
    f.context.pause()
    assert.equal(f.video.value.autoplay, false, 'loading must not undo the pause through native autoplay')
    f.context.startSabrBackoffTimer(10000)
    assert.deepEqual(f.playbackStates, ['playing', 'paused'], 'a later backoff must not reactivate the canceled session')
  })
}

for (const sought of [false, true]) {
  test(`stopping pending SABR autoplay${sought ? ' after a startup seek' : ''} clears the session and prevents a later backoff from restarting it`, async () => {
    const f = await fixture('android')
    f.video.value.autoplay = true
    f.video.value.paused = true
    await f.context.loadPlaybackSource('fixture', null, MANIFEST_TYPE_SABR)
    f.context.startSabrBackoffTimer(20000)
    f.context.hasPlaybackPosition.value = sought
    f.context.registerMediaSessionHandlers()
    f.mediaSession.stop()
    assert.equal(f.video.value.autoplay, false)
    f.context.startSabrBackoffTimer(10000)
    assert.deepEqual(f.playbackStates, ['playing', 'none'])
  })
}

for (const reason of ['autoplay disabled', 'autoplay canceled', 'background tab', 'iOS', 'desktop', 'already playing', 'downloaded']) {
  test(`SABR loading and countdown preserve playback state with ${reason}`, async () => {
    const f = await fixture({ iOS: 'ios', desktop: 'desktop' }[reason] ?? 'android')
    f.context.initialAutoplayCanceled = reason === 'autoplay canceled'
    f.context.isActiveTab.value = reason !== 'background tab'
    f.context.hasPlaybackPosition.value = reason === 'already playing'
    f.video.value.played.length = reason === 'already playing' ? 1 : 0
    f.video.value.autoplay = reason !== 'autoplay disabled'
    f.props.localFilePlayback = reason === 'downloaded'
    await f.context.loadPlaybackSource('fixture', null, MANIFEST_TYPE_SABR)
    f.context.startSabrBackoffTimer(20000)
    assert.deepEqual(f.playbackStates, [])
  })
}

test('ending playback clears an active SABR countdown and its interval', async () => {
  const f = await fixture()
  f.context.startSabrBackoffTimer(10000)
  assert.equal(f.intervals.size, 1)
  f.video.value.ended = true
  f.context.handleEnded()
  assert.equal(f.context.sabrBackoff.remainingMs.value, 0)
  assert.equal(f.context.sabrBackoff.durationMs.value, 0)
  assert.equal(f.intervals.size, 0)
})

test('late SABR callbacks cannot start a countdown after playback ends', async () => {
  const f = await fixture()
  f.video.value.ended = true
  f.context.startSabrBackoffTimer(10000)
  assert.equal(f.context.sabrBackoff.remainingMs.value, 0)
  assert.equal(f.intervals.size, 0)
})

test('destroying the player aborts SABR backoff before waiting for Shaka', async () => {
  const calls = []
  const { bindings } = await mountComponent('src/renderer/components/FtShakaVideoPlayer/FtShakaVideoPlayer.vue', {
    props: { captions: [], chapters: [] },
    stand: {
      onMounted() {},
      store: { getters: {} },
      process: { env: { SUPPORTS_LOCAL_API: true } },
      playbackSource: { __proto__: inert, abortForegroundLoad: () => calls.push('foreground') },
      requests: {
        __proto__: inert,
        getSabrStream: () => ({ cleanup: () => calls.push('sabr') }),
        getSabrAbortController: () => ({ abort: () => calls.push('abort') }),
      },
    },
    load: { shallow: true },
  })
  bindings.ui = {
    getControls: () => null,
    async destroy() {
      calls.push('shaka')
      assert.deepEqual(calls, ['foreground', 'sabr', 'abort', 'shaka'])
    },
  }
  await bindings.destroyPlayer()
  assert.deepEqual(calls, ['foreground', 'sabr', 'abort', 'shaka'])
})

for (const [format, localFilePlayback] of [['legacy', false], ['audio', true]]) {
  test(`${localFilePlayback ? 'downloaded' : 'online'} ${format} ${localFilePlayback ? 'skips' : 'honors'} the metadata preroll delay`, async () => {
    const delays = []
    const loads = []
    const { performFirstLoad } = await runPlayerComposables(['usePlaybackSource'], {
      props: { format, localFilePlayback, delayLoadUntilUnix: Date.now() + 10000, manifestMimeType: 'audio/mp4', startTime: 0, captions: [] },
      startPreRollTimer: delay => delays.push(delay),
      setTimeout: resolve => resolve(),
      ui: {},
      player: { configure() {}, getVariantTracks: () => [] },
      hasMultipleAudioTracks: { value: false },
      loadPlaybackSource: url => loads.push(url),
      setLegacyQuality: () => loads.push('local-file'),
    })
    await performFirstLoad()
    assert.equal(loads.length, 1)
    assert.equal(delays.length, localFilePlayback ? 0 : 1, 'a downloaded file must not display or wait for an online preroll countdown')
  })
}

test('downloaded playback rejects late SABR backoff callbacks', async () => {
  const f = await fixture()
  f.props.localFilePlayback = true
  f.context.startSabrBackoffTimer(10000)
  assert.equal(f.context.sabrBackoff.remainingMs.value, 0)
  assert.equal(f.intervals.size, 0)
})

async function prerollLoadFixture() {
  const waiters = []
  const intervals = new Set()
  const loads = []
  const context = await runPlayerComposables(['useWaitCountdown', 'usePlaybackSource'], {
    props: { format: 'audio', localFilePlayback: false, delayLoadUntilUnix: 10000, manifestMimeType: 'audio/mp4', startTime: 0, captions: [] },
    Date: { now: () => 0 },
    setTimeout: resolve => waiters.push(resolve),
    setInterval: callback => { intervals.add(callback); return callback },
    clearInterval: id => intervals.delete(id),
    ui: {},
    player: { configure() {}, getVariantTracks: () => [] },
    hasMultipleAudioTracks: { value: false },
    loadPlaybackSource: url => loads.push(url),
  })
  return { context, load: context.performFirstLoad, loads, waiters, intervals }
}

test('switching to a download clears a waiting online preroll and prevents its stale load', async () => {
  const f = await prerollLoadFixture()
  const onlineLoad = f.load()
  assert.equal(f.context.preRoll.remainingMs.value, 10000)
  f.context.formatSwitchGeneration++
  f.context.props.localFilePlayback = true
  await f.load()
  assert.equal(f.context.preRoll.remainingMs.value, 0)
  assert.equal(f.intervals.size, 0)
  assert.equal(f.loads.length, 1)
  f.waiters[0]()
  await onlineLoad
  assert.equal(f.loads.length, 1, 'the superseded waiter must not reload the download')
})

test('a superseded preroll waiter cannot clear a newer countdown', async () => {
  const f = await prerollLoadFixture()
  const oldLoad = f.load()
  f.context.formatSwitchGeneration++
  f.context.props.delayLoadUntilUnix = 20000
  const currentLoad = f.load()
  f.waiters[0]()
  await oldLoad
  assert.equal(f.context.preRoll.remainingMs.value, 20000)
  assert.equal(f.intervals.size, 1)
  assert.equal(f.loads.length, 0)
  f.waiters[1]()
  await currentLoad
  assert.equal(f.context.preRoll.remainingMs.value, 0)
  assert.equal(f.intervals.size, 0)
  assert.equal(f.loads.length, 1)
})
