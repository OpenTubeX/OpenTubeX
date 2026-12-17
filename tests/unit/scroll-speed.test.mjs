import assert from 'node:assert/strict'
import test from 'node:test'

import { addScrollSpeedHandler } from '../../src/renderer/helpers/scrollSpeed.js'

/**
 * Replaces the browser globals the handler uses with a style stub and frames
 * that run on demand.
 */
function mockBrowser(t, direction = 'ltr') {
  const saved = {
    getComputedStyle: globalThis.getComputedStyle,
    WheelEvent: globalThis.WheelEvent,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame
  }
  const now = performance.now
  let time = 0
  let frames = new Map()
  let nextFrame = 1
  globalThis.getComputedStyle = () => ({ direction, overscrollBehaviorX: 'auto', overscrollBehaviorY: 'auto' })
  globalThis.WheelEvent = { DOM_DELTA_PIXEL: 0, DOM_DELTA_LINE: 1, DOM_DELTA_PAGE: 2 }
  globalThis.requestAnimationFrame = callback => { frames.set(nextFrame, callback); return nextFrame++ }
  globalThis.cancelAnimationFrame = id => frames.delete(id)
  performance.now = () => time
  t.after(() => {
    Object.assign(globalThis, saved)
    performance.now = now
  })

  return {
    /** Runs frames 16 ms apart until the animation ends, then reports their count. */
    settle(between = () => {}) {
      let count = 0
      while (frames.size > 0) {
        time += 16
        const pending = [...frames.values()]
        frames = new Map()
        for (const callback of pending) callback()
        between(++count)
        assert.ok(count < 200, 'the animation ends')
      }
      return count
    }
  }
}

// The handlers share one window, like the app's scrollers.
const windowListeners = {}
const view = {
  addEventListener: (type, handler) => { windowListeners[type] = handler },
  removeEventListener: (type) => { delete windowListeners[type] }
}

/**
 * An element whose offsets snap to whole pixels and stay within its range.
 */
function createElement({ scrollLeft = 0, scrollTop = 0, scrollWidth = 100, scrollHeight = 100, rtl = false } = {}) {
  const listeners = {}
  const element = {
    scrollLeft,
    scrollTop,
    scrollWidth,
    clientWidth: 100,
    scrollHeight,
    clientHeight: 100,
    isConnected: true,
    ownerDocument: { defaultView: view },
    addEventListener: (type, handler) => { listeners[type] = handler },
    removeEventListener () {},
    scrollBy ({ left = 0, top = 0 }) {
      const rangeX = element.scrollWidth - element.clientWidth
      element.scrollLeft = Math.round(Math.min(Math.max(element.scrollLeft + left, rtl ? -rangeX : 0), rtl ? 0 : rangeX))
      element.scrollTop = Math.round(Math.min(Math.max(element.scrollTop + top, 0), element.scrollHeight - element.clientHeight))
    }
  }

  /** Dispatches a wheel event through the element and up to the window. */
  const wheel = (deltaY, deltaX = 0) => {
    const event = {
      deltaX,
      deltaY,
      deltaMode: 0,
      cancelable: true,
      defaultPrevented: false,
      preventDefault () { this.defaultPrevented = true }
    }
    listeners.wheel(event)
    windowListeners.wheel?.(event)
    return event.defaultPrevented
  }

  return { element, wheel }
}

test('custom scroll speed moves right-to-left scrollers both ways', t => {
  const browser = mockBrowser(t, 'rtl')

  // Right-to-left elements scroll from 0 at the start to -400 at the end.
  const scroll = (scrollLeft, deltaX) => {
    const { element, wheel } = createElement({ scrollLeft, scrollWidth: 500, rtl: true })
    t.after(addScrollSpeedHandler(element, () => 200))
    const prevented = wheel(0, deltaX)
    browser.settle()
    return prevented ? element.scrollLeft : null
  }

  assert.equal(scroll(-200, 60), -80)
  assert.equal(scroll(-200, -60), -320)
  assert.equal(scroll(0, -60), -120)
  assert.equal(scroll(0, 60), null, 'the start is a boundary')
})

test('animates wheel notches but moves touchpad deltas instantly', t => {
  const browser = mockBrowser(t)
  const { element, wheel } = createElement({ scrollHeight: 1000 })
  t.after(addScrollSpeedHandler(element, () => 200))

  assert.equal(wheel(8), true)
  assert.equal(element.scrollTop, 16, 'touchpads follow the fingers')
  assert.equal(wheel(120), true)
  assert.equal(wheel(8), true, 'small deltas extend a running animation')
  assert.ok(browser.settle() > 5, 'notches animate over several frames')
  assert.equal(element.scrollTop, 272)

  // Offsets snap to whole pixels, so slow speeds keep the fractions.
  const slow = createElement({ scrollHeight: 1000 })
  t.after(addScrollSpeedHandler(slow.element, () => 25))
  for (let index = 0; index < 4; index++) slow.wheel(1)
  assert.equal(slow.element.scrollTop, 1)
})

test('keeps the remaining distance when content above shifts the offset', t => {
  const browser = mockBrowser(t)
  const { element, wheel } = createElement({ scrollHeight: 2000 })
  t.after(addScrollSpeedHandler(element, () => 200))

  wheel(120)
  wheel(120)
  // Scroll anchoring moves the offset when rows above the viewport grow.
  browser.settle(frame => { if (frame === 3) element.scrollTop += 50 })
  assert.equal(element.scrollTop, 530)
})

test('keeps notches that reach a pending boundary from bouncing the scroll', t => {
  const browser = mockBrowser(t)
  const { element, wheel } = createElement({ scrollHeight: 200 })
  t.after(addScrollSpeedHandler(element, () => 200))

  assert.equal(wheel(120), true)
  assert.equal(wheel(120), true, 'the browser must not compete with the animation toward the boundary')
  browser.settle()
  assert.equal(element.scrollTop, 100)
  assert.equal(wheel(120), false, 'a settled boundary leaves the input to parents and the browser')
})

test('stops the animation when a click or key takes over', t => {
  const browser = mockBrowser(t)
  const { element, wheel } = createElement({ scrollHeight: 2000 })
  t.after(addScrollSpeedHandler(element, () => 200))

  wheel(120)
  browser.settle(frame => {
    if (frame !== 2) return
    // A Scroll to Bottom button, for example
    windowListeners.pointerdown()
    element.scrollTop = 1000
  })
  assert.equal(element.scrollTop, 1000)

  wheel(-120)
  browser.settle(frame => { if (frame === 2) windowListeners.keydown({ key: 'Shift' }) })
  assert.equal(element.scrollTop, 760, 'modifier keys keep the animation')
})
