import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import { cacheStartupAppearance, revealStartupSplash, whenStartupSplashHidden } from '../../src/renderer/helpers/startupSplash.js'
import { setUpApp } from '../helpers/app.mjs'

const bootScript = await readFile(new URL('../../src/renderer/startup/boot.js', import.meta.url), 'utf8')

/** Runs the script that styles the page before the renderer loads. */
function boot({ window = {}, getItem = () => null }) {
  const properties = new Map()
  const attributes = new Set()
  const page = { properties, attributes, removed: false, inert: true, paint: null, parsed() {} }
  vm.runInNewContext(bootScript, {
    window,
    localStorage: { getItem },
    document: {
      documentElement: { style: { setProperty: (name, value) => properties.set(name, value) }, setAttribute: name => attributes.add(name) },
      timeline: { currentTime: 0 },
      addEventListener(type, listener) { if (type === 'readystatechange') page.parsed = listener },
      getElementById: id => id === 'startup-splash'
        ? { remove() { page.removed = true }, getAnimations: () => [] }
        : { removeAttribute(name) { if (name === 'inert') page.inert = false } },
    },
    requestAnimationFrame(callback) { page.paint = callback },
  })
  return page
}

test('the initial splash uses native appearance without the renderer', async () => {
  let presented = false
  const { properties, paint } = boot({
    window: {
      ftElectron: {
        startupAppearance: { background: '#1e1e2e', dark: true },
        startupSplashReady: () => { presented = true }
      }
    },
  })
  assert.equal(properties.get('--startup-background'), '#1e1e2e')
  assert.equal(properties.get('--startup-foreground'), '#eeeeee')
  assert.equal(presented, false)
  paint()
  assert.equal(presented, true)
})

for (const hideSplash of [true, false]) {
  test(`early startup honors hideSplash=${hideSplash} before loading the renderer`, async () => {
    let presented = false
    const page = boot({
      window: { ftElectron: { startupAppearance: { hideSplash }, startupSplashReady: () => { presented = true } } },
    })
    page.paint()
    // The script runs in <head>, before the splash has been parsed.
    assert.equal(page.attributes.has('data-hide-startup-splash'), hideSplash === true)
    page.parsed()
    assert.equal(page.removed, hideSplash === true)
    assert.equal(page.inert, hideSplash !== true)
    assert.equal(presented, true, 'the native window still becomes visible')
  })
}

test('mobile startup uses cached appearance and can hide the splash before loading Vue', () => {
  for (const hideSplash of [false, true]) {
    const page = boot({
      window: { matchMedia: () => ({ matches: false }) },
      getItem(key) {
        assert.equal(key, 'opentubex-startup-appearance')
        return JSON.stringify({
          light: { background: '#f1f1f1', dark: false },
          dark: { background: '#0f0f0f', dark: true },
          hideSplash
        })
      },
    })
    page.parsed()
    assert.equal(page.properties.get('--startup-background'), '#f1f1f1')
    assert.equal(page.properties.get('--startup-foreground'), '#212121')
    assert.equal(page.removed, hideSplash)
    assert.equal(page.inert, !hideSplash)
  }
})

test('mobile startup survives unavailable or corrupt appearance storage', () => {
  for (const getItem of [() => null, () => '{', () => { throw new Error('storage disabled') }]) {
    assert.ok(boot({ getItem }).paint)
  }
})

test('mobile appearance cache preserves colors and the visibility preference', () => {
  const palette = { background: '#112233', dark: true }
  const appearance = { light: palette, dark: palette, hideSplash: true }
  let saved
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  try {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        setItem(key, value) {
          assert.equal(key, 'opentubex-startup-appearance')
          saved = JSON.parse(value)
        }
      }
    })
    cacheStartupAppearance(appearance)
    assert.deepEqual(saved, appearance)
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('unavailable') } })
    assert.doesNotThrow(() => cacheStartupAppearance(appearance))
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else delete globalThis.localStorage
  }
})

test('Capacitor waits for data, tab presentation, and route content before revealing', async () => {
  let callback
  let reveals = 0
  let releaseRoute
  const routeReady = new Promise(resolve => { releaseRoute = resolve })
  const dataReady = { value: false }
  await setUpApp({
    process: { env: { IS_CAPACITOR: true } },
    dataReady,
    useRouter: () => ({ resolve: fullPath => fullPath }),
    isStartupRevealPending: () => true,
    watch: (source, handler) => { if (source[0] === dataReady) callback = handler },
    preloadResolvedRoute: () => routeReady,
    revealStartupSplash: () => { reveals++ },
  })
  await callback([false, 'tab', 'loaded', '/history'], null, () => {})
  await callback([true, null, 'loading', '/history'], null, () => {})
  assert.equal(reveals, 0)
  const pending = callback([true, 'tab', 'loaded', '/history'], null, () => {})
  assert.equal(reveals, 0, 'the route chunk must finish first')
  releaseRoute()
  await pending
  assert.equal(reveals, 1)
})

test('deferred startup work waits for the data when the splash is hidden', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const events = new EventTarget()
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      documentElement: { hasAttribute: name => name === 'data-hide-startup-splash' },
      getElementById: () => null,
      addEventListener: events.addEventListener.bind(events),
      dispatchEvent: events.dispatchEvent.bind(events)
    }
  })
  try {
    // Launcher shortcuts set before the locale loaded showed its message keys.
    let runs = 0
    whenStartupSplashHidden(() => { runs++ })
    assert.equal(runs, 0)
    revealStartupSplash()
    assert.equal(runs, 1)
    whenStartupSplashHidden(() => { runs++ })
    assert.equal(runs, 2)
  } finally {
    if (original) Object.defineProperty(globalThis, 'document', original)
    else delete globalThis.document
  }
})
