import assert from 'node:assert/strict'
import test from 'node:test'

import { createSponsorBlockMuteController } from '../../src/renderer/helpers/player/sponsorBlockMute.js'

test('temporarily mutes while SponsorBlock sources are active', () => {
  let muted = false
  const controller = createSponsorBlockMuteController({
    getMuted: () => muted,
    setMuted: value => { muted = value }
  })

  controller.setSourceActive('segment', true)
  assert.equal(muted, true)
  assert.equal(controller.handleVolumeChange(), true)

  controller.setSourceActive('preview', true)
  controller.setSourceActive('segment', false)
  assert.equal(muted, true)

  controller.setSourceActive('preview', false)
  assert.equal(muted, false)
})

test('preserves a user mute override after the segment', () => {
  let muted = false
  const controller = createSponsorBlockMuteController({
    getMuted: () => muted,
    setMuted: value => { muted = value }
  })

  controller.setSourceActive('segment', true)
  controller.handleVolumeChange()
  muted = false
  assert.equal(controller.handleVolumeChange(), false)
  controller.setSourceSuppressed('segment', false)
  assert.equal(muted, false)

  controller.setSourceActive('segment', false)
  assert.equal(muted, false)
})

test('can reapply mute after a user override', () => {
  let muted = false
  const controller = createSponsorBlockMuteController({
    getMuted: () => muted,
    setMuted: value => { muted = value }
  })

  controller.setSourceActive('segment', true)
  controller.handleVolumeChange()
  muted = false
  controller.handleVolumeChange()

  controller.enforceMuted()
  assert.equal(muted, true)
  controller.handleVolumeChange()

  controller.setSourceActive('segment', false)
  assert.equal(muted, false)
})

test('restores a pre-existing mute after temporary segment unmute', () => {
  let muted = true
  const controller = createSponsorBlockMuteController({
    getMuted: () => muted,
    setMuted: value => { muted = value }
  })

  controller.setSourceActive('segment', true)
  controller.setSourceSuppressed('segment', true)
  assert.equal(muted, false)
  controller.handleVolumeChange()

  controller.setSourceActive('segment', false)
  assert.equal(muted, true)
})

test('tells its own mute apart from the viewer muting', () => {
  let muted = false
  const controller = createSponsorBlockMuteController({
    getMuted: () => muted,
    setMuted: value => { muted = value }
  })

  controller.setSourceActive('segment', true)
  controller.handleVolumeChange()
  assert.equal(controller.isMutedBySponsorBlock(), true)

  // The viewer changes only the volume during the segment.
  controller.handleVolumeChange()
  assert.equal(controller.isMutedBySponsorBlock(), true)

  muted = false
  controller.handleVolumeChange()
  muted = true
  controller.handleVolumeChange()
  assert.equal(controller.isMutedBySponsorBlock(), false)
})

test('does not take a later mute for its own after the viewer unmuted right away', () => {
  for (const isReported of [true, false]) {
    let muted = false
    const controller = createSponsorBlockMuteController({
      getMuted: () => muted,
      setMuted: value => { muted = value }
    })

    // The viewer unmutes before the volumechange. The player only reports that if the volume changed too.
    controller.setSourceActive('segment', true)
    muted = false
    if (isReported) assert.equal(controller.handleVolumeChange(), false)
    controller.setSourceActive('segment', true)

    muted = true
    assert.equal(controller.handleVolumeChange(), false)
    assert.equal(controller.isMutedBySponsorBlock(), false)

    controller.setSourceActive('segment', false)
    assert.equal(muted, true)
  }
})
