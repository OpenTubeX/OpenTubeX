import assert from 'node:assert/strict'
import test from 'node:test'
import { ref, shallowRef } from 'vue'

import { loadModule } from '../helpers/load-module.mjs'
import { setUpComponent } from '../helpers/mount-component.mjs'

function frameHarness() {
  const frames = new Map()
  let id = 0
  return {
    frames,
    requestAnimationFrame(callback) { frames.set(++id, callback); return id },
    cancelAnimationFrame(id) { frames.delete(id) },
    async flush() {
      const callbacks = [...frames.values()]
      frames.clear()
      for (const callback of callbacks) await callback()
    }
  }
}

async function colorPicker() {
  const frames = frameHarness()
  const calls = { reads: 0, colors: 0, changes: 0 }
  const surface = {
    getBoundingClientRect() {
      calls.reads++
      return { left: 10.5, top: 20.25, width: 200.5, height: 100.25 }
    }
  }
  const listeners = new Map()
  const window = {
    addEventListener(type, callback) { listeners.set(type, callback) },
    removeEventListener(type) { listeners.delete(type) },
    dispatchEvent(event) { listeners.get(event.type)?.(event) }
  }
  const { createFrameWrite } = await loadModule('src/renderer/helpers/frameWrite.js', {
    cancelAnimationFrame: frames.cancelAnimationFrame,
    requestAnimationFrame: frames.requestAnimationFrame,
  })
  const picker = await setUpComponent('src/renderer/components/FtColorPicker/FtColorPicker.vue', {
    props: { modelValue: '#000000', onChange: () => { calls.changes++ }, 'onUpdate:modelValue': () => { calls.colors++ } },
    stand: {
      createFrameWrite,
      saturationValueRef: shallowRef(surface),
      useSettingsOverlay: () => ref(true),
      window,
    },
  })
  picker.open.value = true
  const event = (clientX, clientY, pointerId = 7, type = 'pointermove') => ({ button: 0, clientX, clientY, pointerId, type, preventDefault() {} })
  picker.startSaturationValue(event(10.5, 20.25))
  Object.assign(calls, { reads: 0, colors: 0, changes: 0 })
  return { api: picker, calls, frames, saturation: picker.saturation, value: picker.value, event }
}

test('color picker coalesces pointer bursts into one geometry read and color update', async () => {
  const harness = await colorPicker()
  for (let index = 0; index < 50; index++) {
    harness.api.updateSaturationValue(harness.event(50 + index, 45))
  }
  await harness.frames.flush()
  assert.equal(harness.calls.reads, 1)
  assert.equal(harness.calls.colors, 1)
  assert.ok(Math.abs(harness.saturation.value - (99 - 10.5) / 200.5 * 100) < 0.001)
  harness.api.cancelSaturationValue()
})

test('color picker flushes the release position before change and cancels pending work', async () => {
  const harness = await colorPicker()
  harness.api.updateSaturationValue(harness.event(50, 45))
  harness.api.stopSaturationValue(harness.event(211, 120.5))
  assert.equal(harness.saturation.value, 100)
  assert.equal(harness.value.value, 0)
  assert.equal(harness.calls.changes, 1)
  assert.equal(harness.frames.frames.size, 0)
  const colors = harness.calls.colors
  await harness.frames.flush()
  assert.equal(harness.calls.colors, colors)
})

test('stationary color picker pointers do not emit redundant theme updates', async () => {
  const harness = await colorPicker()
  harness.api.updateSaturationValue(harness.event(50, 45))
  await harness.frames.flush()
  harness.api.updateSaturationValue(harness.event(50, 45))
  await harness.frames.flush()
  assert.equal(harness.calls.colors, 1)
  harness.api.cancelSaturationValue()
})
