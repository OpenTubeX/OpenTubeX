import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModule } from '../helpers/load-module.mjs'

test('a router navigation replaced while its morph destination loads starts no morph', async () => {
  let started = 0
  const hooks = {}
  const thumbnail = { style: { viewTransitionName: 'video-morph' } }
  let finishLoad
  const transitions = await loadModule('src/renderer/helpers/viewTransitions.js', {
    HTMLElement: class {},
    document: {
      documentElement: { classList: { add() {}, remove() {}, toggle() {} } },
      startViewTransition() { started++ }
    },
    isReducedMotionEnabled: () => false,
  })
  transitions.installViewTransitions({
    beforeEach: callback => { hooks.beforeEach = callback },
    beforeResolve: callback => { hooks.beforeResolve = callback }
  }, { preloadRoute: () => new Promise(resolve => { finishLoad = resolve }) })
  transitions.requestWatchPageViewTransition(null)
  transitions.morphSourceElement = thumbnail
  hooks.beforeEach()
  const guard = hooks.beforeResolve({ fullPath: '/watch/first' })
  // Another navigation starts while the first one loads Watch's code.
  hooks.beforeEach()
  finishLoad()
  await guard
  assert.equal(started, 0)
  assert.equal(thumbnail.style.viewTransitionName, '', 'the thumbnail gives up its shared name')
})
