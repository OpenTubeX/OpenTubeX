import assert from 'node:assert/strict'
import test from 'node:test'

// Loaded as on an engine with relative colors, so it installs no observers.
globalThis.CSS = { supports: () => true }
const { resolveRelativeColors } = await import('../../src/renderer/helpers/relativeColorPolyfill.js')

/**
 * @param {string} color
 * @returns {number[]}
 */
function channels(color) {
  return [...color.matchAll(/-?[\d.]+/g)].map(Number)
}

/**
 * @param {string} actual
 * @param {number[]} expected
 * @param {number} tolerance
 */
function assertChannels(actual, expected, tolerance) {
  const values = channels(actual)
  assert.equal(values.length, expected.length, actual)
  values.forEach((value, index) => {
    assert.ok(Math.abs(value - expected[index]) <= tolerance, `${actual} differs from ${expected.join(' ')}`)
  })
}

// The expected values are what Chromium 158 computes for the same colors.

test('picks white or black text for a fill like the themes do', () => {
  const channel = 'calc(255 * clamp(0, (127.5 - r * 0.299 - g * 0.587 - b * 0.114) * 1000000, 1))'
  assertChannels(resolveRelativeColors(`rgb(from #f44336 ${channel} ${channel} ${channel})`), [255, 255, 255, 1], 0)
  assertChannels(resolveRelativeColors(`rgb(from #ffeb3b ${channel} ${channel} ${channel})`), [0, 0, 0, 1], 0)
})

test('resolves nested relative colors innermost first', () => {
  const accent = 'rgb(from oklch(from #f34132 max(l, 0.74 * 1) min(c, 0.2) h) clamp(0, r, 255) clamp(0, g, 255) clamp(0, b, 255))'
  assertChannels(resolveRelativeColors(accent), [255, 110.16, 91.27, 1], 0.6)
})

test('keeps hue and chroma at a fixed lightness, and sets alpha', () => {
  assertChannels(resolveRelativeColors('oklch(from #f44336 0.6 c h)'), [0.6, 0.215338, 28.8062, 1], 0.002)
  assertChannels(resolveRelativeColors('oklch(from #eeeeee l 0.08 29deg)'), [0.949113, 0.08, 29, 1], 0.002)
  assertChannels(resolveRelativeColors('rgb(from #0f0f0f r g b / 70%)'), [15, 15, 15, 0.7], 0.001)
  assertChannels(resolveRelativeColors('oklch(from oklch(0.6 0.1 0.5turn) l c h)'), [0.6, 0.1, 180, 1], 0.002)
})

test('leaves the rest of a value, such as a color-mix() around it, to the engine', () => {
  assert.equal(
    resolveRelativeColors('color-mix(in srgb, oklch(from #000 0.6 c h) 16%, #fff)'),
    'color-mix(in srgb, oklch(0.6 0 0 / 1) 16%, #fff)'
  )
})

test('gives up on a value it cannot evaluate instead of guessing', () => {
  assert.equal(resolveRelativeColors('oklch(from #f44336 sin(l) c h)'), null)
})
