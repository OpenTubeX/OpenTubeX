import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bindMacFullscreen } from '../../src/renderer/helpers/player/macFullscreen.js'

test('macOS requests element fullscreen only after the window finished switching to fullscreen', async () => {
  const calls = []
  let enabled = false
  let windowEntered = true
  let finishWindowSwitch
  const original = async () => {
    calls.push(enabled ? 'exit' : 'element')
    enabled = !enabled
  }
  const controls = Object.create({ toggleFullScreen: original, compiledToggle: original })
  controls.isFullScreenEnabled = () => enabled
  const cleanup = bindMacFullscreen(controls, {
    isActive: () => true,
    enterWindowFullscreen: () => {
      calls.push('window')
      return new Promise(resolve => { finishWindowSwitch = () => resolve(windowEntered) })
    },
  })

  const entry = controls.compiledToggle()
  const duplicate = controls.toggleFullScreen()
  assert.deepEqual(calls, ['window'])
  finishWindowSwitch()
  await Promise.all([entry, duplicate])
  assert.deepEqual(calls, ['window', 'element'])

  // Leaving needs no window switch: the main process follows the element.
  await controls.toggleFullScreen()
  assert.deepEqual(calls, ['window', 'element', 'exit'])

  // An unfinished window switch would leave the element stuck in fullscreen.
  windowEntered = false
  const failed = controls.toggleFullScreen()
  finishWindowSwitch()
  await failed
  assert.deepEqual(calls, ['window', 'element', 'exit', 'window'])
  assert.equal(enabled, false)

  cleanup()
  assert.equal(controls.toggleFullScreen, original)
  assert.equal(controls.compiledToggle, original)
})
