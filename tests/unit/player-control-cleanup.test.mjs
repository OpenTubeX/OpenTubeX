import assert from 'node:assert/strict'
import test from 'node:test'

import { importWithStubs, sourceUrl } from '../helpers/module-stubs.mjs'

const elements = new Map()
const bigElements = new Map()
// Shaka's registries are shared by every player.
const registry = {
  registerElement: (name, factory) => elements.set(name, factory),
  registerBigElement: (name, factory) => bigElements.set(name, factory),
}
const [{ createCustomControlRegistry }] = await importWithStubs(
  [sourceUrl('src/renderer/components/FtShakaVideoPlayer/opentubex/customControlRegistry.js')],
  { 'shaka-player': { default: { ui: { Controls: registry } } } }
)

function mountPlayer() {
  const controls = createCustomControlRegistry()
  const factory = { create() {} }
  for (const name of ['captions', 'quality', 'ft_lights_off', 'ft_chapters']) controls.registerOwnElement(registry, name, factory)
  for (const name of ['ft_skip_previous', 'ft_skip_next']) controls.registerOwnBigElement(name, factory)
  controls.activateOwnControls()
  return { controls, factory }
}

test('the last player to unmount leaves no factories behind', () => {
  const { controls, factory } = mountPlayer()
  controls.releaseOwnControls()

  for (const name of ['ft_lights_off', 'ft_chapters']) assert.equal(elements.get(name), null)
  for (const name of ['ft_skip_previous', 'ft_skip_next']) assert.equal(bigElements.get(name), null)
  // Shaka's default layout includes these, so they get Shaka's own controls back
  for (const name of ['captions', 'quality']) {
    assert.equal(typeof elements.get(name)?.create, 'function')
    assert.notEqual(elements.get(name), factory)
  }
})

test('a surviving player gets its factories back when another one unmounts', () => {
  const survivor = mountPlayer()
  const closing = mountPlayer()
  const isSurvivors = () => ['captions', 'quality', 'ft_lights_off', 'ft_chapters'].every(name => elements.get(name) === survivor.factory) &&
    ['ft_skip_previous', 'ft_skip_next'].every(name => bigElements.get(name) === survivor.factory)
  assert.equal(isSurvivors(), false)

  closing.controls.releaseOwnControls()
  assert.equal(isSurvivors(), true)

  closing.controls.releaseOwnControls()
  assert.equal(isSurvivors(), true, 'repeated teardown must preserve survivors')
  survivor.controls.releaseOwnControls()
})
