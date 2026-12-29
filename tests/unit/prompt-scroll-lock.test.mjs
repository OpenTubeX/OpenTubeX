import assert from 'node:assert/strict'
import test from 'node:test'

import {
  lockBodyScroll,
  unlockBodyScroll
} from '../../src/renderer/components/FtPrompt/scrollLock.js'
import { stubGlobals } from '../helpers/globals.mjs'

test('overlapping prompts restore document styles after the final unlock', t => {
  const classes = new Set()
  stubGlobals(t, {
    document: {
      documentElement: {
        classList: { add: name => classes.add(name), remove: name => classes.delete(name) },
        style: { overflow: 'auto' }
      }
    }
  })

  lockBodyScroll()
  lockBodyScroll()
  unlockBodyScroll()

  assert.equal(document.documentElement.style.overflow, 'hidden')
  assert.ok(classes.has('appScrollLocked'))

  unlockBodyScroll()

  assert.equal(document.documentElement.style.overflow, 'auto')
  assert.ok(!classes.has('appScrollLocked'))
})
