import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { withTimeoutFallback } from '../../src/sharedUtils.js'

const source = readFileSync(new URL('../../src/renderer/helpers/viewTransitions.js', import.meta.url), 'utf8')
  .replace(/^import .*\n/gm, '')
  .replace(/^export /gm, '')

test('a router navigation replaced while its morph destination loads starts no morph', async () => {
  let started = 0
  const hooks = {}
  const thumbnail = { style: { viewTransitionName: 'video-morph' } }
  let finishLoad
  const context = vm.createContext({
    HTMLElement: class {},
    document: {
      documentElement: { classList: { add() {}, remove() {}, toggle() {} } },
      startViewTransition() { started++ }
    },
    isReducedMotionEnabled: () => false,
    nextTick: () => Promise.resolve(),
    withTimeoutFallback
  })
  vm.runInContext(source, context)
  context.installViewTransitions({
    beforeEach: callback => { hooks.beforeEach = callback },
    beforeResolve: callback => { hooks.beforeResolve = callback }
  }, { preloadRoute: () => new Promise(resolve => { finishLoad = resolve }) })
  context.requestWatchPageViewTransition(null)
  context.thumbnail = thumbnail
  vm.runInContext('morphSourceElement = thumbnail', context)
  hooks.beforeEach()
  const guard = hooks.beforeResolve({ fullPath: '/watch/first' })
  // Another navigation starts while the first one loads Watch's code.
  hooks.beforeEach()
  finishLoad()
  await guard
  assert.equal(started, 0)
  assert.equal(thumbnail.style.viewTransitionName, '', 'the thumbnail gives up its shared name')
})
