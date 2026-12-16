import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { importWithStubs, sourceUrl } from '../helpers/module-stubs.mjs'

const { window } = new JSDOM('<!doctype html><body></body>')
for (const name of ['window', 'document', 'Element', 'HTMLElement', 'Node', 'getComputedStyle']) {
  globalThis[name] = name === 'window' ? window : window[name]
}
window.devicePixelRatio = 1
globalThis.DOMRect ??= class {
  constructor(x = 0, y = 0, width = 0, height = 0) {
    Object.assign(this, { x, y, width, height, left: x, top: y, right: x + width, bottom: y + height })
  }
}

let chromeBottom = 0
const [{ placePopup }] = await importWithStubs([sourceUrl('src/renderer/helpers/popupPlacement.js')], {
  [sourceUrl('src/renderer/helpers/anchoredPosition.js')]: {
    getAnchoredPosition: () => ({}),
    getTopChromeBottom: () => chromeBottom,
    supportsAnchorPositioning: false
  },
  [sourceUrl('src/renderer/helpers/viewport.js')]: {
    getViewportWidth: () => 1000,
    getViewportHeight: () => 800
  }
})

/** A 100×32 button at `top` in a 1000×800 window */
function button(top) {
  const element = document.createElement('button')
  element.getBoundingClientRect = () => new DOMRect(450, top, 100, 32)
  document.body.append(element)
  return element
}

test('popups open on the side that fits, otherwise the roomier one, below the app chrome', async () => {
  const popup = document.createElement('div')
  document.body.append(popup)
  const place = (top, height, options) => placePopup(button(top), popup, { size: { width: 200, height }, fitHeight: true, ...options })

  // The preferred side fits, though the other one has more room.
  assert.deepEqual(await place(500, 200).then(({ side, top, maxHeight }) => ({ side, top, maxHeight })), { side: 'bottom', top: 536, maxHeight: null })

  // Only the other side fits.
  assert.deepEqual(await place(700, 300).then(({ side, top }) => ({ side, top })), { side: 'top', top: 396 })

  // Neither fits: the roomier side, shrunk to its space, which ends below the chrome.
  chromeBottom = 64
  const shrunk = await place(500, 600)
  assert.deepEqual({ side: shrunk.side, top: shrunk.top, maxHeight: shrunk.maxHeight }, { side: 'top', top: 68, maxHeight: 428 })

  // Without fitting, it covers the button but stays in the viewport.
  const covering = await place(500, 600, { fitHeight: false })
  assert.equal(covering.maxHeight, null)
  assert.deepEqual(covering.limits, { minLeft: 8, maxLeft: 792, minTop: 68, maxTop: 192 })
  assert.equal(covering.top, 68)

  // A popup taller than the area below the chrome covers the chrome instead of being cut off.
  const tall = await place(500, 760, { fitHeight: false })
  assert.deepEqual({ top: tall.top, maxHeight: tall.maxHeight }, { top: 8, maxHeight: null })

  // In right-to-left layouts, `-start` lines up the right edges.
  const rtl = await place(100, 100, { placement: 'bottom-start', rtl: true })
  assert.equal(rtl.left, 350)
})
