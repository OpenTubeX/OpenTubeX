import assert from 'node:assert/strict'
import test from 'node:test'
import { effectScope, nextTick, ref } from 'vue'

globalThis.KeyboardEvent = class extends Event {
  constructor(type, init = {}) {
    super(type, init)
    this.key = init.key
  }
}
globalThis.window = Object.assign(new EventTarget(), {
  // Looked up on each call, as a test mocks them
  setTimeout: (...args) => setTimeout(...args),
  clearTimeout: id => clearTimeout(id),
})
globalThis.Node = class {}

const { HOLD_TO_UNLOCK_MS, useTouchControlsLock } = await import('../../src/renderer/components/FtShakaVideoPlayer/opentubex/useTouchControlsLock.js')

const BUTTON = { left: 100, right: 200, top: 100, bottom: 150 }
const ON_BUTTON = { clientX: 150, clientY: 125 }
const OFF_BUTTON = { clientX: 400, clientY: 400 }

function setup() {
  const available = ref(true)
  const button = Object.assign(new Node(), {
    getBoundingClientRect: () => BUTTON,
    contains: node => node === button,
  })
  const calls = []
  const scope = effectScope()
  const lock = scope.run(() => useTouchControlsLock({
    isAvailable: () => available.value,
    getUnlockButton: () => button,
    onLock: () => calls.push('lock'),
    onUnlock: restoreInterface => calls.push(restoreInterface ? 'unlock' : 'teardown'),
  }))
  // The events that would continue to the player and the page.
  const pageListener = []
  /** @param {string} type @param {object} [init] */
  const dispatch = (type, { target = new Node(), ...init } = {}) => {
    const event = type === 'keydown'
      ? new KeyboardEvent(type, { cancelable: true, ...init })
      : Object.assign(new Event(type, { cancelable: true }), { pointerId: 1, ...ON_BUTTON, ...init })
    Object.defineProperty(event, 'target', { value: target })
    // Added last, so it runs after the lock unless the lock stops the event.
    const record = () => pageListener.push(type)
    window.addEventListener(type, record, { capture: true })
    const notCancelled = window.dispatchEvent(event)
    window.removeEventListener(type, record, { capture: true })
    return notCancelled
  }
  return { available, button, calls, dispatch, lock, pageListener, dispose: () => scope.stop() }
}

test('locked touch controls swallow touches and back until the unlock button is held', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { calls, dispatch, dispose, lock, pageListener } = setup()
  lock.lockTouchControls()
  await nextTick()
  assert.deepEqual(calls, ['lock'])
  lock.unlockButtonShown.value = false

  dispatch('pointerdown')
  t.mock.timers.tick(HOLD_TO_UNLOCK_MS)
  assert.equal(lock.touchControlsLocked.value, true, 'a hidden unlock button cannot be held')
  dispatch('pointerup')
  assert.equal(dispatch('touchmove'), false, 'panels must not scroll')
  dispatch('click', OFF_BUTTON)
  assert.equal(lock.unlockButtonShown.value, true, 'a touch reveals the unlock button')
  // Android's back button is cancelled, so it leaves the player in full screen.
  assert.equal(dispatch('keydown', { key: 'Escape' }), false)
  dispatch('keydown', { key: 'k' })
  assert.deepEqual(pageListener, ['keydown'])

  // A tap, or a hold that slides off the button, does not unlock.
  dispatch('pointerdown')
  dispatch('pointerup')
  dispatch('click')
  dispatch('pointerdown')
  dispatch('pointermove', OFF_BUTTON)
  t.mock.timers.tick(HOLD_TO_UNLOCK_MS)
  dispatch('pointerup', OFF_BUTTON)
  assert.equal(lock.touchControlsLocked.value, true)

  dispatch('pointerdown')
  t.mock.timers.tick(HOLD_TO_UNLOCK_MS)
  assert.equal(lock.touchControlsLocked.value, false)
  assert.deepEqual(calls, ['lock', 'unlock'])
  // The rest of the hold does not reach the unlocked player.
  dispatch('pointerup')
  dispatch('click')
  await nextTick()
  dispatch('pointerdown')
  assert.deepEqual(pageListener, ['keydown', 'pointerdown'])
  dispose()
})

test('touch controls unlock when the player leaves full screen', async () => {
  const { available, calls, dispatch, dispose, lock, pageListener } = setup()
  lock.lockTouchControls()
  await nextTick()
  available.value = false
  await nextTick()
  assert.equal(lock.touchControlsLocked.value, false)
  assert.deepEqual(calls, ['lock', 'unlock'])
  dispatch('click')
  assert.deepEqual(pageListener, ['click'])
  lock.lockTouchControls()
  assert.equal(lock.touchControlsLocked.value, false, 'only a full screen player locks')
  // A player torn down while locked releases the lock without restoring its interface.
  available.value = true
  await nextTick()
  lock.lockTouchControls()
  lock.unlockTouchControls(false)
  assert.equal(lock.touchControlsLocked.value, false)
  assert.deepEqual(calls, ['lock', 'unlock', 'lock', 'teardown'])
  dispose()
})

test('Enter, Space, or a screen reader unlocks with a press on the unlock button', async () => {
  const { button, calls, dispatch, dispose, lock } = setup()
  lock.lockTouchControls()
  await nextTick()
  dispatch('click')
  assert.equal(lock.touchControlsLocked.value, true, 'only a press on the unlock button unlocks')
  dispatch('pointerdown')
  dispatch('pointerup')
  dispatch('click', { target: button })
  assert.equal(lock.touchControlsLocked.value, true, 'a tap on the unlock button needs a hold')
  // Keys and screen readers click without a pointer press.
  dispatch('click', { target: button })
  assert.equal(lock.touchControlsLocked.value, false)
  assert.deepEqual(calls, ['lock', 'unlock'])
  dispose()
})
