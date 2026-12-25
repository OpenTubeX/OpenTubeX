import assert from 'node:assert/strict'
import test from 'node:test'

import {
  hasVisibleCrossTabMiniPlayer,
  isCrossTabMiniPlayerOwner,
  markCrossTabMiniPlayerInactive,
  refreshCrossTabMiniPlayer,
  releaseCrossTabMiniPlayerOwnership,
  withdrawCrossTabMiniPlayer,
} from '../../src/renderer/helpers/crossTabMiniPlayer.js'

function createCandidate () {
  const calls = []
  let canShow = true
  let dismissed = false

  return {
    calls,
    candidate: {
      canShow: () => canShow,
      hide: () => calls.push('hide'),
      isDismissed: () => dismissed,
      show: () => calls.push('show'),
    },
    setCanShow (value) {
      canShow = value
    },
    setDismissed (value) {
      dismissed = value
    },
  }
}

test('only the most recently left video tab owns the cross-tab mini player', () => {
  const first = createCandidate()
  const second = createCandidate()

  markCrossTabMiniPlayerInactive(first.candidate)
  assert.equal(hasVisibleCrossTabMiniPlayer(), true)
  assert.equal(isCrossTabMiniPlayerOwner(first.candidate), true)
  assert.deepEqual(first.calls, ['show'])

  markCrossTabMiniPlayerInactive(second.candidate)
  assert.equal(isCrossTabMiniPlayerOwner(first.candidate), false)
  assert.equal(isCrossTabMiniPlayerOwner(second.candidate), true)
  assert.deepEqual(first.calls, ['show', 'hide'])
  assert.deepEqual(second.calls, ['show'])

  second.setCanShow(false)
  refreshCrossTabMiniPlayer(second.candidate)
  assert.equal(isCrossTabMiniPlayerOwner(second.candidate), false)
  assert.deepEqual(second.calls, ['show', 'hide'])

  second.setCanShow(true)
  refreshCrossTabMiniPlayer(second.candidate)
  assert.equal(isCrossTabMiniPlayerOwner(second.candidate), true)
  assert.deepEqual(second.calls, ['show', 'hide', 'show'])

  withdrawCrossTabMiniPlayer(second.candidate)
  assert.equal(hasVisibleCrossTabMiniPlayer(), false)
  assert.equal(isCrossTabMiniPlayerOwner(second.candidate), false)

  withdrawCrossTabMiniPlayer(first.candidate)
  withdrawCrossTabMiniPlayer(second.candidate)
})

test('a hidden cross-tab mini player releases its ownership', () => {
  const player = createCandidate()

  markCrossTabMiniPlayerInactive(player.candidate)
  assert.equal(hasVisibleCrossTabMiniPlayer(), true)

  releaseCrossTabMiniPlayerOwnership(player.candidate)
  assert.equal(hasVisibleCrossTabMiniPlayer(), false)
  assert.equal(isCrossTabMiniPlayerOwner(player.candidate), false)

  withdrawCrossTabMiniPlayer(player.candidate)
})

test('a dismissed cross-tab mini player keeps its ownership without blocking the presented tab', () => {
  const player = createCandidate()

  markCrossTabMiniPlayerInactive(player.candidate)
  player.setDismissed(true)
  assert.equal(isCrossTabMiniPlayerOwner(player.candidate), true)
  assert.equal(hasVisibleCrossTabMiniPlayer(), false)

  withdrawCrossTabMiniPlayer(player.candidate)
})
