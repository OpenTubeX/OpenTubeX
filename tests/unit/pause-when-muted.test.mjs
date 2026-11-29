import assert from 'node:assert/strict'
import test from 'node:test'

import { createPauseWhenMutedController } from '../../src/renderer/helpers/player/pauseWhenMuted.js'

function createMedia({ paused = false } = {}) {
  return {
    paused,
    ended: false,
    pause() { this.paused = true },
    play() {
      this.paused = false
      return Promise.resolve()
    },
  }
}

function createController(media, { enabled = true } = {}) {
  const state = { enabled }
  const controller = createPauseWhenMutedController({ isEnabled: () => state.enabled, getMedia: () => media })
  return { controller, state }
}

test('pauses on mute and resumes once neither the player nor the device is muted', () => {
  const media = createMedia()
  const { controller } = createController(media)

  controller.setPlayerMuted(true)
  assert.equal(media.paused, true)

  controller.setDeviceMuted(true)
  controller.setPlayerMuted(false)
  assert.equal(media.paused, true)

  controller.setDeviceMuted(false)
  assert.equal(media.paused, false)
})

test('leaves playback alone when disabled or already paused', () => {
  const media = createMedia()
  const { controller } = createController(media, { enabled: false })
  controller.setPlayerMuted(true)
  assert.equal(media.paused, false)

  const pausedMedia = createMedia({ paused: true })
  const { controller: pausedController } = createController(pausedMedia)
  pausedController.setPlayerMuted(true)
  pausedController.setPlayerMuted(false)
  assert.equal(pausedMedia.paused, true)
})

test('does not act on the first device reading', () => {
  const media = createMedia()
  const { controller } = createController(media)

  controller.setDeviceMuted(true, true)
  assert.equal(media.paused, false)
})

test('does not resume after playback started again in between', () => {
  const media = createMedia()
  const other = createMedia({ paused: true })
  const { controller } = createController(media)
  const { controller: otherController } = createController(other)

  controller.setDeviceMuted(true)
  assert.equal(media.paused, true)

  // Another tab's player starts while the device is still muted.
  other.play()
  otherController.handlePlay()
  controller.setDeviceMuted(false)
  assert.equal(media.paused, true)
})
