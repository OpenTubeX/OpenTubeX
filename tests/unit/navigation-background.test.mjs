import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout } from 'node:timers/promises'
import { loadModule } from '../helpers/load-module.mjs'

async function frameWait(hidden = false) {
  const events = new EventTarget()
  const listeners = new Set()
  let frame
  let timeout
  let cancellations = 0
  let clearedTimeouts = 0
  const { nextAnimationFrame: wait } = await loadModule('src/renderer/tabs/TabNavigationService.js', {
    isAppHidden: () => hidden,
    window: {
      requestAnimationFrame(callback) { frame = callback; return 1 },
      cancelAnimationFrame() { cancellations++ },
      setTimeout(callback) { timeout = callback; return 1 },
      clearTimeout() { clearedTimeouts++ },
    },
    document: {
      addEventListener(type, listener) { listeners.add(listener); events.addEventListener(type, listener) },
      removeEventListener(type, listener) { listeners.delete(listener); events.removeEventListener(type, listener) },
    },
  }, { shallow: true })
  return {
    wait,
    hide() { hidden = true; events.dispatchEvent(new Event('visibilitychange')) },
    render() { frame?.() },
    expire() { timeout?.() },
    get listeners() { return listeners.size },
    get cancellations() { return cancellations },
    get clearedTimeouts() { return clearedTimeouts },
  }
}

for (const initiallyHidden of [true, false]) {
  test(`navigation completes without a rendered frame when ${initiallyHidden ? 'already hidden' : 'hidden during the wait'}`, async () => {
    const frames = await frameWait(initiallyHidden)
    const pending = frames.wait()
    if (!initiallyHidden) frames.hide()
    assert.equal(await Promise.race([pending.then(() => true), setTimeout(20, false)]), true,
      'a hidden WebView must release the navigation queue without animation frames')
    assert.equal(frames.listeners, 0, 'visibility listeners are released')
    if (!initiallyHidden) assert.equal(frames.cancellations, 1, 'the outstanding frame is cancelled')
  })
}

test('visible navigation still waits for a rendered frame and cleans up its listener', async () => {
  const frames = await frameWait()
  let complete = false
  const pending = frames.wait().then(() => { complete = true })
  await Promise.resolve()
  assert.equal(complete, false)
  frames.render()
  await pending
  assert.equal(complete, true)
  assert.equal(frames.listeners, 0)
  assert.equal(frames.clearedTimeouts, 1, 'the fallback timeout is cleared')
})

// Electron keeps a minimized window's document visible, so a stopped
// compositor must not hold later queue navigations forever.
test('visible navigation completes when no frame arrives', async () => {
  const frames = await frameWait()
  const pending = frames.wait()
  frames.expire()
  assert.equal(await Promise.race([pending.then(() => true), setTimeout(20, false)]), true)
  assert.equal(frames.listeners, 0)
  assert.equal(frames.cancellations, 1, 'the outstanding frame is cancelled')
})
