import assert from 'node:assert/strict'
import test from 'node:test'

import { loadModule } from '../helpers/load-module.mjs'

test('a superseded scroll-clamp watcher cannot install a stale observer', async () => {
  let watcher
  const updates = []
  const observers = []
  class ResizeObserver {
    constructor() { observers.push(this) }
    observe() {}
    disconnect() {}
  }
  const { useScrollClamp } = await loadModule('src/renderer/composables/useScrollClamp.js', {
    watch: (_source, callback) => { watcher = callback },
    nextTick: () => new Promise(resolve => updates.push(resolve)),
    onScopeDispose() {},
    ResizeObserver,
  })
  useScrollClamp({}, {})

  let cleanup
  const stale = watcher([{}, {}], null, callback => { cleanup = callback })
  cleanup()
  const current = watcher([{}, {}], null, () => {})
  updates.shift()()
  await stale
  assert.equal(observers.length, 0)
  updates.shift()()
  await current
  assert.equal(observers.length, 1)
})
