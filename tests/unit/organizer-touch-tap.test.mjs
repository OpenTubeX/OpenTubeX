import assert from 'node:assert/strict'
import test from 'node:test'
import { DRAG_HOLD_DELAY } from '../../src/renderer/helpers/pointerHold.js'
import { mountPhoneTabSwitcher } from '../helpers/phone-tab-switcher.mjs'

async function harness() {
  let now = 0
  const activated = []
  const touchSequence = []
  const target = { dataset: { tabId: 'tab' }, setPointerCapture() {} }
  const { bindings: context } = await mountPhoneTabSwitcher({
    window: { setTimeout: () => 1, clearTimeout() {} },
    performance: { now: () => now },
    DRAG_HOLD_DELAY,
    startPointerHold: () => ({ cancel() {} }),
    useCapacitorTabActions: () => ({
      selecting: { value: false },
      activateTab: async id => { touchSequence.push('activate'); activated.push(id) },
    }),
  }, { getters: { getTabs: [{ id: 'tab' }] } })
  const event = (overrides = {}) => ({
    pointerId: 41,
    pointerType: 'touch',
    button: 0,
    clientX: 124,
    clientY: 280,
    timeStamp: now,
    detail: 1,
    preventDefault() {},
    target: { closest: selector => selector === '.capacitorPhoneTabTarget' ? target : null },
    currentTarget: { getBoundingClientRect: () => ({ width: 200 }), setPointerCapture() {}, setAttribute() {}, removeAttribute() {}, style: { setProperty() {}, removeProperty() {} } },
    ...overrides,
  })
  return { context, activated, touchSequence, event, advance: value => { now += value } }
}

test('a short card touch cancels the native click before selecting and activates once', async () => {
  const { context, activated, touchSequence, event, advance } = await harness()
  context.startTabGesture(event(), 'tab')
  advance(85)
  context.finishTabGesture(event())
  assert.deepEqual(activated, [], 'the organizer stays mounted until touchend can cancel the native click')
  context.finishTabTouch(event({ preventDefault: () => { touchSequence.push('cancel click') } }))
  assert.deepEqual(touchSequence, ['cancel click', 'activate'], 'cancel the click before revealing the page')
  assert.deepEqual(activated, ['tab'], 'the captured Pixel press/release must not need another tap')
  await context.activateTab('tab', event())
  assert.deepEqual(activated, ['tab'], 'a WebView that also emits click must not activate twice')
  await context.activateTab('tab', event({ pointerId: -1, detail: 0 }))
  assert.deepEqual(activated, ['tab', 'tab'], 'keyboard activation remains available')
})

for (const kind of ['move', 'cancel', 'hold', 'mouse', 'release outside']) {
  test(`${kind} is not a short touch activation`, async () => {
    const { context, activated, event, advance } = await harness()
    context.startTabGesture(event(), 'tab')
    if (kind === 'move') context.moveTabGesture(event({ clientX: 150 }))
    if (kind === 'cancel') context.cancelTabGesture()
    advance(kind === 'hold' ? 450 : 70)
    context.finishTabGesture(event({
      pointerType: kind === 'mouse' ? 'mouse' : 'touch',
      clientY: kind === 'release outside' ? 400 : 280,
    }))
    context.finishTabTouch(event())
    assert.deepEqual(activated, [])
  })
}
