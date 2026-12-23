import assert from 'node:assert/strict'
import test from 'node:test'

import { createPauseWhenMutedController } from '../../src/renderer/helpers/player/pauseWhenMuted.js'

// The element can be paused while the player is about to play, as during a
// format switch, so the player tracks the intent separately.
function createMedia({ paused = false } = {}) {
  return {
    paused,
    intended: !paused,
    pause() {
      this.paused = true
      this.intended = false
    },
    play() {
      this.paused = false
      this.intended = true
      return Promise.resolve()
    },
  }
}

function createController(media, { enabled = true } = {}) {
  const state = { enabled }
  const controller = createPauseWhenMutedController({
    isEnabled: () => state.enabled,
    getMedia: () => media,
    isPlaybackIntended: () => media.intended,
    pause: () => media.pause(),
    play: () => media.play(),
  })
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

test('keeps a video paused that a format switch was about to resume', () => {
  const media = createMedia()
  const { controller } = createController(media)

  // The switch pauses the element while it loads but still means to play.
  media.paused = true
  controller.setDeviceMuted(true)
  assert.equal(media.intended, false)

  controller.setDeviceMuted(false)
  assert.equal(media.paused, false)
})

test('does not resume after an explicit pause or stop', () => {
  const media = createMedia()
  const { controller } = createController(media)

  controller.setDeviceMuted(true)
  controller.cancelResume()
  controller.setDeviceMuted(false)
  assert.equal(media.paused, true)
})
