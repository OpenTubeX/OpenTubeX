import assert from 'node:assert/strict'
import test from 'node:test'
import { createMemoryHistory } from 'vue-router'

import { loadModule } from '../helpers/load-module.mjs'

/** The router's scroll behavior, with globals such as `process` and `window`. */
async function loadScrollBehavior(stand) {
  const { router } = await loadModule('src/renderer/router/index.js', { createWebHashHistory: createMemoryHistory, ...stand })
  return router.options.scrollBehavior
}

test('Capacitor leaves saved scroll restoration to the tab navigation service', async () => {
  const timers = []
  const scroll = await loadScrollBehavior({
    process: { env: { IS_CAPACITOR: true, IS_NATIVE: true } },
    setTimeout: callback => timers.push(callback)
  })
  assert.equal(scroll({}, {}, null), false, 'A delayed router reset would overwrite the restored tab position')
  assert.equal(timers.length, 0)
})

test('web navigation still restores browser history scrolling', async () => {
  const scroll = await loadScrollBehavior({
    process: { env: {} }, window: { history: { state: null } }, setTimeout: callback => callback()
  })
  const position = { left: 0, top: 750 }
  assert.equal(await scroll({}, {}, position), position)
})

test('web query-state saves preserve the viewport for only one navigation', async () => {
  const timers = []
  const history = {
    state: { preserveScroll: true, current: '/history', unrelated: 'retain' },
    replaceState(state) { this.state = state }
  }
  const scroll = await loadScrollBehavior({
    process: { env: {} },
    window: { history },
    setTimeout: callback => timers.push(callback)
  })
  assert.equal(scroll({}, {}, null), false)
  assert.equal(timers.length, 0)
  assert.equal(history.state.preserveScroll, undefined)
  assert.equal(history.state.current, '/history')
  assert.equal(history.state.unrelated, 'retain')
  const nextNavigation = scroll({}, {}, null)
  assert.equal(timers.length, 1)
  timers.shift()()
  assert.equal((await nextNavigation).top, 0)
})

test('web Back navigation restores its saved position even on a preserved route', async () => {
  const history = {
    state: { preserveScroll: true },
    replaceState(state) { this.state = state }
  }
  const scroll = await loadScrollBehavior({
    process: { env: {} },
    window: { history },
    setTimeout: callback => callback()
  })
  const position = { left: 0, top: 750 }
  assert.equal(await scroll({}, {}, position), position)
  assert.equal(history.state.preserveScroll, undefined)
})
