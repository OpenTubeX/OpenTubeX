import assert from 'node:assert/strict'
import test from 'node:test'
import { ref } from 'vue'

globalThis.window ??= globalThis

const { useScrollMiniPlayerControls } = await import('../../src/renderer/components/FtShakaVideoPlayer/opentubex/useScrollMiniPlayerControls.js')

function setup() {
  const controls = useScrollMiniPlayerControls({
    scrollMiniPlayerActive: ref(true),
    video: ref({ paused: false }),
    playerTouched: ref(false),
    getPlayingInterfaceHideDelay: () => 3,
  })
  // A mini player that docks during playback starts with hidden controls.
  controls.restoreScrollMiniPlayPause()
  assert.equal(controls.scrollMiniPlayPauseVisible.value, false)
  return controls
}

/** @param {ReturnType<typeof setup>} controls */
function move(controls, clientX, clientY) {
  controls.handleScrollMiniControlsPointerMove(/** @type {PointerEvent} */ ({ pointerType: 'mouse', buttons: 0, clientX, clientY }))
}

test('a slowly entering pointer reveals hidden mini-player controls', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const controls = setup()
  // Pointer events from a slow mouse arrive a few pixels apart.
  for (let step = 0; step <= 10; step++) {
    move(controls, 500 - step * 2, 100 + step)
  }
  assert.equal(controls.scrollMiniPlayPauseVisible.value, true)
})

test('jitter and a stale position do not reveal hidden mini-player controls', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const controls = setup()
  for (const [x, y] of [[300, 200], [303, 201], [300, 204], [302, 198]]) {
    move(controls, x, y)
  }
  assert.equal(controls.scrollMiniPlayPauseVisible.value, false)

  move(controls, 320, 200)
  assert.equal(controls.scrollMiniPlayPauseVisible.value, true)

  // After the controls hide again, the position that revealed them must not
  // count toward the next reveal.
  t.mock.timers.tick(3000)
  assert.equal(controls.scrollMiniPlayPauseVisible.value, false)
  move(controls, 340, 200)
  assert.equal(controls.scrollMiniPlayPauseVisible.value, false)
  move(controls, 342, 201)
  assert.equal(controls.scrollMiniPlayPauseVisible.value, false)
})
