import assert from 'node:assert/strict'
import test from 'node:test'

import { mountComponent } from '../helpers/mount-component.mjs'

for (const outcome of ['disconnect', 'rejection', 'stale playback']) {
  for (const afterStop of [false, true]) {
    test(`intentional stop ignores ${outcome} ${afterStop ? 'after' : 'during'} stop completion`, async t => {
      let resolveStatus, rejectStatus, resolveStop
      let errors = 0; let stops = 0; let timers = 0
      const seeks = []; let plays = 0; const events = []
      const api = {
        status: () => new Promise((resolve, reject) => { resolveStatus = resolve; rejectStatus = reject }),
        stop: () => { stops++; return new Promise(resolve => { resolveStop = resolve }) }
      }
      const { bindings, unmount } = await mountComponent('src/renderer/components/WatchChromecast/WatchChromecast.vue', {
        props: {
          title: 'Video',
          formats: [],
          getSource: () => null,
          getPlayer: () => ({ setCurrentTime: position => seeks.push(position), play: async () => { plays++ } }),
          onCastingChange: value => events.push(value),
        },
        stand: {
          chromecast: api,
          setTimeout: () => { timers++ },
          showToast: () => { errors++ },
          useRoute: () => ({ path: '/watch/video' }),
          useStore: () => ({ getters: {} }),
        },
      })
      t.after(unmount)
      const { castId, status, poll, stopCasting } = bindings
      castId.value = 'session'
      status.value = { connected: true, currentTime: 18, paused: false }
      const pendingPoll = poll()
      const stopping = stopCasting()
      const repeatedStop = stopCasting()
      if (afterStop) { resolveStop({ connected: false, currentTime: 19, paused: false }); await stopping }
      if (outcome === 'rejection') rejectStatus(new Error('Sender closed'))
      else resolveStatus({ connected: outcome !== 'disconnect', currentTime: 1, paused: true })
      await Promise.resolve()
      assert.equal(errors, 0)
      assert.equal(stops, 1)
      assert.equal(timers, 0)
      if (!afterStop) {
        assert.equal(castId.value, 'session')
        assert.equal(status.value.currentTime, 18)
        assert.deepEqual(events, [])
        assert.deepEqual(seeks, [])
        resolveStop({ connected: false, currentTime: 19, paused: false })
      }
      await Promise.all([stopping, repeatedStop])
      await pendingPoll
      assert.equal(errors, 0)
      assert.equal(castId.value, null)
      assert.equal(status.value.currentTime, 19)
      assert.deepEqual(seeks, [19])
      assert.equal(plays, 1)
      assert.deepEqual(events, [false])
    })
  }
}
