import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { computeReorderOffsets } from '../../src/renderer/helpers/reorderOffsets.js'
import * as reorder from '../../src/renderer/components/TabBar/tabReorder.js'

const component = readFileSync(new URL('../../src/renderer/components/TabBar/TabBar.vue', import.meta.url), 'utf8')
const source = component.slice(
  component.indexOf('// ===== Drag and drop state ====='),
  component.indexOf('// ===== Vertical tab bar resizing =====')
)
const scrollHandler = component.match(/function handleScroll\(\) \{[\s\S]*?\n\}/)[0]
// Runs with the harness's frames and clock.
const edgeAutoScroll = readFileSync(new URL('../../src/renderer/helpers/edgeAutoScroll.js', import.meta.url), 'utf8')
  .replaceAll(/^export /gm, '')

function createDragHarness({ vertical = false, rtl = false, count = 100, pinnedCount = 0, sourceIndex = 0, groupSize = 0 } = {}) {
  const frames = new Map()
  let frameId = 0
  const timers = new Map()
  let timerId = 0
  const calls = { orders: 0, offsets: 0, updates: 0, transforms: 0 }
  let now = 0
  // The first groupSize tabs form an expanded group, which dragged tabs can leave
  const tabs = ref(Array.from({ length: count }, (_, index) => {
    const groupId = index < groupSize ? 'group' : null
    return { id: `tab-${index}`, isPinned: index < pinnedCount, type: 'tab', groupId, tab: { groupId }, groupItemId: groupId && 'group:group' }
  }))

  class TabElement {
    constructor(index) {
      this.index = index
      this.dataset = { reorderId: `tab-${index}` }
      const writes = calls
      this.style = {
        get transform() { return this.value ?? '' },
        set transform(value) { writes.transforms++; this.value = value }
      }
    }

    closest(selector) { return selector.includes('tabBarReorderItem') ? this : null }
    getBoundingClientRect() {
      // Right-to-left tabs start at the right edge of the 1000 px list, which scrolls toward negative offsets.
      const position = rtl ? 1000 - 100.5 - this.index * 102.5 : this.index * 102.5
      return { left: vertical ? 0 : position, top: vertical ? position : 0, width: 100.5, height: 100.5 }
    }
  }
  const elements = tabs.value.map((_, index) => new TabElement(index))
  const container = {
    scrollLeft: 0,
    scrollTop: 0,
    querySelectorAll: () => elements,
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 1000, bottom: 1000, width: 1000, height: 1000 })
  }
  const api = vm.runInNewContext(`${edgeAutoScroll}\n${source}\n${scrollHandler}\n({
    handleTabContainerPointerDown, handleDragPointerMove, handleDragPointerUp,
    handleDragPointerCancel, handleScroll, cleanupDragListeners, tabOffsets,
    getSession: () => dragSession, getPendingOrder: () => pendingSettleReorder
  })`, {
    ...reorder,
    buildShiftedTabIds(...args) { calls.orders++; return reorder.buildShiftedTabIds(...args) },
    computeReorderOffsets(...args) { calls.offsets++; return computeReorderOffsets(...args) },
    computed,
    ref,
    shallowRef,
    watch,
    nextTick,
    Element: TabElement,
    HTMLElement: TabElement,
    vertical: ref(vertical),
    tabs,
    stripItems: tabs,
    selectedTabIds: ref(new Set()),
    dismissTabTooltips() {},
    dropZoneRef: { value: container },
    inlineNewTabButtonRef: { value: null },
    buildStripItems: items => items,
    clearTabSelection() {},
    setTabSelection() {},
    cancelScrollAnimation() {},
    stripTransition: { finishAll() {} },
    // The harness's tabs lay out where they are drawn.
    getLayoutRect: element => element.getBoundingClientRect(),
    performance: { now: () => now },
    getComputedStyle: () => ({ direction: rtl ? 'rtl' : 'ltr' }),
    getAnimationSpeedMultiplier: () => 1,
    store: { getters: {} },
    isElectron: false,
    document: { body: { classList: { add() {}, remove() {} } } },
    window: {
      addEventListener() {},
      removeEventListener() {},
      setTimeout(callback) { timers.set(++timerId, callback); return timerId },
      clearTimeout(id) { timers.delete(id) }
    },
    setTimeout(callback) { timers.set(++timerId, callback); return timerId },
    clearTimeout(id) { timers.delete(id) },
    requestAnimationFrame(callback) { frames.set(++frameId, callback); return frameId },
    cancelAnimationFrame(id) { frames.delete(id) }
  })
  watch(api.tabOffsets, () => calls.updates++, { flush: 'sync' })
  const event = (position, target = elements[0]) => ({
    button: 0,
    target,
    clientX: vertical ? 50 : position,
    clientY: vertical ? position : 50,
    preventDefault() {}
  })
  api.handleTabContainerPointerDown(event(50.25, elements[sourceIndex]))
  calls.orders = calls.offsets = calls.updates = calls.transforms = 0

  return {
    api,
    calls,
    frames,
    container,
    elements,
    move: position => api.handleDragPointerMove(event(position)),
    flushFrame(elapsed = 16) {
      now += elapsed
      const pending = Array.from(frames.values())
      frames.clear()
      for (const callback of pending) callback(now)
    }
  }
}

test('coalesces pointer and scroll bursts into one drag update per frame', () => {
  const harness = createDragHarness()
  for (let index = 0; index < 50; index++) {
    harness.move(60 + index)
    harness.container.scrollLeft = index / 2
    harness.api.handleScroll()
  }
  assert.equal(harness.calls.transforms, 0, 'input handlers defer visual work until the frame')
  // One frame moves the tabs, and one checks the edges for auto-scrolling.
  assert.equal(harness.frames.size, 2)
  harness.flushFrame()
  assert.equal(harness.calls.transforms, 1)
  assert.equal(harness.elements[0].style.transform, 'translate3d(83.25px, 0, 0)', 'uses the latest pointer and scroll positions')
  assert.equal(harness.calls.updates, 0, 'moving within a slot does not render the strip')
  harness.move(109)
  harness.api.handleScroll()
  harness.flushFrame()
  assert.equal(harness.calls.transforms, 1, 'unchanged input does not trigger another visual update')
})

test('reuses tab order and neighbor offsets until the dragged tab crosses a slot', () => {
  for (const groupSize of [0, 5]) {
    assertSlotWorkReused(createDragHarness({ groupSize }))
  }
})

function assertSlotWorkReused(harness) {
  harness.move(160)
  harness.flushFrame()
  const baseline = { ...harness.calls }
  for (let index = 0; index < 20; index++) {
    harness.move(161 + index)
    harness.flushFrame()
  }
  assert.equal(harness.calls.orders, baseline.orders, 'does not rebuild an unchanged order')
  assert.equal(harness.calls.offsets, baseline.offsets, 'does not recalculate unchanged neighbor offsets')
  assert.equal(harness.calls.updates, baseline.updates, 'does not render the strip for unchanged neighbor offsets')
  harness.move(260)
  harness.flushFrame()
  assert.equal(harness.calls.orders, baseline.orders + 1)
  assert.equal(harness.calls.offsets, baseline.offsets + 1)
}

test('releasing before the frame commits the latest drag position in both layouts', () => {
  for (const vertical of [false, true]) {
    const harness = createDragHarness({ vertical })
    harness.move(160)
    harness.move(365)
    harness.api.handleDragPointerUp()
    assert.equal(harness.api.getPendingOrder().indexShift, 3)
    assert.equal(harness.api.getSession(), null)
    assert.equal(harness.frames.size, 0, 'release cancels queued drag work')
    assert.equal(harness.api.tabOffsets.value['tab-0'], 307.5)
  }
})

test('cancel and listener cleanup discard queued drag work', () => {
  for (const cleanup of ['handleDragPointerCancel', 'cleanupDragListeners']) {
    const harness = createDragHarness()
    harness.move(160)
    harness.api[cleanup]()
    const updates = harness.calls.updates
    harness.flushFrame()
    assert.equal(harness.frames.size, 0)
    assert.equal(harness.calls.updates, updates)
  }
})

test('scrolls toward the end the dragged pointer is held near in both layouts and directions', () => {
  for (const { vertical = false, rtl = false } of [{}, { vertical: true }, { rtl: true }]) {
    const harness = createDragHarness({ vertical, rtl })
    const axis = vertical ? 'scrollTop' : 'scrollLeft'
    // Right-to-left strips end at the left edge and scroll toward negative offsets
    const move = position => harness.move(rtl ? 1000 - position : position)
    const assertScroll = (expected, message) => {
      const scroll = rtl ? -harness.container[axis] : harness.container[axis]
      assert.ok(Math.abs(scroll - expected) < 1e-9, `${message}: ${scroll}`)
    }

    move(500)
    harness.flushFrame()
    assertScroll(0, 'the middle of the list does not scroll')
    assert.equal(harness.frames.size, 0)

    move(976)
    harness.flushFrame(20)
    assertScroll(0.5 * 0.6 * 20, 'scrolls slower halfway into the edge')
    move(1100)
    harness.flushFrame(50)
    assertScroll(6 + 0.6 * 50, 'scrolls at full speed past the edge')
    harness.flushFrame(1000)
    assertScroll(36 + 0.6 * 100, 'limits the jump after a stalled frame')

    move(500)
    harness.flushFrame()
    assert.equal(harness.frames.size, 0, 'stops once the pointer leaves the edge')
    const position = rtl ? -harness.container[axis] : harness.container[axis]
    move(-20)
    harness.flushFrame(10)
    assertScroll(position - 0.6 * 10, 'scrolls back toward the start')

    harness.api.handleDragPointerUp()
    assert.equal(harness.frames.size, 0, 'release stops scrolling')
  }
})
