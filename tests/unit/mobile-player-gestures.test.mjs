import assert from 'node:assert/strict'
import { test } from 'node:test'
import vm from 'node:vm'
import { createRenderer, nextTick } from 'vue'
import { useMobileFullscreenGestures } from '../../src/renderer/components/FtShakaVideoPlayer/opentubex/useMobileFullscreenGestures.js'
import { TWO_FINGER_TAP_SLOP } from '../../src/renderer/helpers/player/twoFingerTap.js'
import { connectPlayerScope, playerSource, playerStatement } from '../helpers/player-source.mjs'

/**
 * Ends the touch of a gesture.
 * @returns {string[]} what it did to the controls: showing them restarts Shaka's idle timer
 */
function endTouch(gestures, calls, touchEnd) {
  const { length } = calls
  gestures.handleMobilePlayerTouchEnd(touchEnd)
  return calls.splice(length)
}

class ElementStub {
  constructor(selector = '') { this.selector = selector }
  closest(selectors) { return this.selector && selectors.includes(this.selector) ? this : null }
}

function fixture(t, { left = 'brightness', right = 'volume', fullscreenSwipe = true, seekSwipe = () => true, mobile = true, mini = false, dismissible = () => false, reducedMotion = true, shorts = false, height = 200.5, nativeReplay = false, minimize = false, fullscreen = () => false, controls, toggleFullscreen, animationSpeed = 1, width = 400, surfaceWidth = width, seekState = () => ({ time: 60, start: 0, end: 600 }), chapterTaps = false, dragDistance = 400 } = {}) {
  t.mock.method(globalThis, 'setTimeout', setTimeout)
  const previous = { document: globalThis.document, window: globalThis.window, Element: globalThis.Element, HTMLElement: globalThis.HTMLElement, requestAnimationFrame: globalThis.requestAnimationFrame }
  const frames = []
  globalThis.requestAnimationFrame = callback => { frames.push(callback); return frames.length }
  globalThis.Element = ElementStub
  globalThis.HTMLElement = ElementStub
  globalThis.document = { documentElement: { dataset: { reducedMotion: reducedMotion ? 'reduce' : 'no-preference' } }, querySelector: () => ({ classList: { contains: () => mobile } }) }
  globalThis.window = { setTimeout: (...args) => setTimeout(...args) }
  const surface = new ElementStub()
  const calls = []
  const dragStartTimes = []
  const captures = new Set()
  const container = Object.assign(new EventTarget(), {
    style: { setProperty() {}, removeProperty() {} },
    attributes: new Set(),
    setAttribute(name) { this.attributes.add(name) },
    removeAttribute(name) { this.attributes.delete(name) },
    querySelector: () => null,
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ left: 10, width, height }),
    setPointerCapture: id => captures.add(id),
    hasPointerCapture: id => captures.has(id),
    releasePointerCapture: id => captures.delete(id),
  })
  let gestures
  const renderer = createRenderer({ createComment: () => ({}), insert() {}, remove() {}, parentNode() {}, nextSibling() {} })
  const app = renderer.createApp({
    setup() {
      gestures = useMobileFullscreenGestures({
        getContainer: () => container,
        getControls: () => controls ?? ({ getControlsContainer: () => ({ hasAttribute: () => false, getBoundingClientRect: () => ({ left: 10, width: surfaceWidth, height }) }), anySettingsMenusAreOpen: () => false, getConfig: () => ({ tapSeekDistance: 0 }), showUI: () => calls.push('show') }),
        getSeekState: seekState,
        seekToTime: time => calls.push(['seek', time]),
        seekOnDoubleTap: seconds => {
          calls.push(['preview', seconds])
          return seconds
        },
        commitPendingSeek: () => calls.push('commit'),
        isFullscreenActive: fullscreen,
        isFullscreenMetadataShown: () => false,
        isFullscreenSwipeEnabled: () => fullscreenSwipe,
        isSeekSwipeEnabled: seekSwipe,
        isPlaybackEnded: () => false,
        isPlaybackPaused: () => true,
        isPlayerSurfaceTarget: nativeReplay
          ? vm.runInNewContext(`(${playerSource.match(/function isPlayerSurfaceTarget\(target\) \{[\s\S]*?\n\}/)[0]})`, {
              Element: ElementStub, video: { value: {} }, container: { value: { hasAttribute: () => true } }
            })
          : target => target === surface,
        isScrollMiniPlayerActive: () => mini,
        isShortsPlayer: () => shorts,
        togglePlayback: () => calls.push('toggle-playback'),
        getSwipeAction: side => side === 'left' ? left : right,
        isTwoFingerTapEnabled: () => chapterTaps,
        onTwoFingerDoubleTap: direction => {
          calls.push(['chapter', direction])
          return true
        },
        getAnimationSpeedMultiplier: () => animationSpeed,
        miniPlayerDrag: {
          canDismiss: dismissible,
          dismiss: () => calls.push('dismiss'),
          begin: (restoring, startTime) => {
            dragStartTimes.push(startTime)
            if (minimize) calls.push('drag-begin')
            return minimize
          },
          move: (x, y) => calls.push(['drag-move', x, y]),
          distance: () => dragDistance,
          finish: commit => calls.push(['drag-finish', commit]),
          cancel() {},
        },
        adjustments: {
          begin: action => calls.push(['begin', action]),
          update: delta => calls.push(['update', delta]),
          finish: () => calls.push('finish'),
          cancel: () => calls.push('cancel'),
        },
        setFullscreenMetadata() {},
        setShowUiOnPaused() {},
        showOverlayControls() {},
        togglePlayerFullScreen: toggleFullscreen ?? (() => calls.push('fullscreen')),
      })
      return () => null
    },
  })
  app.mount({})
  let mounted = true
  const unmount = () => {
    if (mounted) app.unmount()
    mounted = false
  }
  t.after(() => { unmount(); Object.assign(globalThis, previous) })
  function event(x = 50, y = 150, extra = {}) {
    return {
      clientX: x,
      clientY: y,
      pointerId: 1,
      pointerType: 'touch',
      button: 0,
      isPrimary: true,
      target: surface,
      preventDefault() { this.prevented = true },
      stopPropagation() {},
      stopImmediatePropagation() {},
      ...extra
    }
  }
  const paint = () => frames.splice(0).forEach(callback => callback())
  return { gestures, calls, event, captures, container, unmount, paint, dragStartTimes }
}

test('Shorts vertical swipes stay available for feed navigation', t => {
  const { gestures: g, event, calls, captures } = fixture(t, { shorts: true, minimize: true })
  for (const [x, endY] of [[210, 50], [210, 250], [50, 50]]) {
    g.startMobileFullscreenGesture(event(x, 150))
    assert.equal(g.moveMobileFullscreenGesture(event(x, endY)), false)
    g.finishMobileFullscreenGesture(event(x, endY))
  }
  assert.deepEqual(calls, [])
  assert.equal(captures.size, 0)
})

test('Shorts taps pause and resume playback instead of revealing controls', t => {
  const { gestures: g, event, calls } = fixture(t, { shorts: true })
  g.startMobileFullscreenGesture(event(210, 150))
  g.finishMobileFullscreenGesture(event(210, 150))
  assert.deepEqual(calls, ['toggle-playback'])
})

test('left and right vertical swipes use their configured actions with fractional geometry', t => {
  const { gestures: g, event, calls, captures } = fixture(t, { left: 'volume', right: 'brightness', fullscreenSwipe: false, fullscreen: () => true })
  for (const [x, action] of [[50, 'volume'], [370, 'brightness']]) {
    calls.length = 0
    g.startMobileFullscreenGesture(event(x))
    assert.equal(g.moveMobileFullscreenGesture(event(x, 49.75)), true)
    g.finishMobileFullscreenGesture(event(x, 49.75))
    assert.deepEqual(calls, [['begin', action], ['update', 0.5], 'finish'])
    assert.equal(captures.size, 0)
    const touchEnd = event(50, 150, { timeStamp: performance.now() })
    g.handleMobilePlayerTouchEnd(touchEnd)
    assert.equal(touchEnd.prevented, true)
    g.handleMobilePlayerSurfaceClick(event(x))
    assert.equal(calls.includes('show'), false)
  }
})

test('a tap still shows controls and does not call native adjustments', t => {
  const { gestures: g, event, calls } = fixture(t)
  g.startMobileFullscreenGesture(event())
  g.moveMobileFullscreenGesture(event(51, 148))
  g.finishMobileFullscreenGesture(event(51, 148))
  assert.deepEqual(calls, ['show'])
})

test('a tap that hides the controls keeps its touchend from showing them again', t => {
  const config = { tapSeekDistance: 0, fadeDelay: 1 }
  const calls = []
  const controls = {
    getControlsContainer: () => ({ hasAttribute: name => name === 'shown', getBoundingClientRect: () => ({ left: 10, width: 400, height: 200.5 }) }),
    anySettingsMenusAreOpen: () => false,
    getConfig: () => config,
    hideUI: () => calls.push(['hide', config.fadeDelay]),
    showUI: () => calls.push('show'),
  }
  const { gestures: g, event } = fixture(t, { controls, fullscreen: () => true })
  g.startMobileFullscreenGesture(event(210))
  g.finishMobileFullscreenGesture(event(210))
  assert.deepEqual(calls, [['hide', 0]])
  // Restarting Shaka's idle timer would show them, which would cancel their fade
  const touchEnd = event(210, 150, { timeStamp: performance.now() })
  assert.deepEqual(endTouch(g, calls, touchEnd), [])
  assert.equal(touchEnd.prevented, true)
})

for (const fullscreenSwipe of [true, false]) {
  test(`a drag whose end Shaka does not see still lets the controls hide (fullscreen swipe ${fullscreenSwipe})`, t => {
    const { gestures: g, event, calls } = fixture(t, { fullscreenSwipe, fullscreen: () => true })
    const move = () => event(210, 190, { type: 'pointermove' })
    // A hold without movement never showed the controls, also after a canceled moving touch
    g.startMobileFullscreenGesture(event(210))
    assert.equal(g.ignoresMobilePointer(move()), false)
    g.cancelMobileFullscreenGesture(event(210, 190))
    g.startMobileFullscreenGesture(event(210))
    g.handleStoppedPlayerTouchEnd()
    assert.deepEqual(calls, [])
    // A short drag reaches Shaka, which shows the controls until the touch ends
    g.startMobileFullscreenGesture(event(210))
    g.moveMobileFullscreenGesture(event(210, 190))
    assert.equal(g.ignoresMobilePointer(move()), false)
    g.finishMobileFullscreenGesture(event(210, 190))
    g.handleStoppedPlayerTouchEnd()
    assert.deepEqual(calls, ['show'])
    g.handleStoppedPlayerTouchEnd()
    assert.deepEqual(calls, ['show'])
    // Shaka restarts its timer itself when it sees the end
    g.startMobileFullscreenGesture(event(210))
    g.ignoresMobilePointer(move())
    assert.equal(g.ignoresMobilePointer(event(210, 190, { type: 'pointerup', timeStamp: performance.now() })), false)
    g.handleMobilePlayerTouchEnd(event(210, 190, { timeStamp: performance.now() }))
    assert.deepEqual(calls, ['show'])
  })
}

test('a long tap that Shaka showed the controls for does not hide them again', t => {
  let shown = false
  const calls = []
  const controls = {
    getControlsContainer: () => ({ hasAttribute: name => name === 'shown' && shown, getBoundingClientRect: () => ({ left: 10, width: 400, height: 200.5 }) }),
    anySettingsMenusAreOpen: () => false,
    getConfig: () => ({ tapSeekDistance: 0 }),
    hideUI: () => calls.push('hide'),
    showUI: () => calls.push('show'),
  }
  const { gestures: g, event } = fixture(t, { controls })
  g.startMobileFullscreenGesture(event(210, 150, { timeStamp: 0 }))
  assert.equal(g.finishMobileFullscreenGesture(event(210, 150, { timeStamp: 480 })), false)
  // Shaka handles the end of the touch before its click
  shown = true
  g.handleMobilePlayerSurfaceClick(event(210, 150))
  assert.deepEqual(calls, ['show'])
})

test('a swipe exits rotation fullscreen without entering native fullscreen', async t => {
  let rotationFullscreen = true
  let nativeToggles = 0
  const optionsSource = playerStatement('const fullscreenGestures = useMobileFullscreenGestures(')
  const context = vm.createContext(connectPlayerScope({
    isNativeFullscreenActive: () => false,
    get androidRotationFullscreen() { return rotationFullscreen },
    exitAndroidRotationFullscreen: () => { rotationFullscreen = false },
    finishAndroidFullscreenExit() {},
    ui: { getControls: () => ({ toggleFullScreen: () => { nativeToggles++ } }) },
  }))
  const fullscreen = vm.runInContext(`(${optionsSource.match(/isFullscreenActive: ([^\n]+),/)[1]})`, context)
  const toggleFullscreen = vm.runInContext(`(${optionsSource.match(/togglePlayerFullScreen: ([\s\S]*?\n {2}\}),/)[1]})`, context)
  const { gestures: g, event, paint } = fixture(t, { fullscreen, toggleFullscreen })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  assert.equal(fullscreen(), true, 'Rotation fullscreen must be recognized by gestures')
  g.startMobileFullscreenGesture(event(210, 50))
  assert.equal(g.moveMobileFullscreenGesture(event(210, 150)), true)
  g.finishMobileFullscreenGesture(event(210, 150))
  t.mock.timers.tick(0)
  await nextTick()
  paint()
  paint()
  await Promise.resolve()
  assert.equal(rotationFullscreen, false)
  assert.equal(nativeToggles, 0)
})

for (const outcome of ['released', 'new touch', 'cancel', 'not toggled']) {
  test(`fullscreen swipe carries its preview into the handoff (${outcome})`, async t => {
    let fullscreen = false
    const { gestures: g, event, calls } = fixture(t, {
      fullscreen: () => fullscreen,
      toggleFullscreen: () => {
        calls.push('fullscreen')
        fullscreen = outcome !== 'not toggled'
      },
    })
    t.mock.timers.enable({ apis: ['setTimeout'] })
    g.startMobileFullscreenGesture(event(210, 150))
    g.moveMobileFullscreenGesture(event(210, 50))
    const preview = { ...g.getMobileSwipeStyle() }
    g.finishMobileFullscreenGesture(event(210, 50))
    assert.deepEqual(calls, ['fullscreen'], 'Toggle without returning the preview first')
    await nextTick()
    if (outcome !== 'not toggled') {
      assert.deepEqual(g.getMobileSwipeStyle(), preview, 'Keep the preview until released')
    }
    if (outcome === 'released') {
      const { offset, scale } = g.releaseMobileFullscreenSwipe()
      assert.deepEqual(
        { '--mobile-fullscreen-swipe-offset': `${offset}px`, '--mobile-fullscreen-swipe-scale': String(scale) },
        preview,
        'Release the preview that was handed off'
      )
    }
    if (outcome === 'new touch') g.startMobileFullscreenGesture(event(210, 150))
    if (outcome === 'cancel') g.cancelMobileFullscreenGesture()
    await nextTick()
    if (outcome === 'not toggled') {
      assert.equal(g.getMobileSwipeStyle()?.['--mobile-fullscreen-swipe-offset'], '0px', 'Spring back when fullscreen did not change')
      assert.equal(g.releaseMobileFullscreenSwipe(), null, 'A returning preview is not handed off')
      t.mock.timers.tick(0)
    }
    assert.equal(g.getMobileSwipeStyle(), undefined)
  })
}

test('rejected fullscreen entry is handled', async t => {
  t.mock.method(console, 'warn', () => {})
  const { gestures: g, event, paint } = fixture(t, {
    toggleFullscreen: () => Promise.reject(new Error('Fullscreen rejected')),
  })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  g.startMobileFullscreenGesture(event(210, 150))
  g.moveMobileFullscreenGesture(event(210, 50))
  g.finishMobileFullscreenGesture(event(210, 50))
  t.mock.timers.tick(0)
  await nextTick()
  paint()
  paint()
  await Promise.resolve()
  await Promise.resolve()
  assert.equal(console.warn.mock.callCount(), 1)
})

test('a second finger cancels adjustments for pinch zoom, even when zoom is disabled', t => {
  const { gestures: g, event, calls, captures } = fixture(t, { fullscreen: () => true })
  g.startMobileFullscreenGesture(event())
  g.moveMobileFullscreenGesture(event(50, 100))
  g.startMobileFullscreenGesture(event(100, 100, { pointerId: 2, isPrimary: false }))
  assert.equal(calls.at(-1), 'cancel')
  assert.equal(captures.size, 0)
  const count = calls.length
  g.moveMobileFullscreenGesture(event(50, 50))
  g.finishMobileFullscreenGesture(event(50, 50))
  assert.equal(calls.length, count)
})

for (const [name, options, extra] of [
  ['desktop', { mobile: false }, {}],
  ['mini player', { mini: true }, {}],
  ['mouse', {}, { pointerType: 'mouse' }],
  ['menu control', {}, { target: new ElementStub() }],
  ['disabled sides', { left: 'disabled', fullscreenSwipe: false }, {}],
]) {
  test(`does not adjust from ${name}`, t => {
    const { gestures: g, event, calls } = fixture(t, { fullscreen: () => true, ...options })
    g.startMobileFullscreenGesture(event(50, 150, extra))
    g.moveMobileFullscreenGesture(event(50, 50, extra))
    g.finishMobileFullscreenGesture(event(50, 50, extra))
    assert.deepEqual(calls, [])
  })
}

test('playback speed works on the left with fullscreen swiping disabled', t => {
  const { gestures: g, event, calls } = fixture(t, { left: 'speed', right: 'disabled', fullscreenSwipe: false, fullscreen: () => true })
  g.startMobileFullscreenGesture(event(50))
  assert.equal(g.moveMobileFullscreenGesture(event(50, 49.75)), true)
  g.finishMobileFullscreenGesture(event(50, 49.75))
  assert.deepEqual(calls, [['begin', 'speed'], ['update', 0.5], 'finish'])
  assert.equal(calls.includes('fullscreen'), false)
})

for (const [placement, x] of [['toolbar', 50], ['center', 210]]) {
  test(`native ${placement} replay taps reach the button without gesture suppression`, t => {
    const { gestures: g, event, calls } = fixture(t, { nativeReplay: true })
    const target = new ElementStub('.shaka-play-button')
    target.classList = { contains: () => false }
    target.closest = selectors => selectors.includes('.shaka-play-button') ||
      (placement === 'toolbar' && selectors.includes('.shaka-controls-button-panel'))
      ? target
      : null
    g.startMobileFullscreenGesture(event(x, 150, { target }))
    g.finishMobileFullscreenGesture(event(x, 150, { target }))
    const touchEnd = event(x, 150, { target, timeStamp: performance.now() })
    g.handleMobilePlayerTouchEnd(touchEnd)
    assert.notEqual(touchEnd.prevented, true, 'Touch end must allow the replay click')
    const click = event(x, 150, { target })
    assert.equal(g.handleMobilePlayerSurfaceClick(click), false, 'Click capture must allow Shaka to receive replay')
    assert.notEqual(click.prevented, true)
    assert.deepEqual(calls, [])
  })
}

for (const fullscreenSwipe of [true, false]) {
  test(`center drag minimizes independently of fullscreen swipe setting (${fullscreenSwipe})`, t => {
    const { gestures: g, event, calls, captures, dragStartTimes } = fixture(t, { minimize: true, fullscreenSwipe })
    g.startMobileFullscreenGesture(event(210, 150, { timeStamp: 1000 }))
    assert.equal(g.moveMobileFullscreenGesture(event(212, 190, { timeStamp: 1016 })), true)
    // The drag measures its progress, and so its release speed, from where the finger went down.
    assert.deepEqual(dragStartTimes, [1000])
    assert.equal(g.moveMobileFullscreenGesture(event(214, 260)), true)
    assert.equal(g.finishMobileFullscreenGesture(event(214, 260)), true)
    assert.deepEqual(calls, ['drag-begin', ['drag-move', 2, 40], ['drag-move', 4, 110], ['drag-finish', true]])
    assert.equal(captures.size, 0)
    const click = event(214, 260)
    g.handleMobilePlayerSurfaceClick(click)
    assert.equal(calls.includes('show'), false)
    assert.equal(calls.includes('fullscreen'), false)
  })
}

test('short or reversed center drag returns to the inline player', t => {
  const { gestures: g, event, calls } = fixture(t, { minimize: true })
  g.startMobileFullscreenGesture(event(210, 150))
  g.moveMobileFullscreenGesture(event(210, 250))
  g.moveMobileFullscreenGesture(event(210, 170))
  g.finishMobileFullscreenGesture(event(210, 170))
  assert.deepEqual(calls.at(-1), ['drag-finish', false])
})

for (const secondFinger of [false, true]) {
  test(`canceling minimization restores the inline player (${secondFinger ? 'second finger' : 'pointer cancel'})`, t => {
    const { gestures: g, event, calls, captures } = fixture(t, { minimize: true })
    g.startMobileFullscreenGesture(event(210, 150))
    g.moveMobileFullscreenGesture(event(210, 250))
    if (secondFinger) g.startMobileFullscreenGesture(event(220, 200, { pointerId: 2, isPrimary: false }))
    else g.cancelMobileFullscreenGesture(event())
    assert.deepEqual(calls.at(-1), ['drag-finish', false])
    assert.equal(captures.size, 0)
    g.finishMobileFullscreenGesture(event(210, 250))
    assert.equal(calls.filter(call => Array.isArray(call) && call[0] === 'drag-finish').length, 1)
  })
}

for (const x of [50]) {
  test(`inline side swipes at ${x}px enter fullscreen and minimize instead of adjusting`, async t => {
    const { gestures: g, event, calls, paint } = fixture(t, { minimize: true })
    t.mock.timers.enable({ apis: ['setTimeout'] })
    g.startMobileFullscreenGesture(event(x, 150))
    assert.equal(g.moveMobileFullscreenGesture(event(x, 50)), true)
    g.finishMobileFullscreenGesture(event(x, 50))
    t.mock.timers.tick(0)
    await nextTick()
    paint()
    paint()
    await Promise.resolve()
    assert.deepEqual(calls, ['fullscreen'])

    calls.length = 0
    g.startMobileFullscreenGesture(event(x, 150))
    assert.equal(g.moveMobileFullscreenGesture(event(x, 250)), true)
    g.finishMobileFullscreenGesture(event(x, 250))
    assert.deepEqual(calls, ['drag-begin', ['drag-move', 0, 100], ['drag-finish', true]])
  })
}

// A short landscape window at 125% UI Scale leaves the player less than the
// usual commit distance between the mini bar and its inline position.
for (const [distance, dragDistance, restores] of [[24, 400, false], [120, 400, true], [30, 63.4, false], [40, 63.4, true]]) {
  test(`upward mini-player swipe ${distance}px along a ${dragDistance}px path ${restores ? 'restores' : 'cancels'}`, t => {
    const { gestures: g, event, calls } = fixture(t, { mini: true, minimize: true, dragDistance })
    g.startMobileFullscreenGesture(event(210, 400, { timeStamp: 0 }))
    assert.equal(g.moveMobileFullscreenGesture(event(210, 400 - distance, { timeStamp: 16 })), true)
    // Held before release, so only the distance decides.
    assert.equal(g.finishMobileFullscreenGesture(event(210, 400 - distance, { timeStamp: 1000 })), true)
    assert.deepEqual(calls, ['drag-begin', ['drag-move', 0, -distance], ['drag-finish', restores]])
  })
}

test('revealing Watch preserves a drag and completed dismissal survives visibility changes, but changing video cancels', () => {
  let changed
  const resets = []
  const dragging = { value: {} }
  const dismissing = { value: false }
  vm.runInNewContext(playerStatement('watch([isActiveTab, scrollMiniPlayer.scrollMiniPlayerActive, mobileAdjustmentsVisible, () => props.videoId]'), connectPlayerScope({
    watch: (_sources, callback) => { changed = callback },
    isActiveTab: {},
    scrollMiniPlayerActive: {},
    mobileAdjustmentsVisible: {},
    props: { videoId: 'video' },
    scrollMiniPlayerDragStyle: dragging,
    mobileMiniPlayerDismissSettling: dismissing,
    mobileFullscreenBrightnessActive: { value: false },
    resetMobileAdjustments: preserve => resets.push(preserve),
  }))
  changed([true, true, true, 'video'], [false, true, true, 'video'])
  changed([false, true, true, 'video'], [true, true, true, 'video'])
  changed([true, true, false, 'video'], [true, true, true, 'video'])
  changed([true, true, true, 'other'], [true, true, true, 'video'])
  assert.deepEqual(resets, [true, false, false, false])
  resets.length = 0
  dragging.value = null
  dismissing.value = true
  changed([false, true, false, 'video'], [false, true, true, 'video'])
  changed([false, true, true, 'video'], [false, true, false, 'video'])
  changed([false, true, false, 'other'], [false, true, true, 'video'])
  changed([false, true, true, 'other'], [false, true, false, 'video'])
  assert.deepEqual(resets, [true, true, false, false])
})

test('upward swipe also starts on the mini-player transparent touch layer', t => {
  const { gestures: g, event, calls } = fixture(t, { mini: true, minimize: true })
  const target = new ElementStub('.scrollMiniPointerLayer')
  g.startMobileFullscreenGesture(event(210, 400, { target }))
  assert.equal(g.moveMobileFullscreenGesture(event(210, 300, { target })), true)
  g.finishMobileFullscreenGesture(event(210, 300, { target }))
  assert.deepEqual(calls.at(-1), ['drag-finish', true])
})

test('upward swipes on the full-bar return button restore the video', t => {
  const { gestures: g, event, calls, captures } = fixture(t, { mini: true, minimize: true })
  const target = new ElementStub('.mobileMiniBarReturn')
  g.startMobileFullscreenGesture(event(210, 400, { target }))
  assert.equal(g.moveMobileFullscreenGesture(event(210, 300, { target })), true)
  assert.equal(g.finishMobileFullscreenGesture(event(210, 300, { target })), true)
  assert.deepEqual(calls.at(-1), ['drag-finish', true])
  assert.equal(captures.size, 0)
  assert.equal(calls.includes('return-to-video'), false)
})

test('mini-bar button taps stay presses, and upward swipes on them restore the video', t => {
  const { gestures: g, event, calls } = fixture(t, { mini: true, minimize: true })
  const target = new ElementStub('.mobileMiniBarPlayback')
  // A tap reaches the button's own click and does not restore.
  g.startMobileFullscreenGesture(event(210, 400, { target, timeStamp: 100 }))
  assert.equal(g.finishMobileFullscreenGesture(event(210, 400, { target, timeStamp: 150 })), false)
  assert.equal(g.handleMobilePlayerSurfaceClick(event(210, 400, { target })), false)
  assert.deepEqual(calls, [])
  g.startMobileFullscreenGesture(event(210, 400, { target, timeStamp: 200 }))
  assert.equal(g.moveMobileFullscreenGesture(event(210, 300, { target, timeStamp: 216 })), true)
  assert.equal(g.finishMobileFullscreenGesture(event(210, 300, { target, timeStamp: 400 })), true)
  assert.deepEqual(calls.at(-1), ['drag-finish', true])
  // The swipe's click must not press the button.
  assert.equal(g.handleMobilePlayerSurfaceClick(event(210, 300, { target })), true)
})

test('a rejected scroll-mini-player restore never enters fullscreen or retains capture', t => {
  const { gestures: g, event, calls, captures } = fixture(t, { mini: true, minimize: false })
  g.startMobileFullscreenGesture(event(210, 300))
  for (const y of [288, 260, 180]) {
    assert.equal(g.moveMobileFullscreenGesture(event(210, y)), false)
    assert.equal(g.mobileFullscreenSwiping.value, false)
  }
  assert.equal(g.finishMobileFullscreenGesture(event(210, 180)), false)
  assert.equal(calls.includes('fullscreen'), false)
  assert.equal(captures.size, 0)
})

for (const distance of [24, 64]) {
  test(`downward mini-player swipe ${distance}px closes only after the threshold`, async t => {
    const { gestures: g, event, calls, captures } = fixture(t, { mini: true, dismissible: () => true, fullscreenSwipe: false })
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const target = new ElementStub('.mobileMiniBarReturn')
    g.startMobileFullscreenGesture(event(210, 400, { target }))
    assert.equal(g.moveMobileFullscreenGesture(event(212, 400 + distance, { target })), true)
    assert.equal(g.getMobileSwipeStyle()['--mobile-mini-dismiss-offset'], `${distance}px`)
    assert.equal(g.finishMobileFullscreenGesture(event(212, 400 + distance, { target })), true)
    assert.equal(captures.size, 0)
    assert.equal(g.handleMobilePlayerSurfaceClick(event(212, 400 + distance, { target })), true)
    await nextTick()
    t.mock.timers.tick(0)
    assert.deepEqual(calls, distance >= 64 ? ['dismiss'] : [])
    assert.equal(g.getMobileSwipeStyle(), undefined)
  })
}

for (const reason of ['reversed', 'second finger', 'unavailable']) {
  test(`dismissal cancels when ${reason}`, async t => {
    let available = true
    const { gestures: g, event, calls, captures } = fixture(t, { mini: true, dismissible: () => available })
    t.mock.timers.enable({ apis: ['setTimeout'] })
    g.startMobileFullscreenGesture(event(210, 400))
    g.moveMobileFullscreenGesture(event(210, 500))
    if (reason === 'reversed') {
      g.moveMobileFullscreenGesture(event(210, 390))
      g.finishMobileFullscreenGesture(event(210, 390))
    } else if (reason === 'pointer cancel') g.cancelMobileFullscreenGesture(event())
    else if (reason === 'second finger') g.startMobileFullscreenGesture(event(220, 480, { pointerId: 2, isPrimary: false }))
    else {
      g.finishMobileFullscreenGesture(event(210, 500))
      available = false
    }
    await nextTick()
    t.mock.timers.tick(0)
    assert.deepEqual(calls, [])
    assert.equal(captures.size, 0)
    assert.equal(g.getMobileSwipeStyle(), undefined)
  })
}

for (const unmounted of [false, true]) {
  test(`dismissal waits for its release animation${unmounted ? ' and is canceled on unmount' : ''}`, async t => {
    const { gestures: g, event, calls, unmount } = fixture(t, { mini: true, dismissible: () => true, reducedMotion: false })
    t.mock.timers.enable({ apis: ['setTimeout'] })
    g.startMobileFullscreenGesture(event(210, 400))
    g.moveMobileFullscreenGesture(event(210, 500))
    g.finishMobileFullscreenGesture(event(210, 500))
    assert.equal(g.getMobileSwipeStyle()['--mobile-mini-dismiss-duration'], '140ms')
    await nextTick()
    t.mock.timers.tick(139)
    assert.deepEqual(calls, [])
    if (unmounted) unmount()
    t.mock.timers.tick(1)
    assert.deepEqual(calls, unmounted ? ['cancel'] : ['dismiss'])
    assert.equal(g.getMobileSwipeStyle(), undefined)
  })
}

test('a video-change cancellation stops a committed dismissal before replacement playback', async t => {
  const { gestures: g, event, calls } = fixture(t, { mini: true, dismissible: () => true, reducedMotion: false })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  g.startMobileFullscreenGesture(event(210, 400))
  g.moveMobileFullscreenGesture(event(210, 500))
  g.finishMobileFullscreenGesture(event(210, 500))
  await nextTick()
  t.mock.timers.tick(70)
  g.cancelMobileFullscreenGesture()
  t.mock.timers.tick(70)
  assert.deepEqual(calls, [])
  assert.equal(g.getMobileSwipeStyle(), undefined)
})

test('downward swipes on the close button close the mini player instead of pressing it', async t => {
  const { gestures: g, event, calls } = fixture(t, { mini: true, dismissible: () => true })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const target = new ElementStub('.mobileMiniBarDismiss')
  g.startMobileFullscreenGesture(event(210, 400, { target, timeStamp: 100 }))
  assert.equal(g.moveMobileFullscreenGesture(event(210, 500, { target, timeStamp: 116 })), true)
  assert.equal(g.finishMobileFullscreenGesture(event(210, 500, { target, timeStamp: 300 })), true)
  assert.equal(g.handleMobilePlayerSurfaceClick(event(210, 500, { target })), true)
  await nextTick()
  t.mock.timers.tick(0)
  assert.deepEqual(calls, ['dismiss'])
})

test('does not reenter fullscreen when iPadOS already exited during a downward swipe', async t => {
  let fullscreen = true
  const { gestures: g, event, calls } = fixture(t, { fullscreen: () => fullscreen })
  g.startMobileFullscreenGesture(event(210, 50))
  g.moveMobileFullscreenGesture(event(210, 150))
  fullscreen = false
  g.finishMobileFullscreenGesture(event(210, 150))
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.deepEqual(calls, [])
})

for (const [direction, x, endX, time] of [[1, 50, 150, 90], [-1, 370, 270, 30]]) {
  test(`fullscreen horizontal swipe previews and commits ${direction > 0 ? 'forward' : 'backward'} seeking`, t => {
    const { gestures: g, event, calls, captures } = fixture(t, { fullscreen: () => true, fullscreenSwipe: false })
    g.startMobileFullscreenGesture(event(x, 150))
    assert.equal(g.moveMobileFullscreenGesture(event(x + direction * 5, 151)), false)
    assert.equal(g.mobileSeekPreview.value, null, 'Small movements remain taps')
    assert.equal(g.moveMobileFullscreenGesture(event(endX, 152)), true)
    assert.deepEqual(g.mobileSeekPreview.value, { time })
    assert.deepEqual(calls, [], 'Preview must not seek or adjust volume/brightness')
    assert.equal(captures.size, 1)
    assert.equal(g.moveMobileFullscreenGesture(event(endX, 250)), true, 'Seeking stays locked despite vertical drift')
    assert.equal(g.mobileFullscreenSwiping.value, false)
    assert.equal(g.finishMobileFullscreenGesture(event(endX, 250)), true)
    assert.deepEqual(calls, [['seek', time]])
    assert.equal(g.mobileSeekPreview.value, null)
    assert.equal(captures.size, 0)
    const touchEnd = event(endX, 250, { timeStamp: performance.now() })
    assert.deepEqual(endTouch(g, calls, touchEnd), ['show'])
    assert.equal(touchEnd.prevented, true)
    g.handleMobilePlayerSurfaceClick(event(endX, 250))
    assert.deepEqual(calls, [['seek', time]], 'Release must not toggle controls or seek again')
  })
}

for (const [name, range, deltaX, expected] of [
  ['start', { time: 25, start: 20, end: 620 }, -100, 20],
  ['end', { time: 615, start: 20, end: 620 }, 100, 620],
  ['short video', { time: 10, start: 0, end: 40 }, 100, 20],
]) {
  test(`horizontal seek respects the ${name} with fractional player geometry`, t => {
    const { gestures: g, event, calls } = fixture(t, { fullscreen: () => true, width: 400.5, seekState: () => range })
    g.startMobileFullscreenGesture(event(210, 150))
    g.moveMobileFullscreenGesture(event(210 + deltaX, 150))
    assert.deepEqual(g.mobileSeekPreview.value, { time: expected })
    g.finishMobileFullscreenGesture(event(210 + deltaX, 150))
    assert.deepEqual(calls, [['seek', expected]])
  })
}

for (const cancellation of ['pointercancel', 'pinch', 'video change', 'unmount', 'fullscreen exit']) {
  test(`${cancellation} discards horizontal seek preview`, t => {
    let fullscreen = true
    const { gestures: g, event, calls, captures, unmount } = fixture(t, { fullscreen: () => fullscreen })
    g.startMobileFullscreenGesture(event(210, 150))
    g.moveMobileFullscreenGesture(event(310, 150))
    if (cancellation === 'pointercancel') g.cancelMobileFullscreenGesture(event(310, 150))
    else if (cancellation === 'pinch') g.startMobileFullscreenGesture(event(320, 150, { pointerId: 2, isPrimary: false }))
    else if (cancellation === 'video change') g.cancelMobileFullscreenGesture()
    else if (cancellation === 'unmount') unmount()
    else fullscreen = false
    g.finishMobileFullscreenGesture(event(310, 150))
    assert.equal(g.mobileSeekPreview.value, null)
    assert.equal(calls.some(call => Array.isArray(call) && call[0] === 'seek'), false)
    if (cancellation !== 'unmount') assert.equal(captures.size, 0)
  })
}

for (const [name, options, extra] of [
  ['inline player', {}, {}],
  ['desktop', { mobile: false }, {}],
  ['mini player', { mini: true }, {}],
  ['Shorts', { shorts: true }, {}],
  ['unseekable media', { seekState: () => null }, {}],
  ['mouse', {}, { pointerType: 'mouse' }],
  ['play button', {}, { target: new ElementStub('.shaka-play-button') }],
  ['toolbar', {}, { target: new ElementStub('.shaka-controls-button-panel') }],
  ['seek bar', {}, { target: new ElementStub('.shaka-seek-bar-container') }],
]) {
  test(`horizontal seeking excludes ${name}`, t => {
    const { gestures: g, event, calls } = fixture(t, { fullscreen: () => name !== 'inline player', ...options })
    g.startMobileFullscreenGesture(event(210, 150, extra))
    assert.equal(g.moveMobileFullscreenGesture(event(310, 150, extra)), false)
    g.finishMobileFullscreenGesture(event(310, 150, extra))
    assert.equal(g.mobileSeekPreview.value, null)
    assert.deepEqual(calls, [])
  })
}

test('an open settings menu leaves horizontal swipes to the menu', t => {
  const controls = {
    getControlsContainer: () => ({ hasAttribute: () => true, getBoundingClientRect: () => ({ left: 10, width: 400, height: 200.5 }) }),
    anySettingsMenusAreOpen: () => true,
  }
  const { gestures: g, event, calls } = fixture(t, { fullscreen: () => true, controls })
  g.startMobileFullscreenGesture(event(210, 150))
  assert.equal(g.moveMobileFullscreenGesture(event(310, 150)), false)
  g.finishMobileFullscreenGesture(event(310, 150))
  assert.equal(g.mobileSeekPreview.value, null)
  assert.deepEqual(calls, [])
})

test('disabled horizontal seek leaves fullscreen swipes without seeking', t => {
  const { gestures: g, event, calls } = fixture(t, { fullscreen: () => true, seekSwipe: () => false })
  g.startMobileFullscreenGesture(event(150, 150))
  g.moveMobileFullscreenGesture(event(250, 150))
  assert.equal(g.mobileSeekPreview.value, null)
  g.finishMobileFullscreenGesture(event(250, 150))
  assert.equal(calls.some(call => Array.isArray(call) && call[0] === 'seek'), false)
})

for (const reducedMotion of [false]) {
  test(`close button shares swipe dismissal timing (reduced motion: ${reducedMotion})`, async t => {
    const { gestures: g, calls } = fixture(t, { mini: true, dismissible: () => true, reducedMotion })
    t.mock.timers.enable({ apis: ['setTimeout'] })
    g.dismissMobileMiniPlayer()
    assert.equal(g.mobileMiniPlayerDismissSettling.value, true)
    assert.equal(g.getMobileSwipeStyle()['--mobile-mini-dismiss-offset'], '296.5px')
    g.dismissMobileMiniPlayer()
    t.mock.timers.tick(140)
    assert.deepEqual(calls, [], 'Dismissal waits for the rendered style update')
    await nextTick()
    if (!reducedMotion) {
      t.mock.timers.tick(139)
      assert.deepEqual(calls, [])
    }
    t.mock.timers.tick(reducedMotion ? 0 : 1)
    assert.deepEqual(calls, ['dismiss'])
  })
}

for (const [name, dynamic, time, duration, end, expected] of [
  ['VOD end', false, 30, 30, 30, 29.9],
  ['very short VOD end', false, 0.05, 0.05, 0.05, 0],
  ['VOD before the end', false, 21, 30, 30, 21],
  ['live edge', true, 30, 30, 30, 30],
  ['live DVR edge', true, 30, Infinity, 30, 30],
  ['restricted VOD range', false, 25, 30, 25, 25],
]) {
  test(`fullscreen swipe commit respects the ${name}`, () => {
    const video = { value: { currentTime: 15, duration, paused: true } }
    const seekToTimeSource = playerSource.match(/ {2}seekToTime: (time => \{[^]*?\n {2}\}),/)[1]
    const seekSource = ['seekBySeconds', 'applySeek'].map(name => playerSource.match(new RegExp(`\\nfunction ${name}\\([^]*?\\n}`))[0]).join('\n')
    const remembered = []
    const seekToTime = vm.runInNewContext(`${seekSource}\n(${seekToTimeSource})`, connectPlayerScope({
      pendingSeek: { value: { time: 5, live: false } },
      video,
      player: { isDynamic: () => dynamic, seekRange: () => ({ start: 0, end }) },
      isLive: { value: dynamic },
      canSeek: () => true,
      rememberSeekPosition: time => remembered.push(time),
      accumulatedSeekSeconds: 0,
    }))
    seekToTime(time)
    assert.equal(video.value.currentTime, expected)
    assert.deepEqual(remembered, [expected])
    assert.equal(video.value.paused, true)
  })
}

// Sends both fingers of a two-finger tap through the gesture handlers as the
// player routes them. Each finger moves by `drift` before lifting.
function twoFingerTap(g, event, calls, { x = 370, start = 0, duration = 120, drift = 0, gap = 40 } = {}) {
  const fingers = [{ pointerId: 1, isPrimary: true, x: x - 30 }, { pointerId: 2, isPrimary: false, x: x + 30 }]
  const touchEnds = []
  const effects = []
  fingers.forEach((finger, index) => {
    const down = event(finger.x, 100, { ...finger, type: 'pointerdown', timeStamp: start + index * gap })
    g.trackMobileTwoFingerTap(down)
    g.startMobileFullscreenGesture(down)
  })
  for (const finger of fingers) {
    const move = event(finger.x + drift, 100, { ...finger, type: 'pointermove', timeStamp: start + duration / 2 })
    g.trackMobileTwoFingerTap(move)
    g.moveMobileFullscreenGesture(move)
  }
  fingers.forEach((finger, index) => {
    const up = event(finger.x + drift, 100, { ...finger, type: 'pointerup', timeStamp: start + duration - (1 - index) * 10 })
    g.trackMobileTwoFingerTap(up)
    g.finishMobileFullscreenGesture(up)
    const touchEnd = event(finger.x + drift, 100, { timeStamp: performance.now(), touches: [] })
    effects.push(...endTouch(g, calls, touchEnd))
    touchEnds.push(touchEnd.prevented === true)
  })
  return { touchEnds, effects }
}

for (const [x, direction] of [[370, 1], [50, -1]]) {
  test(`a two-finger double tap on the ${direction > 0 ? 'right' : 'left'} skips chapters without toggling controls`, t => {
    const { gestures: g, event, calls } = fixture(t, { chapterTaps: true })
    t.mock.timers.enable({ apis: ['setTimeout'] })
    // Each lifted finger shows the controls, or keeps them shown, like the end of any other touch
    const handled = { touchEnds: [true, true], effects: ['show', 'show'] }
    assert.deepEqual(twoFingerTap(g, event, calls, { x }), handled)
    assert.deepEqual(twoFingerTap(g, event, calls, { x, start: 300 }), handled)
    assert.deepEqual(calls, [['chapter', direction]])
    t.mock.timers.tick(1000)
    assert.deepEqual(calls, [['chapter', direction]])
  })
}

// The first tap lifts its last finger at 120 ms.
for (const [name, tap, secondStart, shows] of [
  ['a pinch', { drift: TWO_FINGER_TAP_SLOP + 1 }, 300, 0],
  ['a slow two-finger press', { duration: 451 }, 600, 0],
  ['a center two-finger tap', { x: 210 }, 300, 2],
  ['two-finger taps too far apart', {}, 471, 2],
]) {
  test(`${name} does not skip chapters`, t => {
    const { gestures: g, event, calls } = fixture(t, { chapterTaps: true })
    t.mock.timers.enable({ apis: ['setTimeout'] })
    twoFingerTap(g, event, calls, tap)
    t.mock.timers.tick(secondStart - 120)
    twoFingerTap(g, event, calls, { ...tap, start: secondStart })
    t.mock.timers.tick(1000)
    assert.deepEqual(calls, Array(shows).fill('show'))
  })
}

test('two-finger taps keep their previous handling when chapter taps are unavailable', t => {
  const { gestures: g, event, calls } = fixture(t)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const unhandled = { touchEnds: [false, false], effects: [] }
  assert.deepEqual(twoFingerTap(g, event, calls), unhandled)
  assert.deepEqual(twoFingerTap(g, event, calls, { start: 300 }), unhandled)
  t.mock.timers.tick(1000)
  assert.deepEqual(calls, [])
})

test('a second tap that came in time still pairs after a busy main thread ran the lone-tap timer', t => {
  const { gestures: g, event, calls } = fixture(t, { chapterTaps: true })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  twoFingerTap(g, event, calls)
  t.mock.timers.tick(400)
  twoFingerTap(g, event, calls, { start: 300 })
  assert.deepEqual(calls, ['show', ['chapter', 1]])
})

test('a third finger cancels a two-finger double tap', t => {
  const { gestures: g, event, calls } = fixture(t, { chapterTaps: true })
  twoFingerTap(g, event, calls)
  g.trackMobileTwoFingerTap(event(340, 100, { pointerId: 1, type: 'pointerdown', timeStamp: 300 }))
  g.trackMobileTwoFingerTap(event(400, 100, { pointerId: 2, isPrimary: false, type: 'pointerdown', timeStamp: 310 }))
  // Video zoom defers its pinch only while the fingers can still form a tap.
  assert.equal(g.isMobileTwoFingerTapCandidate(), true)
  g.trackMobileTwoFingerTap(event(380, 140, { pointerId: 3, isPrimary: false, type: 'pointerdown', timeStamp: 320 }))
  assert.equal(g.isMobileTwoFingerTapCandidate(), false)
  for (const [pointerId, x, y] of [[1, 340, 100], [2, 400, 100], [3, 380, 140]]) {
    g.trackMobileTwoFingerTap(event(x, y, { pointerId, type: 'pointerup', timeStamp: 400 }))
  }
  assert.deepEqual(calls, [])
})

function seekTapFixture(t, options = {}) {
  const controls = {
    getControlsContainer: () => ({ hasAttribute: name => name === 'shown', getBoundingClientRect: () => ({ left: 10, width: 400, height: 200.5 }) }),
    anySettingsMenusAreOpen: () => false,
    getConfig: () => ({ tapSeekDistance: 10, fadeDelay: 1 }),
    showUI() {},
    hideUI() {},
  }
  const fixtureResult = fixture(t, { controls, ...options })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const tap = x => {
    fixtureResult.gestures.startMobileFullscreenGesture(fixtureResult.event(x))
    fixtureResult.gestures.finishMobileFullscreenGesture(fixtureResult.event(x))
  }
  return { ...fixtureResult, tap }
}

test('a run of double taps previews each seek and seeks once after its last tap', t => {
  const { calls, tap } = seekTapFixture(t)
  tap(370)
  tap(370)
  assert.deepEqual(calls, [['preview', 10]])
  // Once the run started, single taps on its side seek further.
  t.mock.timers.tick(500)
  tap(370)
  assert.deepEqual(calls, [['preview', 10], ['preview', 10]])
  t.mock.timers.tick(599)
  assert.deepEqual(calls, [['preview', 10], ['preview', 10]])
  t.mock.timers.tick(1)
  assert.deepEqual(calls, [['preview', 10], ['preview', 10], 'commit'])
  t.mock.timers.tick(1000)
  assert.equal(calls.filter(call => call === 'commit').length, 1)
})

test('a tap on the other side seeks right away and does not continue the run', t => {
  const { calls, tap } = seekTapFixture(t)
  tap(370)
  tap(370)
  tap(50)
  assert.deepEqual(calls, [['preview', 10], 'commit'])
  tap(50)
  assert.deepEqual(calls, [['preview', 10], 'commit', ['preview', -10]])
  t.mock.timers.tick(600)
  assert.deepEqual(calls, [['preview', 10], 'commit', ['preview', -10], 'commit'])
})

test('a Shorts side tap that a center tap follows still toggles playback', t => {
  const { calls, tap } = seekTapFixture(t, { shorts: true })
  tap(370)
  tap(210)
  assert.deepEqual(calls, ['toggle-playback', 'toggle-playback'])
  t.mock.timers.tick(1000)
  assert.deepEqual(calls, ['toggle-playback', 'toggle-playback'])
})

test('a horizontal seek swipe seeks a pending run first', t => {
  const { gestures: g, event, calls, tap } = seekTapFixture(t, { fullscreen: () => true })
  tap(370)
  tap(370)
  g.startMobileFullscreenGesture(event(210, 150))
  g.moveMobileFullscreenGesture(event(310, 150))
  assert.deepEqual(calls, [['preview', 10], 'commit'])
  t.mock.timers.tick(600)
  assert.deepEqual(calls, [['preview', 10], 'commit'])
})

test('a center double tap plays or pauses with the controls shown, and a slower second tap hides them', t => {
  let shown = false
  const record = call => result.calls.push(call)
  const controls = {
    getControlsContainer: () => ({ hasAttribute: name => name === 'shown' && shown, getBoundingClientRect: () => ({ left: 10, width: 400, height: 200.5 }) }),
    anySettingsMenusAreOpen: () => false,
    getConfig: () => ({ tapSeekDistance: 10, fadeDelay: 1 }),
    showUI: () => { shown = true; record('show') },
    hideUI: () => { shown = false; record('hide') },
  }
  const result = fixture(t, { controls })
  const { gestures: g, event, calls, container } = result
  const tap = () => {
    g.startMobileFullscreenGesture(event(210))
    g.finishMobileFullscreenGesture(event(210))
  }
  let now = 1000
  t.mock.method(performance, 'now', () => now)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  // The first tap reveals the controls without waiting for a second one, and
  // lets that one through the center buttons it revealed.
  tap()
  assert.deepEqual(calls, ['show'])
  assert.equal(container.attributes.has('data-center-tap-pending'), true)
  now += 300
  tap()
  assert.deepEqual(calls, ['show', 'show', 'toggle-playback'])
  // The buttons the toggle shows take taps again right away.
  assert.equal(container.attributes.has('data-center-tap-pending'), false)
  now += 400
  tap()
  assert.deepEqual(calls, ['show', 'show', 'toggle-playback', 'hide'])
})
