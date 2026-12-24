import assert from 'node:assert/strict'
import test from 'node:test'
import { createListWindow, holdWindowedLists } from '../../src/renderer/helpers/windowedList.js'

/** A rendered row with the given members, outside any hidden page. */
function row(members) {
  return { checkVisibility: () => true, closest: () => null, ...members }
}

function fixture() {
  let intersect, resize, nextFrame
  let mounted = true
  let protectedState = false
  let reads = 0
  const element = row({ getBoundingClientRect() { reads++; return { height: 123.5 } } })
  const windowing = createListWindow({
    IntersectionObserver: class { constructor(fn) { intersect = fn } observe() {} unobserve() {} disconnect() {} },
    ResizeObserver: class { constructor(fn) { resize = fn } observe() {} unobserve() {} disconnect() {} },
    requestAnimationFrame(fn) { nextFrame = fn; return 1 },
    cancelAnimationFrame() { nextFrame = null },
  })
  windowing.observe(element, {
    mount() { mounted = true },
    unmount() { mounted = false },
    isMounted: () => mounted,
    isProtected: () => protectedState,
  })
  return {
    windowing,
    mounted: () => mounted,
    reads: () => reads,
    protect() { protectedState = true },
    far() { intersect([{ target: element, isIntersecting: false }]) },
    resize(width, height) { resize([{ target: element, contentRect: { width, height } }]) },
    frame() { const fn = nextFrame; nextFrame = null; fn?.() },
  }
}

test('eviction before the first resize measurement preserves height for a later width change', () => {
  const f = fixture()
  f.far(); f.frame()
  assert.equal(f.mounted(), false)
  f.resize(300, 0)
  f.resize(200, 0)
  f.frame()
  assert.equal(f.mounted(), true)
  f.windowing.disconnect()
})

test('remeasures distant cards in bounded batches after their width changes', () => {
  let intersect, resize
  let nextFrameId = 0
  const frames = new Map()
  const mounted = new Set()
  let mounts = 0
  const windowing = createListWindow({
    IntersectionObserver: class { constructor(fn) { intersect = fn } observe() {} unobserve() {} disconnect() {} },
    ResizeObserver: class { constructor(fn) { resize = fn } observe() {} unobserve() {} disconnect() {} },
    requestAnimationFrame(fn) { frames.set(++nextFrameId, fn); return nextFrameId },
    cancelAnimationFrame(id) { frames.delete(id) },
  })
  const elements = Array.from({ length: 100 }, () => row({ getBoundingClientRect: () => ({ height: 123.5 }) }))
  for (const element of elements) {
    mounted.add(element)
    windowing.observe(element, {
      mount() { mounts++; mounted.add(element) },
      unmount() { mounted.delete(element) },
      isMounted: () => mounted.has(element),
      isProtected: () => false,
    })
  }
  const runFrame = () => {
    const callbacks = [...frames.values()]
    frames.clear()
    for (const callback of callbacks) callback()
  }
  const entries = width => elements.map(target => ({ target, contentRect: { width, height: 123.5 } }))
  resize(entries(300))
  intersect(elements.map(target => ({ target, isIntersecting: false })))
  runFrame()
  assert.equal(mounted.size, 0)

  resize(entries(200))
  assert.equal(mounts, 0, 'resizing must not remount the entire feed synchronously')
  const nearbyElement = elements.at(-1)
  intersect([{ target: nearbyElement, isIntersecting: true }])
  assert.equal(mounts, 1, 'a card entering view should mount immediately')
  for (let index = 0; index < 60 && frames.size > 0; index++) {
    const before = mounts
    runFrame()
    assert.ok(mounts - before <= 2, 'each frame should remeasure only a few distant cards')
  }
  assert.equal(mounts, elements.length)
  assert.deepEqual([...mounted], [nearbyElement])
  windowing.disconnect()
})

test('remeasures restyled shells in bounded batches and leaves hidden rows waiting', () => {
  let intersect, resize
  const frames = []
  const windowing = createListWindow({
    IntersectionObserver: class { constructor(fn) { intersect = fn } observe() {} unobserve() {} disconnect() {} },
    ResizeObserver: class { constructor(fn) { resize = fn } observe() {} unobserve() {} disconnect() {} },
    requestAnimationFrame(fn) { frames.push(fn); return frames.length },
    cancelAnimationFrame() {},
  })
  const runFrame = () => { for (const callback of frames.splice(0)) callback() }

  let rowHeight = 100
  let mounts = 0
  const mounted = new Map()
  const shellHeights = new Map()
  const handles = []
  // A long playlist, such as the watch-page panel with hundreds of rows.
  const elements = Array.from({ length: 300 }, () => {
    const element = row({ getBoundingClientRect: () => ({ height: rowHeight }) })
    mounted.set(element, true)
    handles.push(windowing.observe(element, {
      mount() { mounts++; mounted.set(element, true) },
      unmount(height) { mounted.set(element, false); shellHeights.set(element, height) },
      isMounted: () => mounted.get(element),
      isProtected: () => false,
    }))
    return element
  })
  resize(elements.map(target => ({ target, contentRect: { width: 300, height: rowHeight } })))
  intersect(elements.map(target => ({ target, isIntersecting: false })))
  runFrame()
  assert.equal([...mounted.values()].filter(Boolean).length, 0)

  // A setting such as two-line titles restyles every row without a resize.
  // The last row is hidden, as in a collapsed playlist.
  rowHeight = 60
  const hidden = elements.at(-1)
  resize([{ target: hidden, contentRect: { width: 0, height: 0 } }])
  for (const handle of handles) handle.remeasure()
  assert.equal(mounts, 0, 'restyling must not remount the whole list synchronously')
  let frameCount = 0
  while (frames.length > 0 && frameCount < 1000) {
    const before = mounts
    runFrame()
    frameCount++
    assert.ok(mounts - before <= 2, 'each frame should remeasure only a few distant rows')
  }
  assert.equal(mounts, elements.length - 1, 'the hidden row waits until it can be measured')
  assert.equal(mounted.get(hidden), false)
  assert.ok(elements.slice(0, -1).every(element => shellHeights.get(element) === 60 && !mounted.get(element)))

  resize([{ target: hidden, contentRect: { width: 300, height: 60 } }])
  while (frames.length > 0) runFrame()
  assert.equal(shellHeights.get(hidden), 60)
  windowing.disconnect()
})

test('remeasures every cell of a grid row in the same frame', () => {
  let intersect, resize
  const frames = []
  const windowing = createListWindow({
    IntersectionObserver: class { constructor(fn) { intersect = fn } observe() {} unobserve() {} disconnect() {} },
    ResizeObserver: class { constructor(fn) { resize = fn } observe() {} unobserve() {} disconnect() {} },
    requestAnimationFrame(fn) { frames.push(fn); return frames.length },
    cancelAnimationFrame() {},
  })
  const runFrame = () => { for (const callback of frames.splice(0)) callback() }

  const columns = 4
  let cardHeight = 100
  const mounted = new Map()
  const shellHeights = new Map()
  const handles = []
  const elements = Array.from({ length: 40 }, (_, index) => {
    const gridRow = Math.floor(index / columns)
    const rowElements = () => elements.slice(gridRow * columns, (gridRow + 1) * columns)
    // A grid cell is as tall as the tallest cell or shell in its row.
    const element = row({
      offsetTop: gridRow * 1000,
      getBoundingClientRect: () => ({
        height: Math.max(...rowElements().map(cell => mounted.get(cell) ? cardHeight : shellHeights.get(cell) ?? cardHeight))
      })
    })
    mounted.set(element, true)
    handles.push(windowing.observe(element, {
      mount() { mounted.set(element, true) },
      unmount(height) { mounted.set(element, false); shellHeights.set(element, height) },
      isMounted: () => mounted.get(element),
      isProtected: () => false,
    }))
    return element
  })
  resize(elements.map(target => ({ target, contentRect: { width: 300, height: cardHeight } })))
  intersect(elements.map(target => ({ target, isIntersecting: false })))
  runFrame()

  // A smaller font size shrinks every card without resizing the grid.
  cardHeight = 70
  for (const handle of handles) handle.remeasure()
  for (let frameCount = 0; frames.length > 0 && frameCount < 1000; frameCount++) runFrame()
  assert.ok(elements.every(element => shellHeights.get(element) === 70 && !mounted.get(element)))
  windowing.disconnect()
})

test('keeps remeasuring shells when the list hides during a remeasure', () => {
  let intersect, resize
  const frames = []
  const windowing = createListWindow({
    IntersectionObserver: class { constructor(fn) { intersect = fn } observe() {} unobserve() {} disconnect() {} },
    ResizeObserver: class { constructor(fn) { resize = fn } observe() {} unobserve() {} disconnect() {} },
    requestAnimationFrame(fn) { frames.push(fn); return frames.length },
    cancelAnimationFrame() {},
  })
  const runFrame = () => { for (const callback of frames.splice(0)) callback() }
  const runFrames = () => { while (frames.length) runFrame() }

  let rowHeight = 100
  let hidden = false
  const mounted = new Map()
  const shellHeights = new Map()
  const elements = Array.from({ length: 6 }, () => {
    const element = row({ getBoundingClientRect: () => ({ height: hidden ? 0 : rowHeight }) })
    mounted.set(element, true)
    windowing.observe(element, {
      mount() { mounted.set(element, true) },
      unmount(height) { mounted.set(element, false); shellHeights.set(element, height) },
      isMounted: () => mounted.get(element),
      isProtected: () => false,
    })
    return element
  })
  // Hidden rows, such as a playlist behind v-show, report an empty box.
  const resizeAll = width => resize(elements.map(target => ({
    target, contentRect: hidden ? { width: 0, height: 0 } : { width, height: rowHeight },
  })))
  resizeAll(300)
  intersect(elements.map(target => ({ target, isIntersecting: false })))
  runFrames()
  assert.deepEqual([...shellHeights.values()], [100, 100, 100, 100, 100, 100])

  // A restyle queues every shell. The first batch remounts two of them, but
  // the list hides before they are laid out and before the other batches run.
  rowHeight = 60
  resizeAll(200)
  runFrame()
  hidden = true
  resizeAll(200)
  runFrames()

  // Showing the list at the same width must still rebuild the stale shells.
  hidden = false
  resizeAll(200)
  runFrames()
  assert.deepEqual([...shellHeights.values()], [60, 60, 60, 60, 60, 60])
  windowing.disconnect()
})

test('disconnect cancels protected retries and future frame work', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const f = fixture()
  f.protect(); f.far(); f.frame()
  f.windowing.disconnect()
  const reads = f.reads()
  t.mock.timers.tick(30_000)
  f.frame()
  assert.equal(f.reads(), reads)
})

test('protected offscreen cards do not repeatedly read layout', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const f = fixture()
  f.protect(); f.far(); f.frame()
  const reads = f.reads()
  for (let n = 0; n < 10; n++) { t.mock.timers.tick(1000); f.frame() }
  assert.equal(f.reads(), reads)
  f.windowing.disconnect()
})

function fakeViewport() {
  const listeners = new Set()
  return {
    innerWidth: 400,
    addEventListener(_type, listener) { listeners.add(listener) },
    removeEventListener(_type, listener) { listeners.delete(listener) },
    resize() { for (const listener of listeners) listener() },
    listeners,
  }
}

test('extends the overscan into nested scrollers only for nested windows', () => {
  const options = []
  const create = nested => createListWindow({
    IntersectionObserver: class { constructor(_fn, opts) { options.push(opts) } observe() {} unobserve() {} disconnect() {} },
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
  }, { nested, viewport: fakeViewport() })
  create(false).disconnect()
  create(true).disconnect()
  assert.equal(options[0].scrollMargin, undefined)
  assert.equal(options[1].scrollMargin, options[1].rootMargin)
})

test('remeasures nested shells only when a height-only resize restyles mounted rows', () => {
  let intersect, resize
  const frames = []
  const viewport = fakeViewport()
  const windowing = createListWindow({
    IntersectionObserver: class { constructor(fn) { intersect = fn } observe() {} unobserve() {} disconnect() {} },
    ResizeObserver: class { constructor(fn) { resize = fn } observe() {} unobserve() {} disconnect() {} },
    requestAnimationFrame(fn) { frames.push(fn); return frames.length },
    cancelAnimationFrame() {},
  }, { nested: true, viewport })
  const runFrames = () => { while (frames.length) frames.shift()() }

  let rowHeight = 100
  const mounted = new Map()
  const refreshes = []
  const add = name => {
    const element = row({ getBoundingClientRect: () => ({ height: rowHeight }) })
    mounted.set(element, true)
    windowing.observe(element, {
      mount() { if (!mounted.get(element)) refreshes.push(name); mounted.set(element, true) },
      unmount() { mounted.set(element, false) },
      isMounted: () => mounted.get(element),
      isProtected: () => false,
    })
    resize([{ target: element, contentRect: { width: 300, height: rowHeight } }])
    return element
  }
  const near = add('near')
  const shell = add('shell')
  intersect([{ target: near, isIntersecting: true }, { target: shell, isIntersecting: false }])
  runFrames()
  assert.equal(mounted.get(shell), false)

  // The keyboard shrinks the viewport, but rows keep their height.
  viewport.resize()
  runFrames()
  assert.deepEqual(refreshes, [])

  // A height-only breakpoint shrinks every row; the stale shell is rebuilt.
  rowHeight = 60
  viewport.resize()
  runFrames()
  assert.deepEqual(refreshes, ['shell'])

  windowing.disconnect()
  assert.equal(viewport.listeners.size, 0)
})

test('suspended rows hold their content and catch up with fresh observations once resumed', () => {
  let intersect, resize
  const frames = []
  const observed = { intersection: [], resize: [] }
  const windowing = createListWindow({
    IntersectionObserver: class { constructor(fn) { intersect = fn } observe(element) { observed.intersection.push(element) } unobserve() {} disconnect() {} },
    ResizeObserver: class { constructor(fn) { resize = fn } observe(element) { observed.resize.push(element) } unobserve() {} disconnect() {} },
    requestAnimationFrame(fn) { frames.push(fn); return frames.length },
    cancelAnimationFrame() {},
  })
  const runFrames = () => { while (frames.length > 0) for (const callback of frames.splice(0)) callback() }
  let mounts = 0
  let unmounts = 0
  const mounted = new Map()
  const rows = Array.from({ length: 4 }, () => {
    const element = row({ getBoundingClientRect: () => ({ height: 100 }) })
    mounted.set(element, true)
    const handle = windowing.observe(element, {
      mount() { if (!mounted.get(element)) mounts++; mounted.set(element, true) },
      unmount() { unmounts++; mounted.set(element, false) },
      isMounted: () => mounted.get(element),
      isProtected: () => false,
    })
    return { element, handle }
  })
  const [top, , , visible] = rows.map(row => row.element)
  const entries = (width, targets = rows.map(row => row.element)) => targets.map(target => ({ target, contentRect: { width, height: 100 } }))
  // The page is scrolled down: only the last row is near.
  resize(entries(300))
  intersect(rows.map(({ element }) => ({ target: element, isIntersecting: element === visible })))
  runFrames()
  assert.deepEqual(rows.map(({ element }) => mounted.get(element)), [false, false, false, true])
  mounts = 0
  unmounts = 0

  // Behind Watch, the window scrolls to the top and the page gets wider.
  for (const { handle } of rows) handle.suspend()
  intersect(rows.map(({ element }) => ({ target: element, isIntersecting: element === top })))
  resize(entries(400))
  for (const { handle } of rows) handle.refresh()
  runFrames()
  assert.deepEqual({ mounts, unmounts }, { mounts: 0, unmounts: 0 })

  // Back restores the width and the scroll position before the rows resume,
  // and observing them anew reports both.
  observed.intersection.length = 0
  observed.resize.length = 0
  for (const { handle } of rows) handle.resume()
  assert.equal(observed.intersection.length, rows.length)
  assert.equal(observed.resize.length, rows.length)
  resize(entries(300))
  intersect(rows.map(({ element }) => ({ target: element, isIntersecting: element === visible })))
  runFrames()
  // Only the distant rows refreshed while suspended mount to measure again.
  assert.equal(mounted.get(visible), true)
  assert.equal(unmounts, mounts)
  assert.equal(mounts, rows.length - 1)

  // Without changes while suspended, resuming does no work.
  mounts = 0
  unmounts = 0
  for (const { handle } of rows) handle.suspend()
  for (const { handle } of rows) handle.resume()
  resize(entries(300))
  intersect(rows.map(({ element }) => ({ target: element, isIntersecting: element === visible })))
  runFrames()
  assert.deepEqual({ mounts, unmounts }, { mounts: 0, unmounts: 0 })

  // A width that changed while suspended remeasures the distant shells.
  for (const { handle } of rows) handle.suspend()
  resize(entries(400))
  for (const { handle } of rows) handle.resume()
  resize(entries(250))
  intersect(rows.map(({ element }) => ({ target: element, isIntersecting: element === visible })))
  runFrames()
  assert.equal(mounts, rows.length - 1)
  assert.equal(mounted.get(visible), true)
  windowing.disconnect()
})

test('held rows stay as they are while the page moves and catch up with fresh observations once released', () => {
  let intersect, resize
  const frames = []
  const observed = []
  const windowing = createListWindow({
    IntersectionObserver: class { constructor(fn) { intersect = fn } observe(element) { observed.push(element) } unobserve() {} disconnect() {} },
    ResizeObserver: class { constructor(fn) { resize = fn } observe() {} unobserve() {} disconnect() {} },
    requestAnimationFrame(fn) { frames.push(fn); return frames.length },
    cancelAnimationFrame() {},
  })
  const runFrames = () => { while (frames.length > 0) for (const callback of frames.splice(0)) callback() }
  let mounts = 0
  let unmounts = 0
  const mounted = new Map()
  const [near, far, released] = Array.from({ length: 3 }, () => {
    const element = row({ getBoundingClientRect: () => ({ height: 100 }) })
    mounted.set(element, true)
    windowing.observe(element, {
      mount() { if (!mounted.get(element)) mounts++; mounted.set(element, true) },
      unmount() { unmounts++; mounted.set(element, false) },
      isMounted: () => mounted.get(element),
      isProtected: () => false,
    })
    return element
  })
  intersect([{ target: far, isIntersecting: false }])
  runFrames()
  assert.equal(mounted.get(far), false)
  mounts = 0
  unmounts = 0

  // A row released just before the hold must not evict during it either.
  intersect([{ target: released, isIntersecting: false }])
  const release = holdWindowedLists()
  // The shrinking page takes the near row out of the viewport and brings the
  // far one in.
  intersect([{ target: near, isIntersecting: false }, { target: far, isIntersecting: true }])
  runFrames()
  assert.deepEqual({ mounts, unmounts }, { mounts: 0, unmounts: 0 })

  // The page is back in place: only the rows that changed meanwhile are
  // observed anew, and they report where the page left them.
  observed.length = 0
  release()
  release()
  assert.deepEqual(new Set(observed), new Set([near, far, released]))
  intersect([{ target: near, isIntersecting: true }, { target: far, isIntersecting: false }, { target: released, isIntersecting: true }])
  runFrames()
  assert.deepEqual({ mounts, unmounts }, { mounts: 0, unmounts: 0 })
  assert.deepEqual([near, far, released].map(element => mounted.get(element)), [true, false, true])

  // Rows that left the viewport for real evict once released.
  const releaseAgain = holdWindowedLists()
  intersect([{ target: near, isIntersecting: false }])
  releaseAgain()
  intersect([{ target: near, isIntersecting: false }])
  runFrames()
  assert.equal(mounted.get(near), false)

  // A width change queued just before a hold remounts its distant shells only
  // once the page is in place.
  resize([near, far, released].map(target => ({ target, contentRect: { width: 300, height: 100 } })))
  resize([near, far, released].map(target => ({ target, contentRect: { width: 200, height: 100 } })))
  const releaseRemeasure = holdWindowedLists()
  runFrames()
  assert.deepEqual({ mounts, unmounts }, { mounts: 0, unmounts: 1 })
  releaseRemeasure()
  runFrames()
  assert.ok(mounts > 0)
  windowing.disconnect()
})

test('caches hidden parent visibility across siblings in a release or intersection batch', () => {
  let intersect
  let parentChecks = 0
  let childChecks = 0
  const frames = []
  const parent = {
    closest: () => null,
    checkVisibility() {
      parentChecks++
      return false
    }
  }
  const elements = Array.from({ length: 10 }, () => ({
    parentElement: parent,
    checkVisibility() {
      childChecks++
      return false
    },
    getBoundingClientRect: () => ({ height: 100 }),
  }))
  const windowing = createListWindow({
    IntersectionObserver: class { constructor(fn) { intersect = fn } observe() {} unobserve() {} disconnect() {} },
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    requestAnimationFrame(fn) { frames.push(fn); return frames.length },
    cancelAnimationFrame() {},
  })
  for (const element of elements) {
    windowing.observe(element, {
      mount() {},
      unmount() {},
      isMounted: () => true,
      isProtected: () => false,
    })
  }
  intersect(elements.map(target => ({ target, isIntersecting: false })))
  assert.equal(parentChecks, 1)
  assert.equal(childChecks, 0)
  windowing.disconnect()
})
