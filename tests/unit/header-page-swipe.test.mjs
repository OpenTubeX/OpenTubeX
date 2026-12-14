import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'
import { findSwipeTab, shouldFinishPageSwipe } from '../../src/renderer/helpers/capacitorPageSwipe.js'

const source = readFileSync(new URL('../../src/renderer/composables/usePageSwipe.js', import.meta.url), 'utf8')
// The frame write helper runs in the context, so it uses the test's animation frames.
const frameWrite = readFileSync(new URL('../../src/renderer/helpers/frameWrite.js', import.meta.url), 'utf8').replace(/^export /gm, '')
const handlers = source.slice(source.indexOf('const pageSwipe ='), source.indexOf('\n  return {', source.indexOf('const pageSwipe =')))

function headerGesture(targetSelector = 'button') {
  const captures = []
  const activations = []
  const timers = new Map()
  let sequence = 0
  const context = vm.createContext({
    shallowRef: value => ({ value }),
    watch() {},
    holdPageGesture: () => () => {},
    isCapacitor: true,
    topNav: { value: null },
    organizerSwipeActive: { value: false },
    isAnyPromptOpen: { value: false },
    activeTabId: { value: 'first' },
    presentedTabId: { value: 'first' },
    store: { getters: { getTabs: [{ id: 'first', loadState: 'loaded' }, { id: 'second', loadState: 'loaded' }] } },
    findSwipeTab,
    shouldFinishPageSwipe,
    nextTick: async () => {},
    CSS: { escape: value => value },
    HTMLElement: class {},
    getFixedBackgroundContainment: () => [],
    applyAnimationSpeed: animation => animation,
    requestAnimationFrame: callback => callback(),
    cancelAnimationFrame() {},
    capacitorTabService: { activateTab: async id => activations.push(id) },
    window: { scrollY: 640, setTimeout: fn => { timers.set(++sequence, fn); return sequence }, clearTimeout: id => timers.delete(id) },
    document: { documentElement: { dataset: { reducedMotion: 'reduce' } }, querySelector: () => ({ getBoundingClientRect: () => ({ width: 375, top: 56 }) }) },
  })
  vm.runInContext(`${frameWrite}\n${handlers}`, context)
  const event = {
    pointerType: 'touch',
    pointerId: 1,
    isPrimary: true,
    clientX: 250,
    clientY: 30,
    timeStamp: 0,
    target: { closest: selector => selector === '.topNavInner' || selector.split(',').some(part => part.trim() === targetSelector) ? {} : null },
    currentTarget: { setPointerCapture: id => captures.push(id) },
    preventDefault() {},
  }
  return { context, event, captures, timers, activations, swipe: () => vm.runInContext('pageSwipe.value', context) }
}

test('header swipes can start on button without capturing taps', () => {
  const { context, event, captures, swipe } = headerGesture('button')
  context.startPageSwipe(event)
  assert.deepEqual(captures, [], 'a tap must remain on the original control')
  context.movePageSwipe({ ...event, clientX: 150, timeStamp: 200 })
  assert.equal(swipe()?.toId, 'second')
  assert.equal(swipe()?.scrollTop, 640, 'the incoming tab is offset from the shared document scroll')
  assert.deepEqual(captures, [1], 'capture only after horizontal dragging')
})

test('header swipes leave input interactions alone', () => {
  const { context, event, captures, swipe } = headerGesture('input')
  context.startPageSwipe(event)
  context.movePageSwipe({ ...event, clientX: 150, timeStamp: 200 })
  assert.equal(swipe(), null)
  assert.deepEqual(captures, [])
})

test('vertical movement abandons a pending header swipe', () => {
  const { context, event, captures, swipe } = headerGesture()
  context.startPageSwipe(event)
  context.movePageSwipe({ ...event, clientY: 70 })
  context.movePageSwipe({ ...event, clientX: 150, clientY: 70 })
  assert.equal(swipe(), null)
  assert.deepEqual(captures, [])
})

test('only a deliberate drag suppresses the resulting touch click', () => {
  const { context, event } = headerGesture()
  let suppressed = false
  const click = { pointerId: 1, detail: 1, preventDefault() { suppressed = true }, stopPropagation() {} }
  context.startPageSwipe(event)
  context.movePageSwipe({ ...event, clientX: 246 })
  context.suppressPageSwipeClick(click)
  assert.equal(suppressed, false, 'small tap movement remains tappable')
  context.movePageSwipe({ ...event, clientX: 150 })
  context.suppressPageSwipeClick({ ...click, detail: 0 })
  assert.equal(suppressed, false, 'keyboard activation remains available')
  context.suppressPageSwipeClick(click)
  assert.equal(suppressed, true)
  suppressed = false
  context.startPageSwipe(event)
  context.suppressPageSwipeClick(click)
  assert.equal(suppressed, false, 'the next touch remains tappable')
})

test('a swipe beyond the end still cancels the control click', () => {
  const { context, event, captures, swipe } = headerGesture()
  context.startPageSwipe(event)
  context.movePageSwipe({ ...event, clientX: 300 })
  assert.equal(swipe(), null)
  assert.deepEqual(captures, [1])
  let suppressed = false
  context.suppressPageSwipeClick({ pointerId: 1, detail: 1, preventDefault() { suppressed = true }, stopPropagation() {} })
  assert.equal(suppressed, true)
})

for (const cancelled of [false, true]) {
  test(`swipe click suppression expires after ${cancelled ? 'cancellation' : 'release'} without a click`, async () => {
    const { context, event, timers } = headerGesture()
    context.startPageSwipe(event)
    context.movePageSwipe({ ...event, clientX: 300 }) // No neighboring tab, so no animation.
    await context.finishPageSwipe(event, cancelled)
    for (const timer of [...timers.values()]) timer()
    let suppressed = false
    context.suppressPageSwipeClick({ pointerId: 1, detail: 1, preventDefault() { suppressed = true }, stopPropagation() {} })
    assert.equal(suppressed, false, 'a later click with a reused pointer ID remains available')
  })
}

test('release keeps immediate click suppression and does not expire a newer drag', async () => {
  const { context, event, timers } = headerGesture()
  const drag = () => {
    context.startPageSwipe(event)
    context.movePageSwipe({ ...event, clientX: 300 })
  }
  drag()
  await context.finishPageSwipe(event)
  let suppressed = false
  context.suppressPageSwipeClick({ pointerId: 1, detail: 1, preventDefault() { suppressed = true }, stopPropagation() {} })
  assert.equal(suppressed, true, 'the click dispatched with pointerup must still be suppressed')
  drag()
  await context.finishPageSwipe(event)
  drag()
  for (const timer of [...timers.values()]) timer()
  suppressed = false
  context.suppressPageSwipeClick({ pointerId: 1, detail: 1, preventDefault() { suppressed = true }, stopPropagation() {} })
  assert.equal(suppressed, true, 'cleanup from an earlier release must not affect a new drag')
})

for (const interruptedBy of ['activeTabId', 'presentedTabId', 'isAnyPromptOpen']) {
  test(`a drag interrupted by ${interruptedBy} suppresses release and cannot resume`, async () => {
    const { context, event, swipe, timers } = headerGesture()
    context.startPageSwipe(event)
    context.movePageSwipe({ ...event, clientX: 150 })
    assert.equal(swipe()?.toId, 'second')
    context[interruptedBy].value = interruptedBy === 'isAnyPromptOpen' ? true : 'second'
    context.movePageSwipe({ ...event, clientX: 140 })
    assert.equal(swipe(), null, 'interruption removes the swipe preview')
    for (const timer of [...timers.values()]) timer()
    context[interruptedBy].value = interruptedBy === 'isAnyPromptOpen' ? false : 'first'
    context.movePageSwipe({ ...event, clientX: 130 })
    assert.equal(swipe(), null, 'an interrupted drag cannot resume')
    await context.finishPageSwipe(event)
    let suppressed = false
    const click = { pointerId: 1, detail: 1, preventDefault() { suppressed = true }, stopPropagation() {} }
    context.suppressPageSwipeClick(click)
    assert.equal(suppressed, true, 'interruption must retain suppression until release')
    context.startPageSwipe(event)
    suppressed = false
    context.suppressPageSwipeClick(click)
    assert.equal(suppressed, false, 'a subsequent tap remains available')
  })

  test(`a drag interrupted by ${interruptedBy} clears suppression after release without a click`, async () => {
    const { context, event, timers } = headerGesture()
    context.startPageSwipe(event)
    context.movePageSwipe({ ...event, clientX: 150 })
    context[interruptedBy].value = interruptedBy === 'isAnyPromptOpen' ? true : 'second'
    context.movePageSwipe({ ...event, clientX: 140 })
    await context.finishPageSwipe(event)
    assert.equal(timers.size, 1, 'cleanup must be scheduled on release, not during interruption')
    for (const timer of [...timers.values()]) timer()
    let suppressed = false
    context.suppressPageSwipeClick({ pointerId: 1, detail: 1, preventDefault() { suppressed = true }, stopPropagation() {} })
    assert.equal(suppressed, false, 'release without a click must not leave a stale pointer ID')
  })
}

for (const opensDuringSettlement of [false, true]) {
  test(`a prompt opening ${opensDuringSettlement ? 'during settlement' : 'before release'} prevents tab activation`, async () => {
    const { context, event, activations, swipe } = headerGesture()
    context.startPageSwipe(event)
    context.movePageSwipe({ ...event, clientX: 100 })
    if (opensDuringSettlement) context.nextTick = async () => { context.isAnyPromptOpen.value = true }
    else context.isAnyPromptOpen.value = true
    await context.finishPageSwipe({ ...event, clientX: 100, timeStamp: 250 })
    assert.deepEqual(activations, [], 'a swipe must not activate a tab behind a prompt')
    assert.equal(swipe(), null, 'the interrupted preview must be removed')
  })
}

/** Queues animation frames, so a test decides when the next one runs. */
function queueFrames(context) {
  const frames = []
  context.requestAnimationFrame = callback => frames.push(callback)
  context.cancelAnimationFrame = id => { if (id) frames[id - 1] = null }
  return () => {
    const pending = frames.splice(0).filter(Boolean)
    for (const callback of pending) callback()
    return pending.length
  }
}

test('header swipes write the latest position once per frame and settle from the release position', async () => {
  const { context, event } = headerGesture()
  const runFrame = queueFrames(context)
  const writes = { first: [], second: [] }
  context.HTMLElement = class {
    constructor(id) {
      this.style = { setProperty: (name, value) => { if (name === 'transform') writes[id].push(value) }, removeProperty() {} }
    }
  }
  const tabs = { first: new context.HTMLElement('first'), second: new context.HTMLElement('second') }
  const area = { getBoundingClientRect: () => ({ width: 375, top: 56 }) }
  context.document.querySelector = selector => tabs[selector.match(/data-tab-id="(\w+)"/)?.[1]] ?? area
  context.startPageSwipe(event)
  for (const clientX of [200, 180, 150]) context.movePageSwipe({ ...event, clientX })
  assert.deepEqual(writes, { first: [], second: [] }, 'moves wait for the next frame')
  assert.equal(runFrame(), 1, 'moves within a frame share one write')
  assert.deepEqual(writes, { first: ['translate3d(-100px, 0, 0)'], second: ['translate3d(275px, 0, 0)'] })
  context.movePageSwipe({ ...event, clientX: 140 })
  await context.finishPageSwipe({ ...event, clientX: 130, timeStamp: 1000 })
  assert.deepEqual(writes.first.slice(0, 2), ['translate3d(-100px, 0, 0)', 'translate3d(-120px, 0, 0)'], 'release writes where the finger lifted before settling')
  assert.equal(writes.first.length, 3, 'release settles after that one write')
  assert.equal(runFrame(), 0, 'release leaves no frame to write a stale position')
})

test('the organizer pull follows the latest position once per frame and finishes from the release position', async () => {
  const { context, event } = headerGesture()
  const runFrame = queueFrames(context)
  const calls = []
  context.topNav.value = {
    organizerSwipe: {
      begin: () => true,
      update: distance => calls.push(distance),
      finish: async () => { calls.push('finish') },
      cancel: () => calls.push('cancel'),
    }
  }
  context.startPageSwipe(event)
  for (const clientY of [60, 80, 100]) context.movePageSwipe({ ...event, clientY })
  assert.deepEqual(calls, [], 'moves wait for the next frame')
  assert.equal(runFrame(), 1, 'moves within a frame share one update')
  assert.deepEqual(calls, [70])
  context.movePageSwipe({ ...event, clientY: 120 })
  await context.finishPageSwipe({ ...event, clientY: 130, timeStamp: 1000 })
  assert.deepEqual(calls, [70, 100, 'finish'], 'release updates to where the finger lifted before finishing')
  assert.equal(runFrame(), 0)

  context.startPageSwipe(event)
  context.movePageSwipe({ ...event, clientY: 60 })
  context.cancelPageSwipe()
  assert.equal(runFrame(), 0, 'cancellation drops the pending update')
  assert.deepEqual(calls.slice(3), ['cancel'])
})

test('an uninterrupted swipe still activates the neighboring tab on release', async () => {
  const { context, event, activations, swipe } = headerGesture()
  context.startPageSwipe(event)
  context.movePageSwipe({ ...event, clientX: 100 })
  await context.finishPageSwipe({ ...event, clientX: 100, timeStamp: 250 })
  assert.deepEqual(activations, ['second'])
  assert.equal(swipe(), null)
})

test('a swipe ends where the finger lifts when a busy page merged its last moves into the release', async () => {
  const { context, event, activations } = headerGesture()
  context.startPageSwipe(event)
  context.movePageSwipe({ ...event, clientX: 235 })
  await context.finishPageSwipe({ ...event, clientX: 100, timeStamp: 250 })
  assert.deepEqual(activations, ['second'])
})

test('a swipe whose moves all merged into the release still switches tabs without the control click', async () => {
  const { context, event, captures, activations } = headerGesture()
  let suppressed = false
  context.startPageSwipe(event)
  const release = context.finishPageSwipe({ ...event, type: 'pointerup', clientX: 100, timeStamp: 250 })
  context.suppressPageSwipeClick({ pointerId: 1, detail: 1, preventDefault() { suppressed = true }, stopPropagation() {} })
  await release
  assert.deepEqual(activations, ['second'])
  assert.deepEqual(captures, [], 'a released pointer cannot be captured')
  assert.equal(suppressed, true, 'the control under the start of the swipe must not be clicked')
})

test('an organizer pull whose moves all merged into the release still opens', async () => {
  const { context, event, captures } = headerGesture()
  const calls = []
  context.topNav.value = {
    organizerSwipe: {
      begin() { calls.push('begin'); return true },
      update(distance) { calls.push(distance) },
      finish(elapsed, canceled) { calls.push({ canceled }) },
    }
  }
  context.startPageSwipe(event)
  await context.finishPageSwipe({ ...event, type: 'pointerup', clientX: 210, clientY: 255, timeStamp: 2000 })
  assert.deepEqual(calls, ['begin', 225, { canceled: false }])
  assert.deepEqual(captures, [])
  assert.equal(context.organizerSwipeActive.value, false)
})

test('downward organizer drags lock direction and suppress the originating icon click', async () => {
  const { context, event, captures, swipe } = headerGesture()
  const calls = []
  context.topNav.value = {
    organizerSwipe: {
      begin() { calls.push('begin'); return true },
      update(distance) { calls.push(distance) },
      finish(elapsed, canceled) { calls.push({ canceled }) },
    }
  }
  context.startPageSwipe(event)
  context.movePageSwipe({ ...event, clientY: 36 })
  assert.deepEqual(captures, [], 'tap jitter must not capture a control')
  context.movePageSwipe({ ...event, clientY: 80 })
  context.movePageSwipe({ ...event, clientX: 100, clientY: 90 })
  assert.equal(swipe(), null, 'a downward drag must never switch tabs after locking')
  assert.deepEqual(captures, [1])
  assert.deepEqual(calls, ['begin', 50, 60])
  assert.equal(context.organizerSwipeActive.value, true)
  let suppressed = false
  context.suppressPageSwipeClick({ pointerId: 1, detail: 1, preventDefault() { suppressed = true }, stopPropagation() {} })
  assert.equal(suppressed, true)
  // A busy page can merge its last moves into the release.
  await context.finishPageSwipe({ ...event, clientX: 100, clientY: 140, timeStamp: 500 })
  assert.deepEqual(calls.slice(-2), [110, { canceled: false }], 'the pull ends where the finger lifts')
  assert.equal(context.organizerSwipeActive.value, false)
})

test('horizontal drags cannot become organizer pulls', () => {
  const { context, event, swipe } = headerGesture()
  context.topNav.value = { organizerSwipe: { begin() { assert.fail('horizontal direction must stay locked') } } }
  context.startPageSwipe(event)
  context.movePageSwipe({ ...event, clientX: 200 })
  context.movePageSwipe({ ...event, clientX: 200, clientY: 200 })
  assert.equal(swipe()?.toId, 'second')
})

for (const interruption of ['cancel', 'prompt', 'tab']) {
  test(`organizer pull cleans up after ${interruption}`, async () => {
    const { context, event } = headerGesture()
    const calls = []
    context.topNav.value = {
      organizerSwipe: {
        begin: () => true,
        update() {},
        cancel() { calls.push('cancel') },
        finish(elapsed, canceled) { calls.push(canceled) },
      }
    }
    context.startPageSwipe(event)
    context.movePageSwipe({ ...event, clientY: 100 })
    if (interruption === 'prompt') context.isAnyPromptOpen.value = true
    if (interruption === 'tab') context.activeTabId.value = 'second'
    if (interruption !== 'cancel') context.movePageSwipe({ ...event, clientY: 120 })
    await context.finishPageSwipe(event, interruption === 'cancel')
    assert.equal(calls.at(-1), true)
    assert.equal(context.organizerSwipeActive.value, false)
  })
}

function iconGesture(disabled = false) {
  const readModule = path => readFileSync(new URL(path, import.meta.url), 'utf8')
    .replace(/^import .*\n/gm, '')
    .replaceAll(/^export /gm, '')
  const iconSource = readFileSync(new URL('../../src/renderer/components/FtIconButton/FtIconButton.vue', import.meta.url), 'utf8')
  const handlerNames = ['handleIconPointerDown']
  if (disabled) handlerNames.push('handleIconClick')
  const iconHandlers = [
    iconSource.match(/const longPress = usePointerHold\(\(\) => \{[\s\S]*?\n\}\)/)[0].replace('const longPress', 'var longPress'),
    ...handlerNames.map(name => iconSource.match(new RegExp(`function ${name}\\(.*?\\) \\{[\\s\\S]*?\\n\\}`))[0]),
  ].join('\n')
  const timers = new Map()
  const listeners = new Map()
  let sequence = 0
  let opened = 0
  const emitted = []
  const context = vm.createContext({
    props: { openOnRightOrLongClick: true, disabled },
    settingsOverlayActive: { value: true },
    setTimeout: fn => { timers.set(++sequence, fn); return sequence },
    clearTimeout: id => timers.delete(id),
    onBeforeUnmount() {},
    handleIconClick: () => opened++,
    emit: event => emitted.push(event),
    window: {
      addEventListener: (type, fn) => { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(fn) },
      removeEventListener: (type, fn) => listeners.get(type)?.delete(fn),
    },
  })
  vm.runInContext(readModule('../../src/renderer/helpers/pointerHold.js'), context)
  vm.runInContext(readModule('../../src/renderer/composables/usePointerHold.js'), context)
  vm.runInContext(iconHandlers, context)
  const event = { button: 0, isPrimary: true, pointerId: 1, pointerType: 'touch', clientX: 20, clientY: 20 }
  const dispatch = (type, event) => { for (const listener of [...listeners.get(type) ?? []]) listener(event) }
  /** @returns {boolean} whether the release-click suppression skipped the click */
  const click = (detail = 1) => {
    let suppressed = false
    dispatch('click', { detail, preventDefault() { suppressed = true }, stopPropagation() {} })
    return suppressed
  }
  return {
    context,
    event,
    timers,
    emitted,
    opened: () => opened,
    // Like a browser, forget timers once they have run.
    runTimers: () => {
      for (const [id, timer] of [...timers]) {
        timers.delete(id)
        timer()
      }
    },
    dispatch,
    click,
    // A click that the suppression lets through reaches the button.
    clickIcon: (detail = 1) => { if (!click(detail)) context.handleIconClick({ pointerId: event.pointerId, detail }) },
    listenerCount: () => [...listeners.values()].reduce((total, set) => total + set.size, 0),
  }
}

test('icon button long presses are cancelled by dragging and pointer cancellation', () => {
  const { context, event, timers, dispatch } = iconGesture()
  context.handleIconPointerDown(event)
  assert.equal(timers.size, 1)
  dispatch('pointermove', { ...event, clientX: 24 })
  assert.equal(timers.size, 1, 'jitter retains a stationary long press')
  dispatch('pointermove', { ...event, clientX: 31 })
  assert.equal(timers.size, 0, 'dragging must not open history')
  context.handleIconPointerDown(event)
  context.longPress.cancel()
  assert.equal(timers.size, 0, 'pointer cancellation must not leave a pending hold')
})

test('inactive icon controls reject delayed clicks and pointer presses', () => {
  const { context, event, timers, emitted, listenerCount } = iconGesture(true)
  context.settingsOverlayActive.value = false
  context.handleIconClick({ detail: 0 })
  context.handleIconPointerDown(event)
  context.handleIconPointerDown({ ...event, button: 2 })
  assert.equal(timers.size, 0)
  assert.equal(listenerCount(), 0)
  assert.deepEqual(emitted, [])
})

test('an icon hold that expires after deactivation neither opens nor suppresses a future click', () => {
  const { context, event, timers, opened, dispatch, click, listenerCount, runTimers } = iconGesture()
  context.handleIconPointerDown(event)
  context.settingsOverlayActive.value = false
  runTimers()
  assert.equal(opened(), 0)
  assert.equal(timers.size, 0)
  dispatch('pointerup', event)
  dispatch('pointerdown', { ...event, pointerId: 2 })
  assert.equal(click(), false)
  assert.equal(listenerCount(), 0)
})

for (const type of ['pointermove', 'pointercancel']) {
  test(`icon hold ends on ${type} outside the button and ignores other pointers`, () => {
    const { context, event, timers, dispatch, listenerCount } = iconGesture()
    context.handleIconPointerDown(event)
    dispatch(type, { ...event, pointerId: 2, clientX: 80 })
    assert.equal(timers.size, 1, 'another pointer must not cancel the hold')
    dispatch(type, { ...event, clientX: 80 })
    assert.equal(timers.size, 0, 'events outside the button must cancel the hold')
    assert.equal(listenerCount(), 0, 'tracking listeners must be removed')
  })
}

test('a stationary icon hold still opens the dropdown and removes tracking listeners', () => {
  const { context, event, timers, opened, dispatch, listenerCount, runTimers } = iconGesture()
  context.handleIconPointerDown(event)
  runTimers()
  assert.equal(opened(), 1)
  assert.equal(timers.size, 0)
  dispatch('pointerup', event)
  assert.equal(listenerCount(), 3, 'only release-click cleanup remains')
})

test('a long hold suppresses a delayed release click and preserves keyboard and subsequent taps', () => {
  const { context, event, dispatch, click, listenerCount, runTimers } = iconGesture()
  const hold = () => {
    context.handleIconPointerDown(event)
    runTimers()
    dispatch('pointerup', event)
    runTimers()
  }
  hold()
  assert.equal(click(0), false)
  assert.equal(click(), true, 'release click remains suppressed after timers run')
  assert.equal(click(), false, 'suppression is consumed once')
  assert.equal(listenerCount(), 0)
  hold()
  dispatch('pointerdown', { ...event, pointerId: 2 })
  assert.equal(click(), false, 'a new gesture anywhere clears suppression')
  assert.equal(listenerCount(), 0)
})

test('a disabled icon hold emits once and preserves subsequent tap and keyboard activation', () => {
  const { context, event, emitted, dispatch, clickIcon, listenerCount, runTimers } = iconGesture(true)
  context.handleIconPointerDown(event)
  runTimers()
  assert.deepEqual(emitted, ['disabled-click'])
  dispatch('pointerup', event)
  clickIcon()
  assert.deepEqual(emitted, ['disabled-click'], 'release must not emit a second disabled-click')
  assert.equal(listenerCount(), 0, 'the release click must consume suppression')
  clickIcon(0)
  assert.equal(emitted.length, 2, 'keyboard activation still emits disabled-click')
  dispatch('pointerdown', event)
  clickIcon()
  assert.equal(emitted.length, 3, 'a subsequent tap still emits disabled-click')
})
