import assert from 'node:assert/strict'
import test from 'node:test'

import { loadWatch } from '../helpers/watch.mjs'

test('closing a watch tab releases its player even when saving progress finishes after unmount', async () => {
  let finishSave
  let released = false
  let clearedShorts = false
  const player = { async destroyPlayer() { released = true; return {} } }
  const { methods: { cleanupWatchRuntime, destroyPlayer } } = await loadWatch({ window: { removeEventListener() {} }, removeAppExitTask() {}, tabMediaCoordinator: { releasePlaybackStart() {} }, process: { env: { IS_CAPACITOR: true } } })
  const watch = {
    cleanupWatchRuntime,
    destroyPlayer,
    $store: { commit() {} },
    $refs: { player },
    tabId: 'closing-tab',
    handleRouteChange: () => new Promise(resolve => { finishSave = resolve }),
    deactivateWatchRuntime() {},
    cancelPlaybackNetworkWait() {},
    shortsPreloadGeneration: 0,
    shortsPlaybackCache: {
      retain(keys, ids) {
        clearedShorts = keys.length === 0 && ids.length === 0
      }
    },
  }
  const pending = watch.cleanupWatchRuntime()
  watch.$refs = {}
  finishSave()
  await pending
  assert.equal(released, true, 'playback must stop after its tab is removed')
  assert.equal(clearedShorts, true, 'nearby Shorts are released with the tab')
})
