import assert from 'node:assert/strict'
import test from 'node:test'
import { nextTick, shallowReactive } from 'vue'

import { androidRotationFullscreenHandoffs, releaseAndroidRotationFullscreenHandoff } from '../../src/renderer/helpers/player/androidFullscreen.js'
import { runPlayerComposables } from '../helpers/player-composables.mjs'

function createPopoverHost() {
  return {
    isConnected: true,
    open: false,
    setAttribute() {},
    removeAttribute() {},
    getBoundingClientRect() {},
    showPopover() { this.open = true },
    hidePopover() { this.open = false },
    matches() { return this.open },
  }
}

function createRotationObserver() {
  const callbacks = new Set()
  const observe = callback => {
    callbacks.add(callback)
    return () => callbacks.delete(callback)
  }
  return Object.assign(observe, { callbacks, emit: landscape => [...callbacks].forEach(callback => callback(landscape)) })
}

async function androidRotationHarness(overrides = {}) {
  const calls = []
  const fullWindowEnabled = { value: false }
  const context = {
    fullWindowEnabled,
    fullscreenOrFullWindow: fullWindowEnabled,
    swipePortraitFullscreen: { value: false },
    chosenFullscreenOrientation: { value: null },
    isActiveTab: { value: true },
    video: { value: { readyState: 4 } },
    ui: {},
    fullWindowListenerReady: true,
    touchControlsLocked: { value: false },
    androidFullscreenHost: createPopoverHost(),
    androidRotationFullscreenHandoffs: new WeakMap(),
    observeAndroidDisplayRotation: createRotationObserver(),
    observeAndroidDeviceRotation: createRotationObserver(),
    startInFullwindow: false,
    events: {
      dispatchEvent: event => {
        fullWindowEnabled.value = event.detail
        calls.push(event.detail)
      }
    },
    setLandscapeOrientation: async landscape => { calls.push(`orientation:${landscape}`) },
    setAndroidNavigationBarVisible: async visible => { calls.push(`navigation:${visible}`) },
    isRequestedTurnPending: () => false,
    pictureInPictureActive: { value: false },
    androidFullscreenEntering: false,
    mobileAdjustmentsVisible: { value: true },
    enterFullscreenOnDisplayRotate: { value: true },
    fullscreenRotationIgnoresSystemLock: { value: false },
    scrollMiniPlayerActive: { value: false },
    audioOnlyMedia: { value: false },
    props: { format: 'legacy', shortsPlayer: false, startInFullwindow: false },
    ...overrides,
  }
  context.requestOrientation ??= orientation => orientation === 'landscape'
    ? context.setLandscapeOrientation(true)
    : Promise.resolve(calls.push('orientation:portrait'))
  // The players of two videos each have their own stand-ins
  await runPlayerComposables(['useAndroidRotationFullscreen'], context, { reuse: false })
  return { calls, context, isPopoverOpen: () => context.androidFullscreenHost.open }
}

test('Android opens fullscreen after manual display rotation without overriding the system orientation', async () => {
  const { calls, context, isPopoverOpen } = await androidRotationHarness()
  context.handleAndroidRotation(true)
  context.video.value.readyState = 0
  context.handleAndroidRotation(false)
  assert.deepEqual(calls, [true, 'navigation:false', false, 'navigation:true'])
  assert.equal(isPopoverOpen(), false)
})

test('Android ignores a late portrait display event while fullscreen holds a landscape lock', async () => {
  let landscapeLocked = true
  let exits = 0
  const { context } = await androidRotationHarness({
    isNativeFullscreenActive: () => true,
    isLandscapeLocked: () => landscapeLocked,
    document: { exitFullscreen: async () => { exits++ } },
  })
  // Re-entering right after an exit can deliver the exit's portrait rotation.
  context.handleAndroidRotation(false)
  assert.equal(exits, 0)
  landscapeLocked = false
  context.handleAndroidRotation(false)
  assert.equal(exits, 1, 'Unlocked fullscreen still exits when the display turns portrait')
  landscapeLocked = true
  context.fullscreenRotationIgnoresSystemLock.value = true
  context.handleAndroidRotation(false)
  assert.equal(exits, 2, 'Physical rotation is current even under a landscape lock')
})

test('Android keeps fullscreen when a portrait video frees the orientation', async () => {
  let requestedTurn = true
  let exits = 0
  const { context } = await androidRotationHarness({
    isNativeFullscreenActive: () => true,
    isLandscapeLocked: () => false,
    isRequestedTurnPending: () => requestedTurn,
    document: { exitFullscreen: async () => { exits++ } },
  })
  context.handleAndroidRotation(false)
  assert.equal(exits, 0)
  requestedTurn = false
  context.handleAndroidRotation(false)
  assert.equal(exits, 1, 'The user turning the device still ends fullscreen')
  requestedTurn = true
  context.fullscreenRotationIgnoresSystemLock.value = true
  context.handleAndroidRotation(false)
  assert.equal(exits, 2, 'Physical rotation is never a turn that the app requested')
})

test('Android can rotate to fullscreen with the system rotation lock when explicitly enabled', async () => {
  const { calls, context, isPopoverOpen } = await androidRotationHarness({
    fullscreenRotationIgnoresSystemLock: { value: true },
  })
  context.handleAndroidRotation(true)
  assert.equal(isPopoverOpen(), true)
  assert.ok(calls.includes('orientation:true'))
  context.handleAndroidRotation(false)
  assert.equal(isPopoverOpen(), false)
  assert.ok(calls.includes('orientation:false'))
})

test('Android turns portrait fullscreen with the device under the system rotation lock and exits when turned back', async () => {
  const requests = []
  let nativeFullscreen = true
  let exits = 0
  const requestOrientation = async orientation => { requests.push(orientation) }
  const { context, isPopoverOpen } = await androidRotationHarness({
    fullscreenRotationIgnoresSystemLock: { value: true },
    isNativeFullscreenActive: () => nativeFullscreen,
    deviceTurnedLandscape: { value: false },
    requestOrientation,
    document: { exitFullscreen: async () => { exits++ } },
  })
  context.handleAndroidRotation(true)
  assert.equal(context.deviceTurnedLandscape.value, true)
  assert.equal(isPopoverOpen(), false)
  context.handleAndroidRotation(false)
  assert.equal(exits, 1)

  // The next video continues it, also one that would not turn the screen itself.
  const next = await runPlayerComposables(['useFullscreenOrientation'], {
    requestOrientation,
    touchControlsLocked: { value: false },
    props: { startFullscreenOrientation: null, startInDeviceLandscape: true, videoAspectRatio: 9 / 16 },
  })
  next.requestFullscreenOrientation(true)
  assert.deepEqual(requests.splice(0), ['landscape'])

  // Fullscreen in the popover, such as from the default viewing mode
  nativeFullscreen = false
  context.enterAndroidRotationFullscreen(false)
  assert.deepEqual(requests, [])
  context.handleAndroidRotation(true)
  assert.deepEqual(requests, ['landscape'])
  context.handleAndroidRotation(false)
  assert.equal(isPopoverOpen(), false)

  // Turned back while the next video, which lost native fullscreen, still loads
  context.deviceTurnedLandscape.value = context.startInFullscreen = true
  context.handleAndroidRotation(false)
  assert.equal(context.deviceTurnedLandscape.value, false)
  assert.equal(context.startInFullscreen, false)

  // Turned back before that player existed, whose Shaka doesn't know the fullscreen host yet
  let deviceLandscape = true
  const { context: late } = await androidRotationHarness({
    fullscreenRotationIgnoresSystemLock: { value: true },
    isNativeFullscreenActive: () => false,
    isAndroidDeviceLandscape: () => deviceLandscape,
    deviceTurnedLandscape: { value: true },
    document: { fullscreenElement: {}, exitFullscreen: async () => { exits++ } },
    props: { startInDeviceLandscape: true },
  })
  late.applyMissedDeviceRotation()
  assert.equal(exits, 1)
  deviceLandscape = false
  late.applyMissedDeviceRotation()
  assert.equal(exits, 2)
})

test('Android keeps rotation fullscreen in portrait while the touch controls are locked', async () => {
  const { context, isPopoverOpen } = await androidRotationHarness({
    fullscreenRotationIgnoresSystemLock: { value: true },
  })
  context.handleAndroidRotation(true)
  context.touchControlsLocked.value = true
  context.handleAndroidRotation(false)
  assert.equal(isPopoverOpen(), true)
  context.touchControlsLocked.value = false
  context.handleAndroidRotation(false)
  assert.equal(isPopoverOpen(), false)
})

test('Android keeps the orientation that Rotate Screen chose until rotation fullscreen ends', async () => {
  const { calls, context, isPopoverOpen } = await androidRotationHarness({
    fullscreenRotationIgnoresSystemLock: { value: true },
    window: { innerWidth: 800, innerHeight: 400 },
  })
  context.handleAndroidRotation(true)
  context.rotateScreen()
  // Holding the device upright must not end the portrait fullscreen it chose.
  context.handleAndroidRotation(false)
  assert.equal(isPopoverOpen(), true)
  context.rotateScreen()
  context.exitAndroidRotationFullscreen()
  assert.deepEqual(calls.filter(call => String(call).startsWith('orientation:')),
    ['orientation:true', 'orientation:portrait', 'orientation:true', 'orientation:false'])
  assert.equal(context.chosenFullscreenOrientation.value, null)
})

test('Android restores the system orientation policy when rotation fullscreen is dismissed', async () => {
  const { calls, context } = await androidRotationHarness({
    fullscreenRotationIgnoresSystemLock: { value: true },
  })
  context.handleAndroidRotation(true)
  context.exitAndroidRotationFullscreen()
  assert.deepEqual(calls.filter(call => typeof call === 'string' && call.startsWith('orientation:')), [
    'orientation:true', 'orientation:false',
  ])
})

test('Android ignores a rejected orientation lock from an earlier fullscreen session', async () => {
  const rejections = []
  const { context, isPopoverOpen } = await androidRotationHarness({
    fullscreenRotationIgnoresSystemLock: { value: true },
    setLandscapeOrientation: landscape => landscape
      ? new Promise((_resolve, reject) => rejections.push(reject))
      : Promise.resolve(),
  })
  context.handleAndroidRotation(true)
  context.handleAndroidRotation(false)
  context.handleAndroidRotation(true)
  rejections[0](new Error('Old orientation request failed'))
  await Promise.resolve()
  assert.equal(isPopoverOpen(), true)
  rejections[1](new Error('Current orientation request failed'))
  await Promise.resolve()
  assert.equal(isPopoverOpen(), false)
})

test('Android exits physical rotation fullscreen when portrait arrives before resume visibility', async () => {
  const { calls, context, isPopoverOpen } = await androidRotationHarness({
    fullscreenRotationIgnoresSystemLock: { value: true },
  })
  context.handleAndroidRotation(true)
  context.mobileAdjustmentsVisible.value = false
  context.handleAndroidRotation(false)
  assert.equal(isPopoverOpen(), false)
  assert.ok(calls.includes('orientation:false'))
})

for (const [state, overrides] of [
  ['manual fullscreen entry pending', { androidFullscreenEntering: true }],
  ['fullscreen-on-rotate disabled', { enterFullscreenOnDisplayRotate: { value: false } }],
  ['minimized player', { scrollMiniPlayerActive: { value: true } }],
  ['audio playback', { audioOnlyMedia: { value: true } }],
  ['Shorts player', { props: { format: 'legacy', shortsPlayer: true } }],
  ['Picture-in-Picture', { pictureInPictureActive: { value: true } }],
  ['background app', { mobileAdjustmentsVisible: { value: false } }],
]) {
  test(`Android preserves the system rotation lock for ${state}`, async () => {
    const { calls, context, isPopoverOpen } = await androidRotationHarness(overrides)
    context.handleAndroidRotation(true)
    assert.deepEqual(calls, [])
    assert.equal(isPopoverOpen(), false)
  })
}

test('Android still exits rotation fullscreen after the player becomes minimized', async () => {
  const { calls, context, isPopoverOpen } = await androidRotationHarness()
  context.handleAndroidRotation(true)
  context.scrollMiniPlayerActive.value = true
  context.handleAndroidRotation(false)
  assert.deepEqual(calls.slice(-2), [false, 'navigation:true'])
  assert.equal(isPopoverOpen(), false)
})

test('Android does not force landscape when the fullscreen view fails to open', async () => {
  const { calls, context, isPopoverOpen } = await androidRotationHarness({
    fullscreenRotationIgnoresSystemLock: { value: true },
    events: { dispatchEvent: () => {} },
  })
  context.handleAndroidRotation(true)
  assert.equal(calls.includes('orientation:true'), false)
  assert.equal(calls.includes('navigation:false'), false)
  assert.equal(isPopoverOpen(), false)
})

async function rotationReplacementHarness(overrides = {}) {
  const shared = {
    androidFullscreenHost: createPopoverHost(),
    androidRotationFullscreenHandoffs,
    observeAndroidDisplayRotation: createRotationObserver(),
    observeAndroidDeviceRotation: createRotationObserver(),
    fullscreenRotationIgnoresSystemLock: { value: true },
  }
  const previous = await androidRotationHarness(shared)
  const next = await androidRotationHarness({
    ...shared,
    props: { format: 'legacy', shortsPlayer: false, startInFullwindow: true },
    ...overrides,
  })
  previous.context.handleAndroidRotation(true)
  previous.context.handOffAndroidRotationFullscreen()
  previous.context.exitAndroidRotationFullscreen()
  return { previous, next, shared }
}

test('Android keeps rotation fullscreen when Watch replaces the player for the next video', async () => {
  const { previous, next, shared } = await rotationReplacementHarness()
  assert.equal(previous.isPopoverOpen(), true)
  assert.equal(previous.calls.includes('orientation:false'), false, 'Keep landscape while the next video loads')
  assert.equal(previous.calls.includes('navigation:true'), false)

  next.context.adoptAndroidRotationFullscreen()
  assert.equal(shared.observeAndroidDeviceRotation.callbacks.size, 0, 'Release the handoff rotation observer')
  next.context.handleAndroidRotation(false)
  assert.equal(next.isPopoverOpen(), false)
  assert.deepEqual(next.calls, ['orientation:false', 'navigation:true'], 'The next player restores the system orientation policy')
})

test('Android ends a handed-off rotation fullscreen on portrait before the next player mounts', async () => {
  const { previous, next, shared } = await rotationReplacementHarness()
  shared.observeAndroidDeviceRotation.emit(false)
  assert.equal(previous.isPopoverOpen(), false)
  assert.deepEqual(previous.calls.slice(-2), ['orientation:false', 'navigation:true'])
  next.context.startInFullwindow = true
  next.context.adoptAndroidRotationFullscreen()
  assert.equal(next.context.startInFullwindow, false, 'Do not restore full window in portrait')
  next.context.handleAndroidRotation(false)
  assert.deepEqual(next.calls, [], 'The next player must not adopt a released fullscreen')
})

test('Android keeps a portrait fullscreen chosen with Rotate Screen through the next video', async () => {
  const shared = {
    androidFullscreenHost: createPopoverHost(),
    androidRotationFullscreenHandoffs,
    observeAndroidDisplayRotation: createRotationObserver(),
    observeAndroidDeviceRotation: createRotationObserver(),
    fullscreenRotationIgnoresSystemLock: { value: true },
  }
  const previous = await androidRotationHarness(shared)
  previous.context.handleAndroidRotation(true)
  previous.context.chosenFullscreenOrientation.value = 'portrait'
  previous.context.handOffAndroidRotationFullscreen()
  previous.context.exitAndroidRotationFullscreen()
  shared.observeAndroidDeviceRotation.emit(false)
  assert.equal(previous.isPopoverOpen(), true, 'Portrait is the chosen orientation, not an exit')

  const next = await androidRotationHarness({
    ...shared,
    chosenFullscreenOrientation: { value: 'portrait' },
    props: { format: 'legacy', shortsPlayer: false, startInFullwindow: true },
  })
  next.context.adoptAndroidRotationFullscreen()
  assert.deepEqual(next.calls, ['orientation:portrait'], 'The next player requests the chosen orientation itself')
})

test('Android ends a handed-off rotation fullscreen when Watch closes', async () => {
  const { previous, shared } = await rotationReplacementHarness()
  releaseAndroidRotationFullscreenHandoff(shared.androidFullscreenHost)
  assert.equal(previous.isPopoverOpen(), false)
  assert.deepEqual(previous.calls.slice(-2), ['orientation:false', 'navigation:true'])
  assert.equal(shared.observeAndroidDeviceRotation.callbacks.size, 0)
})

for (const [state, overrides] of [
  ['without restored full window', { props: { format: 'legacy', shortsPlayer: false, startInFullwindow: false } }],
  ['for a Shorts player', { props: { format: 'legacy', shortsPlayer: true, startInFullwindow: true } }],
]) {
  test(`Android does not hand rotation fullscreen to a replacement player ${state}`, async () => {
    const { previous, next } = await rotationReplacementHarness(overrides)
    next.context.adoptAndroidRotationFullscreen()
    assert.equal(previous.isPopoverOpen(), false)
    assert.deepEqual(previous.calls.slice(-2), ['orientation:false', 'navigation:true'])
  })
}

test('Android selects physical sensing only for the opt-in and releases subscriptions on preference or tab changes', async () => {
  const calls = []
  const subscribe = name => () => {
    calls.push(name)
    return () => calls.push(`stop:${name}`)
  }
  const { enterFullscreenOnDisplayRotate, fullscreenRotationIgnoresSystemLock, isActiveTab } = await runPlayerComposables(['useAndroidRotationFullscreen'], {
    process: { env: { IS_ANDROID: true } },
    enterFullscreenOnDisplayRotate: { value: true },
    fullscreenRotationIgnoresSystemLock: { value: false },
    isActiveTab: { value: true },
    exitAndroidRotationFullscreen: () => calls.push('exit'),
    observeAndroidDisplayRotation: subscribe('display'),
    observeAndroidDeviceRotation: subscribe('device'),
  })
  assert.deepEqual(calls.splice(0), ['exit', 'display'])
  fullscreenRotationIgnoresSystemLock.value = true
  await nextTick()
  assert.deepEqual(calls.splice(0), ['stop:display', 'exit', 'device'])
  isActiveTab.value = false
  await nextTick()
  assert.deepEqual(calls.splice(0), ['stop:device', 'exit'])
  enterFullscreenOnDisplayRotate.value = false
  isActiveTab.value = true
  await nextTick()
  assert.deepEqual(calls, ['exit'])
})

test('Android retains the exit surface only for a requested rotation', async () => {
  const listeners = new Map()
  const timers = new Map()
  const frames = new Map()
  let open = false
  let orientation = 'landscape-primary'
  let exitTimeout
  let swipeReleases = 0
  const host = {
    setAttribute() {},
    removeAttribute() {},
    showPopover() { open = true },
    hidePopover() { open = false },
    matches() { return open },
  }
  const context = await runPlayerComposables(['usePlatformFullscreen'], {
    androidFullscreenRotationRequested: false,
    androidFullscreenHost: host,
    androidFullscreenHostActive: { value: false },
    document: { fullscreenElement: null },
    getAndroidDisplayOrientation: async () => orientation,
    releaseMobileFullscreenSwipe: () => { swipeReleases++ },
    isActiveTab: { value: true },
    requestAnimationFrame: callback => { frames.set(1, callback); return 1 },
    cancelAnimationFrame: id => frames.delete(id),
    clearTimeout: id => timers.delete(id),
    window: {
      innerWidth: 800,
      innerHeight: 400,
      addEventListener: (name, callback) => listeners.set(name, callback),
      removeEventListener: name => listeners.delete(name),
      setTimeout: (callback, delay) => { exitTimeout = delay; timers.set(1, callback); return 1 },
    },
  })
  const retain = (requested = true, unlocked) => {
    context.androidFullscreenRotationRequested = requested
    context.retainAndroidFullscreenDuringRotation(unlocked)
  }
  const settle = () => new Promise(resolve => setImmediate(resolve))
  retain(false)
  assert.equal(open, false, 'An exit without a rotation request must remain immediate')
  assert.equal(timers.size, 0)
  retain()
  assert.equal(open, true)
  context.window.innerHeight = 380 // System bars resize before rotation finishes.
  listeners.get('resize')()
  assert.equal(open, true)
  assert.equal(swipeReleases, 0, 'Rotation snapshots the retained surface with its swipe preview')
  context.window.innerWidth = 400
  context.window.innerHeight = 800
  listeners.get('resize')()
  assert.equal(open, true, 'Keep the surface until the restored viewport paints')
  assert.equal(swipeReleases, 1, 'Release the swipe preview once rotation hides it')
  frames.get(1)()
  assert.equal(open, true)
  frames.get(1)()
  assert.equal(open, false)
  assert.equal(context.androidFullscreenHostActive.value, false)
  assert.equal(timers.size, 0)
  assert.equal(listeners.size, 0)

  context.window.innerWidth = 900
  retain()
  await settle()
  timers.get(1)() // A user/device policy can keep the display landscape.
  await settle()
  assert.equal(open, false)
  assert.equal(listeners.size, 0)
  // A busy device can take seconds to apply the unlock, and reads the old
  // landscape display until then.
  let unlock
  retain(true, new Promise(resolve => { unlock = resolve }))
  await settle()
  assert.equal(exitTimeout, 5000, 'Let the rotation settle only after the unlock was applied')
  unlock()
  await settle()
  assert.equal(exitTimeout, 500)
  timers.get(1)()
  await settle()
  assert.equal(open, false)
  // An unlock that never answers must not keep the surface forever.
  retain(true, new Promise(() => {}))
  await settle()
  timers.get(1)()
  assert.equal(exitTimeout, 500)
  timers.get(1)()
  await settle()
  assert.equal(open, false)
  retain()
  await settle()
  frames.get(1)?.()
  frames.get(1)?.()
  assert.equal(open, true, 'A stale landscape read after unlock must not discard the expected portrait rotation')
  assert.equal(exitTimeout, 500, 'Bound a genuine no-rotation exit without a five-second hold')
  timers.get(1)()
  await settle()
  assert.equal(open, false)
  assert.equal(timers.size, 0)
  // Native rotation may complete before the WebView's resized frame arrives.
  orientation = 'portrait-primary'
  retain()
  await settle()
  timers.get(1)()
  await settle()
  assert.equal(open, true, 'Keep the overlay while the WebView still has the old landscape viewport')
  context.window.innerWidth = 400
  context.window.innerHeight = 900
  listeners.get('resize')()
  frames.get(1)()
  frames.get(1)()
  assert.equal(open, false)
  context.window.innerWidth = 1000
  retain()
  context.unmount() // Navigating away must cancel the pending exit.
  assert.equal(open, false)
  assert.equal(timers.size, 0)
  assert.equal(listeners.size, 0)
})

test('Android tracks landscape requests including metadata changes during fullscreen', async () => {
  let orientationRequests = 0
  const context = await runPlayerComposables(['useFullscreenOrientation', 'usePlatformFullscreen'], {
    isActiveTab: { value: true },
    video: { value: {} },
    rotateFullscreenToLandscape: { value: false },
    fullscreenAspectRatio: { value: 16 / 9 },
    touchControlsLocked: { value: false },
    chosenFullscreenOrientation: { value: null },
    setFullscreenOrientation: async () => { orientationRequests++ },
  })
  const request = fullscreen => {
    context.requestFullscreenOrientation(fullscreen)
    return context.androidFullscreenRotationRequested
  }
  assert.equal(request(true), false, 'Disabled rotation must not retain the exit')
  context.rotateFullscreenToLandscape.value = true
  context.fullscreenAspectRatio.value = 9 / 16
  assert.equal(request(true), false, 'Portrait video must not retain the exit')
  context.fullscreenAspectRatio.value = 16 / 9
  assert.equal(request(true), true, 'Late landscape metadata must track its lock request')
  context.rotateFullscreenToLandscape.value = false
  assert.equal(request(true), true, 'An unlock from a preference change can still be rotating')
  assert.equal(request(false), true, 'Exit must preserve the request until retention finishes')
  context.isActiveTab.value = false
  await nextTick()
  assert.equal(request(true), false, 'Reactivating a retained tab must not reuse its old rotation request')
  // A video resize must not replace the orientation that locked touch controls hold.
  context.touchControlsLocked.value = true
  const requests = orientationRequests
  request(true)
  assert.equal(orientationRequests, requests)
  request(false)
  assert.equal(orientationRequests, requests + 1, 'Leaving fullscreen still releases the orientation')
})

test('Android rechecks fullscreen orientation when metadata aspect ratio arrives', async () => {
  const calls = []
  const props = shallowReactive({ videoAspectRatio: null })
  await runPlayerComposables(['useFullscreenOrientation'], {
    props,
    isNativeFullscreenActive: () => true,
    requestFullscreenOrientation: fullscreen => { calls.push(fullscreen) },
  })
  props.videoAspectRatio = 16 / 9
  await nextTick()
  assert.deepEqual(calls, [true])
})

test('the touch that ends a speed hold does not become a tap', async () => {
  const calls = []
  const context = await runPlayerComposables(['useVideoPointerGestures'], {
    handleMobilePlayerTouchEnd: () => calls.push('gesture'),
    // A drag that canceled the hold still lets Shaka's controls hide
    handleStoppedPlayerTouchEnd: () => calls.push('stopped-touch-end'),
  })
  context.suppressTemporaryPlaybackRateClick = true
  const event = {
    preventDefault: () => calls.push('prevent'),
    stopImmediatePropagation: () => calls.push('stop'),
  }
  context.handlePlayerTouchEnd(event)
  assert.deepEqual(calls.splice(0), ['prevent', 'stop', 'stopped-touch-end'])
  context.suppressTemporaryPlaybackRateClick = false
  context.handlePlayerTouchEnd(event)
  assert.deepEqual(calls, ['gesture'])
})
