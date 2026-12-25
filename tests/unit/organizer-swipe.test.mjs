import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

const source = readFileSync(new URL('../../src/renderer/helpers/organizerSwipe.js', import.meta.url), 'utf8')
  .replace(/^import .*\n/gm, '').replaceAll('export function', 'function')
const regionSource = readFileSync(new URL('../../src/renderer/helpers/capacitorTabPreviewRegion.js', import.meta.url), 'utf8')
  .replaceAll('export function', 'function')
const context = vm.createContext({})
vm.runInContext(source, context)

test('organizer release accepts deliberate pulls and flicks but rejects jitter and short slow pulls', () => {
  assert.equal(context.shouldOpenSwipedOrganizer(120, 800, 1000), true)
  assert.equal(context.shouldOpenSwipedOrganizer(50, 800, 80), true)
  assert.equal(context.shouldOpenSwipedOrganizer(20, 800, 10), false)
  assert.equal(context.shouldOpenSwipedOrganizer(50, 800, 500), false)
  assert.equal(context.shouldOpenSwipedOrganizer(0, 800, 500), false)
})

test('page animation follows the pull and cleans up', async () => {
  const animations = []
  const classes = new Set()
  const styleOf = () => {
    const properties = new Map()
    return { properties, setProperty: (name, value) => properties.set(name, value), removeProperty: name => properties.delete(name) }
  }
  const field = { style: styleOf() }
  const animate = (frames, options) => {
    const animation = { frames, options, pause() {}, cancel() { this.cancelled = true }, finished: Promise.resolve() }
    animations.push(animation)
    return animation
  }
  let pageGestureHolds = 0
  const ctx = vm.createContext({
    holdPageGesture: () => {
      pageGestureHolds++
      return () => { pageGestureHolds-- }
    },
    document: { documentElement: { dataset: { reducedMotion: 'off' } }, querySelector: () => null },
    window: { innerWidth: 375.5, innerHeight: 800 },
    matchMedia: () => ({ matches: false }),
    getComputedStyle: () => ({ borderTopLeftRadius: '6px' }),
    applyAnimationSpeed: animation => animation,
    getWindowFieldPlacement: () => ({ size: '375.5px 800px', position: '0px -80.5px' }),
    getFixedBackgroundContainment: () => [{ element: field, name: '--fixed-background-inset', value: '-80.5px 0px 0px 0px' }],
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
  })
  vm.runInContext(regionSource + source, ctx)
  const page = {
    animate,
    classList: { add: name => classes.add(name), remove: name => classes.delete(name) },
    style: styleOf(),
    getBoundingClientRect: () => ({ left: 0, top: 80.5, width: 375.5, height: 700.25 })
  }
  const previewClasses = new Set()
  const preview = {
    classList: { add: name => previewClasses.add(name), remove: name => previewClasses.delete(name) },
    getBoundingClientRect: () => ({ left: 16.25, top: 180.75, width: 160.5, height: 90.28125 })
  }
  const transition = ctx.createOrganizerSwipeAnimation(page, preview, { animate })
  assert.equal(pageGestureHolds, 1, 'the moving page keeps its rows')
  transition.update(0.4)
  assert.ok(animations.every(animation => animation.currentTime === 400))
  await transition.finish(true)
  transition.dispose()
  assert.equal(classes.size, 0)
  assert.equal(field.style.properties.size + page.style.properties.size, 0, 'the page and its card fields lose the morph styles')
  assert.equal(previewClasses.size, 0, 'the cached image returns after settling or cancellation')
  assert.ok(animations.every(animation => animation.cancelled))
  assert.equal(pageGestureHolds, 0, 'rows catch up once the page is in place')
  const currentTimesBefore = animations.map(animation => animation.currentTime)
  transition.update(0.1)
  assert.deepEqual(animations.map(animation => animation.currentTime), currentTimesBefore, 'cleanup cannot be undone by an asynchronous continuation')
})
