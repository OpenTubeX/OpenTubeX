import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'

import { createAndroidMediaSessionState } from '../../src/renderer/helpers/androidMediaSession.js'

test('builds a bounded Android media state for the presented player', () => {
  assert.deepEqual(createAndroidMediaSessionState({
    playbackState: 'playing',
    metadata: {
      title: 'Video title',
      artist: 'Channel name',
      artwork: [{ src: 'https://example.com/thumb.jpg' }]
    },
    positionState: { duration: 120, position: 25, playbackRate: 1.5 },
    actionHandlers: {
      play: () => {},
      pause: () => {},
      seekbackward: () => {},
      nexttrack: null,
      unsupported: () => {}
    }
  }), {
    playbackState: 'playing',
    title: 'Video title',
    artist: 'Channel name',
    artwork: 'https://example.com/thumb.jpg',
    duration: 120,
    position: 25,
    playbackRate: 1.5,
    actions: ['play', 'pause', 'seekbackward'],
    notificationActions: ['seekbackward', ''],
    pictureInPictureSeek: false,
  })
})

test('lists the notification buttons in the user\'s order when the video offers them', () => {
  const noop = () => {}
  const state = createAndroidMediaSessionState({
    playbackState: 'paused',
    actionHandlers: { pause: noop, mark: noop, seekbackward: noop, disableloop: noop, nextchapter: null }
  }, ['nextchapter', 'loop', 'mark', 'seekbackward'])
  assert.deepEqual(state.notificationActions, ['disableloop', 'mark', 'seekbackward'])

  // A queued video adds next, which must not displace the chosen buttons.
  const handlers = Object.fromEntries(['play', 'seekbackward', 'seekforward', 'previouschapter', 'nextchapter', 'nexttrack'].map(action => [action, noop]))
  const getButtons = buttons => createAndroidMediaSessionState({ playbackState: 'playing', actionHandlers: handlers }, buttons).notificationActions
  const chosen = ['seekbackward', 'seekforward', 'previouschapter', 'nextchapter']
  assert.deepEqual(getButtons(chosen), chosen)
  // Next stays on the right side without previous.
  assert.deepEqual(getButtons(['previoustrack', 'nexttrack', 'seekbackward']), ['seekbackward', 'nexttrack'])
  assert.deepEqual(getButtons(['previoustrack', 'nexttrack']), ['', 'nexttrack'])
})

test('media updates skip steady position ticks and retry rejected requests', async () => {
  const capacitor = globalThis.Capacitor
  const previousHeaders = capacitor.PluginHeaders
  const previousNativePromise = capacitor.nativePromise
  const previousEnvironment = process.env.IS_CAPACITOR
  const previousError = console.error
  const previousPerformance = globalThis.performance
  const calls = []
  let time = 1000
  capacitor.PluginHeaders = [{
    name: 'AndroidMediaSession',
    methods: [
      { name: 'update', rtype: 'promise' }, { name: 'clear', rtype: 'promise' }
    ]
  }]
  capacitor.nativePromise = (plugin, method, options) => {
    calls.push({ plugin, method, options })
    return calls.length === 1 ? Promise.reject(new Error('service unavailable')) : Promise.resolve()
  }
  process.env.IS_CAPACITOR = '1'
  console.error = () => {}
  globalThis.performance = { now: () => time }
  try {
    const { setAndroidPictureInPictureButtons, setIosSeekIntervals, updateAndroidMediaSession } = await import('../../src/renderer/helpers/androidMediaSession.js?retry-test')
    const state = {
      playbackState: 'playing',
      positionState: { duration: 120, position: 10, playbackRate: 1 }
    }
    updateAndroidMediaSession(state)
    await setImmediate()
    time = 1250
    updateAndroidMediaSession({ ...state, positionState: { ...state.positionState, position: 10.25 } })
    await setImmediate()
    assert.equal(calls.length, 2)

    time = 1500
    updateAndroidMediaSession({ ...state, positionState: { ...state.positionState, position: 10.5 } })
    await setImmediate()
    assert.equal(calls.length, 2)

    // Android advances the position from the rate, so steady playback sends nothing more.
    time = 11250
    updateAndroidMediaSession({ ...state, positionState: { ...state.positionState, position: 20.25 } })
    await setImmediate()
    assert.equal(calls.length, 2)

    // A seek or stall moves the position away from where Android expects it.
    time = 11300
    updateAndroidMediaSession({ ...state, positionState: { ...state.positionState, position: 60 } })
    await setImmediate()
    assert.equal(calls.length, 3)

    time = 11350
    updateAndroidMediaSession({ ...state, metadata: { title: 'Updated' }, positionState: { ...state.positionState, position: 60.05 } })
    await setImmediate()
    assert.equal(calls.length, 4)

    // Choosing other Picture-in-Picture buttons updates the current video's.
    setAndroidPictureInPictureButtons('seek')
    await setImmediate()
    assert.equal(calls.length, 5)
    assert.equal(calls[4].options.state.pictureInPictureSeek, true)

    // So do the intervals, which iOS shows on its buttons.
    setIosSeekIntervals([5, 30])
    await setImmediate()
    assert.equal(calls.length, 6)
    assert.deepEqual([calls[5].options.state.rewindInterval, calls[5].options.state.skipInterval], [5, 30])

    time = 11400
    updateAndroidMediaSession({ ...state, playbackState: 'none' })
    await setImmediate()
    assert.deepEqual(calls.map(call => call.method), ['update', 'update', 'update', 'update', 'update', 'update', 'clear'])
  } finally {
    capacitor.PluginHeaders = previousHeaders
    capacitor.nativePromise = previousNativePromise
    if (previousEnvironment === undefined) delete process.env.IS_CAPACITOR
    else process.env.IS_CAPACITOR = previousEnvironment
    console.error = previousError
    globalThis.performance = previousPerformance
  }
})
