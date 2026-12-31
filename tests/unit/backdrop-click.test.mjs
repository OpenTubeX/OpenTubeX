import assert from 'node:assert/strict'
import test from 'node:test'

import { stubGlobals } from '../helpers/globals.mjs'

test('only a click that starts and ends on the backdrop closes a dialog', async t => {
  const listeners = {}
  stubGlobals(t, { window: { addEventListener: (type, listener) => { listeners[type] = listener } } })
  const { isBackdropClick } = await import('../../src/renderer/helpers/backdropClick.js')

  const press = (from, to) => {
    listeners.pointerdown({ target: from })
    listeners.pointerup({ target: to })
    // The browser sends the click to the closest element around both ends.
    return isBackdropClick({ target: from === to ? from : 'backdrop', currentTarget: 'backdrop', detail: 1 })
  }
  assert.equal(press('backdrop', 'backdrop'), true)
  assert.equal(press('input', 'input'), false)
  assert.equal(press('input', 'backdrop'), false, 'selecting text and releasing beside the dialog')
  assert.equal(press('backdrop', 'input'), false, 'selecting text from beside the dialog')
  assert.equal(isBackdropClick({ target: 'backdrop', currentTarget: 'backdrop', detail: 0 }), true, 'a click without a pointer')
})
