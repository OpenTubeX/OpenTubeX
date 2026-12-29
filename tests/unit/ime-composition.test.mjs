import assert from 'node:assert/strict'
import test from 'node:test'

process.env.IS_CAPACITOR = 'true'
process.env.IS_ANDROID = 'true'
const { isComposingKey } = await import('../../src/renderer/helpers/imeComposition.js')

test('the Android keyboard action key submits a word that is still composing', () => {
  // The Google TV keyboard sends its search key while the typed word is still composing.
  assert.equal(isComposingKey({ key: 'Enter', keyCode: 13, isComposing: true }), false)
  // Keys that compose text, such as an Enter confirming a conversion, stay with the input method.
  assert.equal(isComposingKey({ key: 'Enter', keyCode: 229, isComposing: true }), true)
  assert.equal(isComposingKey({ key: 'Enter', keyCode: 13, isComposing: false }), false)
})
