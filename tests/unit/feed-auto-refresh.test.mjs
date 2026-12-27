import assert from 'node:assert/strict'
import test from 'node:test'
import { effectScope, ref } from 'vue'

import { loadModule } from '../helpers/load-module.mjs'

const HOUR = 60 * 60_000

test('a feed refreshes soon after the computer wakes, though timers stop while it sleeps', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let now = 1_000_000
  t.mock.method(Date, 'now', () => now)
  const refreshes = []
  const { useFeedAutoRefresh } = await loadModule('src/renderer/composables/useFeedAutoRefresh.js', {
    isAppHidden: () => false,
    navigator: { onLine: true, locks: { request: (_name, callback) => callback() } },
    document: new EventTarget(),
    window: new EventTarget(),
  })
  const nextAutoRefresh = ref(null)
  const scope = effectScope()
  t.after(() => scope.stop())
  scope.run(() => useFeedAutoRefresh(ref(true), {
    lockName: 'test',
    getInterval: () => 2 * HOUR,
    nextAutoRefresh,
    loadNextAutoRefresh: () => nextAutoRefresh.value,
    setNextAutoRefresh: timestamp => { nextAutoRefresh.value = timestamp },
    refreshing: ref(false),
    refresh: async () => { refreshes.push(now) },
  })).start()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(nextAutoRefresh.value, now + 2 * HOUR)

  // Ten hours asleep, in which no timer runs
  now += 10 * HOUR
  t.mock.timers.tick(60_000)
  await new Promise(resolve => setImmediate(resolve))
  t.mock.timers.tick(0)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(refreshes, [now])
  assert.equal(nextAutoRefresh.value, now + 2 * HOUR)
})
