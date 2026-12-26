import assert from 'node:assert/strict'
import test from 'node:test'
import { nextTick } from 'vue'

import { mountComponent } from '../helpers/mount-component.mjs'
import { runPlayerComposables } from '../helpers/player-composables.mjs'

const player = await mountComponent('src/renderer/components/FtShakaVideoPlayer/FtShakaVideoPlayer.vue', {
  props: { captions: [], chapters: [] },
  stand: { onMounted() {}, store: { getters: {} } },
  load: { shallow: true },
})

async function canSeekLive(props) {
  Object.assign(player.props, { isLive: true, playbackEngine: 'built-in', manifestMimeType: undefined, manifestSrc: undefined, isLiveDvrEnabled: undefined, ...props })
  await nextTick()
  return player.bindings.seekingIsPossible.value
}

for (const [manifestMimeType, manifestSrc] of [
  ['application/dash+xml', 'https://example.com/live.mpd'],
  ['application/x-mpegurl', 'https://example.com/playlist_type/DVR/live.m3u8']
]) {
  test(`yt-dlp hides seeking when DVR is disabled, even with ${manifestSrc}`, async () => {
    assert.equal(await canSeekLive({ playbackEngine: 'yt-dlp', manifestMimeType, manifestSrc, isLiveDvrEnabled: false }), false)
  })
}

test('built-in live playback never offers seeking with HLS', async () => {
  for (const isLiveDvrEnabled of [true, false, null]) {
    assert.equal(await canSeekLive({
      manifestMimeType: 'application/x-mpegurl',
      manifestSrc: 'https://example.com/manifest_duration/3600/live',
      isLiveDvrEnabled
    }), false)
  }
})

test('built-in live SABR playback offers seeking unless DVR is disabled', async () => {
  const manifestMimeType = 'application/sabr+json'
  assert.equal(await canSeekLive({ manifestMimeType, isLiveDvrEnabled: true }), true)
  assert.equal(await canSeekLive({ manifestMimeType, isLiveDvrEnabled: null }), true)
  assert.equal(await canSeekLive({ manifestMimeType, isLiveDvrEnabled: false }), false)
})

test('keeps yt-dlp seeking for DVR-enabled livestreams and premieres', async () => {
  assert.equal(await canSeekLive({ playbackEngine: 'yt-dlp', manifestMimeType: 'application/dash+xml', isLiveDvrEnabled: true }), true)
})

test('keeps manifest-based seeking when the backend has no DVR metadata', async () => {
  assert.equal(await canSeekLive({ playbackEngine: 'yt-dlp', manifestMimeType: 'application/dash+xml', isLiveDvrEnabled: null }), true)
  assert.equal(await canSeekLive({ manifestMimeType: 'application/x-mpegurl', manifestSrc: 'https://example.com/manifest_duration/30/live.m3u8' }), false)
})

test('DVR metadata does not disable seeking for ordinary videos or ended streams', async () => {
  assert.equal(await canSeekLive({ isLive: false, manifestMimeType: 'application/dash+xml', isLiveDvrEnabled: false }), true)
})

async function absoluteSeekFixture(props) {
  const seekingAllowed = await canSeekLive({ manifestMimeType: 'application/dash+xml', ...props })
  const handlers = {}
  const calls = { play: 0, viewerSeeks: [], historyJumps: [] }
  const state = await runPlayerComposables(['usePlaybackIntent', 'useSeeking', 'useMediaSession', 'useSeekBarPreview', 'useMediaEvents', 'usePlaybackSource'], {
    props: { captions: [], ...props },
    isLive: { value: props.isLive !== false },
    ui: { getControls: () => ({ isSeeking: () => false, isOpaque: () => true }) },
    player: { seekRange: () => ({ start: 0, end: 30 }) },
    seekingIsPossible: { value: seekingAllowed },
    hasPlaybackPosition: { value: false },
    hasLoaded: { value: true },
    videoLayoutReady: { value: true },
    shortsPaused: { value: false },
    hasMultipleAudioTracks: { value: false },
    localCaptions: { value: [] },
    noteSeekHistoryJump: time => calls.historyJumps.push(time),
    emit(event, time) { if (event === 'viewer-seek') calls.viewerSeeks.push(time) },
    onMounted() {},
    video: { value: { currentTime: 10, duration: 30, paused: true, autoplay: false, played: [], pause() {}, play() { calls.play++; return Promise.resolve() }, fastSeek(time) { this.currentTime = time } } },
    tabMediaCoordinator: {
      setActionHandlers(_id, _owner, actions) { Object.assign(handlers, actions) },
      setPlaybackState() {},
      releasePlaybackStart() {},
    },
  })
  state.registerMediaSessionHandlers()
  const seekBar = { disabled: false, value: '0' }
  /** Moves the thumb like Shaka, which handles each event of a drag first */
  const drag = (type, value) => {
    if (value !== undefined) seekBar.value = String(value)
    state.handleSeekBarDrag({ type, button: 0, pointerId: 1, currentTarget: seekBar })
  }
  const { pause, setCurrentTime, handleSeekBarInput, handleCanPlay } = state
  return { state, calls, handlers, drag, pause, setCurrentTime, handleSeekBarInput, handleCanPlay }
}

for (const props of [
  { playbackEngine: 'built-in', isLiveDvrEnabled: true },
  { playbackEngine: 'yt-dlp', isLiveDvrEnabled: false }
]) {
  test(`${props.playbackEngine} blocks timestamp and Media Session seeking when live seeking is disabled`, async () => {
    const { state, setCurrentTime, handlers } = await absoluteSeekFixture(props)
    setCurrentTime(3)
    assert.equal(state.video.value.currentTime, 10)
    assert.equal(state.hasPlaybackPosition.value, false)
    // Native media controls then offer no seeking at all.
    assert.deepEqual(['seekbackward', 'seekforward', 'seekto'].filter(action => typeof handlers[action] === 'function'), [])
    handlers.stop()
    assert.equal(state.video.value.currentTime, 10)
  })
}

test('absolute seeking still works for ordinary videos and yt-dlp DVR', async () => {
  for (const props of [{ isLive: false }, { playbackEngine: 'yt-dlp', isLiveDvrEnabled: true }]) {
    const { state, setCurrentTime, handlers } = await absoluteSeekFixture(props)
    setCurrentTime(3)
    assert.equal(state.video.value.currentTime, 3)
    assert.equal(state.hasPlaybackPosition.value, true)
    for (const fastSeek of [true, false]) {
      state.video.value.currentTime = 10
      handlers.seekto({ seekTime: 2, fastSeek })
      assert.equal(state.video.value.currentTime, 2)
    }
  }
})

test('adds only the viewer\'s own seeks to the seek history and reports them', async () => {
  const { calls, handlers, setCurrentTime } = await absoluteSeekFixture({ isLive: false })

  // Restoring a position, such as after casting, is not a jump.
  setCurrentTime(20)
  setCurrentTime(25, true)
  handlers.seekto({ seekTime: 2 })
  assert.deepEqual(calls.historyJumps, [25, 2])
  // Only these let a video that has barely played join the watch history.
  assert.deepEqual(calls.viewerSeeks, [25, 2])
})

test('retains the latest absolute seek before metadata, including zero', async () => {
  const { state, setCurrentTime } = await absoluteSeekFixture({ isLive: false })
  state.videoLayoutReady.value = false
  state.video.value.readyState = 0
  for (const time of [15, 5, 0]) {
    setCurrentTime(time)
    assert.equal(state.pendingMetadataSeek, time)
    assert.equal(state.hasPlaybackPosition.value, true)
  }
})

test('retains seeks before Shaka is assigned and applies the latest after initialization', async () => {
  const { state, setCurrentTime, handleCanPlay } = await absoluteSeekFixture({ isLive: false })
  const player = state.player
  state.player = null
  state.ui = null
  state.hasLoaded.value = false
  state.video.value.readyState = 0
  for (const time of [15, 0, 5]) {
    setCurrentTime(time)
    assert.equal(state.pendingMetadataSeek, time)
    assert.equal(state.hasPlaybackPosition.value, true)
    assert.equal(state.endSeekTarget, null)
  }
  state.player = player
  state.video.value.readyState = 3
  handleCanPlay()
  assert.equal(state.video.value.currentTime, 5)
  assert.equal(state.pendingMetadataSeek, null)
})

test('consumes the startup seek even when canplay precedes Shaka loaded', async () => {
  const { state, setCurrentTime, handleCanPlay } = await absoluteSeekFixture({ isLive: false })
  state.hasLoaded.value = false
  state.video.value.readyState = 0
  setCurrentTime(5)
  state.video.value.readyState = 3
  handleCanPlay()
  assert.equal(state.video.value.currentTime, 5)
  assert.equal(state.pendingMetadataSeek, null)
  state.hasLoaded.value = true
  state.video.value.currentTime = 20
  handleCanPlay()
  assert.equal(state.video.value.currentTime, 20)
})

for (const manifestType of [null, 'DASH']) {
  test(`loading completion only consumes a native seek made after canplay with manifestType=${manifestType}`, async () => {
    const { state, setCurrentTime, handleCanPlay } = await absoluteSeekFixture({ isLive: false })
    state.hasLoaded.value = false
    state.video.value.readyState = 4
    handleCanPlay()
    setCurrentTime(5)
    assert.equal(state.pendingMetadataSeek, 5)
    state.video.value.currentTime = 6
    let manifestReads = 0
    state.isLive.value = false
    state.player = {
      isLive: () => false,
      getAudioTracks: () => [],
      getTextTracks: () => [],
      getManifestType: () => manifestType,
      getManifest: () => { manifestReads++; return manifestType === null ? null : {} }
    }
    state.handleLoaded()
    assert.equal(manifestReads, 0, 'playback detection must not use the deprecated manifest getter')
    assert.equal(state.pendingMetadataSeek, manifestType === null ? null : 5)
    if (manifestType !== null) return
    assert.equal(state.video.value.currentTime, 6)
    state.video.value.currentTime = 20
    handleCanPlay()
    assert.equal(state.video.value.currentTime, 20)
  })
}

test('retains a queued seek when a timeline pointer interaction is canceled', async () => {
  const { state, setCurrentTime, handleSeekBarInput } = await absoluteSeekFixture({ isLive: false })
  state.videoLayoutReady.value = false
  state.video.value.readyState = 0
  setCurrentTime(15)
  handleSeekBarInput({ type: 'pointerdown', target: { matches: () => true } })
  assert.equal(state.pendingMetadataSeek, 15)
})

test('a held seek shortcut on the focused seek bar keeps its pending target until the bar is used', async () => {
  const { state, drag, handleSeekBarInput } = await absoluteSeekFixture({ isLive: false })
  state.pendingSeek.value = { time: 25, live: false }
  handleSeekBarInput({ type: 'keydown', target: { matches: () => true } })
  assert.deepEqual(state.pendingSeek.value, { time: 25, live: false })
  // The D-pad moving on from the bar, without scrubbing it, keeps the seek too.
  drag('blur')
  assert.deepEqual(state.pendingSeek.value, { time: 25, live: false })
  handleSeekBarInput({ type: 'pointerdown', target: { matches: () => true } })
  assert.equal(state.pendingSeek.value, null)
})

test('records a first timeline input while buffering without an earlier chapter seek', async () => {
  const { state, handleSeekBarInput } = await absoluteSeekFixture({ isLive: false })
  state.videoLayoutReady.value = false
  state.video.value.readyState = 1
  handleSeekBarInput({ type: 'input', target: { matches: () => true, value: '5' } })
  assert.equal(state.pendingMetadataSeek, 5)
})

test('retains a first timeline seek when data is ready but canplay has not fired', async () => {
  const { state, handleSeekBarInput } = await absoluteSeekFixture({ isLive: false })
  state.video.value.readyState = 4
  state.videoLayoutReady.value = false
  handleSeekBarInput({ type: 'input', target: { matches: () => true, value: '5' } })
  assert.equal(state.pendingMetadataSeek, 5)
})

test('a drag retains the latest timeline value and consumes its release', async () => {
  const { state, drag } = await absoluteSeekFixture({ isLive: false })
  state.videoLayoutReady.value = false
  state.video.value.readyState = 1
  drag('pointerdown', 5)
  drag('pointermove', 15)
  assert.equal(state.pendingMetadataSeek, 15)
  assert.equal(state.seekBarPointerId, 1)
  drag('pointerup')
  assert.equal(state.pendingMetadataSeek, 15)
  assert.equal(state.seekBarPointerId, null)
  // The browser releases the capture afterwards
  drag('lostpointercapture', 20)
  assert.equal(state.pendingMetadataSeek, 15)
})

test('a timeline release after playback is ready is not replayed on canplay', async () => {
  const { state, drag, handleCanPlay } = await absoluteSeekFixture({ isLive: false })
  drag('pointerdown', 15)
  // Shaka applies the seek before this release handler runs.
  state.video.value.currentTime = 15
  state.video.value.readyState = 1
  drag('pointerup')
  assert.equal(state.pendingMetadataSeek, null)
  state.video.value.currentTime = 15.2
  state.video.value.readyState = 4
  handleCanPlay()
  assert.equal(state.video.value.currentTime, 15.2)
})

for (const endEvent of ['pointerup', 'blur']) {
  test(`a startup timeline seek restores pending autoplay on ${endEvent}`, async () => {
    const { state, drag, calls } = await absoluteSeekFixture({ isLive: false })
    state.video.value.autoplay = true
    state.videoLayoutReady.value = false
    drag('pointerdown', 5)
    // The first frame may become ready while the pointer is still held down.
    state.videoLayoutReady.value = true
    drag(endEvent)
    assert.equal(calls.play, 1)
    // A second release must not override a later pause.
    drag('blur')
    assert.equal(calls.play, 1)
  })
}

for (const [autoplay, ready] of [[false, false], [true, true]]) {
  test(`timeline seeking preserves paused playback with autoplay=${autoplay}, ready=${ready}`, async () => {
    const { state, drag, calls } = await absoluteSeekFixture({ isLive: false })
    state.video.value.autoplay = autoplay
    state.videoLayoutReady.value = ready
    drag('pointerdown', 5)
    drag('pointerup')
    assert.equal(calls.play, 0)
  })
}

for (const action of ['pause', 'stop', 'exposed pause']) {
  for (const duringSeek of [false, true]) {
    test(`${action === 'exposed pause' ? 'An exposed pause' : `A Media Session ${action}`} ${duringSeek ? 'during' : 'before'} startup seeking cancels pending autoplay`, async () => {
      const { state, pause, drag, calls, handlers } = await absoluteSeekFixture({ isLive: false })
      const requestPause = action === 'exposed pause' ? pause : handlers[action]
      state.video.value.autoplay = true
      state.videoLayoutReady.value = false
      if (!duringSeek) requestPause()
      drag('pointerdown', 5)
      if (duringSeek) requestPause()
      drag('pointerup')
      assert.equal(calls.play, 0)
    })
  }
}

for (const action of ['chapter', 'media session', 'timeline']) {
  test(`a newer ${action} seek replaces a seek queued before metadata`, async () => {
    const { state, setCurrentTime, handleSeekBarInput, handlers } = await absoluteSeekFixture({ isLive: false })
    state.videoLayoutReady.value = false
    state.video.value.readyState = 0
    setCurrentTime(15)
    state.video.value.readyState = 1
    if (action === 'chapter') setCurrentTime(5)
    if (action === 'media session') handlers.seekto({ seekTime: 5 })
    if (action === 'timeline') handleSeekBarInput({ type: 'input', target: { matches: () => true, value: '5' } })
    assert.equal(state.pendingMetadataSeek, 5)
  })
}

for (const manifestType of [null, 'DASH']) {
  for (const userSeek of [false, true]) {
    test(`metadata restores saved progress only for native playback with manifestType=${manifestType}, userSeek=${userSeek}`, async () => {
      const mediaElement = new EventTarget()
      mediaElement.currentTime = userSeek ? 5 : 0.002
      mediaElement.seeking = userSeek
      const player = new EventTarget()
      let manifestReads = 0
      const startTimeUpdates = []
      player.getManifest = () => { manifestReads++; return manifestType === null ? null : {} }
      player.getManifestType = () => manifestType
      // Native playback is still NOT_LOADED when canupdatestarttime fires.
      player.getLoadMode = () => manifestType === null ? 1 : 2
      player.updateStartTime = value => startTimeUpdates.push(value)
      player.configure = () => {}
      player.load = async () => {
        player.dispatchEvent(new Event('canupdatestarttime'))
        mediaElement.dispatchEvent(new Event('loadedmetadata'))
      }
      const { loadPlaybackSource } = await runPlayerComposables(['usePlaybackSource'], {
        player,
        video: { value: mediaElement },
        hasPlaybackPosition: { value: userSeek },
        progressivePlayback: { value: false },
        bufferingConfig: { value: {} },
        props: { videoId: 'video', playbackEngine: 'built-in', format: 'legacy', captions: [] },
        console: { warn() {} }
      })
      await loadPlaybackSource('https://example.com/video', 15, 'video/webm')
      assert.equal(manifestReads, 0, 'playback detection must not use the deprecated manifest getter')
      assert.deepEqual(startTimeUpdates, manifestType === null ? [null] : [])
      assert.equal(mediaElement.currentTime, userSeek ? 5 : manifestType === null ? 15 : 0.002)
    })
  }
}

/** Loads a first source that doesn't answer, and a second one that waits to replace it. */
async function replacePendingSource () {
  const calls = []
  let interruptions = 0
  let mode = 3 // SRC_EQUALS
  let failFirst
  const player = {
    addEventListener () {},
    removeEventListener () {},
    configure () {},
    getLoadMode: () => mode,
    load (url) {
      calls.push(url)
      return url === 'first' ? new Promise((resolve, reject) => { failFirst = reject }) : Promise.resolve()
    },
    async unload () { calls.push('unload') },
  }
  const methods = await runPlayerComposables(['usePlaybackSource'], {
    console: { warn () {} },
    player,
    video: { value: { removeEventListener () {}, removeAttribute () {} } },
    props: { captions: [] },
    progressivePlayback: { value: true },
    bufferingConfig: { value: {} },
    showPoster: { value: false },
    interruptSourceLoad () { interruptions++ },
  })
  const first = methods.loadPlaybackSource('first', 0, 'video/mp4').catch(() => {})
  const second = methods.loadPlaybackSource('second', 0, 'video/mp4')
  return {
    loadPlaybackSource: methods.loadPlaybackSource,
    unloadForFormatSwitch: methods.unloadForFormatSwitch,
    calls,
    get interruptions () { return interruptions },
    // Shaka already reports NOT_LOADED while it unloads the first source
    startUnloadingFirst () { mode = 1 },
    async finishFirst () {
      failFirst(new Error('interrupted'))
      await Promise.all([first, second])
    },
  }
}

test('the latest of several sources replaces one that has not answered', async () => {
  const replacement = await replacePendingSource()
  replacement.startUnloadingFirst()
  await replacement.loadPlaybackSource('third', 0, 'video/mp4')
  await replacement.finishFirst()
  assert.deepEqual(replacement.calls, ['first', 'third'])
})

test('a format switch replaces a source that waits for one that has not answered', async () => {
  const replacement = await replacePendingSource()
  assert.equal(replacement.interruptions, 1)
  const switched = replacement.unloadForFormatSwitch()
  assert.equal(replacement.interruptions, 2)
  await replacement.finishFirst()
  await switched
  assert.deepEqual(replacement.calls, ['first', 'unload'])
})
