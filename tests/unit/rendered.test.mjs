import assert from 'node:assert/strict'
import test from 'node:test'

// Chromium hides background tabs with content-visibility: hidden.
globalThis.CSS = { supports: () => true }
const { isRendered } = await import('../../src/renderer/helpers/rendered.js')
const { createListWindow } = await import('../../src/renderer/helpers/windowedList.js')

// Chromium 156 (Electron 45.8.1 and later) crashes the renderer when a style
// update reaches a hidden page whose size containers need layout, so elements
// of a background tab must not ask for their styles.
function backgroundTabElement(members = {}) {
  const page = {}
  return {
    closest: selector => selector.split(', ').includes('.backgroundTab') ? page : null,
    checkVisibility() { throw new Error('checkVisibility() reached a background tab') },
    ...members,
  }
}

test('elements of a background tab are not rendered without asking for their styles', () => {
  assert.equal(isRendered(backgroundTabElement()), false)
  assert.equal(isRendered(backgroundTabElement(), { visibilityProperty: true, checkVisibilityCSS: true }), false)
})

test('windowed rows of a background tab keep their state without asking for their styles', t => {
  globalThis.getComputedStyle = () => { throw new Error('getComputedStyle() reached a background tab') }
  t.after(() => { delete globalThis.getComputedStyle })
  let intersect
  const parent = backgroundTabElement()
  const mounted = new Set()
  const windowing = createListWindow({
    IntersectionObserver: class { constructor(fn) { intersect = fn } observe() {} unobserve() {} disconnect() {} },
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
  })
  const elements = Array.from({ length: 3 }, () => backgroundTabElement({
    parentElement: parent,
    getBoundingClientRect: () => ({ height: 100 }),
  }))
  for (const element of elements) {
    mounted.add(element)
    windowing.observe(element, {
      mount() { mounted.add(element) },
      unmount() { mounted.delete(element) },
      isMounted: () => mounted.has(element),
      isProtected: () => false,
    })
  }
  // Rows of a hidden page report no box.
  intersect(elements.map(target => ({ target, isIntersecting: false, boundingClientRect: { width: 0, height: 0 } })))
  assert.equal(mounted.size, elements.length)
  windowing.disconnect()
})
