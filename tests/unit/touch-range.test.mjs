import assert from 'node:assert/strict'
import test from 'node:test'

import { loadModule } from '../helpers/load-module.mjs'

const { attachTouchRange } = await loadModule('src/renderer/helpers/touchRange.js', { getComputedStyle: () => ({ direction: 'ltr' }) })

function createInput() {
  const handlers = new Map()
  const input = {
    value: '50',
    min: '0',
    max: '100',
    style: {},
    addEventListener: (name, callback) => handlers.set(name, callback),
    removeEventListener: name => handlers.delete(name),
    setPointerCapture() {},
    focus() {},
    dispatchEvent() {},
    getBoundingClientRect: () => ({ left: 0, width: 100 }),
  }
  return { handlers, input, cleanup: attachTouchRange(input) }
}

for (const end of ['pointerup', 'pointercancel', 'lostpointercapture', 'scroll']) {
  test(`touch ranges accept accessibility changes after ${end}`, () => {
    const { handlers, input, cleanup } = createInput()
    const pointer = { pointerType: 'touch', isPrimary: true, pointerId: 1, clientX: 50, clientY: 0, preventDefault() {} }
    handlers.get('pointerdown')(pointer)
    if (end === 'scroll') {
      handlers.get('pointermove')({ ...pointer, clientY: 30 })
      input.value = '70'
      let prevented = false
      handlers.get('input')({ isTrusted: true, stopImmediatePropagation() { prevented = true } })
      assert.equal(prevented, true, 'native changes during scrolling remain suppressed')
    }
    handlers.get(end === 'scroll' ? 'pointerup' : end)(pointer)
    input.value = '80'
    let prevented = false
    handlers.get('input')({ isTrusted: true, stopImmediatePropagation() { prevented = true } })
    assert.equal(prevented, false)
    assert.equal(input.value, '80')
    cleanup()
  })
}

for (const [otherEvent, pointerType] of [
  ['pointerdown', 'mouse'],
  ['pointerdown', 'touch'],
  ['pointerup', 'touch'],
  ['pointercancel', 'touch'],
  ['lostpointercapture', 'touch'],
]) {
  test(`another ${pointerType} pointer's ${otherEvent} cannot interrupt a touch drag`, () => {
    const { handlers, input, cleanup } = createInput()
    const pointer = { pointerType: 'touch', isPrimary: true, pointerId: 1, clientX: 50, clientY: 0, preventDefault() {} }
    handlers.get('pointerdown')(pointer)
    handlers.get(otherEvent)({ ...pointer, pointerType, isPrimary: false, pointerId: 2 })
    input.value = '90'
    let prevented = false
    handlers.get('input')({ isTrusted: true, stopImmediatePropagation() { prevented = true } })
    assert.equal(prevented, true, 'the tracked gesture still suppresses native changes')
    assert.equal(input.value, '50')
    handlers.get('pointermove')({ ...pointer, clientX: 70 })
    assert.equal(input.value, '70', 'the original pointer can continue dragging')
    handlers.get('pointerup')({ ...pointer, clientX: 80 })
    assert.equal(input.value, '80')
    cleanup()
  })
}
