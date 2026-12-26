import assert from 'node:assert/strict'
import test from 'node:test'

import { loadWatch } from '../helpers/watch.mjs'

test('watch activation and disposal do not accumulate autoplay inactivity timers', async () => {
  const timers = new Map()
  let nextId = 0
  const { methods } = await loadWatch({
    document: { addEventListener() {}, removeEventListener() {} },
    setTimeout(callback, delay) {
      const id = ++nextId
      timers.set(id, { callback, delay })
      return id
    },
    clearTimeout(id) { timers.delete(id) }
  })

  for (let index = 0; index < 20; index++) {
    const watch = {
      ...methods,
      isTabPresented: true,
      defaultAutoplayInterruptionIntervalHours: 3,
      autoplayInterruptionTimeout: null,
      shortsNavigation: { resetSwipe() {}, resumeScrollTracking() {} },
      abortAutoplayCountdown() {}
    }
    watch.activateWatchRuntime()
    assert.equal(timers.size, 1)
    watch.resetAutoplayInterruptionTimeout()
    assert.equal(timers.size, 1, 'interaction replaces the pending timeout')
    watch.deactivateWatchRuntime()
    assert.equal(timers.size, 0, 'a hidden or disposed watch view must release its three-hour callback')
  }
})
