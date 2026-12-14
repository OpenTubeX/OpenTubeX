import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bindMacFullscreen } from '../../src/renderer/helpers/player/macFullscreen.js'

test('macOS requests element fullscreen only after the window finished switching to fullscreen', async () => {
  const calls = []
  let enabled = false
  let elementFails = false
  let finishWindowSwitch
  const original = async () => {
    calls.push(enabled ? 'exit' : 'element')
    if (!elementFails) enabled = !enabled
  }
  const controls = Object.create({ toggleFullScreen: original, compiledToggle: original })
  controls.isFullScreenEnabled = () => enabled
  const cleanup = bindMacFullscreen(controls, {
    enterWindowFullscreen: () => {
      calls.push('window')
      return new Promise(resolve => { finishWindowSwitch = resolve })
    },
    leaveWindowFullscreen: () => calls.push('leave window'),
  })

  const entry = controls.compiledToggle()
  const duplicate = controls.toggleFullScreen()
  assert.deepEqual(calls, ['window'])
  finishWindowSwitch(true)
  await Promise.all([entry, duplicate])
  assert.deepEqual(calls, ['window', 'element'])

  // Leaving needs no window switch: the main process follows the element.
  await controls.toggleFullScreen()
  assert.deepEqual(calls, ['window', 'element', 'exit'])

  // An unfinished window switch would leave the element stuck in fullscreen.
  calls.length = 0
  const unfinished = controls.toggleFullScreen()
  finishWindowSwitch(false)
  await unfinished
  assert.deepEqual(calls, ['window', 'leave window'])

  // A window that went fullscreen for an element that didn't follow leaves it.
  calls.length = 0
  elementFails = true
  const failed = controls.toggleFullScreen()
  finishWindowSwitch(true)
  await failed
  assert.deepEqual(calls, ['window', 'element', 'leave window'])

  cleanup()
  assert.equal(controls.toggleFullScreen, original)
  assert.equal(controls.compiledToggle, original)
})

test('a failing settle step does not keep later fullscreen entries pending', async () => {
  const { bindGuardedFullscreenToggle } = await import('../../src/renderer/helpers/player/fullscreenToggle.js')
  let entries = 0
  const original = async () => { entries++ }
  const controls = Object.create({ toggleFullScreen: original, compiledToggle: original })
  controls.isFullScreenEnabled = () => false
  let failAfter = true
  bindGuardedFullscreenToggle(controls, {
    before: async () => true,
    after: () => {
      if (failAfter) throw new Error('settle failed')
    },
  })

  await assert.rejects(controls.toggleFullScreen(), /settle failed/)
  failAfter = false
  await controls.toggleFullScreen()
  assert.equal(entries, 2)
})
