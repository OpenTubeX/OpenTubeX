import assert from 'node:assert/strict'
import test from 'node:test'

import { runPlayerComposables } from '../helpers/player-composables.mjs'

class ElementStub {
  constructor (className, parent = null) {
    this.classList = { contains: name => className.split(' ').includes(name) }
    this.parent = parent
  }

  closest (selectors) {
    const matches = selectors.split(',').some(selector => this.classList.contains(selector.trim().slice(1)))
    return matches ? this : this.parent?.closest(selectors) ?? null
  }
}

async function wheel (target, settings) {
  const calls = []
  const { handleControlsContainerWheel } = await runPlayerComposables(['useMouseScrollGestures'], {
    Element: ElementStub,
    videoVolumeMouseScroll: { value: false },
    ...settings,
    mouseScrollPlaybackRateHandler: () => calls.push('rate'),
    mouseScrollVolumeHandler: () => calls.push('volume'),
    mouseScrollSkipHandler: () => calls.push('seek'),
  })
  handleControlsContainerWheel({ target })
  return calls
}

test('seek wheel gestures reach the SVG inside the play button', async () => {
  const settings = { videoSkipMouseScroll: { value: true } }
  const button = new ElementStub('shaka-play-button')
  assert.deepEqual(await wheel(button, settings), ['seek'])
  const icon = new ElementStub('shaka-ui-icon', button)
  assert.deepEqual(await wheel(icon, settings), ['seek'])
  assert.deepEqual(await wheel(new ElementStub('', icon), settings), ['seek'])
})

test('menu buttons, the seek bar, and other toolbar controls keep their wheel events', async () => {
  const settings = {
    videoSkipMouseScroll: { value: true },
    videoPlaybackRateMouseScroll: { value: true },
  }
  const controls = new ElementStub('shaka-controls-container')
  for (const className of ['shaka-settings-menu', 'shaka-seek-bar-container', 'shaka-mute-button']) {
    const icon = new ElementStub('shaka-ui-icon', new ElementStub(className, controls))
    assert.deepEqual(await wheel(icon, settings), [])
  }
})
