import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'

import { watchMembers } from '../helpers/watch-source.mjs'

const cleanup = watchMembers('cleanupWatchRuntime').trim().replace(/,$/, '')
const destroy = watchMembers('destroyPlayer').trim().replace(/,$/, '')

test('closing a watch tab releases its player even when saving progress finishes after unmount', async () => {
  let finishSave
  let released = false
  let clearedShorts = false
  const player = { async destroyPlayer() { released = true; return {} } }
  const methods = vm.runInNewContext(`({${cleanup},${destroy}})`, { window: { removeEventListener() {} }, removeAppExitTask() {}, tabMediaCoordinator: { releasePlaybackStart() {} }, process: { env: { IS_CAPACITOR: true } } })
  const watch = {
    ...methods,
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
