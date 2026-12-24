import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { androidRotationFullscreenHandoffs, releaseAndroidRotationFullscreenHandoff } from '../../src/renderer/helpers/player/androidFullscreen.js'
import { connectPlayerScope, playerSource as source, playerStatement } from '../helpers/player-source.mjs'

function createPopoverHost() {
  return {
    isConnected: true,
    open: false,
    setAttribute() {},
    removeAttribute() {},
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

function androidRotationHarness(overrides = {}) {
  const start = source.indexOf('let androidRotationFullscreen = false')
  const end = source.indexOf('\nlet stopAndroidRotation', start)
  assert.ok(start !== -1 && end !== -1, 'Android must handle display rotation without requiring a fullscreen user gesture')

  const calls = []
  const fullWindowEnabled = { value: false }
  const context = {
    ref: value => ({ value }),
    fullWindowEnabled,
    swipePortraitFullscreen: { value: false },
    chosenFullscreenOrientation: { value: null },
    isActiveTab: { value: true },
    video: { value: { readyState: 4 } },
    ui: { getControls: () => ({}) },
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
    CustomEvent: class { constructor(_name, options) { this.detail = options.detail } },
    setLandscapeOrientation: async landscape => { calls.push(`orientation:${landscape}`) },
    setAndroidNavigationBarVisible: async visible => { calls.push(`navigation:${visible}`) },
    syncAndroidStatusBarVisibility: () => {},
    syncFullscreenButtonState: () => {},
    isNativeFullscreenActive: () => false,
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
  context.lockScreenOrientation ??= orientation => orientation === 'landscape'
    ? context.setLandscapeOrientation(true)
    : Promise.resolve(calls.push('orientation:portrait'))
  const handlers = vm.runInNewContext(`${source.slice(start, end)}
({ handleAndroidRotation, exitAndroidRotationFullscreen, handOffAndroidRotationFullscreen, adoptAndroidRotationFullscreen, rotateScreen })`, connectPlayerScope(context))
  return { calls, context, handlers, isPopoverOpen: () => context.androidFullscreenHost.open }
}

test('Android opens fullscreen after manual display rotation without overriding the system orientation', () => {
  const { calls, context, handlers, isPopoverOpen } = androidRotationHarness()
  handlers.handleAndroidRotation(true)
  context.video.value.readyState = 0
  handlers.handleAndroidRotation(false)
  assert.deepEqual(calls, [true, 'navigation:false', false, 'navigation:true'])
  assert.equal(isPopoverOpen(), false)
})

test('Android ignores a late portrait display event while fullscreen holds a landscape lock', () => {
  let landscapeLocked = true
  let exits = 0
  const { context, handlers } = androidRotationHarness({
    isNativeFullscreenActive: () => true,
    isLandscapeLocked: () => landscapeLocked,
    document: { exitFullscreen: async () => { exits++ } },
  })
  // Re-entering right after an exit can deliver the exit's portrait rotation.
  handlers.handleAndroidRotation(false)
  assert.equal(exits, 0)
  landscapeLocked = false
  handlers.handleAndroidRotation(false)
  assert.equal(exits, 1, 'Unlocked fullscreen still exits when the display turns portrait')
  landscapeLocked = true
  context.fullscreenRotationIgnoresSystemLock.value = true
  handlers.handleAndroidRotation(false)
  assert.equal(exits, 2, 'Physical rotation is current even under a landscape lock')
})

test('Android keeps fullscreen when a portrait video frees the orientation', () => {
  let requestedTurn = true
  let exits = 0
  const { context, handlers } = androidRotationHarness({
    isNativeFullscreenActive: () => true,
    isLandscapeLocked: () => false,
    isRequestedTurnPending: () => requestedTurn,
    document: { exitFullscreen: async () => { exits++ } },
  })
  handlers.handleAndroidRotation(false)
  assert.equal(exits, 0)
  requestedTurn = false
  handlers.handleAndroidRotation(false)
  assert.equal(exits, 1, 'The user turning the device still ends fullscreen')
  requestedTurn = true
  context.fullscreenRotationIgnoresSystemLock.value = true
  handlers.handleAndroidRotation(false)
  assert.equal(exits, 2, 'Physical rotation is never a turn that the app requested')
})

test('Android can rotate to fullscreen with the system rotation lock when explicitly enabled', () => {
  const { calls, handlers, isPopoverOpen } = androidRotationHarness({
    fullscreenRotationIgnoresSystemLock: { value: true },
  })
  handlers.handleAndroidRotation(true)
  assert.equal(isPopoverOpen(), true)
  assert.ok(calls.includes('orientation:true'))
  handlers.handleAndroidRotation(false)
  assert.equal(isPopoverOpen(), false)
  assert.ok(calls.includes('orientation:false'))
})

test('Android keeps rotation fullscreen in portrait while the touch controls are locked', () => {
  const { context, handlers, isPopoverOpen } = androidRotationHarness({
    fullscreenRotationIgnoresSystemLock: { value: true },
  })
  handlers.handleAndroidRotation(true)
  context.touchControlsLocked.value = true
  handlers.handleAndroidRotation(false)
  assert.equal(isPopoverOpen(), true)
  context.touchControlsLocked.value = false
  handlers.handleAndroidRotation(false)
  assert.equal(isPopoverOpen(), false)
})

test('Android keeps the orientation that Rotate Screen chose until rotation fullscreen ends', () => {
  const { calls, context, handlers, isPopoverOpen } = androidRotationHarness({
    fullscreenRotationIgnoresSystemLock: { value: true },
    window: { innerWidth: 800, innerHeight: 400 },
  })
  context.fullscreenOrFullWindow = context.fullWindowEnabled
  handlers.handleAndroidRotation(true)
  handlers.rotateScreen()
  // Holding the device upright must not end the portrait fullscreen it chose.
  handlers.handleAndroidRotation(false)
  assert.equal(isPopoverOpen(), true)
  handlers.rotateScreen()
  handlers.exitAndroidRotationFullscreen()
  assert.deepEqual(calls.filter(call => String(call).startsWith('orientation:')),
    ['orientation:true', 'orientation:portrait', 'orientation:true', 'orientation:false'])
  assert.equal(context.chosenFullscreenOrientation.value, null)
})

test('Android restores the system orientation policy when rotation fullscreen is dismissed', () => {
  const { calls, handlers } = androidRotationHarness({
    fullscreenRotationIgnoresSystemLock: { value: true },
  })
  handlers.handleAndroidRotation(true)
  handlers.exitAndroidRotationFullscreen()
  assert.deepEqual(calls.filter(call => typeof call === 'string' && call.startsWith('orientation:')), [
    'orientation:true', 'orientation:false',
  ])
})

test('Android ignores a rejected orientation lock from an earlier fullscreen session', async () => {
  const rejections = []
  const { handlers, isPopoverOpen } = androidRotationHarness({
    fullscreenRotationIgnoresSystemLock: { value: true },
    setLandscapeOrientation: landscape => landscape
      ? new Promise((_resolve, reject) => rejections.push(reject))
      : Promise.resolve(),
  })
  handlers.handleAndroidRotation(true)
  handlers.handleAndroidRotation(false)
  handlers.handleAndroidRotation(true)
  rejections[0](new Error('Old orientation request failed'))
  await Promise.resolve()
  assert.equal(isPopoverOpen(), true)
  rejections[1](new Error('Current orientation request failed'))
  await Promise.resolve()
  assert.equal(isPopoverOpen(), false)
})

test('Android exits physical rotation fullscreen when portrait arrives before resume visibility', () => {
  const { calls, context, handlers, isPopoverOpen } = androidRotationHarness({
    fullscreenRotationIgnoresSystemLock: { value: true },
  })
  handlers.handleAndroidRotation(true)
  context.mobileAdjustmentsVisible.value = false
  handlers.handleAndroidRotation(false)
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
  test(`Android preserves the system rotation lock for ${state}`, () => {
    const { calls, handlers, isPopoverOpen } = androidRotationHarness(overrides)
    handlers.handleAndroidRotation(true)
    assert.deepEqual(calls, [])
    assert.equal(isPopoverOpen(), false)
  })
}

test('Android still exits rotation fullscreen after the player becomes minimized', () => {
  const { calls, context, handlers, isPopoverOpen } = androidRotationHarness()
  handlers.handleAndroidRotation(true)
  context.scrollMiniPlayerActive.value = true
  handlers.handleAndroidRotation(false)
  assert.deepEqual(calls.slice(-2), [false, 'navigation:true'])
  assert.equal(isPopoverOpen(), false)
})

test('Android does not force landscape when the fullscreen view fails to open', () => {
  const { calls, handlers, isPopoverOpen } = androidRotationHarness({
    fullscreenRotationIgnoresSystemLock: { value: true },
    events: { dispatchEvent: () => {} },
  })
  handlers.handleAndroidRotation(true)
  assert.equal(calls.includes('orientation:true'), false)
  assert.equal(calls.includes('navigation:false'), false)
  assert.equal(isPopoverOpen(), false)
})

function rotationReplacementHarness(overrides = {}) {
  const shared = {
    androidFullscreenHost: createPopoverHost(),
    androidRotationFullscreenHandoffs,
    observeAndroidDisplayRotation: createRotationObserver(),
    observeAndroidDeviceRotation: createRotationObserver(),
    fullscreenRotationIgnoresSystemLock: { value: true },
  }
  const previous = androidRotationHarness(shared)
  const next = androidRotationHarness({
    ...shared,
    props: { format: 'legacy', shortsPlayer: false, startInFullwindow: true },
    ...overrides,
  })
  previous.handlers.handleAndroidRotation(true)
  previous.handlers.handOffAndroidRotationFullscreen()
  previous.handlers.exitAndroidRotationFullscreen()
  return { previous, next, shared }
}

test('Android keeps rotation fullscreen when Watch replaces the player for the next video', () => {
  const { previous, next, shared } = rotationReplacementHarness()
  assert.equal(previous.isPopoverOpen(), true)
  assert.equal(previous.calls.includes('orientation:false'), false, 'Keep landscape while the next video loads')
  assert.equal(previous.calls.includes('navigation:true'), false)

  next.handlers.adoptAndroidRotationFullscreen()
  assert.equal(shared.observeAndroidDeviceRotation.callbacks.size, 0, 'Release the handoff rotation observer')
  next.handlers.handleAndroidRotation(false)
  assert.equal(next.isPopoverOpen(), false)
  assert.deepEqual(next.calls, ['orientation:false', 'navigation:true'], 'The next player restores the system orientation policy')
})

test('Android ends a handed-off rotation fullscreen on portrait before the next player mounts', () => {
  const { previous, next, shared } = rotationReplacementHarness()
  shared.observeAndroidDeviceRotation.emit(false)
  assert.equal(previous.isPopoverOpen(), false)
  assert.deepEqual(previous.calls.slice(-2), ['orientation:false', 'navigation:true'])
  next.context.startInFullwindow = true
  next.handlers.adoptAndroidRotationFullscreen()
  assert.equal(next.context.startInFullwindow, false, 'Do not restore full window in portrait')
  next.handlers.handleAndroidRotation(false)
  assert.deepEqual(next.calls, [], 'The next player must not adopt a released fullscreen')
})

test('Android keeps a portrait fullscreen chosen with Rotate Screen through the next video', () => {
  const shared = {
    androidFullscreenHost: createPopoverHost(),
    androidRotationFullscreenHandoffs,
    observeAndroidDisplayRotation: createRotationObserver(),
    observeAndroidDeviceRotation: createRotationObserver(),
    fullscreenRotationIgnoresSystemLock: { value: true },
  }
  const previous = androidRotationHarness(shared)
  previous.handlers.handleAndroidRotation(true)
  previous.context.chosenFullscreenOrientation.value = 'portrait'
  previous.handlers.handOffAndroidRotationFullscreen()
  previous.handlers.exitAndroidRotationFullscreen()
  shared.observeAndroidDeviceRotation.emit(false)
  assert.equal(previous.isPopoverOpen(), true, 'Portrait is the chosen orientation, not an exit')

  const next = androidRotationHarness({
    ...shared,
    chosenFullscreenOrientation: { value: 'portrait' },
    props: { format: 'legacy', shortsPlayer: false, startInFullwindow: true },
  })
  next.handlers.adoptAndroidRotationFullscreen()
  assert.deepEqual(next.calls, ['orientation:portrait'], 'The next player requests the chosen orientation itself')
})

test('Android ends a handed-off rotation fullscreen when Watch closes', () => {
  const { previous, shared } = rotationReplacementHarness()
  releaseAndroidRotationFullscreenHandoff(shared.androidFullscreenHost)
  assert.equal(previous.isPopoverOpen(), false)
  assert.deepEqual(previous.calls.slice(-2), ['orientation:false', 'navigation:true'])
  assert.equal(shared.observeAndroidDeviceRotation.callbacks.size, 0)
})

for (const [state, overrides] of [
  ['without restored full window', { props: { format: 'legacy', shortsPlayer: false, startInFullwindow: false } }],
  ['for a Shorts player', { props: { format: 'legacy', shortsPlayer: true, startInFullwindow: true } }],
]) {
  test(`Android does not hand rotation fullscreen to a replacement player ${state}`, () => {
    const { previous, next } = rotationReplacementHarness(overrides)
    next.handlers.adoptAndroidRotationFullscreen()
    assert.equal(previous.isPopoverOpen(), false)
    assert.deepEqual(previous.calls.slice(-2), ['orientation:false', 'navigation:true'])
  })
}

test('Android selects physical sensing only for the opt-in and releases subscriptions on preference or tab changes', () => {
  let change
  const calls = []
  const subscribe = name => () => {
    calls.push(name)
    return () => calls.push(`stop:${name}`)
  }
  vm.runInNewContext(`${playerStatement('let stopAndroidRotation =')}\n${playerStatement('watch([() => store.getters.getEnterFullscreenOnDisplayRotate, isActiveTab,')}`, connectPlayerScope({
    watch: (_sources, callback) => { change = callback },
    enterFullscreenOnDisplayRotate: {},
    isActiveTab: {},
    fullscreenRotationIgnoresSystemLock: {},
    exitAndroidRotationFullscreen: () => calls.push('exit'),
    handleAndroidRotation: () => {},
    observeAndroidDisplayRotation: subscribe('display'),
    observeAndroidDeviceRotation: subscribe('device'),
    process: { env: { IS_CAPACITOR: true, IS_IOS: false, IS_ANDROID: true } },
  }))
  change([true, true, false])
  change([true, true, true])
  change([true, false, true])
  change([false, true, true])
  assert.deepEqual(calls, ['exit', 'display', 'stop:display', 'exit', 'device', 'stop:device', 'exit', 'exit'])
})

test('Android retains the exit surface only for a requested rotation', async () => {
  const listeners = new Map()
  const timers = new Map()
  const frames = new Map()
  let open = false
  let cleanup
  let exitTimeout
  let swipeReleases = 0
  const host = {
    setAttribute() {},
    removeAttribute() {},
    showPopover() { open = true },
    hidePopover() { open = false },
    matches() { return open },
  }
  const context = {
    androidFullscreenRotationRequested: false,
    androidFullscreenHost: host,
    androidFullscreenHostActive: { value: false },
    document: { fullscreenElement: null },
    getAndroidDisplayOrientation: async () => 'landscape-primary',
    releaseMobileFullscreenSwipe: () => { swipeReleases++ },
    onBeforeUnmount: callback => { cleanup = callback },
    watch() {},
    isActiveTab: {},
    suppressPanelTransitions() {},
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
  }
  const retain = vm.runInNewContext(`${playerStatement('let finishAndroidFullscreenExit =')}
    ${playerStatement('onBeforeUnmount(() => finishAndroidFullscreenExit())')}
    ${playerStatement('function retainAndroidFullscreenDuringRotation(')};
    (requested = true, unlocked) => { androidFullscreenRotationRequested = requested; retainAndroidFullscreenDuringRotation(unlocked) }`, connectPlayerScope(context))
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
  context.getAndroidDisplayOrientation = async () => 'portrait-primary'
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
  cleanup() // Navigating away must cancel the pending exit.
  assert.equal(open, false)
  assert.equal(timers.size, 0)
  assert.equal(listeners.size, 0)
})

test('Android tracks landscape requests including metadata changes during fullscreen', () => {
  const orientationSource = readFileSync(new URL('../../src/renderer/helpers/capacitorUi.js', import.meta.url), 'utf8')
  const predicate = orientationSource.slice(orientationSource.indexOf('export function shouldRotateFullscreenToLandscape'), orientationSource.indexOf('export function setLandscapeOrientation')).replace('export ', '')
  let activeChanged
  const context = {
    androidFullscreenRotationRequested: false,
    finishAndroidFullscreenExit() {},
    watch: (_source, callback) => { activeChanged = callback },
    isActiveTab: { value: true },
    video: { value: {} },
    rotateFullscreenToLandscape: { value: false },
    fullscreenAspectRatio: { value: 16 / 9 },
    touchControlsLocked: { value: false },
    chosenFullscreenOrientation: { value: null },
    orientationRequests: 0,
    setFullscreenOrientation: async () => { context.orientationRequests++ },
  }
  const request = vm.runInNewContext(`${predicate}\n${playerStatement('function requestFullscreenOrientation(')}
    ${playerStatement('watch(isActiveTab, active => {\n  if (!active) {\n    finishAndroidFullscreenExit()')};
    fullscreen => { requestFullscreenOrientation(fullscreen); return androidFullscreenRotationRequested }`, connectPlayerScope(context))
  assert.equal(request(true), false, 'Disabled rotation must not retain the exit')
  context.rotateFullscreenToLandscape.value = true
  context.fullscreenAspectRatio.value = 9 / 16
  assert.equal(request(true), false, 'Portrait video must not retain the exit')
  context.fullscreenAspectRatio.value = 16 / 9
  assert.equal(request(true), true, 'Late landscape metadata must track its lock request')
  context.rotateFullscreenToLandscape.value = false
  assert.equal(request(true), true, 'An unlock from a preference change can still be rotating')
  assert.equal(request(false), true, 'Exit must preserve the request until retention finishes')
  activeChanged(false)
  assert.equal(request(true), false, 'Reactivating a retained tab must not reuse its old rotation request')
  // A video resize must not replace the orientation that locked touch controls hold.
  context.touchControlsLocked.value = true
  const requests = context.orientationRequests
  request(true)
  assert.equal(context.orientationRequests, requests)
  request(false)
  assert.equal(context.orientationRequests, requests + 1, 'Leaving fullscreen still releases the orientation')
})

test('Android rechecks fullscreen orientation when metadata aspect ratio arrives', async () => {
  const calls = []
  let onChange
  vm.runInNewContext(playerStatement('watch([rotateFullscreenToLandscape, fullscreenAspectRatio, chosenFullscreenOrientation],'), connectPlayerScope({
    watch: (_sources, callback) => { onChange = callback },
    rotateFullscreenToLandscape: { value: true },
    fullscreenAspectRatio: { value: 16 / 9 },
    chosenFullscreenOrientation: { value: null },
    isNativeFullscreenActive: () => true,
    video: { value: { videoWidth: 0, videoHeight: 0 } },
    requestFullscreenOrientation: fullscreen => { calls.push(fullscreen) },
  }))
  await onChange([true, 16 / 9])
  assert.deepEqual(calls, [true])
})

test('the touch that ends a speed hold does not become a tap', () => {
  const calls = []
  const context = {
    suppressTemporaryPlaybackRateClick: true,
    handleMobilePlayerTouchEnd: () => calls.push('gesture'),
    // A drag that canceled the hold still lets Shaka's controls hide
    handleStoppedPlayerTouchEnd: () => calls.push('stopped-touch-end'),
  }
  const scope = connectPlayerScope(context)
  const handler = vm.runInNewContext(`${playerStatement('function handlePlayerTouchEnd(')}\nhandlePlayerTouchEnd`, scope)
  const event = {
    preventDefault: () => calls.push('prevent'),
    stopImmediatePropagation: () => calls.push('stop'),
  }
  handler(event)
  assert.deepEqual(calls.splice(0), ['prevent', 'stop', 'stopped-touch-end'])
  context.suppressTemporaryPlaybackRateClick = false
  handler(event)
  assert.deepEqual(calls, ['gesture'])
})
