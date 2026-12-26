import assert from 'node:assert/strict'
import test from 'node:test'

import { createSponsorBlockMuteController } from '../../src/renderer/helpers/player/sponsorBlockMute.js'

/** A controller over a player whose mute state is `player.muted`. */
function createPlayer(muted) {
  const player = { muted }
  const controller = createSponsorBlockMuteController({
    getMuted: () => player.muted,
    setMuted: value => { player.muted = value }
  })
  return { player, controller }
}

test('temporarily mutes while SponsorBlock sources are active', () => {
  const { player, controller } = createPlayer(false)

  controller.setSourceActive('segment', true)
  assert.equal(player.muted, true)
  assert.equal(controller.handleVolumeChange(), true)

  controller.setSourceActive('preview', true)
  controller.setSourceActive('segment', false)
  assert.equal(player.muted, true)

  controller.setSourceActive('preview', false)
  assert.equal(player.muted, false)
})

test('preserves a user mute override after the segment', () => {
  const { player, controller } = createPlayer(false)

  controller.setSourceActive('segment', true)
  controller.handleVolumeChange()
  player.muted = false
  assert.equal(controller.handleVolumeChange(), false)
  controller.setSourceSuppressed('segment', false)
  assert.equal(player.muted, false)

  controller.setSourceActive('segment', false)
  assert.equal(player.muted, false)
})

test('can reapply mute after a user override', () => {
  const { player, controller } = createPlayer(false)

  controller.setSourceActive('segment', true)
  controller.handleVolumeChange()
  player.muted = false
  controller.handleVolumeChange()

  controller.enforceMuted()
  assert.equal(player.muted, true)
  controller.handleVolumeChange()

  controller.setSourceActive('segment', false)
  assert.equal(player.muted, false)
})

test('restores a pre-existing mute after temporary segment unmute', () => {
  const { player, controller } = createPlayer(true)

  controller.setSourceActive('segment', true)
  controller.setSourceSuppressed('segment', true)
  assert.equal(player.muted, false)
  controller.handleVolumeChange()

  controller.setSourceActive('segment', false)
  assert.equal(player.muted, true)
})

test('tells its own mute apart from the viewer muting', () => {
  const { player, controller } = createPlayer(false)

  controller.setSourceActive('segment', true)
  controller.handleVolumeChange()
  assert.equal(controller.isMutedBySponsorBlock(), true)

  // The viewer changes only the volume during the segment.
  controller.handleVolumeChange()
  assert.equal(controller.isMutedBySponsorBlock(), true)

  player.muted = false
  controller.handleVolumeChange()
  player.muted = true
  controller.handleVolumeChange()
  assert.equal(controller.isMutedBySponsorBlock(), false)
})

test('does not take a later mute for its own after the viewer unmuted right away', () => {
  for (const isReported of [true, false]) {
    const { player, controller } = createPlayer(false)

    // The viewer unmutes before the volumechange. The player only reports that if the volume changed too.
    controller.setSourceActive('segment', true)
    player.muted = false
    if (isReported) assert.equal(controller.handleVolumeChange(), false)
    controller.setSourceActive('segment', true)

    player.muted = true
    assert.equal(controller.handleVolumeChange(), false)
    assert.equal(controller.isMutedBySponsorBlock(), false)

    controller.setSourceActive('segment', false)
    assert.equal(player.muted, true)
  }
})
